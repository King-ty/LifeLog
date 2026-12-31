import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const script = resolve('scripts/install-cli.sh');
const hash = (buf) => createHash('sha256').update(buf).digest('hex');

function makeAssets(root, target, version, withNode = false) {
  mkdirSync(root, { recursive: true });
  const names = [`lifelog-${target}`, `lifelog-host-${target}`];
  if (withNode) names.push('lifelog-cli-node.mjs');
  for (const name of names) {
    const isNode = name.endsWith('.mjs');
    const body = isNode
      ? `export const stubVersion = '${version}';\n`
      : `#!/bin/sh\necho ${name}-${version}\n`;
    const file = join(root, name);
    writeFileSync(file, body);
    chmodSync(file, 0o755);
    writeFileSync(`${file}.sha256`, `${hash(Buffer.from(body))}  ${name}\n`);
  }
}

function install(args, env = {}) {
  const e = { ...process.env, SHELL: '/bin/zsh', ...env };
  return spawnSync('bash', [script, ...args], { encoding: 'utf8', env: e });
}

// macOS stub target matches the host arch override for deterministic runs.
const macTarget = 'macos-arm64';
const baseEnv = {
  LIFELOG_INSTALL_OS: 'Darwin',
  LIFELOG_INSTALL_ARCH: 'arm64',
};
const skip = process.platform === 'win32' || !existsSync('/bin/zsh');

void test(
  'standalone CLI installer: dry-run, install, upgrade, uninstall & safety guards',
  { skip },
  () => {
    const qa = mkdtempSync(join(tmpdir(), 'lifelog install qa '));
    try {
      const v1 = join(qa, 'v1');
      const v2 = join(qa, 'v2');
      makeAssets(v1, macTarget, '1', true);
      makeAssets(v2, macTarget, '2', true);
      const home = join(qa, 'home one');
      mkdirSync(home, { recursive: true });
      // Unterminated user profile line must round-trip byte-for-byte.
      writeFileSync(join(home, '.zprofile'), 'export KEEP=1');
      const env = { HOME: home, ...baseEnv };
      const customDir = join(home, "bin dir/O'x");
      const dry = install(
        ['--from', v1, '--dir', customDir, '--node', '--check'],
        env,
      );
      assert.equal(dry.status, 0, dry.stderr);
      assert.equal(existsSync(customDir), false);
      const first = install(['--from', v1, '--dir', customDir, '--node'], env);
      assert.equal(first.status, 0, first.stderr);
      const cli = join(customDir, 'lifelog');
      const nodeFile = join(customDir, 'lifelog-cli-node.mjs');
      assert.match(readFileSync(cli, 'utf8'), /-1$/m);
      // Managed block resolves in an interactive zsh login shell.
      const sh = spawnSync('/bin/zsh', ['-lic', 'lifelog'], {
        encoding: 'utf8',
        env: { ...process.env, HOME: home },
      });
      assert.equal(sh.status, 0, sh.stderr);
      assert.match(sh.stdout, new RegExp(`lifelog-${macTarget}-1`));
      // Re-install without --node keeps prior ownership; upgrade moves all to v2.
      assert.equal(install(['--from', v1, '--dir', customDir], env).status, 0);
      assert.equal(
        install(['--from', v2, '--dir', customDir, '--node'], env).status,
        0,
      );
      assert.match(readFileSync(cli, 'utf8'), /-2$/m);
      assert.match(readFileSync(nodeFile, 'utf8'), /'2'/);
      const profile = readFileSync(join(home, '.zprofile'), 'utf8');
      assert.equal(
        profile.split('# >>> lifelog-cli >>>').length - 1,
        1,
        'managed block stays unique',
      );
      const un = install(['--uninstall', '--dir', customDir], env);
      assert.equal(un.status, 0, un.stderr);
      assert.equal(
        readFileSync(join(home, '.zprofile'), 'utf8'),
        'export KEEP=1',
      );
      assert.deepEqual(readdirSync(customDir), []);

      // Default dir + workspace reuse note + profile; refuse foreign files/links/bad sums.
      const home2 = join(qa, 'home 2');
      const ws = join(home2, '.local/share/timeflow');
      mkdirSync(ws, { recursive: true });
      writeFileSync(join(ws, 'manifest.json'), '{}');
      const env2 = { HOME: home2, ...baseEnv };
      const reused = install(['--from', v1], env2);
      assert.equal(reused.status, 0, reused.stderr);
      assert.match(reused.stdout, /reusing existing workspace/);
      install(['--uninstall'], env2);
      const dest = join(home2, '.local/bin/lifelog');
      mkdirSync(join(home2, '.local/bin'), { recursive: true });
      writeFileSync(dest, '#!/bin/sh\necho mine\n');
      assert.notEqual(install(['--from', v1], env2).status, 0);
      assert.match(readFileSync(dest, 'utf8'), /mine/);
      rmSync(dest);
      symlinkSync(
        '/Applications/LifeLog.app/Contents/Resources/cli/lifelog',
        dest,
      );
      const gui = install(['--from', v1], env2);
      assert.notEqual(gui.status, 0);
      assert.match(gui.stderr, /desktop-app-managed link/);
      assert.ok(lstatSync(dest).isSymbolicLink());
      const bad = join(qa, 'bad');
      makeAssets(bad, macTarget, '1');
      writeFileSync(
        join(bad, `lifelog-${macTarget}.sha256`),
        `${'0'.repeat(64)}  lifelog-${macTarget}\n`,
      );
      const home3 = join(qa, 'home3');
      mkdirSync(home3);
      const env3 = { HOME: home3, ...baseEnv };
      const badRes = install(['--from', bad], env3);
      assert.notEqual(badRes.status, 0);
      assert.match(badRes.stderr, /SHA-256 mismatch/);
      assert.equal(existsSync(join(home3, '.local/bin')), false);
      // User's own PATH configuration is respected (even with spaces in HOME).
      const home4 = join(qa, 'home 4');
      mkdirSync(home4);
      writeFileSync(
        join(home4, '.zshrc'),
        'export PATH="$HOME/.local/bin:$PATH"\n',
      );
      const own = install(['--from', v1], { HOME: home4, ...baseEnv });
      assert.equal(own.status, 0, own.stderr);
      assert.match(own.stdout, /Profiles to update: none/);
      assert.equal(existsSync(join(home4, '.zprofile')), false);
    } finally {
      rmSync(qa, { recursive: true, force: true });
    }
  },
);

void test('Linux profile planning writes ~/.profile and ~/.bashrc idempotently', () => {
  const qa = mkdtempSync(join(tmpdir(), 'lifelog-lin-qa-'));
  try {
    const lin = join(qa, 'lin');
    makeAssets(lin, 'linux-x64', '1');
    const home = join(qa, 'home');
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, '.bashrc'), '# user bashrc\n');
    const env = {
      HOME: home,
      SHELL: '/bin/bash',
      LIFELOG_INSTALL_OS: 'Linux',
      LIFELOG_INSTALL_ARCH: 'x86_64',
    };
    const r = install(['--from', lin], env);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /~\/\.profile, ~\/\.bashrc/);
    assert.match(readFileSync(join(home, '.profile'), 'utf8'), /lifelog-cli/);
    assert.match(readFileSync(join(home, '.bashrc'), 'utf8'), /# user bashrc/);
    // Managed .profile exports the CLI on PATH (run stub via sh).
    const sh = spawnSync('/bin/sh', ['-c', '. "$HOME/.profile" && lifelog'], {
      encoding: 'utf8',
      env: { HOME: home, PATH: '/usr/bin:/bin' },
    });
    assert.equal(sh.status, 0, sh.stderr);
    assert.match(sh.stdout, /lifelog-linux-x64-1/);
    install(['--from', lin], env);
    assert.equal(
      readFileSync(join(home, '.profile'), 'utf8').split('# >>> lifelog-cli')
        .length - 1,
      1,
    );
    assert.equal(install(['--uninstall'], env).status, 0);
    assert.equal(
      readFileSync(join(home, '.bashrc'), 'utf8'),
      '# user bashrc\n',
    );
  } finally {
    rmSync(qa, { recursive: true, force: true });
  }
});

void test('Windows PowerShell 5.1-targeted scripts stay pure ASCII (no-BOM safety)', () => {
  // Windows PowerShell 5.1 decodes BOM-less .ps1 files in the system ANSI code
  // page; multibyte punctuation (e.g. em dashes) can decode into quote/brace
  // characters and break parsing. Keep scripts invoked via powershell.exe ASCII.
  for (const file of [
    'scripts/install-cli.ps1',
    'scripts/smoke-cli-install.ps1',
    'scripts/smoke-windows-install.ps1',
  ]) {
    const text = readFileSync(resolve(file), 'utf8');
    const offending = Array.from(text).filter((c) => c.codePointAt(0) > 127);
    assert.deepEqual(offending, [], `${file} contains non-ASCII characters`);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

void test('guides require language links, valid sections and paired PR edits', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'lifelog-docs-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const write = (file, text) => writeFileSync(join(cwd, file), text);
  git('init', '-q');
  for (const dir of ['en', 'zh-CN', 'testing'])
    mkdirSync(join(cwd, 'docs', dir), { recursive: true });
  for (const name of ['README', 'CHANGELOG', 'CONTRIBUTING', 'SECURITY']) {
    write(name + '.md', '**[简体中文](' + name + '.zh-CN.md)**');
    write(name + '.zh-CN.md', '**[English](' + name + '.md)**');
  }
  const guide = '**[简体中文](../zh-CN/A.md)**\n[Setup](#setup)\n## Setup\n';
  write('docs/en/A.md', guide);
  write(
    'docs/zh-CN/A.md',
    '**[English](../en/A.md)**\n[安装](#安装)\n## 安装\n',
  );
  write('docs/testing/QA.md', '中文测试手册');
  git('add', '.');
  const commit = () =>
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgSign=false',
      'commit',
      '-qam',
      'fixture',
    );
  commit();
  const sha = git('rev-parse', 'HEAD');
  const check = (body = '', failure) => {
    write(
      'event.json',
      JSON.stringify({ pull_request: { base: { sha }, body } }),
    );
    const result = spawnSync(
      process.execPath,
      [resolve('scripts/check-docs.mjs')],
      {
        cwd,
        encoding: 'utf8',
        env: {
          ...process.env,
          GITHUB_EVENT_NAME: 'pull_request',
          GITHUB_EVENT_PATH: join(cwd, 'event.json'),
        },
      },
    );
    assert.equal(result.status, failure ? 1 : 0, result.stderr);
    if (failure) assert.match(result.stderr, failure);
  };
  check();
  write('docs/en/A.md', guide + 'fix\n');
  commit();
  check('', /both languages/);
  check('Docs-translation-reviewed:   ', /both languages/);
  const reason = 'Docs-translation-reviewed: English spelling only';
  check(reason);
  write('docs/en/A.md', guide.replace('#setup', '#missing'));
  check(reason, /fragment/);
  write('docs/en/A.md', guide);
  rmSync(join(cwd, 'docs/zh-CN/A.md'));
  check(reason, /expectedLanguageLink/);
});

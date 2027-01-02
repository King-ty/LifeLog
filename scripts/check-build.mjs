import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

export async function checkBuild(directory, version, platform) {
  const root = resolve(directory);
  const manifest = JSON.parse(
    await readFile(resolve(root, 'lifelog-build.json'), 'utf8'),
  );
  assert.equal(
    manifest.version,
    version,
    'The frontend version must match the candidate',
  );
  assert.ok(['web', 'desktop', 'mobile'].includes(manifest.target));
  assert.ok(
    manifest.files?.length && manifest.files.some((file) => file.entry),
    'Missing entry graph',
  );
  const binaries = (await readdir(root, { recursive: true })).filter((path) =>
    path.toLowerCase().endsWith('.wasm'),
  );
  if (manifest.target === 'web') {
    assert.equal(
      binaries.length,
      1,
      'Web must ship exactly one WebAssembly core',
    );
  } else {
    assert.equal(
      binaries.length,
      0,
      'A native frontend cannot ship a WebAssembly core',
    );
  }
  const files = new Map(manifest.files.map((file) => [file.path, file]));
  assert.equal(files.size, manifest.files.length, 'Duplicate asset paths');
  for (const file of manifest.files) {
    const filename = resolve(root, file.path);
    assert.ok(
      filename.startsWith(root + sep),
      'Asset path escapes build directory',
    );
    const bytes = await readFile(filename);
    assert.equal(bytes.length, file.bytes, `Size mismatch: ${file.path}`);
    assert.equal(
      gzipSync(bytes).length,
      file.gzipBytes,
      `Compression mismatch: ${file.path}`,
    );
    assert.equal(
      createHash('sha256').update(bytes).digest('hex'),
      file.sha256,
      `Hash mismatch: ${file.path}`,
    );
    assert.ok(
      file.bytes <= 500000,
      `Chunk budget exceeded: ${file.path} (${file.bytes} bytes)`,
    );
    for (const imported of [...file.imports, ...file.dynamicImports])
      assert.ok(files.has(imported), `Missing imported chunk ${imported}`);
  }
  if (manifest.target === 'web') {
    const modules = manifest.files.filter((file) =>
      file.path.endsWith('.wasm'),
    );
    assert.equal(modules.length, 1, 'Expected one portable core module');
    const core = await WebAssembly.compile(
      await readFile(resolve(root, modules[0].path)),
    );
    assert.deepEqual(
      WebAssembly.Module.imports(core),
      [],
      'Unexpected host calls',
    );
    assert.ok(
      ['rule_prepare', 'rule_run', 'rule_result'].every((name) =>
        WebAssembly.Module.exports(core).some(
          (entry) => entry.kind === 'function' && entry.name === name,
        ),
      ),
      'Missing core ABI',
    );
    const html = await readFile(resolve(root, 'index.html'), 'utf8');
    assert.ok(html.includes('id="root"'), 'Missing web entry HTML');
    assert.ok(
      !/(?:src|href)="\/(?:assets\/|manifest\.webmanifest|favicon\.svg|apple-touch-icon\.png)/.test(
        html,
      ),
      'Web HTML must respect the configured base path',
    );
    const worker = await readFile(resolve(root, 'sw.js'), 'utf8');
    assert.ok(
      worker.includes(manifest.buildId),
      'Worker and application build differ',
    );
    assert.ok(
      !worker.includes('__LIFELOG_BUILD__') &&
        !worker.includes('/* LIFELOG_PRECACHE */'),
      'Unprocessed worker template',
    );
    for (const file of manifest.files)
      assert.ok(
        worker.includes(JSON.stringify(file.path)),
        `Uncached offline asset: ${file.path}`,
      );
  }
  if (platform) {
    assert.equal(manifest.target, 'mobile');
    assert.equal(
      manifest.platform,
      platform,
      'Incorrect native platform build',
    );
    const html = await readFile(resolve(root, 'index.html'), 'utf8');
    assert.ok(
      html.includes(`name="timeflow-platform" content="${platform}"`),
      'Incorrect native platform marker',
    );
  }
  const initial = new Set();
  const visit = (path) => {
    if (initial.has(path)) return;
    initial.add(path);
    for (const dependency of files.get(path).imports) visit(dependency);
  };
  manifest.files
    .filter((file) => file.entry)
    .forEach((file) => visit(file.path));
  const initialBytes = [...initial].reduce(
    (sum, path) => sum + files.get(path).bytes,
    0,
  );
  const initialGzip = [...initial].reduce(
    (sum, path) => sum + files.get(path).gzipBytes,
    0,
  );
  assert.ok(initialBytes <= 1000000, 'Entry graph exceeds 1 MB');
  assert.ok(initialGzip <= 280000, 'Entry graph exceeds 280 KB gzip');
  // Chinese keys are the fallback catalog; English must stay a lazy chunk.
  for (const path of initial)
    assert.ok(
      !(await readFile(resolve(root, path), 'utf8')).includes(
        'Export full JSON backup',
      ),
      `English catalog must load on demand, found in entry chunk ${path}`,
    );
  return {
    target: platform || manifest.target,
    version,
    buildId: manifest.buildId,
    chunks: manifest.files.length,
    maxBytes: Math.max(...manifest.files.map((file) => file.bytes)),
    entryBytes: initialBytes,
    entryGzipBytes: initialGzip,
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const { version } = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  );
  console.log(
    JSON.stringify(
      await checkBuild(process.argv[2] || 'dist-web', version, process.argv[3]),
    ),
  );
}

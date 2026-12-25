import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const json = async (path) =>
  JSON.parse(await readFile(new URL('../' + path, import.meta.url), 'utf8'));
const candidate = await json('release-candidate.json');
const packageInfo = await json('package.json');
const lock = await json('package-lock.json');
const tauri = await json('src-tauri/tauri.conf.json');
const ios = await json('src-tauri/tauri.ios.conf.json');
const android = await json('src-tauri/tauri.android.conf.json');
const harmony = (await json('harmonyos/AppScope/app.json5')).app;
for (const [name, value] of Object.entries({
  package: packageInfo.version,
  lock: lock.version,
  rootLock: lock.packages[''].version,
  tauri: tauri.version,
}))
  assert.equal(value, candidate.version, `${name} version differs`);
const cargo = await readFile(
  new URL('../src-tauri/Cargo.toml', import.meta.url),
  'utf8',
);
const cargoLock = await readFile(
  new URL('../src-tauri/Cargo.lock', import.meta.url),
  'utf8',
);
assert.equal(cargo.match(/^version = "([^"]+)"/m)?.[1], candidate.version);
assert.equal(
  cargoLock.match(/name = "timeflow-desktop"\r?\nversion = "([^"]+)"/)?.[1],
  candidate.version,
);
assert.equal(harmony.versionName, candidate.harmony.versionName);
assert.equal(harmony.versionCode, candidate.harmony.versionCode);
assert.equal(
  ios.version,
  candidate.version.split('-')[0],
  'iOS release version differs',
);
assert.equal(
  ios.bundle.iOS.bundleVersion,
  candidate.ios.bundleVersion,
  'iOS build number differs',
);
assert.match(
  ios.bundle.iOS.bundleVersion,
  /^\d+(?:\.\d+){0,2}$/,
  'Invalid iOS build number',
);
assert.equal(ios.identifier, 'app.timeflow.mobile');
assert.equal(android.identifier, 'app.timeflow.mobile');
assert.equal(
  android.bundle.android.versionCode,
  candidate.android.versionCode,
  'Android build number differs',
);
assert.ok(
  Number.isInteger(candidate.android.versionCode) &&
    candidate.android.versionCode > 0 &&
    candidate.android.versionCode <= 2100000000,
  'Invalid Android build number',
);
assert.equal(tauri.productName, 'LifeLog');
assert.equal(
  tauri.identifier,
  'app.timeflow.desktop',
  'Keep existing application identity and data',
);
assert.equal(harmony.bundleName, 'app.timeflow.mobile');
const changelog = await readFile(
  new URL('../CHANGELOG.md', import.meta.url),
  'utf8',
);
assert.ok(
  changelog.includes('## ' + candidate.version + ' —'),
  'Candidate is absent from changelog',
);
console.log(
  `Candidate versions agree: ${candidate.version} / iOS ${ios.version} (${ios.bundle.iOS.bundleVersion}) / ${harmony.versionName}`,
);

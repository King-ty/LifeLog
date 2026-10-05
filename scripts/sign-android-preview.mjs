// Local development signing only. Production signing keys are never generated,
// read or copied by this script. The standard debug key stays outside the repo.
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const windows = process.platform === 'win32';
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!sdk)
  throw new Error('Set ANDROID_HOME to the licensed Android SDK directory');
if (!process.env.JAVA_HOME)
  throw new Error('Set JAVA_HOME to a compatible JDK');
const versions = (await readdir(join(sdk, 'build-tools')))
  .filter((name) => /^\d+\.\d+\.\d+$/.test(name))
  .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
if (!versions.length) throw new Error('Android SDK build-tools are missing');
const buildTools = join(sdk, 'build-tools', versions[0]);
const java = join(process.env.JAVA_HOME, 'bin', windows ? 'java.exe' : 'java');
const keytool = join(
  process.env.JAVA_HOME,
  'bin',
  windows ? 'keytool.exe' : 'keytool',
);
function run(executable, args) {
  const result = spawnSync(executable, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Android preview signing failed');
}
const unsigned = resolve(
  root,
  process.argv[2] ||
    'src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk',
);
await access(unsigned);
const key = join(homedir(), '.android', 'debug.keystore');
await mkdir(dirname(key), { recursive: true });
if (
  !(await access(key).then(
    () => true,
    () => false,
  ))
) {
  run(keytool, [
    '-genkeypair',
    '-keystore',
    key,
    '-alias',
    'androiddebugkey',
    '-storepass',
    'android',
    '-keypass',
    'android',
    '-keyalg',
    'RSA',
    '-keysize',
    '2048',
    '-validity',
    '10950',
    '-dname',
    'CN=Android Debug,O=Android,C=US',
  ]);
}
const version = JSON.parse(
  await readFile(join(root, 'package.json'), 'utf8'),
).version;
const output = join(root, 'outputs/releases', version, 'android');
await mkdir(output, { recursive: true });
const name = `LifeLog-${version}-android-arm64-preview.apk`;
const file = join(output, name);
const signer = join(buildTools, 'lib/apksigner.jar');
run(java, [
  '-jar',
  signer,
  'sign',
  '--ks',
  key,
  '--ks-key-alias',
  'androiddebugkey',
  '--ks-pass',
  'pass:android',
  '--key-pass',
  'pass:android',
  '--out',
  file,
  unsigned,
]);
run(java, ['-jar', signer, 'verify', '--verbose', file]);
run(join(buildTools, windows ? 'zipalign.exe' : 'zipalign'), [
  '-c',
  '-P',
  '16',
  '4',
  file,
]);
const digest = createHash('sha256')
  .update(await readFile(file))
  .digest('hex');
await writeFile(file + '.sha256', `${digest}  ${name}\n`);
await writeFile(
  join(output, 'README.txt'),
  `LifeLog ${version} — Android arm64 local preview\n\nThis optimized APK uses this machine's standard Android development signature. It is intended for private device testing, not store publication. Future local previews must use the same signing key to preserve upgrade compatibility. Keep the debug.keystore outside source control.\n\nAndroid 8 (API 26) or later; tested build target Android 16 (API 36). Physical realme acceptance is still required. Install using the system package installer or adb install -r. Do not uninstall a previous TimeFlow / LifeLog build to work around a signature conflict: export a backup first and diagnose the key mismatch.\n\nScheduled reminders need notification permission and Android's Alarms & reminders access. Force stop may prevent reminders until the app is reopened. Realme power management must be checked on the actual device.\n`,
);
console.log(`Signed local preview: ${file}`);

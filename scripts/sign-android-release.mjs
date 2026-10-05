// Keys stay outside the checkout. Passwords are passed to Java by filename,
// never by command-line value, source configuration or build logs.
import {
  access,
  mkdir,
  readFile,
  readdir,
  realpath,
  stat,
  writeFile,
} from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateAndroidRelease } from './android-release-validation.mjs';

const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const windows = process.platform === 'win32';
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
const jdk = process.env.JAVA_HOME;
if (!sdk || !jdk) throw new Error('Set ANDROID_HOME and JAVA_HOME');
async function secretPath(name) {
  const value = process.env[name];
  if (!value)
    throw new Error(`Set ${name} to a protected file outside the checkout`);
  const path = await realpath(value);
  if (path === root || path.startsWith(root + sep))
    throw new Error('Signing files must stay outside the checkout');
  const info = await stat(path);
  if (!info.isFile() || (!windows && info.mode & 0o077))
    throw new Error(`${name} must be a private file (chmod 600)`);
  return path;
}
const key = await secretPath('LIFELOG_RELEASE_KEYSTORE');
const password = await secretPath('LIFELOG_RELEASE_PASSWORD_FILE');
const alias = process.env.LIFELOG_RELEASE_KEY_ALIAS || 'lifelog';
const versions = (await readdir(join(sdk, 'build-tools')))
  .filter((name) => /^\d+\.\d+\.\d+$/.test(name))
  .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
if (!versions.length) throw new Error('Android build-tools are missing');
const buildTools = join(sdk, 'build-tools', versions[0]);
const binary = (base, name) => join(base, name + (windows ? '.exe' : ''));
function run(command, args, capture = false) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: capture ? 'pipe' : 'inherit',
  });
  if (result.error || result.status !== 0)
    throw new Error('Android release signing or validation failed');
  return result.stdout;
}
const certificatePEM = run(
  binary(join(jdk, 'bin'), 'keytool'),
  [
    '-exportcert',
    '-rfc',
    '-keystore',
    key,
    '-alias',
    alias,
    '-storepass:file',
    password,
  ],
  true,
);
const certificate = new X509Certificate(certificatePEM);
const candidate = JSON.parse(
  await readFile(join(root, 'release-candidate.json'), 'utf8'),
);
const unsigned = resolve(
  root,
  process.argv[2] ||
    'src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk',
);
await access(unsigned);
const aapt = binary(buildTools, 'aapt2');
validateAndroidRelease(
  run(aapt, ['dump', 'badging', unsigned], true),
  certificate,
  candidate,
);
const file = join(
  root,
  'outputs/releases',
  candidate.version,
  'public',
  `LifeLog-${candidate.version}-android-arm64.apk`,
);
await mkdir(dirname(file), { recursive: true });
const java = binary(join(jdk, 'bin'), 'java');
const signer = join(buildTools, 'lib/apksigner.jar');
run(java, [
  '-jar',
  signer,
  'sign',
  '--ks',
  key,
  '--ks-key-alias',
  alias,
  '--ks-pass',
  `file:${password}`,
  '--out',
  file,
  unsigned,
]);
const verification = run(
  java,
  ['-jar', signer, 'verify', '--verbose', '--print-certs', file],
  true,
);
const actualCertificate = verification
  .match(/Signer #1 certificate SHA-256 digest: ([a-fA-F0-9]+)/)?.[1]
  ?.toLowerCase();
if (
  actualCertificate !==
  certificate.fingerprint256.replaceAll(':', '').toLowerCase()
)
  throw new Error('Unexpected APK signing certificate');
run(binary(buildTools, 'zipalign'), ['-c', '-P', '16', '4', file], true);
validateAndroidRelease(
  run(aapt, ['dump', 'badging', file], true),
  certificate,
  candidate,
);
const digest = createHash('sha256')
  .update(await readFile(file))
  .digest('hex');
const name = `LifeLog-${candidate.version}-android-arm64.apk`;
await writeFile(file + '.sha256', `${digest}  ${name}\n`);
await writeFile(
  join(dirname(file), 'android-release-certificate.pem'),
  certificatePEM,
);
await writeFile(
  file + '.json',
  JSON.stringify(
    {
      file: name,
      version: candidate.version,
      versionCode: candidate.android.versionCode,
      applicationId: 'app.timeflow.mobile',
      sha256: digest,
      certificateSHA256: actualCertificate,
      certificateExpires: certificate.validTo,
      debuggable: false,
      alignment16KB: true,
    },
    null,
    2,
  ) + '\n',
);
console.log(`Validated public APK: ${file}`);

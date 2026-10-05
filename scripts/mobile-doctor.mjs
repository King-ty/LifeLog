import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const targetIndex = args.indexOf('--target');
const target = targetIndex < 0 ? 'all' : args[targetIndex + 1];
const targets = ['android', 'ios', 'harmonyos'];
if (!['all', ...targets].includes(target)) {
  console.error(
    'Usage: mobile-doctor.mjs [--target android|ios|harmonyos] [--json] [--strict]',
  );
  process.exit(2);
}
const userDirectory = homedir();
function run(command, argv = []) {
  const result = spawnSync(command, argv, { encoding: 'utf8', timeout: 10000 });
  return {
    ok: !result.error && result.status === 0,
    text: `${result.stdout || ''}${result.stderr || ''}`.trim(),
  };
}
function executable(name, extra = []) {
  const binary = process.platform === 'win32' ? `${name}.exe` : name;
  return [
    ...extra.map((path) =>
      process.platform === 'win32' && !path.endsWith('.exe')
        ? `${path}.exe`
        : path,
    ),
    ...(process.env.PATH || '').split(delimiter).map((p) => join(p, binary)),
  ].find((p) => existsSync(p));
}
function children(path) {
  try {
    return readdirSync(path).filter((name) => !name.startsWith('.'));
  } catch {
    return [];
  }
}
const checks = [];
function check(platform, name, ok, detail) {
  if (target === 'all' || target === platform)
    checks.push({ platform, name, ok, detail });
}
const rustup = executable('rustup', [join(userDirectory, '.cargo/bin/rustup')]);
const rustTargets = rustup
  ? run(rustup, ['target', 'list', '--installed'])
  : { text: '', ok: false };
const installed = rustTargets.text.split(/\s+/);

if (target === 'all' || target === 'android') {
  const defaultSdk =
    process.platform === 'win32'
      ? join(
          process.env.LOCALAPPDATA || join(userDirectory, 'AppData/Local'),
          'Android/Sdk',
        )
      : process.platform === 'darwin'
        ? join(userDirectory, 'Library/Android/sdk')
        : join(userDirectory, 'Android/Sdk');
  const sdk =
    process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || defaultSdk;
  const java = executable(
    'java',
    [
      process.env.JAVA_HOME && join(process.env.JAVA_HOME, 'bin/java'),
      '/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/java',
      join(
        userDirectory,
        'Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/java',
      ),
    ].filter(Boolean),
  );
  const javaVersion = java ? run(java, ['-version']) : { ok: false, text: '' };
  const javaMajor = Number(javaVersion.text.match(/version "(\d+)/)?.[1]);
  // The generated Gradle 8.14.3 / Android Gradle Plugin toolchain needs 17–24.
  // New Android Studio versions may bundle JBR 25, which cannot build it.
  const javaCompatible = javaVersion.ok && javaMajor >= 17 && javaMajor <= 24;
  check(
    'android',
    'JDK',
    javaCompatible,
    javaVersion.ok
      ? `${javaVersion.text.split('\n')[0]}${javaCompatible ? '' : '; set JAVA_HOME to JDK 21 (supported: 17–24)'}`
      : 'No working JDK found; set JAVA_HOME to JDK 21',
  );
  check(
    'android',
    'SDK platform',
    children(join(sdk, 'platforms')).includes('android-36'),
    sdk,
  );
  check(
    'android',
    'Build tools',
    children(join(sdk, 'build-tools')).length > 0,
    join(sdk, 'build-tools'),
  );
  const ndk =
    process.env.NDK_HOME ||
    children(join(sdk, 'ndk'))
      .map((x) => join(sdk, 'ndk', x))
      .find((p) => existsSync(join(p, 'source.properties')));
  check(
    'android',
    'NDK',
    !!ndk && existsSync(join(ndk, 'source.properties')),
    ndk || 'Install an NDK using SDK Manager',
  );
  const adb = executable('adb', [join(sdk, 'platform-tools/adb')]);
  check(
    'android',
    'Platform tools',
    !!adb && run(adb, ['version']).ok,
    adb || 'adb not found',
  );
  check(
    'android',
    'Rust arm64 target',
    installed.includes('aarch64-linux-android'),
    'aarch64-linux-android',
  );
}
if (target === 'all' || target === 'ios') {
  const xcode = run('xcodebuild', ['-version']);
  check(
    'ios',
    'Full Xcode',
    xcode.ok,
    xcode.ok
      ? xcode.text
      : 'Full Xcode is required; Command Line Tools alone is insufficient',
  );
  const sdk = xcode.ok
    ? run('xcrun', ['--sdk', 'iphoneos', '--show-sdk-path'])
    : { ok: false, text: '' };
  check('ios', 'iOS SDK', sdk.ok, sdk.text || 'iPhoneOS SDK not available');
  // Tauri also checks installed runtimes before an iOS build, even when the
  // selected SDK is present and the target is a physical device.
  const runtimeList = xcode.ok
    ? run('xcrun', ['simctl', 'list', 'runtimes', '--json'])
    : { ok: false, text: '' };
  let runtimes = [];
  try {
    runtimes = JSON.parse(runtimeList.text).runtimes || [];
  } catch {
    /* Report a missing/unreadable runtime without printing system logs. */
  }
  const iosRuntimes = runtimes.filter(
    (item) => item.name?.startsWith('iOS') && item.isAvailable !== false,
  );
  check(
    'ios',
    'Simulator runtime',
    runtimeList.ok && iosRuntimes.length > 0,
    iosRuntimes.length
      ? iosRuntimes.map((item) => item.name).join(', ')
      : 'Install an iOS runtime in Xcode > Settings > Components, or xcodebuild -downloadPlatform iOS',
  );
  for (const [binary, label] of [
    ['xcodegen', 'XcodeGen'],
    ['pod', 'CocoaPods'],
    ['idevicesyslog', 'libimobiledevice'],
  ]) {
    const path = executable(binary);
    check('ios', label, !!path, path || `${binary} not found in PATH`);
  }
  const deviceCtl = xcode.ok && run('xcrun', ['--find', 'devicectl']).ok;
  const iosDeploy = executable('ios-deploy');
  check(
    'ios',
    'Device deployment',
    deviceCtl || !!iosDeploy,
    deviceCtl
      ? 'Xcode devicectl'
      : iosDeploy || 'devicectl or ios-deploy is required',
  );
  check(
    'ios',
    'Rust device target',
    installed.includes('aarch64-apple-ios'),
    'aarch64-apple-ios',
  );
  check(
    'ios',
    'Rust simulator target',
    installed.includes(
      process.arch === 'arm64' ? 'aarch64-apple-ios-sim' : 'x86_64-apple-ios',
    ),
    process.arch === 'arm64'
      ? 'aarch64-apple-ios-sim (Apple Silicon)'
      : 'x86_64-apple-ios (Intel)',
  );
}
if (target === 'all' || target === 'harmonyos') {
  const studio = [
    process.env.DEVECO_STUDIO_HOME,
    '/Applications/DevEco-Studio.app/Contents',
    '/Applications/DevEco Studio.app/Contents',
  ]
    .filter(Boolean)
    .find(existsSync);
  check(
    'harmonyos',
    'DevEco Studio',
    !!studio,
    studio || 'Install DevEco Studio from Huawei Developer',
  );
  const sdk =
    process.env.HARMONYOS_SDK_HOME ||
    process.env.OHOS_SDK_HOME ||
    (studio && join(studio, 'sdk'));
  check(
    'harmonyos',
    'SDK directory',
    !!sdk && existsSync(sdk),
    sdk || 'Configure the HarmonyOS SDK in DevEco Studio',
  );
  const hdc = executable(
    'hdc',
    sdk
      ? [
          join(sdk, 'default/openharmony/toolchains/hdc'),
          join(sdk, 'openharmony/toolchains/hdc'),
          join(sdk, 'toolchains/hdc'),
        ]
      : [],
  );
  check(
    'harmonyos',
    'Device tools',
    !!hdc && run(hdc, ['-v']).ok,
    hdc || 'hdc not found; configure SDK or PATH',
  );
}
const report = {
  platform: process.platform,
  arch: process.arch,
  target,
  checkedAt: new Date().toISOString(),
  toolsFound: checks.every((x) => x.ok),
  checks,
  note: 'Tool presence only; does not verify SDK licenses, signing, connected devices or an application build.',
};
if (args.includes('--json')) console.log(JSON.stringify(report, null, 2));
else {
  for (const item of checks)
    console.log(
      `${item.ok ? 'OK' : 'MISSING'} [${item.platform}] ${item.name}: ${item.detail}`,
    );
  console.log(report.note);
}
if (args.includes('--strict') && !report.toolsFound) process.exitCode = 1;

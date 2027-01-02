import { access, readFile, readdir, writeFile, cp, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { updateIosWidgetsProject } from './ios-widgets-project.mjs';
import { needsIosInit, updateIosProject } from './ios-project.mjs';
import { updateAndroidLabels } from './android-project.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const target = process.argv[2];
if (!['android', 'ios'].includes(target))
  throw new Error('Usage: node scripts/prepare-native-mobile.mjs android|ios');
const baseConfig = JSON.parse(
  await readFile(join(root, 'src-tauri/tauri.conf.json'), 'utf8'),
);
const platformConfig = JSON.parse(
  await readFile(join(root, `src-tauri/tauri.${target}.conf.json`), 'utf8'),
);
const config = { ...baseConfig, ...platformConfig };
const cli = join(root, 'node_modules/@tauri-apps/cli/tauri.js');
function run(args) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: root,
    stdio: 'inherit',
  });
  if (result.status !== 0) throw new Error(`Tauri ${args[0]} failed`);
}
const exists = (path) =>
  access(path).then(
    () => true,
    () => false,
  );
const generated = join(
  root,
  'src-tauri/gen',
  target === 'ios' ? 'apple' : target,
);
if (
  !(await exists(generated)) ||
  (target === 'ios' && needsIosInit(await readdir(generated)))
) {
  run([target, 'init', '--ci']);
}
// Keep the same brand on both platforms; iOS icons must have an opaque background.
run(['icon', 'public/icon-mobile.json', '--output', 'src-tauri/icons/mobile']);
if (target === 'android') {
  await import('./build-android-widget-worker.mjs');
  const labels = join(generated, 'app/src/main/res/values/strings.xml');
  await writeFile(
    labels,
    updateAndroidLabels(await readFile(labels, 'utf8'), config.productName),
  );
  await cp(
    join(root, 'native/android-app/MainActivity.kt'),
    join(generated, 'app/src/main/java/app/timeflow/mobile/MainActivity.kt'),
  );
  const kotlin = join(
    generated,
    'buildSrc/src/main/java/app/timeflow/mobile/kotlin/BuildTask.kt',
  );
  const source = await readFile(kotlin, 'utf8');
  if (!source.includes('android-studio-script'))
    throw new Error('Unrecognized Android build template');
  const patched = source
    .replace(/val executable = .*?;/, 'val executable = """node""";')
    .replace(
      /val args = listOf\([^\n]+\);/,
      'val args = listOf("../node_modules/@tauri-apps/cli/tauri.js", "android", "android-studio-script");',
    );
  await writeFile(kotlin, patched);
  await cp(
    join(root, 'src-tauri/icons/mobile/android'),
    join(generated, 'app/src/main/res'),
    { recursive: true },
  );
  const buildFile = join(generated, 'app/build.gradle.kts');
  let build = await readFile(buildFile, 'utf8');
  if (!build.includes('testInstrumentationRunner ='))
    build = build.replace(
      'defaultConfig {',
      'defaultConfig {\n        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"',
    );
  if (!build.includes('androidx.test:runner:'))
    build = build.replace(
      'dependencies {',
      'dependencies {\n    androidTestImplementation("androidx.test:runner:1.6.2")',
    );
  await writeFile(buildFile, build);
  await cp(
    join(root, 'native/android-tests'),
    join(generated, 'app/src/androidTest'),
    { recursive: true },
  );
} else {
  // Tauri's template owns the catalog and Contents.json at the project root.
  // Copy only the image variants into that catalog, not a second target catalog.
  const assets = join(generated, 'Assets.xcassets/AppIcon.appiconset');
  if (!(await exists(join(assets, 'Contents.json'))))
    throw new Error('Unrecognized iOS app icon catalog');
  await mkdir(assets, { recursive: true });
  await cp(join(root, 'src-tauri/icons/mobile/ios'), assets, {
    recursive: true,
  });
  const projectFile = join(generated, 'project.yml');
  await import('./build-ios-widget.mjs');
  const project = updateIosWidgetsProject(updateIosProject(await readFile(projectFile, 'utf8'), config), config);
  await writeFile(projectFile, project);
  const result = spawnSync('xcodegen', ['generate', '--spec', projectFile], {
    cwd: root,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Xcode project generation failed');
}
console.log(
  `Prepared ${target} project with ${config.productName} labels, icons and native host integration.`,
);

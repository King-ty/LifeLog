import test from 'node:test';
import assert from 'node:assert/strict';
import { needsIosInit, updateIosProject } from '../../scripts/ios-project.mjs';

const oldProject = `name: timeflow-desktop
settingGroups:
  app:
    base:
      PRODUCT_NAME: TimeFlow
      PRODUCT_BUNDLE_IDENTIFIER: app.timeflow.mobile
options:
  deploymentTarget:
    iOS: 15.0
targets:
  timeflow-desktop_iOS:
    info:
      properties:
        CFBundleShortVersionString: 0.2.0
        CFBundleVersion: "25"
    settings:
      base:
        DEVELOPMENT_TEAM: TESTTEAM
    preBuildScripts:
      - script: npm run -- tauri ios xcode-script --configuration ${'${CONFIGURATION:?}'}
`;
const config = {
  productName: 'LifeLog',
  version: '0.3.0',
  bundle: { iOS: { minimumSystemVersion: '16.4', bundleVersion: '27' } },
};

void test('Preparing an existing iOS project updates release metadata without discarding signing or build arguments', () => {
  const project = updateIosProject(oldProject, config);
  assert.match(project, /iOS: "16\.4"/);
  assert.match(project, /CFBundleShortVersionString: "0\.3\.0"/);
  assert.match(project, /CFBundleVersion: "27"/);
  assert.match(project, /PRODUCT_NAME: "LifeLog"/);
  assert.match(project, /CFBundleDisplayName: "LifeLog"/);
  assert.match(project, /PRODUCT_BUNDLE_IDENTIFIER: app\.timeflow\.mobile/);
  assert.match(project, /name: timeflow-desktop/);
  assert.match(project, /DEVELOPMENT_TEAM: TESTTEAM/);
  assert.match(project, /ASSETCATALOG_COMPILER_APPICON_NAME: AppIcon/);
  assert.match(project, /UIApplicationSupportsMultipleScenes: false/);
  assert.match(project, /UISceneDelegateClassName: TaoSceneDelegate/);
  assert.match(project, /UIWindowSceneSessionRoleApplication:/);
  assert.ok(project.includes('--configuration ${CONFIGURATION:?}'));
  assert.equal(updateIosProject(project, config), project);
});

void test('Changed iOS templates and invalid version metadata fail before writing a project', () => {
  for (const key of [
    'iOS',
    'CFBundleVersion',
    'CFBundleShortVersionString',
    'PRODUCT_NAME',
  ]) {
    assert.throws(
      () =>
        updateIosProject(
          oldProject.replace(`${key}:`, `Changed${key}:`),
          config,
        ),
      /Unrecognized iOS project field/,
    );
  }
  assert.throws(
    () => updateIosProject(oldProject + '    iOS: 15.0\n', config),
    /Unrecognized iOS project field/,
  );
  assert.throws(
    () =>
      updateIosProject(oldProject, { ...config, version: '0.2.0-preview.26' }),
    /Invalid iOS project value/,
  );
  assert.throws(
    () =>
      updateIosProject(oldProject, {
        ...config,
        productName: 'LifeLog\ninjected: true',
      }),
    /Invalid iOS display name/,
  );
  const duplicate = oldProject.replace(
    'CFBundleVersion: "25"',
    'CFBundleVersion: "25"\n        CFBundleDisplayName: Old\n        CFBundleDisplayName: Other',
  );
  assert.throws(
    () => updateIosProject(duplicate, config),
    /CFBundleDisplayName/,
  );
  assert.throws(
    () =>
      updateIosProject(
        oldProject + '        UIApplicationSceneManifest: {}\n',
        config,
      ),
    /Unrecognized iOS scene manifest/,
  );
});

void test('iOS widgets regenerate one signed App Group and extension without losing the host team', async () => {
  const { updateIosWidgetsProject } =
    await import('../../scripts/ios-widgets-project.mjs');
  const source = oldProject.replace(
    '    settings:',
    '    entitlements:\n      path: timeflow-desktop_iOS/timeflow-desktop_iOS.entitlements\n    dependencies:\n      - framework: libapp.a\n    settings:',
  );
  const options = { ...config, identifier: 'app.timeflow.mobile' };
  const prepared = updateIosWidgetsProject(
    updateIosProject(source, options),
    options,
  );
  assert.equal(
    updateIosWidgetsProject(updateIosProject(prepared, options), options),
    prepared,
  );
  assert.equal((prepared.match(/target: LifeLogWidgets/g) || []).length, 1);
  for (const sdk of ['libz.tbd', 'libiconv.tbd']) {
    assert.equal(prepared.split('sdk: ' + sdk).length, 2);
    assert.ok(
      prepared.indexOf('sdk: ' + sdk) < prepared.indexOf('framework: libapp.a'),
    );
  }
  assert.equal(
    (
      prepared.match(
        /com.apple.security.application-groups: \[group.app.timeflow.mobile\]/g,
      ) || []
    ).length,
    2,
  );
  assert.equal((prepared.match(/DEVELOPMENT_TEAM: TESTTEAM/g) || []).length, 2);
  const bumped = {
    ...options,
    version: '0.4.0',
    bundle: { iOS: { minimumSystemVersion: '16.4', bundleVersion: '80' } },
  };
  const updated = updateIosWidgetsProject(
    updateIosProject(prepared, bumped),
    bumped,
  );
  assert.equal((updated.match(/CFBundleVersion: "80"/g) || []).length, 2);
  assert.equal(
    (updated.match(/CFBundleShortVersionString: "0.4.0"/g) || []).length,
    2,
  );
});

void test('only an empty or widget-only Apple directory requires Tauri initialization', () => {
  assert.equal(needsIosInit([]), true);
  assert.equal(needsIosInit(['WidgetSupport', '.DS_Store']), true);
  assert.equal(needsIosInit(['project.yml', 'WidgetSupport']), false);
  assert.equal(needsIosInit(['LifeLog.xcodeproj']), false);
  assert.equal(needsIosInit(['local.xcconfig']), false);
});

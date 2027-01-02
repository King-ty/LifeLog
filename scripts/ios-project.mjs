// A standalone widget build can leave just its generated support bundle.
// Never regenerate a partial Xcode project that may contain local settings.
export function needsIosInit(entries) {
  return entries.every(
    (name) => name === 'WidgetSupport' || name === '.DS_Store',
  );
}

// Refresh generated projects as well as new ones: Tauri init only runs once.
export function updateIosProject(source, config) {
  if (
    typeof config.productName !== 'string' ||
    !/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,79}$/u.test(config.productName)
  )
    throw new Error('Invalid iOS display name');
  const ios = config.bundle?.iOS;
  const values = {
    iOS: ios?.minimumSystemVersion,
    CFBundleShortVersionString: config.version,
    CFBundleVersion: ios?.bundleVersion,
  };
  const marker = '# LifeLog iOS widgets (generated)';
  const suffix = source.includes(marker)
    ? marker + source.split(marker)[1]
    : '';
  let project = source.split(marker)[0];
  // Xcode links Tauri's static Rust archive. It needs the same SDK libraries
  // as libgit2 for compressed objects and file name conversion.
  const appArchive = '      - framework: libapp.a';
  for (const sdk of ['libz.tbd', 'libiconv.tbd']) {
    const dependency = '      - sdk: ' + sdk;
    if (!project.includes(dependency))
      project = project.replace(appArchive, dependency + '\n' + appArchive);
  }
  for (const [key, value] of Object.entries(values)) {
    if (typeof value !== 'string' || !/^\d+(?:\.\d+){0,2}$/.test(value))
      throw new Error(`Invalid iOS project value: ${key}`);
    const field = new RegExp(`^( +${key}: *)[^\\r\\n]+$`, 'gm');
    if ([...project.matchAll(field)].length !== 1)
      throw new Error(`Unrecognized iOS project field: ${key}`);
    project = project.replace(field, (_, prefix) => `${prefix}"${value}"`);
  }
  const productName = /^( +PRODUCT_NAME: *)[^\r\n]+$/gm;
  if ([...project.matchAll(productName)].length !== 1)
    throw new Error('Unrecognized iOS project field: PRODUCT_NAME');
  project = project.replace(
    productName,
    (_, prefix) => `${prefix}"${config.productName}"`,
  );
  const displayName = /^( +CFBundleDisplayName: *)[^\r\n]+$/gm;
  const count = [...project.matchAll(displayName)].length;
  if (count > 1)
    throw new Error('Unrecognized iOS project field: CFBundleDisplayName');
  project = count
    ? project.replace(
        displayName,
        (_, prefix) => `${prefix}"${config.productName}"`,
      )
    : project.replace(
        /^( +)(CFBundleShortVersionString:)/m,
        (_, indent, key) =>
          `${indent}CFBundleDisplayName: "${config.productName}"\n${indent}${key}`,
      );
  const script =
    'node "${SRCROOT}/../../../node_modules/@tauri-apps/cli/tauri.js" ios xcode-script';
  project = project.replace('npm run -- tauri ios xcode-script', script);
  if (!project.includes(script))
    throw new Error('Unrecognized iOS build script');
  // Without this setting actool compiles Assets.xcassets without emitting
  // CFBundleIcons, leaving the Home Screen and notifications with a blank grid.
  if (!project.includes('ASSETCATALOG_COMPILER_APPICON_NAME:')) {
    const anchor = /^( {4}settings:\n {6}base:\n)/gm;
    if ([...project.matchAll(anchor)].length !== 1)
      throw new Error('Unrecognized iOS app target settings');
    project = project.replace(
      anchor,
      (match) =>
        `${match}        ASSETCATALOG_COMPILER_APPICON_NAME: AppIcon\n`,
    );
  }
  // Xcode 27 requires a concrete scene configuration at launch. Single-scene
  // mode preserves LifeLog's one-workspace/one-WebView lifecycle. Tao >= 0.37
  // supports this without advertising extra iPad windows.
  const manifest =
    '        UIApplicationSceneManifest:\n' +
    '          UIApplicationSupportsMultipleScenes: false\n' +
    '          UISceneConfigurations:\n' +
    '            UIWindowSceneSessionRoleApplication:\n' +
    '              - UISceneConfigurationName: LifeLog\n' +
    '                UISceneDelegateClassName: TaoSceneDelegate\n';
  if (project.includes('UIApplicationSceneManifest:')) {
    if (!project.includes(manifest))
      throw new Error(
        'Unrecognized iOS scene manifest; review before replacing',
      );
  } else {
    project = project.replace(/^( +)CFBundleDisplayName:/m, (match, indent) => {
      if (indent.length !== 8)
        throw new Error('Unrecognized iOS scene manifest indentation');
      return manifest + match;
    });
  }
  return project + suffix;
}

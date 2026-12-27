// Deterministic extension target. Keep the generated app's existing signing
// team; Xcode provisions the App Group for host + extension during device work.
export function updateIosWidgetsProject(source, config) {
  const marker = '# LifeLog iOS widgets (generated)';
  let project = source.split(marker)[0].trimEnd() + '\n';
  const group = 'group.' + config.identifier;
  if (config.identifier !== 'app.timeflow.mobile')
    throw new Error(
      'Review widget App Group before changing the application identity',
    );
  if (!project.includes('LifeLogWidgetGroup:')) {
    project = project.replace(
      '        CFBundleDisplayName:',
      `        LifeLogWidgetGroup: ${group}\n        CFBundleURLTypes:\n          - CFBundleURLName: LifeLog widgets\n            CFBundleURLSchemes: [lifelog]\n        CFBundleDisplayName:`,
    );
  }
  const entitlements =
    '      path: timeflow-desktop_iOS/timeflow-desktop_iOS.entitlements';
  if (!project.includes(entitlements))
    throw new Error('Unknown iOS app entitlement template');
  if (!project.includes('com.apple.security.application-groups:')) {
    project = project.replace(
      entitlements,
      entitlements +
        `\n      properties:\n        com.apple.security.application-groups: [${group}]`,
    );
  }
  if (!project.includes('target: LifeLogWidgets'))
    project = project.replace(
      '    dependencies:\n',
      '    dependencies:\n      - target: LifeLogWidgets\n        embed: true\n',
    );
  const team = /^\s+DEVELOPMENT_TEAM:\s*(.+)$/m.exec(project)?.[1];
  return (
    project +
    `${marker}
  LifeLogWidgets:
    type: app-extension
    platform: iOS
    deploymentTarget: "17.0"
    sources:
      - path: ../../../native/macos-widgets/LifeLogWidgets.swift
      - path: ../../../native/macos-widgets/HabitWidgets.swift
      - path: ../../../native/ios-widgets/WidgetRuntime.swift
      - path: ../../../native/ios-widgets/TimerActionIntent.swift
      - path: ../../../native/ios/Sources/WidgetHost.swift
      - path: ../../../native/macos-widgets/en.lproj/Localizable.strings
      - path: ../../../native/macos-widgets/zh-Hans.lproj/Localizable.strings
      - path: WidgetSupport/widget-runtime.js
        buildPhase: resources
    settings:
      base:
        ARCHS: [arm64]
        VALID_ARCHS: arm64
        PRODUCT_NAME: LifeLogWidgets
        PRODUCT_BUNDLE_IDENTIFIER: ${config.identifier}.widgets
        SWIFT_VERSION: "5.0"
        APPLICATION_EXTENSION_API_ONLY: YES
        SKIP_INSTALL: YES
        GENERATE_INFOPLIST_FILE: NO
        LIBRARY_SEARCH_PATHS: $(inherited) $(PROJECT_DIR)/WidgetSupport
        OTHER_LDFLAGS: $(inherited) -llifelog_ios_widget_store
${team ? `        DEVELOPMENT_TEAM: ${team}\n` : ''}    info:
      path: LifeLogWidgets/Info.plist
      properties:
        CFBundleDisplayName: LifeLog
        CFBundleShortVersionString: "${config.version}"
        CFBundleVersion: "${config.bundle.iOS.bundleVersion}"
        LifeLogWidgetGroup: ${group}
        LifeLogWidgetScheme: lifelog
        NSExtension:
          NSExtensionPointIdentifier: com.apple.widgetkit-extension
    entitlements:
      path: LifeLogWidgets/LifeLogWidgets.entitlements
      properties:
        com.apple.security.application-groups: [${group}]
    dependencies:
      - sdk: WidgetKit.framework
      - sdk: SwiftUI.framework
      - sdk: AppIntents.framework
      - sdk: JavaScriptCore.framework
      - sdk: Security.framework
      - sdk: SystemConfiguration.framework
    preBuildScripts:
      - script: node "\u0024{SRCROOT}/../../../scripts/build-ios-widget.mjs" --native
        name: Build shared widget transactions
        basedOnDependencyAnalysis: false
`
  );
}

#!/usr/bin/env python3
"""Build actual WidgetKit extensions; embed only into an explicitly supplied app copy.
Unsigned compilation is supported without an Apple account. Signed installation
requires an existing Apple identity and matching macOS-style TeamID app group.
No account registration, certificate creation, or signing-key export is performed.
"""
import argparse, json, plistlib, re, shutil, subprocess
from pathlib import Path

ROOT=Path(__file__).resolve().parent.parent
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output',required=True,type=Path)
parser.add_argument('--app',type=Path,help='Explicit staging .app copy, never the running day-to-day installation')
parser.add_argument('--team',help='Existing 10-character Apple team identifier')
parser.add_argument('--identity',help='Existing codesign identity; omit for compile-only')
parser.add_argument('--bundle-id',default='app.timeflow.desktop')
parser.add_argument('--scheme',default='lifelog')
parser.add_argument('--arch',choices=['arm64','x86_64','universal'],default='arm64')
parser.add_argument('--build-number',help='Numeric extension build, e.g. 63.1 for a QA rebuild')
args=parser.parse_args()
if not re.fullmatch(r'[A-Za-z][A-Za-z0-9.-]+',args.bundle_id):parser.error('Invalid bundle ID')
if not re.fullmatch(r'[a-z][a-z0-9-]+',args.scheme):parser.error('Invalid URL scheme')
if args.team and not re.fullmatch(r'[A-Z0-9]{10}',args.team):parser.error('Expected a 10-character team identifier')
if args.build_number and not re.fullmatch(r'\d+(\.\d+){0,2}',args.build_number):parser.error('Invalid build number')
if args.app and (not args.team or not args.identity or args.identity=='-'):parser.error('Embedding requires an existing Apple team and signing identity; use compile-only without --app')
if args.app:
 args.app=args.app.resolve()
 if args.app.suffix!='.app' or not (args.app/'Contents/Info.plist').is_file():parser.error('Expected an existing staging .app')
 if args.app.is_relative_to(Path('/Applications')) or args.app.is_relative_to(Path.home()/'Applications'):parser.error('Pass a staging copy outside Applications')
 app_info=plistlib.loads((args.app/'Contents/Info.plist').read_bytes())
 if app_info.get('CFBundleIdentifier')!=args.bundle_id:parser.error('Staging app identifier differs')
result=args.output.resolve(); result.mkdir(parents=True,exist_ok=True)
source=ROOT/'native/macos-widgets'; bundle=result/'LifeLogWidgets.appex'
(bundle/'Contents/MacOS').mkdir(parents=True,exist_ok=True)
version=json.loads((ROOT/'release-candidate.json').read_text())['version']
# No fabricated team entitlement on unsigned builds; the blank group safely shows empty previews.
group=f'{args.team}.{args.bundle_id}.widgets' if args.team else ''
info={'CFBundleExecutable':'LifeLogWidgets','CFBundleIdentifier':args.bundle_id+'.widgets','CFBundleName':'LifeLog', 'CFBundleDisplayName':'LifeLog', 'CFBundlePackageType':'XPC!', 'CFBundleVersion':version.split('preview.')[-1] if 'preview.' in version else version.split('-')[0],'CFBundleShortVersionString':version.split('-')[0], 'LSMinimumSystemVersion':'14.0','NSExtension':{'NSExtensionPointIdentifier':'com.apple.widgetkit-extension'},'LifeLogWidgetGroup':group,'LifeLogWidgetScheme':args.scheme}
info['LifeLogWidgetHost']=args.bundle_id
if args.build_number:info['CFBundleVersion']=args.build_number
(bundle/'Contents/Info.plist').write_bytes(plistlib.dumps(info))
archs=['arm64','x86_64'] if args.arch=='universal' else [args.arch]
def run(cmd):subprocess.run([str(a) for a in cmd],check=True)
# Xcode owns AppIntents constant extraction and Metadata.appintents generation.
# A bare swiftc binary can render cards but cannot provide configurable, interactive widgets.
run(['xcodebuild','-project',source/'LifeLogWidgets.xcodeproj','-target','LifeLogWidgets',
     '-configuration','Release','-sdk','macosx','build',
     'ARCHS='+' '.join(archs),'ONLY_ACTIVE_ARCH=NO','CODE_SIGNING_ALLOWED=NO',
     'SYMROOT='+str(result/'products'),'OBJROOT='+str(result/'objects'),
     'CLANG_MODULE_CACHE_PATH='+str(result/'ModuleCache.noindex'),
     'INFOPLIST_FILE='+str(bundle/'Contents/Info.plist'),
     'PRODUCT_BUNDLE_IDENTIFIER='+args.bundle_id+'.widgets'])
built=result/'products/Release/LifeLogWidgets.appex'
metadata=built/'Contents/Resources/Metadata.appintents/extract.actionsdata'
if not metadata.is_file():raise SystemExit('Missing AppIntents metadata; interactive widgets cannot be delivered')
shutil.copytree(built,bundle,dirs_exist_ok=True)
paths=[]
for arch in archs:
 out=result/f'LifeLogWidgetBridge-{arch}.dylib';paths.append(out)
 run(['xcrun','swiftc','-target',f'{arch}-apple-macos14.0','-O','-emit-library',
      '-Xlinker','-install_name','-Xlinker','@rpath/LifeLogWidgetBridge.dylib',
      source/'WidgetBridge.swift','-o',out])
if len(paths)==1:shutil.copy2(paths[0],result/'LifeLogWidgetBridge.dylib')
else:run(['xcrun','lipo','-create',*paths,'-output',result/'LifeLogWidgetBridge.dylib'])
if args.app:
 # Confirm selected identity belongs to the requested team before touching the app copy.
 probe=result/'LifeLogWidgetBridge.dylib'
 run(['codesign','--force','--sign',args.identity,probe])
 check=subprocess.run(['codesign','-dv','--verbose=4',probe],capture_output=True,text=True,check=True)
 if f'TeamIdentifier={args.team}' not in check.stderr:raise SystemExit('Signing identity does not match --team')
 entitlements={'com.apple.security.app-sandbox':True,'com.apple.security.application-groups':[group]}
 extension_entitlements=result/'widget-entitlements.plist';extension_entitlements.write_bytes(plistlib.dumps(entitlements))
 run(['codesign','--force','--options','runtime','--sign',args.identity,'--entitlements',extension_entitlements,bundle])
 plugins=args.app/'Contents/PlugIns';plugins.mkdir(exist_ok=True)
 destination=plugins/bundle.name
 if destination.exists():shutil.rmtree(destination)
 shutil.copytree(bundle,destination)
 frameworks=args.app/'Contents/Frameworks';frameworks.mkdir(exist_ok=True)
 shutil.copy2(probe,frameworks/probe.name)
 (args.app/'Contents/MacOS/LifeLogWidgetReload').unlink(missing_ok=True)
 app_info.update({'LifeLogWidgetGroup':group,'LifeLogWidgetScheme':args.scheme})
 url_types=app_info.get('CFBundleURLTypes',[])
 url_types=[t for t in url_types if t.get('CFBundleURLName')!='LifeLog widgets']
 url_types.append({'CFBundleURLName':'LifeLog widgets','CFBundleURLSchemes':[args.scheme],'CFBundleTypeRole':'Viewer'})
 app_info['CFBundleURLTypes']=url_types
 (args.app/'Contents/Info.plist').write_bytes(plistlib.dumps(app_info))
 # Preserve the host's existing hardened-runtime entitlements; do not sandbox the Tauri workspace host.
 current=subprocess.run(['codesign','-d','--entitlements',':-',args.app],capture_output=True,check=True)
 host=plistlib.loads(current.stdout) if current.stdout.strip() else {}
 host['com.apple.security.application-groups']=list(dict.fromkeys([*host.get('com.apple.security.application-groups',[]),group]))
 host_entitlements=result/'host-entitlements.plist';host_entitlements.write_bytes(plistlib.dumps(host))
 run(['codesign','--force','--options','runtime','--sign',args.identity,'--entitlements',host_entitlements,args.app])
 run(['codesign','--verify','--deep','--strict',args.app])
(result/'result.json').write_text(json.dumps({'version':version,'architectures':archs,'extension':str(bundle),'embedded':bool(args.app),'signed':bool(args.app),'installed':False},indent=2)+'\n')
print('Compiled WidgetKit extension and in-process reload bridge.' + (' Embedded and verified in staging app.' if args.app else ' Unsigned only; not installed.'))

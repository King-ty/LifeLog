import {
  cp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import './build-harmony-widget.mjs';
import './build-harmony-git.mjs';
import { privacyHtmlToText } from './harmony-privacy-text.mjs';
const source = new URL('../dist-mobile/', import.meta.url);
const destination = new URL(
  '../harmonyos/entry/src/main/resources/rawfile/web/',
  import.meta.url,
);
const html = await readFile(new URL('index.html', source), 'utf8');
assert.match(html, /name="timeflow-platform" content="harmonyos"/);
assert.match(html, /Content-Security-Policy/);
assert.ok(!html.includes('/main.tsx'), 'Build the mobile frontend first');
const assets = await readdir(new URL('assets/', source));
assert.ok(assets.some((name) => name.endsWith('.js')));
// This directory contains generated resources only. Never clear user files,
// signing material, AppScope or any other rawfile resources.
await rm(destination, { recursive: true, force: true });
await mkdir(destination, { recursive: true });
await cp(source, destination, { recursive: true });
// The first-launch consent screen renders the published policy offline.
await writeFile(
  new URL(
    '../harmonyos/entry/src/main/resources/rawfile/privacy.txt',
    import.meta.url,
  ),
  privacyHtmlToText(
    await readFile(new URL('../public/privacy.html', import.meta.url), 'utf8'),
  ),
);
let bytes = (await stat(new URL('index.html', source))).size;
for (const name of assets)
  bytes += (await stat(new URL('assets/' + name, source))).size;
console.log(
  `Prepared ${assets.length} assets (${(bytes / 1024 / 1024).toFixed(2)} MB) in ${fileURLToPath(destination)}`,
);
console.log(
  'Open harmonyos in DevEco Studio to compile and sign a HAP. Preparation does not validate ArkTS or install an app.',
);

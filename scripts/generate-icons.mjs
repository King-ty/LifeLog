import {
  mkdtemp,
  readFile,
  writeFile,
  copyFile,
  rm,
  mkdir,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { brandColor, brandSvg } from '../lib/brand.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const scratch = await mkdtemp(join(tmpdir(), 'timeflow-icons-'));
function convert(source, destination, size) {
  const result = spawnSync(
    join(root, 'node_modules/.bin/tauri'),
    [
      'icon',
      source,
      '--output',
      destination,
      ...(size ? ['--png', String(size)] : []),
    ],
    { cwd: root, encoding: 'utf8' },
  );
  if (result.status !== 0)
    throw new Error(result.stderr || result.stdout || 'Icon conversion failed');
}
try {
  const rounded = join(scratch, 'rounded.svg');
  const full = join(scratch, 'full.svg');
  const tray = join(scratch, 'tray.svg');
  await writeFile(rounded, brandSvg('rounded'));
  await writeFile(full, brandSvg('maskable'));
  await writeFile(tray, brandSvg('mono'));
  for (const target of ['public/icon.svg', 'public/favicon.svg'])
    await copyFile(rounded, join(root, target));
  await copyFile(full, join(root, 'public/icon-maskable.svg'));
  for (const variant of [
    'full',
    'foreground',
    'background',
    'mono',
    'adaptive-mono',
  ])
    await writeFile(
      join(root, `public/icon-${variant}.svg`),
      brandSvg(variant),
    );
  await writeFile(
    join(root, 'public/icon-mobile.json'),
    JSON.stringify(
      {
        default: 'icon-full.svg',
        bg_color: brandColor,
        android_bg: 'icon-background.svg',
        android_fg: 'icon-foreground.svg',
        android_fg_scale: 100,
        android_monochrome: 'icon-adaptive-mono.svg',
      },
      null,
      2,
    ) + '\n',
  );
  for (const target of [
    'harmonyos/AppScope/resources/base/media/app_icon.svg',
    'harmonyos/entry/src/main/resources/base/media/app_icon.svg',
  ])
    await copyFile(full, join(root, target));
  convert(rounded, join(scratch, 'desktop'));
  for (const file of [
    '32x32.png',
    '128x128.png',
    '128x128@2x.png',
    'icon.icns',
    'icon.ico',
  ])
    await copyFile(
      join(scratch, 'desktop', file),
      join(root, 'src-tauri/icons', file),
    );
  for (const size of [180, 192, 512]) {
    const out = join(scratch, `full-${size}`);
    await mkdir(out);
    convert(
      size === 180 ? join(root, 'public/icon-full.svg') : full,
      out,
      size,
    );
    await copyFile(
      join(out, `${size}x${size}.png`),
      join(
        root,
        'public',
        size === 180 ? 'apple-touch-icon.png' : `icon-${size}.png`,
      ),
    );
  }
  convert(tray, join(scratch, 'tray'), 32);
  await copyFile(tray, join(root, 'src-tauri/icons/tray.svg'));
  await copyFile(
    join(scratch, 'tray/32x32.png'),
    join(root, 'src-tauri/icons/tray.png'),
  );
  // Verify that both Harmony resource entry points use the same source.
  const native = await readFile(
    join(root, 'harmonyos/AppScope/resources/base/media/app_icon.svg'),
    'utf8',
  );
  if (native !== brandSvg('maskable'))
    throw new Error('Harmony icon does not match its source');
  convert(
    join(root, 'public/icon-mobile.json'),
    join(root, 'src-tauri/icons/mobile'),
  );
  console.log(
    'Generated E1 assets for Web, PWA, desktop, Android, iOS and Harmony from lib/brand.ts.',
  );
} finally {
  await rm(scratch, { recursive: true, force: true });
}

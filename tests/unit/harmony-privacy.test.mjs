import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { privacyHtmlToText } from '../../scripts/harmony-privacy-text.mjs';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

void test('bundled Harmony privacy text projects every section of the published policy', async () => {
  const html = await read('../../public/privacy.html');
  const text = privacyHtmlToText(html);
  assert.ok(text.startsWith('LifeLog 隐私政策\n'));
  for (const section of [
    '一、',
    '二、',
    '三、',
    '四、',
    '五、',
    '六、',
    '七、',
  ])
    assert.ok(text.includes(`\n${section}`), `missing section ${section}`);
  assert.ok(!/<[a-z/]/i.test(text), 'HTML tags must not leak into the dialog');
  assert.ok(
    !/\n•\s*\n/.test(text),
    'bullets must stay on the same line as their text',
  );
  assert.match(text, /• 网络：仅用于连接你自己配置的同步仓库/);
  assert.match(
    text,
    /GitHub Issues（https:\/\/github\.com\/King-ty\/LifeLog\/issues）/,
  );
  const { version } = JSON.parse(await read('../../package.json'));
  assert.ok(
    text.includes(`适用版本：LifeLog ${version} 及后续版本`),
    'privacy.html 适用版本 must track package.json',
  );
});

void test('Harmony shell gates the WebView behind consent and injects real safe-area insets', async () => {
  const index = await read(
    '../../harmonyos/entry/src/main/ets/pages/Index.ets',
  );
  assert.match(index, /if \(this\.privacyAccepted\) \{\s*Web\(/);
  assert.match(
    index,
    /this\.host\.attach\(this\.controller\);\s*this\.privacyAccepted = true;/,
  );
  assert.match(index, /terminateSelf\(\)/);
  assert.match(index, /getRawFileContentSync\('privacy\.txt'\)/);
  assert.match(index, /--lifelog-safe-top/);
  assert.match(index, /--lifelog-safe-bottom/);
  assert.match(index, /AvoidAreaType\.TYPE_SYSTEM/);
  const prepare = await read('../../scripts/prepare-harmony.mjs');
  assert.match(prepare, /rawfile\/privacy\.txt/);
  const css = await read('../../app/mobile-product.css');
  assert.match(css, /body::before[\s\S]*height: var\(--safe-top\)/);
});

void test('live readouts use the persisted click time, including after reopening', async () => {
  const { createWorkspace, addEntry, toFiles, fromFiles, clockDuration } =
    await import('../../lib/core.ts');
  const w = createWorkspace(),
    start = '2026-09-01T09:00:37.123Z';
  const entry = addEntry(
    w,
    { startedAt: start, endedAt: null, timeZone: 'UTC', source: 'timer' },
    'synthetic',
  );
  const restored = fromFiles(toFiles(w)).entries[0];
  assert.equal(restored.startedAt, entry.startedAt);
  for (const elapsed of [0, 1200, 7200]) {
    assert.equal(
      clockDuration(
        Date.parse(start) + elapsed - Date.parse(restored.startedAt),
      ),
      clockDuration(elapsed),
    );
  }
});

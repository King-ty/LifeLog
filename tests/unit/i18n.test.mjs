import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createI18n, hasEnglishCatalog } from '../../lib/i18n/index.ts';
import { loadLocaleCatalog } from '../../lib/i18n/load-locale.ts';
import { formatterCache } from '../../lib/i18n/formatters.ts';
import { resolveLocale, languagePreference } from '../../lib/i18n/locale.ts';
import { nativeLabels } from '../../lib/i18n/native.ts';
import { createWorkspace, toFiles, duration } from '../../lib/core.ts';
import { assertKeyHygiene, checkCatalogs } from '../../scripts/check-i18n.mjs';
import {
  matchesReviewFilter,
  reviewAwaitingExecution,
} from '../../lib/plan-review.ts';

// Must run before any other test in this file loads the English catalog.
void test('English loads on demand while Chinese works without it', async () => {
  assert.equal(hasEnglishCatalog(), false);
  await loadLocaleCatalog('zh-CN');
  assert.equal(hasEnglishCatalog(), false);
  assert.equal(createI18n('zh-CN').tr('记录已保存'), '记录已保存');
  assert.equal(createI18n('en').tr('记录已保存'), '记录已保存');
  await Promise.all([loadLocaleCatalog('en'), loadLocaleCatalog('en')]);
  assert.equal(hasEnglishCatalog(), true);
  assert.equal(createI18n('en').tr('记录已保存'), 'Entry saved');
  assert.equal(createI18n('en').message('Event not found'), 'Event not found');
});

void test('review filters retain stable IDs and match original report values in either language', () => {
  for (const locale of ['en', 'zh-CN']) {
    const i18n = createI18n(locale);
    const missing = { status: '未记录投入', plannedMs: 60000, actualMs: 0 };
    assert.ok(i18n.tr('未记录投入'));
    assert.equal(matchesReviewFilter(missing, 'unlogged'), true);
    assert.equal(matchesReviewFilter(missing, 'completed'), false);
    assert.equal(
      matchesReviewFilter({ ...missing, status: '已完成' }, 'completed'),
      true,
    );
    assert.equal(
      matchesReviewFilter({ ...missing, status: '已跳过' }, 'skipped'),
      true,
    );
    assert.equal(
      matchesReviewFilter({ ...missing, actualMs: 120000 }, 'over'),
      true,
    );
    assert.equal(
      reviewAwaitingExecution({ ...missing, status: '尚未开始' }),
      true,
    );
    assert.equal(
      reviewAwaitingExecution({ ...missing, status: '进行时段' }),
      true,
    );
    assert.equal(reviewAwaitingExecution(missing), false);
  }
});

void test(
  'catalogs cover UI strings with matching interpolation parameters',
  checkCatalogs,
);
void test('i18n key hygiene rejects old brand keys, new mismatched keys and stale overrides', () => {
  assert.doesNotThrow(() =>
    assertKeyHygiene({ 旧文案: '新文案', 一致: '一致' }, ['旧文案']),
  );
  assert.throws(
    () => assertKeyHygiene({ '打开 TimeFlow': '打开 LifeLog' }, []),
    /old brand name/,
  );
  assert.throws(
    () => assertKeyHygiene({ 新键: '不同文案' }, []),
    /must match their zh-CN text/,
  );
  assert.throws(
    () => assertKeyHygiene({ 已迁移: '已迁移' }, ['已迁移']),
    /Remove migrated or deleted key/,
  );
});
void test('locale resolution follows device order, accepts POSIX locales and preserves manual choice', () => {
  assert.equal(resolveLocale('auto', ['fr-FR', 'en-GB', 'zh-CN']), 'en');
  assert.equal(resolveLocale('auto', ['zh-Hans-CN', 'en-US']), 'zh-CN');
  assert.equal(resolveLocale('auto', ['en_US.UTF-8']), 'en');
  assert.equal(resolveLocale('auto', ['zh_CN.UTF-8']), 'zh-CN');
  assert.equal(resolveLocale('auto', ['de-DE']), 'zh-CN');
  assert.equal(resolveLocale('zh-CN', ['en-US']), 'zh-CN');
  assert.equal(resolveLocale('en', ['zh-CN']), 'en');
  assert.equal(languagePreference('invalid'), 'auto');
});
void test('independent i18n instances interpolate and pluralize without global locale state', () => {
  const en = createI18n('en'),
    zh = createI18n('zh-CN');
  assert.equal(en.tr('提醒数量', { count: 1 }), '1 reminder needs attention');
  assert.equal(en.tr('提醒数量', { count: 2 }), '2 reminders need attention');
  assert.equal(en.tr('记录数量', { count: 0 }), '0 entries');
  assert.equal(zh.tr('提醒数量', { count: 1 }), '1 条提醒待处理');
  assert.equal(
    en.tr('查看 {{value0}}', { value0: '<script>&我' }),
    'View <script>&我',
  );
  assert.equal(zh.tr('记录已保存'), '记录已保存');
  assert.equal(en.tr('记录已保存'), 'Entry saved');
  assert.equal(nativeLabels(en).quit, 'Quit LifeLog');
  assert.equal(nativeLabels(zh).quit, '退出 LifeLog');
  assert.equal(
    en.message('系统通知权限未开启，请在系统设置中允许 LifeLog 通知'),
    'System notifications are disabled. Allow LifeLog notifications in system settings.',
  );
  assert.equal(
    en.message('系统通知权限未开启，请在系统设置中允许 LifeLog 通知'),
    'System notifications are disabled. Allow LifeLog notifications in system settings.',
  );
});
void test('application errors translate both ways while unknown errors retain diagnostic text', () => {
  const en = createI18n('en'),
    zh = createI18n('zh-CN');
  assert.equal(en.message(new Error('日程不存在')), 'Event not found');
  assert.equal(en.message({ message: '日程不存在' }), 'Event not found');
  assert.equal(en.message('1 个日程待处理'), '1 reminder needs attention');
  assert.equal(zh.message('Event not found'), '日程不存在');
  assert.equal(en.message('查看 a.b (c) [x]'), 'View a.b (c) [x]');
  assert.equal(en.message('EIO: /tmp/my-file'), 'EIO: /tmp/my-file');
});
void test('localized dates and durations retain time-zone instants, 24-hour time and raw data', () => {
  const w = createWorkspace();
  const before = JSON.stringify(toFiles(w));
  // A real category name that equals a UI key must not be translated.
  w.categories[0].name = '今天';
  const userData = JSON.stringify(toFiles(w));
  const en = createI18n('en'),
    zh = createI18n('zh-CN');
  assert.equal(en.categoryPath(w, w.categories[0].id), '今天');
  assert.equal(en.categoryPath(w, null), 'Uncategorized');
  assert.equal(en.duration(90 * 60000), '1 hr 30 min');
  assert.equal(zh.duration(90 * 60000), '1 小时 30 分钟');
  assert.equal(en.number(1234.5), '1,234.5');
  const format = { hour: '2-digit', minute: '2-digit' };
  assert.equal(
    en.dateTime('2026-09-16T00:00:00Z', 'Asia/Shanghai', format),
    '08:00',
  );
  assert.equal(
    en.dateTime('2026-09-16T00:00:00Z', 'Europe/London', format),
    '01:00',
  );
  assert.equal(en.dateTime('2026-09-16T00:00:00Z', 'UTC', format), '00:00');
  assert.equal(JSON.stringify(toFiles(w)), userData);
  assert.notEqual(before, userData);
});
void test('formatter reuse preserves changed options, DST, locale and invalid-option errors', () => {
  const en = createI18n('en'),
    zh = createI18n('zh-CN');
  const options = { maximumFractionDigits: 1 };
  assert.equal(en.number(1.234, options), '1.2');
  options.maximumFractionDigits = 2;
  assert.equal(en.number(1.234, options), '1.23');
  assert.throws(() => en.number(1, { maximumFractionDigits: -1 }), RangeError);
  const inherited = Object.create({ maximumFractionDigits: 0 });
  assert.equal(en.number(1.6, inherited), '2');
  const coercion = { toString: () => 'percent' };
  assert.equal(en.number(0.5, { style: coercion }), '50%');
  for (const i18n of [en, zh]) {
    for (const zone of ['UTC', 'America/New_York', 'Asia/Shanghai']) {
      for (const time of ['2026-11-01T05:30:00Z', '2026-11-01T06:30:00Z']) {
        const format = {
          hour: '2-digit',
          minute: '2-digit',
          timeZoneName: 'short',
        };
        assert.equal(
          i18n.dateTime(time, zone, format),
          new Intl.DateTimeFormat(i18n.locale, {
            timeZone: zone,
            hourCycle: 'h23',
            ...format,
          }).format(new Date(time)),
        );
      }
    }
  }
  let calls = 0;
  const cache = formatterCache((options) => ({ options, created: ++calls }));
  assert.equal(cache({ a: 'x', b: 1 }), cache({ b: 1, a: 'x' }));
  for (let i = 0; i < 40; i++) cache({ value: i });
  assert.equal(
    cache({ a: 'x', b: 1 }).created,
    42,
    'old options are evicted instead of retaining every visited zone/format',
  );
});

void test('durations display whole minutes across languages; seconds stay timer-only', () => {
  const en = createI18n('en'),
    zh = createI18n('zh-CN');
  for (const [ms, chinese, english] of [
    [-1000, '0 分钟', '0 min'],
    [0, '0 分钟', '0 min'],
    [999, '不足 1 分钟', '<1 min'],
    [1000, '不足 1 分钟', '<1 min'],
    [8900, '不足 1 分钟', '<1 min'],
    [59999, '1 分钟', '1 min'],
    [60000, '1 分钟', '1 min'],
    [119999, '2 分钟', '2 min'],
    [3599999, '1 小时', '1 hr'],
    [3600000, '1 小时', '1 hr'],
  ]) {
    assert.equal(duration(ms), chinese);
    assert.equal(zh.duration(ms), chinese);
    assert.equal(en.duration(ms), english);
  }
  for (const i18n of [en, zh]) {
    assert.equal(i18n.duration(8900, true), '00:00:08');
    assert.equal(i18n.duration(59999, true), '00:00:59');
    assert.equal(i18n.duration(60000, true), '00:01:00');
  }
});
void test('CLI language flag overrides environment and leaves machine output and files unchanged', async () => {
  const root = await mkdtemp(join(tmpdir(), 'timeflow-i18n-'));
  const run = (args, env = {}) =>
    spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        resolve('cli/timeflow.mjs'),
        '--path',
        root,
        ...args,
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          TIMEFLOW_LANG: 'auto',
          LC_ALL: 'en_US.UTF-8',
          ...env,
        },
      },
    );
  try {
    assert.match(run(['help']).stdout, /Create a local workspace/);
    assert.match(
      run(['help'], { TIMEFLOW_LANG: 'zh-CN' }).stdout,
      /创建本地数据工作区/,
    );
    assert.match(
      run(['help', '--lang', 'en'], { TIMEFLOW_LANG: 'zh-CN' }).stdout,
      /Create a local workspace/,
    );
    assert.equal(run(['init', '--lang', 'xx']).status, 2);
    assert.match(
      run(['status', '--lang', 'en']).stderr,
      /Workspace not initialized/,
    );
    assert.equal(run(['init']).status, 0);
    const created = run([
      'add',
      '--from',
      '2026-01-01T09:00:00Z',
      '--to',
      '2026-01-01T10:00:00Z',
      '--text',
      '今天',
      '--json',
    ]);
    assert.equal(created.status, 0, created.stderr);
    const entry = JSON.parse(created.stdout);
    const path = join(
      root,
      'entries',
      entry.startedAt.slice(0, 4),
      entry.startedAt.slice(5, 7),
      entry.startedAt.slice(8, 10) + '.json',
    );
    const before = await readFile(path, 'utf8');
    assert.equal(
      run(['list', '--lang', 'en', '--json']).stdout,
      run(['list', '--lang', 'zh-CN', '--json']).stdout,
    );
    assert.equal(
      run(['report', '--date', '2026-01-01', '--lang', 'en']).stdout,
      run(['report', '--date', '2026-01-01', '--lang', 'zh-CN']).stdout,
    );
    assert.equal(await readFile(path, 'utf8'), before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

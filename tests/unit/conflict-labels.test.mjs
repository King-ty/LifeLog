import test from 'node:test';
import assert from 'node:assert/strict';
import { createI18n, provideEnglishCatalog } from '../../lib/i18n/index.ts';
import { en as englishCatalog } from '../../locales/en.ts';
import {
  conflictFieldLabels,
  conflictScalarLabel,
} from '../../lib/conflict-labels.ts';

provideEnglishCatalog(englishCatalog);

void test('conflict previews translate structural habit fields in either language', () => {
  const zh = createI18n('zh-CN').tr,
    en = createI18n('en').tr;
  assert.equal(conflictScalarLabel('kind', 'quantity', zh), '累计数量');
  assert.equal(conflictScalarLabel('period', 'week', zh), '每周');
  assert.equal(conflictScalarLabel('weekdays', 1, zh), '周一');
  assert.equal(conflictScalarLabel('timeOfDay', 'any', zh), '不限时段');
  assert.equal(conflictScalarLabel('status', 'skipped', zh), '跳过');
  assert.equal(conflictScalarLabel('icon', 'book', zh), '书本');
  assert.equal(conflictFieldLabels(zh).effectiveFrom, '生效日期');
  assert.equal(conflictFieldLabels(en).effectiveFrom, 'Effective date');
  assert.equal(conflictScalarLabel('period', 'week', en), en('每周'));
});

void test('conflict previews preserve user content and unfamiliar values even when they match enum words', () => {
  for (const locale of ['zh-CN', 'en']) {
    const { tr } = createI18n(locale);
    for (const field of [
      'name',
      'title',
      'text',
      'notes',
      'note',
      'description',
    ])
      for (const word of [
        'manual',
        'timer',
        'fixed',
        'daily',
        'quantity',
        'day',
        'any',
        'target',
      ])
        assert.equal(conflictScalarLabel(field, word, tr), word);
    assert.equal(conflictScalarLabel('unit', '杯', tr), '杯');
    assert.equal(conflictScalarLabel('kind', 'future-kind', tr), 'future-kind');
    assert.equal(conflictScalarLabel('amount', 8, tr), '8');
  }
});

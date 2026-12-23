import test from 'node:test';
import assert from 'node:assert/strict';
import { updateAndroidLabels } from '../../scripts/android-project.mjs';

const oldLabels = `<?xml version="1.0" encoding="utf-8"?>
<resources>
  <string name="app_name">"TimeFlow"</string>
  <string name="main_activity_title">"TimeFlow"</string>
  <string name="package_name">app.timeflow.mobile</string>
  <string name="custom_text">TimeFlow must stay in this unrelated value</string>
</resources>`;

void test('Refreshing existing Android labels preserves unrelated resources and is idempotent', () => {
  const result = updateAndroidLabels(oldLabels, 'LifeLog');
  assert.match(result, /name="app_name">"LifeLog"/);
  assert.match(result, /name="main_activity_title">"LifeLog"/);
  assert.ok(result.includes('app.timeflow.mobile'));
  assert.ok(result.includes('TimeFlow must stay in this unrelated value'));
  assert.equal(updateAndroidLabels(result, 'LifeLog'), result);
});

void test('Unexpected Android templates or invalid display names fail before a partial result is written', () => {
  for (const name of ['app_name', 'main_activity_title']) {
    assert.throws(
      () => updateAndroidLabels(oldLabels.replace(name, 'changed'), 'LifeLog'),
      /Unrecognized Android label/,
    );
  }
  assert.throws(
    () =>
      updateAndroidLabels(
        oldLabels + '<string name="app_name">Duplicate</string>',
        'LifeLog',
      ),
    /Unrecognized Android label/,
  );
  for (const value of ['', 'LifeLog</string>', 'LifeLog\nOther', null])
    assert.throws(
      () => updateAndroidLabels(oldLabels, value),
      /Invalid Android display name/,
    );
});

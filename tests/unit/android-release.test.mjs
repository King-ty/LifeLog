import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAndroidRelease } from '../../scripts/android-release-validation.mjs';

const candidate = {
  version: '0.2.0-preview.69',
  android: { versionCode: 2001 },
};
const certificate = {
  subject: 'CN=LifeLog',
  validTo: 'Oct 2 2056 00:00:00 GMT',
};
const badging =
  "package: name='app.timeflow.mobile' versionCode='2001' versionName='0.2.0-preview.69'\nnative-code: 'arm64-v8a'\n";
const now = Date.parse('2026-10-02');
void test('Public APK validation rejects development keys, debug builds and stale/wrong artifacts', () => {
  assert.doesNotThrow(() =>
    validateAndroidRelease(badging, certificate, candidate, now),
  );
  for (const text of [
    badging + 'application-debuggable\n',
    badging.replace('2001', '2000'),
    badging.replace('preview.69', 'preview.68'),
    badging.replace('app.timeflow.mobile', 'app.other.mobile'),
    badging.replace('arm64-v8a', 'x86_64'),
  ])
    assert.throws(() =>
      validateAndroidRelease(text, certificate, candidate, now),
    );
  assert.throws(
    () =>
      validateAndroidRelease(
        badging,
        { ...certificate, subject: 'CN=Android Debug,O=Android' },
        candidate,
        now,
      ),
    /debug certificate/,
  );
  assert.throws(
    () =>
      validateAndroidRelease(
        badging,
        { ...certificate, validTo: 'Nov 2 2026 00:00:00 GMT' },
        candidate,
        now,
      ),
    /expires/,
  );
});

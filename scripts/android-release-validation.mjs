export function validateAndroidRelease(
  badging,
  certificate,
  candidate,
  now = Date.now(),
) {
  const app = badging.match(
    /^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/m,
  );
  if (
    !app ||
    app[1] !== 'app.timeflow.mobile' ||
    app[3] !== candidate.version ||
    Number(app[2]) !== candidate.android.versionCode
  )
    throw new Error(
      'APK identity or version does not match the release candidate',
    );
  if (/^application-debuggable\b/m.test(badging))
    throw new Error('A debuggable APK cannot be published');
  if (/Android Debug/i.test(certificate.subject))
    throw new Error(
      'The Android debug certificate cannot sign a public release',
    );
  if (
    !Number.isFinite(Date.parse(certificate.validTo)) ||
    Date.parse(certificate.validTo) <= now + 365 * 86400000
  )
    throw new Error('The release certificate expires in less than a year');
  if (!/native-code:.*'arm64-v8a'/.test(badging))
    throw new Error('The release APK does not contain arm64 code');
}

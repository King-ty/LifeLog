// Synthetic preparation/formatting only: no network, credentials or user files.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mixedWorkspace } from './fixtures/mixed-workspace.mjs';
import { createI18n, provideEnglishCatalog } from '../lib/i18n/index.ts';
import { en } from '../locales/en.ts';
import { clone } from '../lib/core.ts';
import * as upload from '../lib/github-upload.ts';
import * as gitee from '../lib/gitee.ts';

function measure(work, samples = 5) {
  work();
  const times = [];
  let value;
  for (let i = 0; i < samples; i++) {
    const start = performance.now();
    value = work();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { p50Ms: +times[Math.floor(samples / 2)].toFixed(2), value };
}
provideEnglishCatalog(en);
const i18n = createI18n('en');
const dates = Array.from({ length: 1000 }, (_, i) =>
  Date.UTC(2026, 9, 1, 0, i),
);
const options = {
  hour: '2-digit',
  minute: '2-digit',
  month: 'short',
  day: 'numeric',
};
const native = measure(() =>
  dates.map((value, i) => [
    new Intl.DateTimeFormat('en', {
      timeZone: 'Asia/Shanghai',
      hourCycle: 'h23',
      ...options,
    }).format(value),
    new Intl.NumberFormat('en', { maximumFractionDigits: 1 }).format(i / 7),
  ]),
);
const localized = measure(() =>
  dates.map((value, i) => [
    i18n.dateTime(value, 'Asia/Shanghai', options),
    i18n.number(i / 7, { maximumFractionDigits: 1 }),
  ]),
);
assert.deepEqual(localized.value, native.value);
console.log(
  JSON.stringify({
    formatting: {
      rows: dates.length,
      uncachedMs: native.p50Ms,
      applicationMs: localized.p50Ms,
      equal: true,
    },
  }),
);
for (const count of [10000, 50000]) {
  const before = mixedWorkspace(count),
    after = clone(before);
  after.entries[0].description += ' synthetic edit';
  const result = measure(() => {
    const plan = upload.fileChangePlan(before, after);
    gitee.prepareGiteeUpload(
      { provider: 'gitee', owner: 'qa', repo: 'qa', branch: 'qa' },
      'synthetic',
      plan,
    );
    return plan.changes;
  }, 3);
  console.log(
    JSON.stringify({
      giteePreparation: {
        entries: count,
        p50Ms: result.p50Ms,
        changedFiles: result.value.length,
        hash: createHash('sha256')
          .update(JSON.stringify(result.value))
          .digest('hex'),
      },
    }),
  );
}

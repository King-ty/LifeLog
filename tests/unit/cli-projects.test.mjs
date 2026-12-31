import { exportDoc } from '../fixtures/cli-export.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
void test('CLI long-term tasks, inherited recording, weekly default/override, portable export and search', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'timeflow-projects-'));
  const run = (args) =>
    spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        resolve('cli/lifelog.mjs'),
        '--path',
        dir,
        '--timezone',
        'UTC',
        ...args,
        '--json',
      ],
      { encoding: 'utf8' },
    );
  const ok = (args) => {
    const r = run(args);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  try {
    ok(['init']);
    const a = ok([
      'project',
      'add',
      'Thesis',
      '--budget',
      '2400',
      '--weekly-budget',
      '480',
    ]);
    assert.equal(ok(['project', 'report', a.id, '--week']).isWeek, true);
    assert.equal(
      ok(['project', 'report', a.id, '--week']).rows[0].weeklyBudgetMinutes,
      480,
    );
    const month = ok(['project', 'report', a.id, '--month']);
    const next = new Date(month.to + 'T12:00Z');
    next.setUTCDate(next.getUTCDate() + 1);
    assert.equal(next.getUTCDate(), 1);
    const b = ok(['project', 'add', 'Course']);
    const t = ok(['task', 'add', 'Outline', '--project', a.id]);
    const e = ok([
      'add',
      '--task',
      t.id,
      '--from',
      '2025-09-15T09:00',
      '--to',
      '2025-09-15T10:00',
    ]);
    assert.equal(e.projectId, a.id);
    ok(['task', 'edit', t.id, '--project', b.id]);
    assert.equal(ok(['list']).find((x) => x.id === e.id).projectId, a.id);
    const report = () =>
      ok([
        'project',
        'report',
        a.id,
        '--from',
        '2025-09-15',
        '--to',
        '2025-09-21',
      ]);
    assert.equal(report().rows[0].weeklyBudgetMinutes, 480);
    assert.equal(report().total.actualMs, 3600000);
    ok(['project', 'budget', a.id, '--week', '2025-09-18', '--minutes', '0']);
    assert.equal(report().rows[0].weeklyBudgetMinutes, 0);
    ok([
      'project',
      'budget',
      a.id,
      '--week',
      '2025-09-18',
      '--minutes',
      'none',
    ]);
    assert.equal(report().rows[0].weeklyBudgetMinutes, 480);
    const plan = ok([
      'plan',
      'add',
      'Write thesis',
      '--date',
      '2025-09-18',
      '--project',
      a.id,
    ]);
    assert.equal(plan.projectId, a.id);
    const running = ok(['start', '--project', a.id]);
    assert.equal(ok(['stop', '--id', running.id, '--keep']).projectId, a.id);
    const found = ok(['search', 'thesis', '--type', 'project']);
    assert.equal(found.items[0].id, a.id);
    const data = await exportDoc((a) => Promise.resolve(ok(a)));
    assert.equal((data.workspace || data).projects.length, 2);
    ok(['project', 'archive', a.id]);
    assert.ok(ok(['project', 'show', a.id]).archivedAt);
    ok(['project', 'delete', a.id]);
    assert.equal(ok(['project', 'list', '--deleted']).length, 1);
    ok(['project', 'restore', a.id]);
    const file = JSON.parse(
      await readFile(join(dir, 'projects', a.id + '.json'), 'utf8'),
    );
    assert.equal(file.defaultWeeklyBudgetMinutes, 480);
    assert.equal(
      run(['project', 'edit', a.id, '--weekly-budget', '-1']).status,
      2,
    );
    assert.equal(ok(['project', 'show', a.id]).defaultWeeklyBudgetMinutes, 480);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { exchange } from '../../scripts/test-core.mjs';
import { checkedAgenda, taskInView, recurs } from '../../lib/agenda-policy.ts';
import { shiftDate } from '../../lib/core.ts';

void test('task views distinguish every missing, earlier, equal and later date combination', () => {
  const dates = [null, '2026-03-01', '2026-03-02', '2026-03-03'];
  for (const deleted of [false, true])
    for (const done of [false, true])
      for (const a of dates)
        for (const b of dates) {
          const visible = (view) =>
            taskInView(view, deleted, done, a, b, dates[2]);
          assert.equal(visible('deleted'), deleted);
          assert.equal(visible('completed'), !deleted && done);
          const active = !deleted && !done;
          assert.equal(visible('all'), active);
          assert.equal(
            visible('today'),
            active && [a, b].some((d) => d !== null && d <= dates[2]),
          );
          assert.equal(
            visible('upcoming'),
            active && [a, b].some((d) => d !== null && d > dates[2]),
          );
          assert.equal(visible('inbox'), active && a === null);
        }
});

void test('compiled recurrence agrees with the paged Rust calendar for all weekdays and lengths of month', () => {
  const number = (s) => Number(s.replaceAll('-', ''));
  for (const frequency of ['daily', 'weekdays', 'weekly', 'monthly'])
    for (let i = 0; i < 7; i++) {
      const anchor = shiftDate('2023-01-25', i),
        to = shiftDate(anchor, 740);
      const days = JSON.parse(
        exchange(
          JSON.stringify({
            op: 'recurrence',
            frequency,
            anchor: number(anchor),
            from: number(anchor),
            to: number(to),
          }),
        ),
      );
      const observed = [];
      for (let date = anchor; date <= to; date = shiftDate(date, 1)) {
        if (recurs(frequency, anchor, date)) observed.push(number(date));
      }
      assert.deepEqual(observed, days);
    }
});

void test('incomplete and mistyped schedules are rejected before installation', () => {
  const read = () => JSON.parse(exchange('{"op":"agendaPolicy"}'));
  const input = read();
  input.tasks.completed.pop();
  assert.throws(() => checkedAgenda(input), { code: 'core.command' });
  const other = read();
  other.recurrence.weekdays[0] = 0;
  assert.throws(() => checkedAgenda(other), { code: 'core.command' });
  const checked = checkedAgenda(read());
  assert.throws(() => {
    checked.tasks.inbox[0] = false;
  }, TypeError);
});

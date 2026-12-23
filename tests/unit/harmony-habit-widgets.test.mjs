// Execute the shipped ArkTS mailbox against local filesystem/FormKit adapters.
// OS card layout and routing remain separate native/device checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import ts from 'typescript';

const source = ['FileLock', 'HabitCards', 'QuickCards']
  .map((name) =>
    fs
      .readFileSync(
        new URL(
          `../../harmonyos/entry/src/main/ets/host/${name}.ets`,
          import.meta.url,
        ),
        'utf8',
      )
      .replace(/^import .*;\n/gm, '')
      .replaceAll('export ', ''),
  )
  .join('\n');
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
  },
}).outputText;
async function fixture(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifelog-habit-card-'));
  const clock = { now: Date.parse('2026-09-30T03:00:00Z') },
    failure = { write: false };
  const updates = [];
  const Cards = vm.runInNewContext(compiled + '\nQuickCards;', {
    JSON,
    Error,
    Intl,
    Date: class extends Date {
      constructor(...args) {
        super(...(args.length ? args : [clock.now]));
      }
      static now() {
        return clock.now;
      }
    },
    fs: {
      OpenMode: {
        CREATE: fs.constants.O_CREAT,
        READ_WRITE: fs.constants.O_RDWR,
        TRUNC: fs.constants.O_TRUNC,
      },
      accessSync: fs.existsSync,
      mkdirSync: (p) => fs.mkdirSync(p, { recursive: true }),
      readTextSync: (p) => fs.readFileSync(p, 'utf8'),
      openSync: (p, f) => ({
        fd: fs.openSync(p, f),
        tryLock() {},
        unlock() {},
      }),
      closeSync: (f) => fs.closeSync(f.fd),
      writeSync: (fd, data, { offset }) => {
        if (failure.write) throw Error('disk full');
        const bytes = Buffer.from(data);
        return fs.writeSync(fd, bytes, 0, Math.min(7, bytes.length), offset);
      },
      fsyncSync: fs.fsyncSync,
      renameSync: fs.renameSync,
      unlinkSync: fs.unlinkSync,
      listFileSync: fs.readdirSync,
    },
    util: {
      generateRandomUUID: () => crypto.randomUUID(),
      TextEncoder: class {
        encodeInto(s) {
          return new TextEncoder().encode(s);
        }
      },
    },
    i18n: {
      getTimeZone: () => ({ getID: () => 'Asia/Shanghai' }),
      getCalendar: () => {
        let zone = 'UTC',
          at = clock.now;
        return {
          setTimeZone(value) {
            zone = value;
          },
          setTime(date) {
            at = date;
          },
          get(field) {
            const values = Object.fromEntries(
              new Intl.DateTimeFormat('en', {
                timeZone: zone,
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
              })
                .formatToParts(at)
                .map((p) => [p.type, p.value]),
            );
            return field === 'month'
              ? Number(values.month) - 1
              : Number(values[field === 'date' ? 'day' : field]);
          },
        };
      },
    },
    intl: Intl,
    formProvider: {
      updateForm: async (id, data) => updates.push({ id, data }),
    },
    formBindingData: { createFormBindingData: (data) => data },
  });
  try {
    await run({
      cards: new Cards(dir),
      reopen: () => new Cards(dir),
      clock,
      failure,
      updates,
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
function view(value = 250) {
  return {
    workspaceId: 'synthetic',
    entryId: null,
    startedAt: null,
    title: 'QA',
    subtitle: '',
    color: '#5B5FEF',
    labels: {
      start: 'Start',
      stop: 'Stop',
      note: 'Note',
      quick: 'Quick',
      hint: '',
    },
    habits: {
      date: '2026-09-30',
      timeZone: 'Asia/Shanghai',
      labels: { title: 'Today', all: 'Habits', undo: 'Undo' },
      rows: ['water', 'read', 'walk', 'study'].map((id) => ({
        id,
        name: id,
        kind: 'quantity',
        color: '#22A699',
        updatedAt: '2026-09-30T00:00:00Z',
        value,
        target: 2000,
        progress: `${value} / 2000 ml`,
        unit: 'ml',
        action: 'habit-increment',
        actionLabel: '+250 ml',
        entryId: null,
        blocked: false,
        undoId: null,
        undoAt: null,
      })),
    },
  };
}

void test('Harmony habit cards persist configuration and bound each form snapshot', async () =>
  fixture(async ({ cards, reopen, updates }) => {
    cards.register('123', 'habits');
    cards.register('124', 'habit');
    await cards.publish(view());
    assert.equal(cards.data('123').habitCard.rows.length, 3);
    assert.equal(cards.data('124').habitCard.rows.length, 1);
    await cards.configure('123', ['study', 'water', 'read'], 'synthetic');
    await cards.configure('124', ['walk'], 'synthetic');
    cards = reopen();
    cards.register('123', 'habits');
    assert.deepEqual(Array.from(cards.selected('123')), [
      'study',
      'water',
      'read',
    ]);
    assert.deepEqual(Array.from(cards.selected('124')), ['walk']);
    assert.equal(updates.at(-1).id, '124');
    assert.equal(updates.at(-1).data.habitCard.rows[0].row.id, 'walk');
    await assert.rejects(cards.configure('../invalid', ['water'], 'synthetic'));
    await assert.rejects(cards.configure('124', ['water'], 'old-workspace'));
    await cards.publish({ ...view(), workspaceId: 'changed' });
    assert.equal(cards.data('124').habitCard.rows.length, 0);
  }));
void test('Harmony habit requests reject forged and stale actions, replay once, preserve queue on publication', async () =>
  fixture(async ({ cards, reopen, clock }) => {
    cards.register('123', 'habits');
    await cards.publish(view());
    const token = cards.data('123').habitCard.rows[0].token;
    assert.equal(cards.accept('habit:forged'), false);
    assert.equal(cards.accept('habit:' + token), true);
    assert.equal(cards.accept('habit:' + token), true);
    cards = reopen();
    const request = cards.peek();
    assert.equal(request.kind, 'habit-increment');
    assert.equal(request.id, token);
    assert.equal(request.timeZone, 'Asia/Shanghai');
    await cards.publish(view());
    assert.equal(cards.data('123').habitCard.rows[0].token, token);
    await cards.publish(view(500));
    assert.notEqual(cards.data('123').habitCard.rows[0].token, token);
    assert.equal(cards.peek().id, token);
    assert.equal(cards.accept('habit:' + token), false);
    cards.acknowledge(token);
    assert.equal(cards.peek(), null);
    clock.now += 86400000;
    assert.equal(
      cards.accept('habit:' + cards.data('123').habitCard.rows[0].token),
      false,
    );
  }));
void test('Harmony writes remain atomic and blocked habits remove the action token', async () =>
  fixture(async ({ cards, reopen, failure }) => {
    cards.register('123', 'habits');
    const v = view();
    await cards.publish(v);
    const token = cards.data('123').habitCard.rows[0].token;
    failure.write = true;
    assert.throws(() => cards.accept('habit:' + token));
    failure.write = false;
    assert.equal(reopen().peek(), null);
    v.habits.rows[0].blocked = true;
    v.habits.rows[0].undoId = 'receipt';
    await cards.publish(v);
    const row = cards.data('123').habitCard.rows[0];
    assert.equal(row.token, '');
    assert.ok(row.undoToken);
    assert.equal(cards.accept('habit:' + token), false);
    assert.equal(cards.accept('habit:' + row.undoToken), true);
    assert.equal(cards.peek().kind, 'habit-undo');
    assert.equal(cards.peek().undoId, 'receipt');
  }));

void test('Harmony foreground publication cannot roll a committed background card back', async () =>
  fixture(async ({ cards, reopen }) => {
    cards.register('123', 'habits');
    await cards.publish({ ...view(500), revision: 8 });
    const token = cards.data('123').habitCard.rows[0].token;
    await reopen().publish({ ...view(250), revision: 7 });
    assert.equal(cards.data('123').habitCard.rows[0].row.value, 500);
    assert.equal(cards.data('123').habitCard.rows[0].token, token);
    cards.accept('habits');
    cards.accept('habit:' + token);
    assert.equal(cards.peek().kind, 'habits');
    assert.equal(cards.mutation().id, token);
    reopen().acknowledge(token);
    assert.equal(cards.mutation(), null);
    assert.equal(cards.peek().kind, 'habits');
    cards.setError('Open LifeLog to review');
    assert.equal(reopen().data('123').error, 'Open LifeLog to review');
  }));

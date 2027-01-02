import assert from 'node:assert/strict';
import test from 'node:test';
import { connect } from '../../lib/application.ts';

const valid = JSON.stringify({ protocol: 1, target: 'native' });
const closed = { code: 'core.command' };

void test('application startup rejects a wrong runtime, empty response or incompatible contract', async () => {
  for (const reply of [
    null,
    '',
    '{',
    'false',
    '[]',
    '{"protocol":0,"target":"native"}',
    '{"protocol":1,"target":"wasm"}',
  ]) {
    await assert.rejects(
      connect(() => reply, 'native'),
      closed,
    );
  }
});

void test('native requests are scoped, checked and never replayed on a host failure', async () => {
  const sent = [];
  const transport = async (message) => {
    sent.push(JSON.parse(message));
    if (sent.length === 1) return valid;
    if (sent.length === 2) return 'false';
    if (sent.length === 3) return '"false"';
    throw new Error('private host detail');
  };
  const invoke = await connect(transport, 'native');
  const input = { paths: 3, bytes: 481 };
  assert.equal(await invoke('publication', input), false);
  assert.deepEqual(sent, [{ op: 'identify' }, { op: 'publication', ...input }]);
  await assert.rejects(invoke('publication', input), closed);
  await assert.rejects(
    invoke('publication', input),
    (error) =>
      error.code === closed.code &&
      !error.message.includes('private host detail'),
  );
  assert.equal(sent.length, 4);
});

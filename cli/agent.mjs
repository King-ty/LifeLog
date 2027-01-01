import {
  dateKey,
  effectiveZone,
  localInput,
  uid,
  validZone,
} from '../lib/core.ts';
import { prepare, simulate } from './agent-changes.mjs';
import { queryResult, queryScope, timers } from './agent-read.mjs';
import {
  RequestError,
  digest,
  fail,
  failure,
  fields,
  instant,
  readRequest,
  text,
  workspaceKey,
} from './agent-protocol.mjs';

import { windowSize, commands, capabilities } from './agent-spec.mjs';
const success = (data) => ({ ok: true, protocol: 1, ...data });

// Display only. A repeated wall time can have two different offsets.
// The reviewed commit and the stored timestamps stay in UTC.
function localTimes({ timeZone, items }, results) {
  if (!results[0].startedAt && items[0].op !== 'plan.add') return;
  const offset = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'longOffset',
  });
  function local(value) {
    const d = new Date(value);
    const label = offset
      .formatToParts(d)
      .find((p) => p.type === 'timeZoneName');
    const fraction = d.getUTCMilliseconds()
      ? d.toISOString().slice(-5, -1)
      : '';
    return (
      localInput(d, timeZone, true) +
      fraction +
      (label.value.slice(3) || '+00:00')
    );
  }
  return results.map(({ startedAt, endedAt }, i) => {
    const from = startedAt ?? items[i].from;
    const to = endedAt ?? items[i].to;
    return {
      from: local(from),
      to: to ? local(to) : null,
      ...(to && { durationMs: Date.parse(to) - Date.parse(from) }),
    };
  });
}

// The counter travels with the local receipts in the existing transaction.
// After eviction, an old proposal must fail closed, even if the target moved.
function previous(meta, requestId) {
  const ledger = meta.agentReceipts ?? { sequence: 0, rows: [] };
  if (!/^(0|[1-9]\d*)\.[a-f0-9-]{36}$/.test(text(requestId))) fail();
  const row = ledger.rows.find((r) => r.requestId === requestId);
  if (row) return row;
  const number = Number(requestId.split('.')[0]);
  if (
    !Number.isSafeInteger(number) ||
    number > ledger.sequence ||
    ledger.sequence - number >= windowSize
  )
    fail('expired');
  return null;
}
function replay(receipt) {
  return success({
    applied: true,
    requestId: receipt.requestId,
    results: receipt.results,
    replayed: true,
  });
}
function validateCommit(input) {
  fields(input, ['confirmed', 'commit']);
  if (input.confirmed !== true) fail();
  const commit = input.commit;
  fields(commit, [
    'workspace',
    'requestId',
    'timeZone',
    'at',
    'items',
    'review',
  ]);
  text(commit.workspace);
  text(commit.requestId);
  text(commit.review);
  return commit;
}

export async function agentCommand({
  args,
  flags,
  locale,
  initialized,
  preferences,
  lock,
  store,
}) {
  const [command] = args;
  let committing = false;
  try {
    fields(flags, ['path', 'timezone', 'json', 'lang', 'help']);
    if (
      args.length > 1 ||
      (flags.path !== undefined && typeof flags.path !== 'string') ||
      (flags.lang !== undefined &&
        !['auto', 'zh-CN', 'en'].includes(flags.lang))
    )
      fail();
    if (command === 'help' || flags.help || !command)
      return success(capabilities(locale));
    if (!commands.includes(command)) fail();
    const input = command === 'context' ? {} : await readRequest();
    const commit = command === 'apply' ? validateCommit(input) : null;
    if (command === 'preview') fields(input, ['workspace', 'items']);
    if (command === 'receipt') fields(input, ['workspace', 'requestId']);
    if (command !== 'context') text((commit ?? input)?.workspace);
    if (!(await initialized())) fail('uninitialized');
    return await lock(async () => {
      const now = Date.now();
      const zone =
        flags.timezone ?? effectiveZone({ preferences: await preferences() });
      if (typeof zone !== 'string' || !validZone(zone)) fail('invalid_time');
      const at = new Date(now).toISOString();
      let request;
      if (command === 'query') request = queryScope(input, zone, now);
      if (command === 'preview') request = prepare(input.items, zone, now);
      if (commit) {
        if (typeof commit.timeZone !== 'string' || !validZone(commit.timeZone))
          fail('invalid_time');
        const time = instant(commit.at, commit.timeZone);
        request = prepare(commit.items, commit.timeZone, Date.parse(time));
      }
      const loaded = await store.read(
        request?.scope ?? {
          basic: true,
          running: command === 'context',
          readOnly: true,
        },
      );
      if (!loaded) fail('uninitialized');
      const { workspace: w, meta } = loaded;
      const workspace = workspaceKey(w, meta);
      if (command !== 'context' && (commit ?? input).workspace !== workspace)
        fail('wrong_workspace');
      if (command === 'receipt') {
        const receipt = previous(meta, input.requestId);
        if (!receipt) fail('unknown_result');
        return replay(receipt);
      }
      if (commit) {
        const receipt = previous(meta, commit.requestId);
        if (receipt) {
          if (receipt.hash !== digest(commit)) fail('stale');
          return replay(receipt);
        }
        if (zone !== commit.timeZone) fail('stale');
      }
      if (meta.historyRemaining) fail('incomplete');
      if (command === 'context')
        return success({
          workspace,
          now: at,
          timeZone: zone,
          today: dateKey(now, zone),
          running: timers(w, meta),
        });
      if (command === 'query')
        return success({
          timeZone: zone,
          ...queryResult(loaded, input, request.period, zone, now),
        });
      const ledger = meta.agentReceipts ?? { sequence: 0, rows: [] };
      const proposal = commit
        ? { ...commit }
        : {
            workspace,
            requestId: ledger.sequence + '.' + uid(),
            timeZone: zone,
            at,
            items: request.items,
          };
      delete proposal.review;
      let trial;
      try {
        trial = simulate(loaded, proposal);
      } catch (error) {
        if (
          commit &&
          error instanceof RequestError &&
          error.message !== 'conflict'
        )
          fail('stale');
        throw error;
      }
      const { review, overlaps, results } = trial;
      if (!commit)
        return success({
          applied: false,
          message:
            locale === 'en'
              ? 'Preview only. Nothing saved. Timers unchanged. Only apply can save an authorized change.'
              : '仅预览，未保存，计时器状态未变。只有通过 apply 提交获准的改动才会写入。',
          localTimes: localTimes(proposal, results),
          commit: { ...proposal, review },
          overlaps,
          ...(proposal.items[0].op === 'stop' && { targetId: results[0].id }),
        });
      if (review !== commit.review) fail('stale');
      const receipt = {
        requestId: commit.requestId,
        hash: digest(commit),
        results,
      };
      trial.meta.agentReceipts = {
        sequence: ledger.sequence + 1,
        rows: [...ledger.rows, receipt].slice(-windowSize),
      };
      committing = true;
      await store.save(loaded, trial.w, trial.meta);
      return success({
        applied: true,
        requestId: commit.requestId,
        results,
        replayed: false,
      });
    });
  } catch (error) {
    return failure(error, locale, committing);
  }
}

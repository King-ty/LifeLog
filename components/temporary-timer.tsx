'use client';
import { useEffect, useEffectEvent, useReducer, useRef, useState } from 'react';
import { Play, Square, Timer } from 'lucide-react';
import { localInput } from '@/lib/core';
import { resolveEntryInput } from '@/lib/entry-intervals';
import { clockAhead } from '@/lib/entry-time';
import { Input } from './ui/input';
import { getPlatform } from '@/lib/platform';
import {
  editTemporaryTimer,
  readTemporaryTimers,
  transferTemporaryTimers,
  type TemporaryAction,
  type TemporaryBatch,
} from '@/lib/temporary-timers';
import { LiveClock } from './live-duration';
import { useI18n } from './i18n-provider';
import { Button } from './ui/button';

type Problem = 'storage' | 'window' | 'transfer';

// A waiting screen can only edit the device-local batch. A ready screen
// consumes it once, without exposing a second timer control in normal use.
export function TemporaryTimer({
  workspaceId,
  onParallel,
}: {
  workspaceId?: string;
  onParallel?: (id: string) => void;
}) {
  const { tr } = useI18n();
  const [batch, setBatch] = useState<TemporaryBatch>();
  const [problem, setProblem] = useState<Problem>();
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useReducer((n: number) => n + 1, 0);
  const saving = useRef<Promise<void> | null>(null);
  const report = useEffectEvent((id: string) => onParallel?.(id));

  useEffect(() => {
    let open = true;
    let close: () => void;
    const closed = new Promise<void>((resolve) => {
      close = resolve;
    });
    const store = getPlatform().temporaryTimers;
    let adopting = false;
    void store
      .session(async (available) => {
        if (!open) return;
        if (!available) {
          if (!workspaceId) setProblem('window');
          return;
        }
        const pending = await readTemporaryTimers(!!workspaceId);
        if (!open) return;
        if (workspaceId && !pending.confirm) {
          if (!pending.timers.length) return;
          adopting = true;
          const result = await transferTemporaryTimers(workspaceId);
          const active = pending.timers.find((t) => !t.endedAt);
          if (open && result?.parallel && active) report(active.id);
          return;
        }
        if (pending.workspaceId) return;
        setBatch(pending);
        await closed;
        await saving.current;
      })
      .catch(() => {
        if (open && (adopting || !workspaceId))
          setProblem(adopting ? 'transfer' : 'storage');
      });
    return () => {
      open = false;
      close();
    };
  }, [workspaceId, attempt]);

  function reload() {
    setProblem(undefined);
    setBatch(undefined);
    retry();
  }
  function edit(action: TemporaryAction) {
    if (saving.current) return;
    setBusy(true);
    setProblem(undefined);
    saving.current = editTemporaryTimer(action)
      .then((next) => {
        if (workspaceId && !next.confirm) reload();
        else setBatch(next);
      })
      .catch(() => setProblem('storage'))
      .finally(() => {
        setBusy(false);
        saving.current = null;
      });
  }

  if (!batch && !problem) return null;
  const active = batch?.timers.find((row) => !row.endedAt);
  const confirm = batch?.confirm;
  const correcting =
    active && confirm && confirm.at < Date.parse(active.startedAt);
  const saved = batch?.timers.filter((row) => row.endedAt).length || 0;
  return (
    <section className="temporary-timer" aria-label={tr('临时计时')}>
      {problem ? (
        <>
          <p role="alert">
            {problem === 'window'
              ? tr('请在另一个窗口继续临时计时。')
              : problem === 'transfer'
                ? tr('临时计时仍在本机，暂未写入工作区。')
                : tr('无法读写本机临时计时，请检查可用存储空间。')}
          </p>
          <Button type="button" size="sm" variant="outline" onClick={reload}>
            {tr('重试')}
          </Button>
        </>
      ) : (
        <>
          <div className="temporary-summary">
            <span>
              <Timer size={16} />
              {tr('临时计时')}
            </span>
            {active && !correcting ? (
              <strong>
                <LiveClock start={active.startedAt} frozenAt={confirm?.at} />
              </strong>
            ) : null}
            {!confirm && (
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={() =>
                  edit(
                    active
                      ? { kind: 'stop', id: active.id }
                      : { kind: 'start' },
                  )
                }
              >
                {active ? <Square size={13} /> : <Play size={13} />}
                {active ? tr('结束临时计时') : tr('开始临时计时')}
              </Button>
            )}
          </div>
          {correcting ? (
            <CorrectTime
              active={active}
              stop={confirm}
              edit={edit}
              busy={busy}
              waiting={!workspaceId}
            />
          ) : active && confirm ? (
            <>
              <p>
                {tr(
                  '这段计时不足 1 分钟。请继续计时、保留实际时长或放弃记录。',
                )}
              </p>
              <div className="temporary-choices">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => edit({ kind: 'resume', id: active.id })}
                >
                  {tr('继续计时')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => edit({ kind: 'discard', id: active.id })}
                >
                  {tr('放弃记录')}
                </Button>
                {confirm.at > Date.parse(active.startedAt) && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    onClick={() => edit({ kind: 'keep', id: active.id })}
                  >
                    {tr('保留实际时长')}
                  </Button>
                )}
              </div>
            </>
          ) : (
            <output>
              {saved
                ? tr('已暂存 {{count}} 条，工作区就绪后自动保存。', {
                    count: saved,
                  })
                : tr('先记在本机，工作区就绪后自动保存。')}
            </output>
          )}
        </>
      )}
    </section>
  );
}

function CorrectTime({
  active,
  stop,
  edit,
  busy,
  waiting,
}: {
  active: TemporaryBatch['timers'][number];
  stop: NonNullable<TemporaryBatch['confirm']>;
  edit: (action: TemporaryAction) => void;
  busy: boolean;
  waiting: boolean;
}) {
  const { tr, message, duration } = useI18n();
  const [now, setNow] = useState(Date.now);
  const [from, setFrom] = useState(() =>
    localInput(active.startedAt, active.startTimeZone, true),
  );
  const [to, setTo] = useState(() => localInput(stop.at, stop.zone, true));
  const id = active.id;
  function evaluate() {
    try {
      const startedAt = resolveEntryInput(
        from,
        active.startTimeZone,
        active.startedAt,
      );
      const endedAt = resolveEntryInput(to, stop.zone, stop.at);
      const elapsed = Date.parse(endedAt) - Date.parse(startedAt);
      if (elapsed <= 0) return { error: tr('结束时间必须晚于开始时间') };
      if (clockAhead({ startedAt, endedAt }, now))
        return { error: tr('实际记录的结束时间不能在未来') };
      return {
        elapsed,
        action: { kind: 'correct' as const, id, startedAt, endedAt },
      };
    } catch (reason) {
      return { error: message(reason) };
    }
  }
  const result = evaluate();
  return (
    <>
      {result.action ? (
        <output>
          {tr('时长 {{duration}}', {
            duration: duration(result.elapsed, true),
          })}
        </output>
      ) : (
        <p role="alert">{result.error}</p>
      )}
      <div className="temporary-times" onChange={() => setNow(Date.now())}>
        <label>
          {tr('开始时间')} · {active.startTimeZone}
          <Input
            type="datetime-local"
            step="1"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          {tr('结束时间')} · {stop.zone}
          <Input
            type="datetime-local"
            step="1"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
      </div>
      <div className="temporary-choices">
        {waiting && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => edit({ kind: 'resume', id })}
          >
            {tr('继续计时')}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => edit({ kind: 'discard', id })}
        >
          {tr('放弃记录')}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={busy || !result.action}
          onClick={() => {
            if (result.action) edit(result.action);
          }}
        >
          {tr('结束计时')}
        </Button>
      </div>
    </>
  );
}

'use client';
import { CommonCategories } from '@/components/common-categories';
import { useState } from 'react';
import { useI18n } from '@/components/i18n-provider';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { addEntryProgram, timeLabel } from '@/lib/core';
import { entryDeviceName } from '@/lib/device-settings';
import type { RunningTimer } from '@/hooks/use-running-timer';
import type { LocalState } from '@/lib/local-state';

type Props = {
  timer: RunningTimer;
  state: LocalState;
  zone: string;
  busy: boolean;
  action: (fn: () => Promise<unknown>) => Promise<void>;
};
export function TimerDialogs(props: Props) {
  const { timer, state, zone, busy, action } = props;
  const { tr } = useI18n();
  const { selection, setSelection } = timer;
  return (
    <>
      {timer.composer && <TimerComposer {...props} />}
      <Dialog
        open={!!selection}
        onOpenChange={(open) => {
          if (!open) setSelection(null);
        }}
      >
        <DialogContent
          closeLabel={tr('关闭')}
          className="max-h-[85dvh] overflow-y-auto"
        >
          <DialogTitle>
            {selection?.mode === 'stop'
              ? tr('选择要结束的计时')
              : tr('切换哪一项？')}
          </DialogTitle>
          <DialogDescription>
            {tr('只结束选中的活动，其他计时继续。')}
          </DialogDescription>
          {selection?.entries.map((e) => (
            <button
              key={e.id}
              className="timer-choice"
              type="button"
              disabled={busy}
              onClick={() =>
                void action(async () => {
                  setSelection(null);
                  await selection.choose(e);
                })
              }
            >
              <span>
                <strong>{timer.remoteEntryName(e)}</strong>
                <small>
                  {timeLabel(e.startedAt, zone)} ·{' '}
                  {e.createdOnDeviceId === state.deviceId
                    ? tr('本机')
                    : entryDeviceName(e) || tr('其他设备')}
                </small>
              </span>
              <span>
                {selection.mode === 'stop' ? tr('结束') : tr('结束该项并切换')}
              </span>
            </button>
          ))}
          {selection?.mode === 'start' && (
            <Button
              disabled={busy}
              onClick={() =>
                void action(async () => {
                  setSelection(null);
                  await selection.choose();
                })
              }
            >
              {tr('同时计时')}
            </Button>
          )}
          <Button variant="outline" onClick={() => setSelection(null)}>
            {tr('取消')}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}

function TimerComposer({ timer, state, zone, busy, action }: Props) {
  const { tr, categoryPath } = useI18n();
  const [description, setText] = useState('');
  const [category, setCategory] = useState('none');
  const target = timer.composer?.target;
  const w = state.workspace;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) timer.setComposer(null);
      }}
    >
      <DialogContent closeLabel={tr('关闭')} initialFocus={false}>
        <DialogTitle>
          {target ? tr('切换活动') : tr('新增并行计时')}
        </DialogTitle>
        <DialogDescription>
          {target
            ? tr('结束「{{name}}」，在同一时刻开始下一项。', {
                name: timer.remoteEntryName(target),
              })
            : tr('其他计时继续运行。')}
        </DialogDescription>
        <Input
          aria-label={tr('下一项活动')}
          placeholder={tr('可以留空，之后再补充')}
          value={description}
          onChange={(e) => setText(e.target.value)}
        />
        <CommonCategories
          workspace={w}
          value={category}
          onChange={setCategory}
        />
        {/* This must work on the first switch after going offline, even
            before a service worker has taken control of the page. */}
        <select
          aria-label={tr('计时分类')}
          className="h-10 min-w-0 w-full truncate rounded-lg border border-input bg-background px-3 text-sm"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
        >
          <option value="none">{tr('未分类')}</option>
          {w.categories
            .filter((c) => !c.archivedAt)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {categoryPath(w, c.id)}
              </option>
            ))}
        </select>
        <Button
          disabled={busy}
          onClick={() =>
            void action(() =>
              timer.launch(
                (ws, s, at) =>
                  addEntryProgram(
                    ws,
                    {
                      description,
                      categoryId: category === 'none' ? null : category,
                      startedAt: at,
                      endedAt: null,
                      timeZone: zone,
                      source: 'timer',
                    },
                    s.deviceId,
                  ),
                target,
              ),
            )
          }
        >
          {target ? tr('结束该项并切换') : tr('同时计时')}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

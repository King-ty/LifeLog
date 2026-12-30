'use client';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeftRight, Pencil, Play, Plus, Square } from 'lucide-react';
import { useI18n } from '@/components/i18n-provider';
import { LiveDuration } from '@/components/live-duration';
import { Button } from '@/components/ui/button';
import type { RunningTimer } from '@/hooks/use-running-timer';

export function MobileHomeActions({
  timer,
  center,
  busy,
  edit,
  record,
  manual,
}: {
  timer: RunningTimer;
  center: HTMLDivElement | null;
  busy: boolean;
  edit: () => void;
  record: () => void;
  manual: () => void;
}) {
  const { tr } = useI18n();
  const {
    active,
    running,
    displayStart,
    clockFrozenAt,
    description,
    remoteEntryName,
    setComposer,
  } = timer;
  const actions = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState<Element | null>(null);
  useEffect(() => {
    const bar = actions.current;
    const dock = bar?.closest('.mobile-dock');
    if (!center || !bar || !dock) return;
    let observer: IntersectionObserver;
    let previous = -1;
    function measure() {
      if (!bar || !center) return;
      // Exclude the controls, navigation and safe inset. Including the movable
      // summary itself would change the threshold when the clock moves.
      const bottom = Math.ceil(
        window.innerHeight - bar.getBoundingClientRect().top,
      );
      if (bottom === previous) return;
      previous = bottom;
      observer?.disconnect();
      observer = new IntersectionObserver(
        ([entry]) => {
          setVisible(entry.intersectionRatio >= 0.9 ? entry.target : null);
        },
        { rootMargin: '0px 0px -' + bottom + 'px 0px', threshold: 0.9 },
      );
      observer.observe(center);
    }
    const sizes = new ResizeObserver(measure);
    sizes.observe(dock);
    window.addEventListener('resize', measure);
    measure();
    return () => {
      observer.disconnect();
      sizes.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [center]);
  const name = active ? description.trim() || remoteEntryName(active) : '';
  const summary = active && (
    <button
      type="button"
      className="mobile-live-timer"
      aria-label={tr('编辑记录: {{text}}', { text: name })}
      onClick={edit}
    >
      <strong>{name}</strong>
      <span className="timer-clock">
        <LiveDuration
          starts={[displayStart || active.startedAt]}
          seconds
          frozenAt={clockFrozenAt}
        />
      </span>
      <Pencil size={14} aria-hidden />
    </button>
  );
  return (
    <>
      {center && visible === center ? createPortal(summary, center) : summary}
      <div className="mobile-record-actions" ref={actions}>
        {!active && (
          <Button
            variant="outline"
            size="icon"
            aria-label={tr('计时详情')}
            onClick={edit}
          >
            <Pencil size={18} />
          </Button>
        )}
        <Button
          className="mobile-record-primary"
          disabled={busy}
          aria-label={active ? tr('结束计时') : tr('开始计时')}
          onClick={record}
        >
          {active ? (
            <Square size={16} fill="currentColor" />
          ) : (
            <Play size={16} fill="currentColor" />
          )}
          <span>{active ? tr('结束计时') : tr('开始计时')}</span>
        </Button>
        {active && (
          <Button
            size="icon"
            variant="outline"
            disabled={busy}
            aria-label={tr('切换活动')}
            onClick={() => setComposer({ target: active })}
          >
            <ArrowLeftRight size={18} />
          </Button>
        )}
        {!!running.length && (
          <Button
            size="icon"
            variant="outline"
            disabled={busy}
            aria-label={tr('新增并行计时')}
            onClick={() => setComposer({})}
          >
            <Plus size={19} />
          </Button>
        )}
        <Button variant="outline" onClick={manual}>
          {!running.length && <Plus size={17} />}
          {tr('补记')}
        </Button>
      </div>
    </>
  );
}

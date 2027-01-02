'use client';
import { run as runOperation } from '@/lib/operation';
import { useI18n } from '@/components/i18n-provider';
import { useState } from 'react';
import { Check, SkipForward, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { canonical, type Plan, type Workspace } from '@/lib/core';
import { getPlan } from '@/lib/recurrence';
import { setPlanOutcomeProgram } from '@/lib/plans';
import type { LocalState } from '@/lib/browser-store';

export function PlanOutcomeActions({
  plan,
  change,
  disabled = false,
}: {
  plan: Plan;
  disabled?: boolean;
  change: (
    fn: (w: Workspace, s: LocalState) => void | Promise<void>,
    message?: string,
  ) => Promise<unknown>;
}) {
  const { tr, message: localizeMessage } = useI18n();

  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function save(status: 'completed' | 'skipped' | null) {
    setBusy(true);
    setError('');
    try {
      await change(
        async (w, s) => {
          if (
            s.conflicts.some(
              (c) =>
                (c.collection === 'plans' && c.entityId === plan.id) ||
                (c.collection === 'planSeries' &&
                  c.entityId === plan.occurrence?.seriesId),
            )
          )
            throw new Error(tr('请先解决这个日程的同步冲突'));
          if (canonical(getPlan(w, plan.id)) !== canonical(plan))
            throw new Error(tr('日程已修改，请重新打开后操作'));
          await runOperation(setPlanOutcomeProgram(w, plan.id, status));
        },
        status === 'completed'
          ? tr('本次日程已完成，实际计时保持独立')
          : status === 'skipped'
            ? tr('已跳过这一次日程')
            : tr('日程已重新打开'),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('保存失败'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="plan-outcome-actions">
      {plan.outcome ? (
        <Button
          variant="outline"
          disabled={busy || disabled}
          onClick={() => void save(null)}
        >
          <RotateCcw size={15} />
          {tr('重新打开')}
        </Button>
      ) : (
        <>
          <Button
            variant="outline"
            disabled={busy || disabled}
            aria-label={tr('完成日程：') + plan.title}
            onClick={() => void save('completed')}
          >
            <Check size={15} />
            {tr('完成')}
          </Button>
          <Button
            variant="ghost"
            disabled={busy || disabled}
            aria-label={tr('跳过日程：') + plan.title}
            onClick={() => void save('skipped')}
          >
            <SkipForward size={15} />
            {tr('跳过')}
          </Button>
        </>
      )}
      {error && (
        <p role="alert" className="form-error">
          {localizeMessage(error)}
        </p>
      )}
    </div>
  );
}

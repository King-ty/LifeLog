'use client';
import { useState, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Eye,
  EyeOff,
  SlidersHorizontal,
} from 'lucide-react';
import { useDevicePreference } from '@/hooks/use-device-preference';
import { useI18n } from '@/components/i18n-provider';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  defaultLayout,
  isLayout,
  moduleOrder,
  moveModule,
  toggleItem,
} from '@/lib/device-layout';

export type ModuleItem = {
  id: string;
  title: string;
  content: ReactNode;
  actions?: ReactNode;
};
export function useModuleLayout(
  scope: 'home' | 'analytics',
  items: ModuleItem[],
) {
  const [layout, set] = useDevicePreference(
    'layout.' + scope,
    defaultLayout,
    isLayout,
  );
  const ids = items.map((m) => m.id);
  const ordered = moduleOrder(layout, ids).map((id) =>
    items.find((m) => m.id === id)!,
  );
  const visible = ordered.filter(
    (m) => !layout.hidden.includes(m.id) && m.content != null,
  );
  const move = (id: string, delta: -1 | 1) =>
    set(moveModule(layout, ids, id, delta));
  const toggle = (key: 'hidden' | 'collapsed', id: string) =>
    set({ ...layout, [key]: toggleItem(layout[key], id) });
  return {
    ordered,
    visible,
    layout,
    move,
    toggle,
    reset: () => set(defaultLayout),
  };
}
type Layout = ReturnType<typeof useModuleLayout>;

export function LayoutButton({
  model,
  label,
  iconOnly = false,
}: {
  model: Layout;
  label: string;
  iconOnly?: boolean;
}) {
  const { tr } = useI18n();
  const [open, setOpen] = useState(false);
  const { layout, ordered, move, toggle, reset } = model;
  return (
    <>
      <Button
        variant="ghost"
        size={iconOnly ? 'icon' : 'sm'}
        type="button"
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
      >
        <SlidersHorizontal size={16} />
        {!iconOnly && label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="layout-editor max-h-[85dvh] overflow-y-auto"
          closeLabel={tr('关闭')}
        >
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>
            {tr('按箭头调整顺序，点眼睛显示或隐藏。设置只保存在本机。')}
          </DialogDescription>
          <div>
            {ordered.map(({ id, title }, i) => {
              const hidden = layout.hidden.includes(id);
              return (
                <div key={id} className="layout-row" data-hidden={hidden}>
                  <span>{title}</span>
                  <Button
                    size="icon"
                    variant="ghost"
                    disabled={!i}
                    aria-label={tr('上移{{title}}', { title })}
                    onClick={() => move(id, -1)}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    disabled={i === ordered.length - 1}
                    aria-label={tr('下移{{title}}', { title })}
                    onClick={() => move(id, 1)}
                  >
                    <ArrowDown />
                  </Button>
                  <Button
                    size="icon"
                    variant={hidden ? 'ghost' : 'secondary'}
                    aria-label={
                      hidden
                        ? tr('显示{{title}}', { title })
                        : tr('隐藏{{title}}', { title })
                    }
                    onClick={() => toggle('hidden', id)}
                  >
                    {hidden ? <EyeOff /> : <Eye />}
                  </Button>
                </div>
              );
            })}
          </div>
          <div className="flex justify-between gap-2">
            <Button variant="outline" onClick={reset}>
              {tr('恢复默认布局')}
            </Button>
            <Button onClick={() => setOpen(false)}>{tr('完成')}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ModuleBlock({
  item,
  model,
  className = '',
}: {
  item: ModuleItem;
  model: Layout;
  className?: string;
}) {
  const open = !model.layout.collapsed.includes(item.id);
  return (
    <section data-module={item.id} className={'module-block ' + className}>
      <header className="module-heading">
        <h2>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => model.toggle('collapsed', item.id)}
          >
            {item.title}
            <ChevronDown size={16} aria-hidden />
          </button>
        </h2>
        {item.actions}
      </header>
      {open && <div className="module-content">{item.content}</div>}
    </section>
  );
}

'use client';
import {
  Component,
  Suspense,
  lazy,
  useState,
  useEffect,
  type ComponentType,
  type ReactNode,
} from 'react';
import { useI18n } from '@/components/i18n-provider';
import { panelLoader } from '@/lib/panel-loader';
import { Button } from '@/components/ui/button';

class PanelBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function PanelLoading() {
  const { tr } = useI18n();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 250);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="panel-placeholder" aria-busy="true">
      {visible && (
        <output className="panel-skeleton">
          <span className="sr-only">{tr('正在加载页面…')}</span>
          <i />
          <i />
          <i />
        </output>
      )}
    </div>
  );
}

/** Each panel owns its loading/retry state; navigation and running drafts stay mounted. */
export function deferredPanel<P extends object>(
  load: () => Promise<{ default: ComponentType<P> }>,
  loading: ReactNode = <PanelLoading />,
) {
  const resource = panelLoader(load);
  const initialView = lazy(resource.load);
  function DeferredPanel(props: P) {
    const { tr } = useI18n();
    const [attempt, setAttempt] = useState(() => ({
      id: 0,
      View: resource.peek()?.default || initialView,
    }));
    // Keep the component identity stable for this mount, including open drafts.
    const View = attempt.View;
    return (
      <PanelBoundary
        key={attempt.id}
        fallback={
          <section
            className="panel deferred-panel"
            aria-label={tr('页面加载失败')}
          >
            <p>
              {tr('页面暂未加载，已保存的数据不受影响。请恢复网络后重试。')}
            </p>
            <Button
              onClick={() =>
                setAttempt(({ id }) => ({
                  id: id + 1,
                  View: lazy(resource.load),
                }))
              }
            >
              {tr('重新加载页面内容')}
            </Button>
          </section>
        }
      >
        <Suspense fallback={loading}>
          <View {...props} />
        </Suspense>
      </PanelBoundary>
    );
  }
  DeferredPanel.preload = resource.load;
  return DeferredPanel;
}

'use client';
import { useEffect, useState } from 'react';
import { SunMoon } from 'lucide-react';
import { useI18n } from './i18n-provider';
import { Field, Picker } from './timeflow-controls';
import { observeTheme, readTheme, saveTheme } from '@/lib/device-settings';
import { applyTheme, resolveTheme, systemPrefersDark } from '@/lib/theme';
import type { ThemePreference } from '@/lib/theme';

export function ThemeSettings() {
  const { tr } = useI18n();
  const [preference, setPreference] = useState<ThemePreference>('auto');
  const [preferenceError, setPreferenceError] = useState(false);
  useEffect(() => {
    const refresh = () => setPreference(readTheme());
    refresh();
    return observeTheme(refresh);
  }, []);
  const update = (value: string) => {
    const next: ThemePreference =
      value === 'light' || value === 'dark' ? value : 'auto';
    setPreference(next);
    applyTheme(resolveTheme(next, systemPrefersDark()));
    try {
      saveTheme(next);
      setPreferenceError(false);
    } catch {
      setPreferenceError(true);
    }
  };
  return (
    <section className="panel" data-theme-settings>
      <div className="panel-title">
        <h2>{tr('外观')}</h2>
        <SunMoon size={19} />
      </div>
      <Field label={tr('外观')}>
        <Picker
          label={tr('外观')}
          icon={<SunMoon size={16} />}
          value={preference}
          onChange={update}
          options={[
            { value: 'auto', label: tr('跟随系统') },
            { value: 'light', label: tr('浅色') },
            { value: 'dark', label: tr('深色') },
          ]}
        />
      </Field>
      <p className="microcopy">
        {tr('外观偏好仅保存在此设备，不随工作区同步。')}
      </p>
      {preferenceError && (
        <output className="microcopy block">
          {tr('外观已切换，但当前浏览器无法保存偏好，重新打开后可能恢复默认。')}
        </output>
      )}
    </section>
  );
}

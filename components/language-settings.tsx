'use client';
import { Languages } from 'lucide-react';
import { useI18n } from './i18n-provider';
import { Field, Picker } from './timeflow-controls';
import { languagePreference } from '@/lib/i18n/locale';

export function LanguageSettings() {
  const { tr, preference, setPreference, preferenceError } = useI18n();
  return (
    <section className="panel" data-language-settings>
      <div className="panel-title">
        <h2>{tr('界面语言')}</h2>
        <Languages size={19} />
      </div>
      <Field label="Language / 语言">
        <Picker
          label="Language / 语言"
          icon={<Languages size={16} />}
          value={preference}
          onChange={(value) => setPreference(languagePreference(value))}
          options={[
            { value: 'auto', label: tr('跟随系统') },
            { value: 'zh-CN', label: '简体中文' },
            { value: 'en', label: 'English' },
          ]}
        />
      </Field>
      <p className="microcopy">
        {tr('语言偏好仅保存在此设备，不随工作区同步。')}
      </p>
      {preferenceError && (
        <output className="microcopy block">
          {tr('语言已切换，但当前浏览器无法保存偏好，重新打开后可能恢复默认。')}
        </output>
      )}
    </section>
  );
}

import { errorDescriptor, ERROR_MESSAGES } from '../errors.ts';
import { createInstance } from 'i18next';
import { zhCN } from '../../locales/zh-CN.ts';
import { en } from '../../locales/en.ts';
import {
  categoryPath as storedCategoryPath,
  duration as legacyDuration,
  type Workspace,
} from '../core.ts';
import type { Locale } from './locale.ts';
import { formatterCache } from './formatters.ts';

export type MessageKey = keyof typeof zhCN;
export type MessageValues = Record<
  string,
  string | number | boolean | null | undefined
>;
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function legacyMessages() {
  const templates = Object.keys(zhCN)
    .flatMap((key) => [
      // The old header called all reminders events; preserve stored messages and plurals.
      ...(key === '提醒数量'
        ? [{ key: key as MessageKey, text: '{{count}} 个日程待处理' }]
        : []),
      // Keep persisted pre-rename application messages localizable as well.
      ...(key !== zhCN[key as MessageKey]
        ? [{ key: key as MessageKey, text: key }]
        : []),
      { key: key as MessageKey, text: zhCN[key as MessageKey] },
      { key: key as MessageKey, text: en[key as MessageKey] },
    ])
    .filter(({ text }) => text.includes('{{'))
    .map(({ key, text }) => {
      const names: string[] = [];
      const pattern = text
        .split(/(\{\{\w+\}\})/)
        .map((part) => {
          const match = /^\{\{(\w+)\}\}$/.exec(part);
          if (!match) return escapeRegex(part);
          names.push(match[1]);
          return '([\\s\\S]*?)';
        })
        .join('');
      return {
        key: key as MessageKey,
        names,
        pattern: new RegExp('^' + pattern + '$'),
      };
    })
    // Prefer structured plural messages over older value0-based templates with
    // identical source text, so translating a stored message keeps its plural.
    .sort(
      (a, b) =>
        Number(b.names.includes('count')) - Number(a.names.includes('count')),
    );
  const messageKeys = new Map(
    [...Object.entries(zhCN), ...Object.entries(en)]
      .filter(([, text]) => !text.includes('{{'))
      .map(([key, text]) => [text, key as MessageKey]),
  );
  return { templates, messageKeys };
}
let legacy: ReturnType<typeof legacyMessages> | undefined;

// Each caller owns its instance. Never mutate a server-global current language.
// Both catalogs ship locally so language switching also works while offline.
export function createI18n(locale: Locale) {
  const instance = createInstance();
  void instance.init({
    lng: locale,
    fallbackLng: 'zh-CN',
    supportedLngs: ['zh-CN', 'en'],
    resources: { 'zh-CN': { translation: zhCN }, en: { translation: en } },
    keySeparator: false,
    nsSeparator: false,
    initAsync: false,
    interpolation: { escapeValue: false },
    returnEmptyString: false,
  });
  const tr = (key: MessageKey, values: MessageValues = {}): string =>
    String(instance.t(key, values));
  const numbers = formatterCache(
    (options: Intl.NumberFormatOptions) =>
      new Intl.NumberFormat(locale, options),
  );
  const dates = formatterCache(
    (options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat(locale, options),
  );
  const number = (value: number, options: Intl.NumberFormatOptions = {}) =>
    numbers(options).format(value);
  const duration = (ms: number, seconds = false): string => {
    if (seconds) return legacyDuration(ms, true);
    if (locale === 'zh-CN') return legacyDuration(ms);
    const wholeSeconds = Math.max(0, Math.floor(ms / 1000));
    if (wholeSeconds < 60) return `${number(wholeSeconds)} sec`;
    const minutes = Math.floor(wholeSeconds / 60);
    return minutes >= 60
      ? `${number(Math.floor(minutes / 60))} hr ${number(minutes % 60)} min`
      : `${number(minutes)} min`;
  };
  const dateTime = (
    value: string | number | Date,
    zone: string,
    options: Intl.DateTimeFormatOptions = {},
  ) =>
    dates({
      timeZone: zone,
      hourCycle: 'h23',
      ...options,
    }).format(new Date(value));
  const categoryPath = (workspace: Workspace, id: string | null) =>
    !id || !workspace.categories.some((c) => c.id === id)
      ? tr('未分类')
      : storedCategoryPath(workspace, id);
  // Only for application messages/errors. User-created names and notes must
  // never pass through this function, even when they equal a translation key.
  const message = (value: unknown): string => {
    const structured = errorDescriptor(value);
    if (structured)
      return tr(ERROR_MESSAGES[structured.code], structured.params);
    const text =
      value instanceof Error
        ? value.message
        : typeof value === 'string'
          ? value
          : value === null || value === undefined
            ? ''
            : typeof value === 'object' &&
                'message' in value &&
                typeof value.message === 'string'
              ? value.message
              : typeof value === 'number' || typeof value === 'boolean'
                ? String(value)
                : tr('操作失败');
    if (Object.hasOwn(zhCN, text)) return tr(text as MessageKey);
    const { templates, messageKeys } = (legacy ??= legacyMessages());
    const englishKey = messageKeys.get(text);
    if (englishKey) return tr(englishKey);
    for (const template of templates) {
      const match = template.pattern.exec(text);
      if (match)
        return tr(
          template.key,
          Object.fromEntries(
            template.names.map((name, i) => [
              name,
              name === 'count' && /^\d+$/.test(match[i + 1])
                ? Number(match[i + 1])
                : match[i + 1],
            ]),
          ),
        );
    }
    return text;
  };
  return {
    instance,
    locale,
    tr,
    number,
    duration,
    dateTime,
    categoryPath,
    message,
  };
}

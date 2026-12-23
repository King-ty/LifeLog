import { errorDescriptor, ERROR_MESSAGES } from '../errors.ts';
import { createInstance } from 'i18next';
import { zhCN } from '../../locales/zh-CN.ts';
import {
  categoryPath as storedCategoryPath,
  clockDuration,
  duration as legacyDuration,
  durationParts,
  type Workspace,
} from '../core.ts';
import type { Locale } from './locale.ts';
import { formatterCache } from './formatters.ts';

export type MessageKey = keyof typeof zhCN;
export type Catalog = Record<MessageKey, string>;
export type MessageValues = Record<
  string,
  string | number | boolean | null | undefined
>;
// Chinese text doubles as the message key and fallback, so zh-CN stays in the
// entry bundle. English is registered on demand (see load-locale.ts) or up
// front by non-splitting hosts (CLI, widget runtimes, tests).
const catalogs: { 'zh-CN': Catalog; en?: Catalog } = { 'zh-CN': zhCN };
let legacy: ReturnType<typeof legacyMessages> | undefined;
export function provideEnglishCatalog(catalog: Catalog) {
  if (catalogs.en === catalog) return;
  catalogs.en = catalog;
  legacy = undefined;
}
export function hasEnglishCatalog() {
  return catalogs.en !== undefined;
}
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function legacyMessages() {
  const english = catalogs.en;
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
      ...(english
        ? [{ key: key as MessageKey, text: english[key as MessageKey] }]
        : []),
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
    [...Object.entries(zhCN), ...(english ? Object.entries(english) : [])]
      .filter(([, text]) => !text.includes('{{'))
      .map(([key, text]) => [text, key as MessageKey]),
  );
  return { templates, messageKeys };
}

// Each caller owns its instance. Never mutate a server-global current language.
// Load the English catalog before creating an English instance; without it the
// instance falls back to Chinese rather than failing.
export function createI18n(locale: Locale) {
  const english = catalogs.en;
  const instance = createInstance();
  void instance.init({
    lng: locale,
    fallbackLng: 'zh-CN',
    supportedLngs: ['zh-CN', 'en'],
    resources: {
      'zh-CN': { translation: zhCN },
      ...(english ? { en: { translation: english } } : {}),
    },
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
    if (seconds) return clockDuration(ms);
    if (locale === 'zh-CN') return legacyDuration(ms);
    const p = durationParts(ms);
    if (p.kind === 'zero') return '0 min';
    if (p.kind === 'subMinute') return '<1 min';
    if (p.hours === 0) return `${number(p.minutes)} min`;
    return p.minutes > 0
      ? `${number(p.hours)} hr ${number(p.minutes)} min`
      : `${number(p.hours)} hr`;
  };
  // Short label for chart axes and bar totals where space is tight.
  const axisDuration = (ms: number): string => {
    const p = durationParts(ms);
    const zh = locale === 'zh-CN';
    if (p.kind === 'zero') return zh ? '0 分钟' : '0 min';
    if (p.kind === 'subMinute') return zh ? '<1 分钟' : '<1 min';
    if (p.hours === 0)
      return zh ? `${number(p.minutes)} 分钟` : `${number(p.minutes)} min`;
    const hours = p.minutes
      ? number(p.hours + p.minutes / 60, { maximumFractionDigits: 1 })
      : number(p.hours);
    return zh ? `${hours} 小时` : `${hours} hr`;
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
    axisDuration,
    dateTime,
    categoryPath,
    message,
  };
}

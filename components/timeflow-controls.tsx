'use client';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '@/components/i18n-provider';
import { Combobox as ComboboxPrimitive } from '@base-ui/react/combobox';
import { Button } from '@/components/ui/button';
import {
  Combobox,
  ComboboxTrigger,
  ComboboxContent,
  ComboboxInput,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from '@/components/ui/combobox';
import { Plus } from 'lucide-react';
export { CategoryIcon } from './category-icon';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select';
type PickerOption = { value: string; label: ReactNode; icon?: ReactNode };
const optionText = (option: PickerOption) =>
  typeof option.label === 'string' ? option.label : option.value;

function SearchablePicker({
  value,
  onChange,
  options,
  label,
  selected,
  content,
  onCreate,
  createOption,
}: {
  value: string;
  onChange: (value: string) => void;
  options: PickerOption[];
  label: string;
  selected: PickerOption | undefined;
  content: (option: PickerOption | undefined) => ReactNode;
  onCreate?: (initialName?: string) => void;
  createOption?: PickerOption | null;
}) {
  const { tr, locale } = useI18n();
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(100);
  const { contains } = ComboboxPrimitive.useFilter({ locale });
  const input = useRef<HTMLInputElement>(null);
  const items = useMemo(() => {
    const current = options.findIndex((option) => option.value === value);
    // Keep an existing selection visible even if it is beyond the first page.
    return current >= 100
      ? [options[current], ...options.filter((_, index) => index !== current)]
      : options;
  }, [options, value]);
  const matches = useMemo(
    () => items.filter((item) => contains(item, query, optionText)),
    [items, query, contains],
  );
  const visible = matches.slice(0, limit);
  const filteredItems = createOption ? [...visible, createOption] : visible;
  return (
    <Combobox<PickerOption>
      items={items}
      filteredItems={filteredItems}
      value={selected || null}
      locale={locale}
      inputValue={query}
      onInputValueChange={(query) => {
        setQuery(query);
        setLimit(100);
      }}
      onOpenChange={() => {
        setQuery('');
        setLimit(100);
      }}
      onValueChange={(option) => {
        if (!option) return;
        if (createOption && option.value === createOption.value) {
          onCreate?.(query.trim() || undefined);
          return;
        }
        onChange(option.value);
      }}
      itemToStringLabel={optionText}
      isItemEqualToValue={(a, b) => a.value === b.value}
      autoHighlight
    >
      <ComboboxTrigger
        aria-label={label}
        className="picker picker-search-trigger"
      >
        {content(selected)}
      </ComboboxTrigger>
      <ComboboxContent
        className="picker-menu picker-search-menu"
        initialFocus={input}
      >
        <ComboboxInput
          ref={input}
          aria-label={tr('搜索{{label}}', { label })}
          placeholder={tr('输入名称查找…')}
          showTrigger={false}
          autoComplete="off"
        />
        <ComboboxEmpty>{tr('没有匹配的选项')}</ComboboxEmpty>
        <ComboboxList>
          {(option: PickerOption) => (
            <ComboboxItem key={option.value} value={option}>
              {content(option)}
            </ComboboxItem>
          )}
        </ComboboxList>
        {options.length > 100 && (
          <div className="picker-search-hint">
            <p>
              {tr('最多显示 {{count}} 项，可输入名称查找。', { count: limit })}
            </p>
            {matches.length > limit && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setLimit((count) => count + 100)}
              >
                {tr('查看更多，剩余 {{count}} 条', {
                  count: matches.length - limit,
                })}
              </Button>
            )}
          </div>
        )}
      </ComboboxContent>
    </Combobox>
  );
}
const CREATE_OPTION_VALUE = '__lifelog_create__';

export function Picker({
  value,
  onChange,
  options,
  label,
  icon,
  onCreate,
  createLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  options: PickerOption[];
  label: string;
  icon?: ReactNode;
  onCreate?: (initialName?: string) => void;
  createLabel?: string;
}) {
  const selected = options.find((x) => x.value === value);
  const createOption: PickerOption | null =
    onCreate && createLabel
      ? {
          value: CREATE_OPTION_VALUE,
          label: createLabel,
          icon: <Plus size={16} />,
        }
      : null;
  const content = (option: typeof selected) => (
    <span className="picker-option">
      {(option?.icon || icon) && (
        <span className="picker-option-icon" aria-hidden="true">
          {option?.icon || icon}
        </span>
      )}
      <span className="picker-option-text">{option?.label || label}</span>
    </span>
  );
  if (options.length > 20)
    return (
      <SearchablePicker
        value={value}
        onChange={onChange}
        options={options}
        label={label}
        selected={selected}
        content={content}
        onCreate={onCreate}
        createOption={createOption}
      />
    );
  return (
    <Select
      value={value}
      onValueChange={(v) => {
        if (v === null) return;
        if (createOption && v === CREATE_OPTION_VALUE) {
          onCreate?.();
          return;
        }
        onChange(String(v));
      }}
    >
      <SelectTrigger aria-label={label} className="picker">
        <SelectValue>{content(selected)}</SelectValue>
      </SelectTrigger>
      <SelectContent className="picker-menu" alignItemWithTrigger={false}>
        {options.map((o) => (
          <SelectItem
            key={o.value}
            value={o.value}
            label={typeof o.label === 'string' ? o.label : undefined}
          >
            {content(o)}
          </SelectItem>
        ))}
        {createOption && (
          <SelectItem
            value={CREATE_OPTION_VALUE}
            label={createLabel}
            className="picker-create"
          >
            {content(createOption)}
          </SelectItem>
        )}
      </SelectContent>
    </Select>
  );
}
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="form-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

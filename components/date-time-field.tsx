'use client';

import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/components/i18n-provider';
import { localInput, systemZone } from '@/lib/core';
import { replaceDateTimePart } from '@/lib/date-time-field';

/** Shared layout; date and time selection remain native to each platform. */
export function DateTimeField({
  label,
  value,
  onChange,
  dateOnly = false,
  disabled = false,
  required = false,
  optionalTime = false,
  timeZone = systemZone(),
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  dateOnly?: boolean;
  disabled?: boolean;
  required?: boolean;
  optionalTime?: boolean;
  timeZone?: string;
}) {
  const { tr } = useI18n();
  const [day = '', time = ''] = value.split('T');
  function changePart(part: 'date' | 'time', next: string) {
    let reference: string;
    try {
      reference = localInput(Date.now(), timeZone);
    } catch {
      // The timezone text field may still be incomplete; save validates it.
      reference = localInput(Date.now(), systemZone());
    }
    onChange(
      replaceDateTimePart(value, part, next, {
        reference,
        dateOnly,
        optionalTime,
      }),
    );
  }
  return (
    <fieldset className="date-time-field" disabled={disabled}>
      <legend className="date-time-label">{label}</legend>
      <div className={'date-time-inputs' + (dateOnly ? ' is-date-only' : '')}>
        <Input
          type="date"
          aria-label={tr('{{field}}：日期', { field: label })}
          value={day}
          required={required}
          disabled={disabled}
          onChange={(event) => changePart('date', event.target.value)}
        />
        {!dateOnly && (
          <Input
            type="time"
            step={60}
            aria-label={tr('{{field}}：时间', { field: label })}
            value={time}
            required={required && !optionalTime}
            disabled={disabled}
            onChange={(event) => changePart('time', event.target.value)}
          />
        )}
      </div>
      {!dateOnly && optionalTime && time && (
        <Button
          type="button"
          variant="ghost"
          className="date-time-action"
          aria-label={tr('{{field}}：仅日期', { field: label })}
          disabled={disabled}
          onClick={() => changePart('time', '')}
        >
          {tr('仅日期')}
        </Button>
      )}
    </fieldset>
  );
}

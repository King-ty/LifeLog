'use client';
import { useState } from 'react';
import { Check, SlidersHorizontal } from 'lucide-react';
import { COLORS } from '@/lib/core';
import { useI18n } from '@/components/i18n-provider';
import { Input } from '@/components/ui/input';

const presets = [
  ...COLORS,
  '#e67c54',
  '#cf5c8f',
  '#59a36a',
  '#c49b35',
  '#407dba',
  '#596579',
  '#a8b0ba',
  '#ffffff',
];
type Hsl = [number, number, number];
function fromHex(hex: string): Hsl {
  const [r, g, b] = [1, 3, 5].map(
    (i) => parseInt(hex.slice(i, i + 2), 16) / 255,
  );
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b),
    d = max - min;
  const l = (max + min) / 2;
  const h = !d
    ? 0
    : max === r
      ? ((g - b) / d + 6) % 6
      : max === g
        ? (b - r) / d + 2
        : (r - g) / d + 4;
  return [h * 60, d ? (d / (1 - Math.abs(2 * l - 1))) * 100 : 0, l * 100];
}
function toHex([h, s, l]: Hsl) {
  s /= 100;
  l /= 100;
  const a = s * Math.min(l, 1 - l);
  return (
    '#' +
    [0, 8, 4]
      .map((n) => {
        const k = (n + h / 30) % 12;
        const channel = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
        return Math.round(255 * channel)
          .toString(16)
          .padStart(2, '0');
      })
      .join('')
  );
}

// ArkWeb may not open the system <input type="color"> dialog. Keep every
// control inside the app so picking a color also works offline on the phone.
export function ColorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (color: string) => void;
}) {
  const { tr } = useI18n();
  const [hsl, setHsl] = useState<Hsl>(() => fromHex(value));
  const [hex, setHex] = useState(value.toUpperCase());
  const [previousValue, setPreviousValue] = useState(value);
  if (value !== previousValue) {
    setPreviousValue(value);
    setHex(value.toUpperCase());
    // Preserve the chosen hue at zero saturation / black / white.
    setHsl((current) =>
      toHex(current) === value.toLowerCase() ? current : fromHex(value),
    );
  }
  function adjust(index: number, amount: number) {
    const next: Hsl = [...hsl];
    next[index] = amount;
    setHsl(next);
    setHex(toHex(next).toUpperCase());
    onChange(toHex(next));
  }
  return (
    <fieldset className="form-field color-picker">
      <legend>{tr('颜色')}</legend>
      <fieldset className="color-presets" aria-label={tr('颜色预设')}>
        {presets.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={tr('选择颜色 {{color}}', { color })}
            aria-pressed={value.toLowerCase() === color}
            onClick={() => {
              setHex(color.toUpperCase());
              setHsl(fromHex(color));
              onChange(color);
            }}
          >
            <span style={{ background: color }}>
              {value.toLowerCase() === color && (
                <Check size={16} aria-hidden="true" />
              )}
            </span>
          </button>
        ))}
      </fieldset>
      <div className="color-value">
        <span
          className="color-current"
          style={{ background: value }}
          aria-hidden="true"
        />
        <Input
          aria-label={tr('颜色值')}
          value={hex}
          required
          pattern="#[a-fA-F0-9]{6}"
          maxLength={7}
          spellCheck={false}
          autoCapitalize="characters"
          placeholder="#5865EC"
          onChange={(e) => {
            setHex(e.target.value);
            if (/^#[a-fA-F0-9]{6}$/.test(e.target.value))
              onChange(e.target.value.toLowerCase());
          }}
        />
      </div>
      <details className="color-custom">
        <summary>
          <SlidersHorizontal size={15} aria-hidden="true" />
          {tr('自定义颜色')}
        </summary>
        {([tr('色调'), tr('饱和度'), tr('明暗')] as const).map((label, i) => (
          <label key={i}>
            <span>{label}</span>
            <input
              type="range"
              min="0"
              max={i === 0 ? 359 : 100}
              value={Math.round(hsl[i])}
              aria-label={label}
              onChange={(e) => adjust(i, Number(e.target.value))}
              style={{
                background:
                  i === 0
                    ? 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)'
                    : i === 1
                      ? `linear-gradient(to right, hsl(${hsl[0]} 0% 50%), hsl(${hsl[0]} 100% 50%))`
                      : `linear-gradient(to right, #000, hsl(${hsl[0]} ${hsl[1]}% 50%), #fff)`,
              }}
            />
          </label>
        ))}
      </details>
    </fieldset>
  );
}

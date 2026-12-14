'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { nicError, normalizeNic, parseNic } from '@/lib/nic';

/**
 * Sri Lankan NIC input: 9 digits + V/X, or 12 digits. Validated while typing,
 * shows the birthday and gender read from the number when it is valid, and
 * blocks form submission (via setCustomValidity) until it is valid.
 *
 * `original`: the NIC already saved on the record. Leaving it unchanged is
 * always allowed, so old records with a bad NIC can still be edited.
 */
export function NicInput({
  value,
  onChange,
  required = false,
  disabled = false,
  original,
  showDetails = true,
  className = '',
  placeholder = '901234567V or 199012304567',
  id,
}: {
  value: string | null | undefined;
  onChange: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  original?: string | null;
  /** Show the birthday / gender line under a valid NIC. */
  showDetails?: boolean;
  className?: string;
  placeholder?: string;
  id?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [touched, setTouched] = useState(false);
  const current = normalizeNic(value);
  const unchanged = !!original && normalizeNic(original) === current;
  const error = current === '' || unchanged ? (required && current === '' ? 'NIC is required.' : '') : nicError(current) ?? '';
  const details = current && !error ? parseNic(current) : null;

  useEffect(() => {
    inputRef.current?.setCustomValidity(disabled ? '' : error);
  }, [error, disabled]);

  // While typing a still-short number, wait until the user leaves the field.
  const stillTyping = !touched && /^\d{1,11}$/.test(current);
  const showError = !!error && !stillTyping && !disabled && (touched || current !== '');
  const tone = showError
    ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-100'
    : details
      ? 'border-emerald-400 focus:border-emerald-500 focus:ring-emerald-100'
      : '';

  return (
    <div>
      <input
        ref={inputRef}
        id={id}
        value={value ?? ''}
        required={required}
        disabled={disabled}
        maxLength={15}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        aria-invalid={showError}
        onChange={(event) => onChange(event.target.value.toUpperCase())}
        onBlur={() => setTouched(true)}
        className={`${className} font-mono uppercase ${tone}`}
      />
      {showError ? (
        <span className="mt-1.5 flex items-start gap-1 text-xs text-rose-600">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
        </span>
      ) : details && showDetails && !disabled ? (
        <span className="mt-1.5 flex items-center gap-1 text-xs text-emerald-600">
          <CheckCircle2 className="h-3.5 w-3.5" /> {details.gender} · born {details.birthday} {details.birthYear}
        </span>
      ) : null}
    </div>
  );
}

/** Error for an optional NIC field (empty is fine), or null when valid. */
export function optionalNicError(value: string | null | undefined): string | null {
  return normalizeNic(value) === '' ? null : nicError(value);
}

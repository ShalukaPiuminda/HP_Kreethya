import type { KeyboardEvent } from 'react';
import { parseSerialNumbers } from '@/lib/inventory';

/** One entry per unit received (billed + free), blank where no serial number is entered yet. */
export function serialInputRows(value: string, qty: string, freeQty: string): string[] {
  const count = Math.max(0, Number(qty || 0) + Number(freeQty || 0));
  const serials = parseSerialNumbers(value);

  return Array.from({ length: count }, (_, index) => serials[index] || '');
}

export function updateSerialInput(value: string, qty: string, freeQty: string, index: number, serialNo: string): string {
  const serials = serialInputRows(value, qty, freeQty);
  serials[index] = serialNo;

  return serials.filter(Boolean).join('\n');
}

/** Enter in a serial box (e.g. from a scanner) moves to the next serial box instead of posting the GRN. */
export function focusNextSerialInput(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;

  event.preventDefault();
  const group = event.currentTarget.closest('[data-serial-group]');
  const inputs = Array.from(group?.querySelectorAll<HTMLInputElement>('input') ?? []);
  inputs[inputs.indexOf(event.currentTarget) + 1]?.focus();
}

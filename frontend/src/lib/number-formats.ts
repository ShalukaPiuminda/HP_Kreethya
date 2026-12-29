import { api } from '@/lib/api';

/** Documents whose number the user can format (keys match App\Services\DocumentNumberService::DOCUMENTS). */
export type NumberDocumentKey =
  | 'hp_agreement'
  | 'hp_invoice'
  | 'hp_opening_invoice'
  | 'hp_opening_agreement'
  | 'hp_reschedule_invoice'
  | 'sales_invoice';

export type ResetPeriod = 'never' | 'yearly' | 'monthly' | 'daily';

export interface NumberFormatInput {
  pattern: string;
  seq_padding: number;
  reset_period: ResetPeriod;
  start_number: number;
  active: boolean;
}

export interface NumberFormat extends NumberFormatInput {
  updated_by: string | null;
  updated_at: string | null;
}

export interface NumberFormatDocument {
  document_key: NumberDocumentKey;
  label: string;
  /** What the number looks like with no format set, e.g. AGR-HQ-20261202-0001. */
  standard_example: string;
  /** null = no format saved: the standard number is used. */
  format: NumberFormat | null;
  /** The number the next document will get in the user's branch. */
  next_example: string;
}

export interface NumberFormatsResponse {
  documents: NumberFormatDocument[];
  tokens: string[];
  reset_periods: ResetPeriod[];
}

export const TOKEN_HELP: Record<string, string> = {
  '{BRANCH}': 'Branch code (each branch gets its own counter)',
  '{YYYY}': 'Year, 4 digits',
  '{YY}': 'Year, 2 digits',
  '{MM}': 'Month, 2 digits',
  '{DD}': 'Day, 2 digits',
  '{SEQ}': 'Running number (required)',
};

export const RESET_LABELS: Record<ResetPeriod, string> = {
  never: 'Never (keeps counting)',
  yearly: 'Every year',
  monthly: 'Every month',
  daily: 'Every day',
};

export function fetchNumberFormats() {
  return api.get<NumberFormatsResponse>('/v1/number-formats');
}

export function previewNumberFormat(key: NumberDocumentKey, input: NumberFormatInput) {
  return api.post<{ example: string }>(`/v1/number-formats/${key}/preview`, { ...input });
}

export function saveNumberFormat(key: NumberDocumentKey, input: NumberFormatInput) {
  return api.put(`/v1/number-formats/${key}`, { ...input });
}

export function removeNumberFormat(key: NumberDocumentKey) {
  return api.delete(`/v1/number-formats/${key}`);
}

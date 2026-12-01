'use client';

import { PencilLine, ShieldAlert } from 'lucide-react';
import type { RecordEditCheck } from '@/lib/record-edit';

/**
 * Shown on the sales invoice / HP agreement form in edit mode: the required reason and,
 * when the record's day-end is closed, the Super Admin override.
 */
export function RecordEditPanel({
  check,
  reason,
  onReasonChange,
  override,
  onOverrideChange,
  effect,
}: {
  check: RecordEditCheck;
  reason: string;
  onReasonChange: (value: string) => void;
  override: boolean;
  onOverrideChange: (value: boolean) => void;
  /** What saving does, in one sentence. */
  effect: string;
}) {
  return (
    <section className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
      <div className="flex items-start gap-3">
        <PencilLine className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
        <div className="text-sm text-amber-900">
          <p className="font-semibold">
            Editing {check.invoice_no}
            {check.edit_count > 0 && <span className="font-normal"> · edited {check.edit_count} time{check.edit_count === 1 ? '' : 's'} before</span>}
          </p>
          <p className="mt-0.5 text-amber-800">{effect}</p>
        </div>
      </div>
      <label className="block">
        <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-amber-800">
          Reason for the edit <span className="text-rose-600">*</span>
        </span>
        <textarea
          value={reason}
          onChange={(event) => onReasonChange(event.target.value)}
          rows={2}
          required
          minLength={3}
          maxLength={500}
          placeholder="e.g. Wrong quantity entered"
          className="w-full rounded-xl border border-amber-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-amber-400 focus:ring-2 focus:ring-amber-100"
        />
      </label>
      {check.day_closed && check.can_override_closed_day && (
        <label className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <input type="checkbox" checked={override} onChange={(event) => onOverrideChange(event.target.checked)} className="mt-0.5" />
          <span>
            <span className="inline-flex items-center gap-1.5 font-semibold"><ShieldAlert className="h-4 w-4" /> Allow closed day-end override (Super Admin)</span>
            <span className="mt-0.5 block text-rose-700">
              The day-end for this date is closed. The reversal and the corrected postings will be dated today, so the closed day&apos;s figures do not change.
            </span>
          </span>
        </label>
      )}
    </section>
  );
}

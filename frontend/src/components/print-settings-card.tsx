'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { LayoutTemplate, LoaderCircle, Printer, RotateCcw, Save } from 'lucide-react';
import { OperationNotice } from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { DOCUMENTS } from '@/lib/print-design/catalog';
import {
  DEFAULT_PRINT_SIZES,
  PAPER_PRESETS,
  fetchPrintSettings,
  presetFor,
  type PrintDocumentKey,
  type PrintSize,
} from '@/lib/print-settings';

type Draft = Record<PrintDocumentKey, PrintSize>;

const FIELDS: { key: 'width_mm' | 'height_mm' | 'margin_y_mm' | 'margin_x_mm'; label: string }[] = [
  { key: 'width_mm', label: 'Width' },
  { key: 'height_mm', label: 'Height (0 = roll)' },
  { key: 'margin_y_mm', label: 'Top/bottom' },
  { key: 'margin_x_mm', label: 'Left/right' },
];

/** Scaled outline of the sheet so the developer can see the shape before printing. */
function PaperPreview({ size }: { size: PrintSize }) {
  const height = size.height_mm > 0 ? size.height_mm : size.width_mm * 1.6;
  const scale = 64 / Math.max(size.width_mm, height);
  return (
    <div className="flex h-[70px] w-[70px] shrink-0 items-center justify-center" aria-hidden>
      <div
        className={`relative bg-white ring-1 ring-slate-300 ${size.height_mm > 0 ? '' : 'border-b-2 border-dashed border-slate-300'}`}
        style={{ width: size.width_mm * scale, height: height * scale }}
      >
        <div
          className="absolute rounded-[1px] bg-indigo-100"
          style={{
            top: size.margin_y_mm * scale,
            bottom: size.margin_y_mm * scale,
            left: size.margin_x_mm * scale,
            right: size.margin_x_mm * scale,
          }}
        />
      </div>
    </div>
  );
}

export interface PrintSettingsCardProps {
  onOpenDesigner?: (documentKey?: string) => void;
}

export function PrintSettingsCard({ onOpenDesigner }: PrintSettingsCardProps = {}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const apply = useCallback((rows: PrintSize[]) => {
    const next = { ...DEFAULT_PRINT_SIZES } as Draft;
    rows.forEach((row) => {
      if (row.key in next) next[row.key] = { ...next[row.key], ...row };
    });
    setDraft(next);
    setSaved(next);
  }, []);

  useEffect(() => {
    void fetchPrintSettings(true).then(apply);
  }, [apply]);

  // Documents that print with a Print Designer layout take their size from the design.
  const [designed, setDesigned] = useState<string[]>([]);
  useEffect(() => {
    api
      .get<{ document_key: string; active: boolean }[]>('/v1/developer/print-designs')
      .then((res) => setDesigned((res.data ?? []).filter((row) => row.active).map((row) => row.document_key)))
      .catch(() => setDesigned([]));
  }, []);

  if (!draft || !saved) {
    return (
      <section className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-10 text-sm text-slate-400">
        <LoaderCircle className="h-4 w-4 animate-spin" /> Loading print settings...
      </section>
    );
  }

  const docs = Object.values(draft);
  const dirty = docs.some((doc) => FIELDS.some((f) => doc[f.key] !== saved[doc.key][f.key]));

  const update = (key: PrintDocumentKey, patch: Partial<PrintSize>) =>
    setDraft((current) => (current ? { ...current, [key]: { ...current[key], ...patch } } : current));

  const choosePreset = (key: PrintDocumentKey, presetId: string) => {
    const preset = PAPER_PRESETS.find((p) => p.id === presetId);
    if (preset) update(key, { width_mm: preset.width_mm, height_mm: preset.height_mm });
  };

  const save = async (documents: Record<string, Partial<Record<string, number | null>>>, message?: string) => {
    setSaving(true);
    try {
      const res = await api.put<PrintSize[]>('/v1/developer/print-settings', { documents });
      apply(res.data ?? []);
      void fetchPrintSettings(true);
      setNotice({ type: 'success', text: message ?? res.message ?? 'Print settings saved.' });
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    } finally {
      setSaving(false);
    }
  };

  const saveAll = () =>
    save(
      Object.fromEntries(
        // A value equal to the default is sent as null, so the document keeps following the default.
        docs.map((doc) => [
          doc.key,
          Object.fromEntries(
            FIELDS.map((f) => {
              const value = Number(doc[f.key]) || 0;
              return [f.key, value === DEFAULT_PRINT_SIZES[doc.key][f.key] ? null : value];
            })
          ),
        ])
      )
    );

  const resetDoc = (key: PrintDocumentKey) =>
    save({ [key]: Object.fromEntries(FIELDS.map((f) => [f.key, null])) }, `${DEFAULT_PRINT_SIZES[key].label} reset to default size.`);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-bold text-slate-950">
            <Printer className="h-4 w-4 text-indigo-600" /> Print Settings
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Paper size for each printed document on this system. Pick a preset or type the size of this client&apos;s
            printer paper / continuous form in millimetres. Height 0 = receipt roll (length follows the content).
            These sizes apply to the standard layouts and are the starting size for new designs.
          </p>
          {onOpenDesigner ? (
            <button
              type="button"
              onClick={() => onOpenDesigner()}
              className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-600 hover:text-indigo-800"
            >
              <LayoutTemplate className="h-4 w-4" /> Open Print Designer to move blocks around, with a live preview
            </button>
          ) : (
            <Link href="/dashboard/developer/print-designer" className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-600 hover:text-indigo-800">
              <LayoutTemplate className="h-4 w-4" /> Open Print Designer to move blocks around, with a live preview
            </Link>
          )}
        </div>
        <button
          type="button"
          disabled={!dirty || saving}
          onClick={() => void saveAll()}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save print settings
        </button>
      </div>

      {notice && (
        <div className="mt-4">
          <OperationNotice type={notice.type}>{notice.text}</OperationNotice>
        </div>
      )}

      <div className="mt-4 divide-y divide-slate-100">
        {docs.map((doc) => {
          const preset = presetFor(doc);
          return (
            <div key={doc.key} className="flex flex-wrap items-center gap-4 py-3">
              <PaperPreview size={doc} />
              <div className="min-w-[180px] flex-1">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">{doc.label}</h3>
                  {doc.customised && (
                    <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold uppercase text-indigo-600">Custom</span>
                  )}
                </div>
                <select
                  value={preset}
                  onChange={(e) => choosePreset(doc.key, e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-700"
                  aria-label={`${doc.label} paper preset`}
                >
                  {PAPER_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                  <option value="custom" disabled>
                    Custom size (type width and height)
                  </option>
                </select>
                {DOCUMENTS.filter((item) => item.paperKey === doc.key && designed.includes(item.key)).map((item) => (
                  <p key={item.key} className="mt-1.5 rounded-lg bg-amber-50 px-2 py-1 text-xs text-amber-800">
                    {item.label} prints with your design, so this size does not apply to it.{' '}
                    {onOpenDesigner ? (
                      <button
                        type="button"
                        onClick={() => onOpenDesigner(item.key)}
                        className="font-bold underline"
                      >
                        Change its size in the designer
                      </button>
                    ) : (
                      <Link href={`/dashboard/developer/print-designer?document=${item.key}`} className="font-bold underline">
                        Change its size in the designer
                      </Link>
                    )}
                  </p>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {FIELDS.map((field) => (
                  <label key={field.key} className="text-[11px] font-semibold text-slate-500">
                    {field.label} (mm)
                    <input
                      type="number"
                      min={0}
                      step={0.5}
                      value={doc[field.key]}
                      onChange={(e) => update(doc.key, { [field.key]: e.target.value === '' ? 0 : Number(e.target.value) })}
                      className="mt-1 block w-24 rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-slate-900"
                    />
                  </label>
                ))}
              </div>
              <button
                type="button"
                disabled={saving || !doc.customised}
                onClick={() => void resetDoc(doc.key)}
                title="Reset to the default size"
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-500 hover:bg-slate-50 disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Default
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

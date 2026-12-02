'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Hash, LoaderCircle, LockKeyhole, RotateCcw, Save, ShieldAlert } from 'lucide-react';
import { OperationField, OperationHeader, OperationNotice } from '@/components/operation-ui';
import { getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import {
  RESET_LABELS,
  TOKEN_HELP,
  fetchNumberFormats,
  previewNumberFormat,
  removeNumberFormat,
  saveNumberFormat,
  type NumberFormatDocument,
  type NumberFormatInput,
  type ResetPeriod,
} from '@/lib/number-formats';

const inputClass =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-50 disabled:text-slate-500';

const TOKENS = Object.keys(TOKEN_HELP);
const RESET_PERIODS = Object.keys(RESET_LABELS) as ResetPeriod[];

function defaultInput(doc: NumberFormatDocument): NumberFormatInput {
  if (doc.format) {
    const { pattern, seq_padding, reset_period, start_number, active } = doc.format;
    return { pattern, seq_padding, reset_period, start_number, active };
  }
  // A starting point that resembles the standard number.
  const prefix = doc.standard_example.split('-')[0];
  return { pattern: `${prefix}-{BRANCH}-{YYYY}-{SEQ}`, seq_padding: 4, reset_period: 'yearly', start_number: 1, active: true };
}

export default function NumberFormatsPage() {
  const { hasPermission, featureEnabled } = useAuth();
  const enabled = featureEnabled('number_formats');
  const canRead = enabled && hasPermission('number-format', 'can_read');
  const [documents, setDocuments] = useState<NumberFormatDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!canRead) return;
    let active = true;
    fetchNumberFormats()
      .then((res) => {
        if (!active) return;
        setDocuments(res.data?.documents ?? []);
        setError('');
      })
      .catch((err) => {
        if (active) setError(getApiErrorMessage(err, 'Could not load number formats.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canRead, reloadKey]);

  const [notice, setNotice] = useState('');
  const reload = useCallback((message: string) => {
    setNotice(message);
    setReloadKey((key) => key + 1);
  }, []);

  if (!enabled) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-16 text-center text-slate-500">
        <LockKeyhole className="mx-auto mb-3 h-8 w-8 text-slate-300" />
        Number formats are not enabled for this system. Contact the vendor to enable them.
      </div>
    );
  }

  if (!canRead) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-16 text-center text-slate-500">
        <ShieldAlert className="mx-auto mb-3 h-8 w-8 text-slate-300" />
        You do not have access to number formats.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Administration"
        title="Number Formats"
        description="Decide how agreement and invoice numbers are built. Documents without a format keep the standard number. Changes apply to new documents only."
        icon={Hash}
      />

      <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600 shadow-sm">
        <p className="mb-2 font-semibold text-slate-800">Tokens you can use</p>
        <ul className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
          {TOKENS.map((token) => (
            <li key={token}>
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-indigo-700">{token}</code>{' '}
              {TOKEN_HELP[token]}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-slate-500">
          Letters, numbers and - / _ . can be used around the tokens. Example: <code>AGR/{'{YYYY}'}/{'{SEQ}'}</code> gives AGR/2026/0001.
          Without {'{BRANCH}'}, all branches share one counter.
        </p>
      </div>

      {error && <OperationNotice type="error">{error}</OperationNotice>}
      {notice && <OperationNotice type="success">{notice}</OperationNotice>}

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-12 text-slate-500">
          <LoaderCircle className="h-5 w-5 animate-spin" /> Loading…
        </div>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {documents.map((doc) => (
            <FormatCard
              // Remount when the saved format changes so the form shows what was saved.
              key={`${doc.document_key}:${doc.format?.updated_at ?? 'standard'}`}
              doc={doc}
              canUpdate={hasPermission('number-format', 'can_update')}
              canDelete={hasPermission('number-format', 'can_delete')}
              onSaved={reload}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function FormatCard({
  doc,
  canUpdate,
  canDelete,
  onSaved,
}: {
  doc: NumberFormatDocument;
  canUpdate: boolean;
  canDelete: boolean;
  onSaved: (message: string) => void;
}) {
  const [input, setInput] = useState<NumberFormatInput>(() => defaultInput(doc));
  const [preview, setPreview] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const patternRef = useRef<HTMLInputElement>(null);
  const isCustom = Boolean(doc.format?.active);

  // Live preview, debounced.
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await previewNumberFormat(doc.document_key, input);
        if (!cancelled) {
          setPreview(res.data?.example ?? '');
          setPreviewError('');
        }
      } catch (err) {
        if (!cancelled) {
          setPreview('');
          setPreviewError(getApiErrorMessage(err, 'Invalid format.'));
        }
      }
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [doc.document_key, input]);

  const set = <K extends keyof NumberFormatInput>(key: K, value: NumberFormatInput[K]) =>
    setInput((current) => ({ ...current, [key]: value }));

  const insertToken = (token: string) => {
    const el = patternRef.current;
    const start = el?.selectionStart ?? input.pattern.length;
    const end = el?.selectionEnd ?? input.pattern.length;
    set('pattern', input.pattern.slice(0, start) + token + input.pattern.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const save = async () => {
    setBusy(true);
    setMessage('');
    try {
      const res = await saveNumberFormat(doc.document_key, input);
      onSaved(`${doc.label}: ${res.message || 'Saved.'}`);
    } catch (err) {
      setMessage(getApiErrorMessage(err, 'Could not save the format.'));
      setBusy(false);
    }
  };

  const reset = async () => {
    if (!window.confirm(`Go back to the standard number (${doc.standard_example}) for ${doc.label}?`)) return;
    setBusy(true);
    setMessage('');
    try {
      const res = await removeNumberFormat(doc.document_key);
      onSaved(`${doc.label}: ${res.message || 'Removed.'}`);
    } catch (err) {
      setMessage(getApiErrorMessage(err, 'Could not remove the format.'));
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{doc.label}</h2>
          <p className="text-xs text-slate-500">
            Next number: <span className="font-mono font-semibold text-slate-800">{doc.next_example}</span>
          </p>
        </div>
        <span
          className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
            isCustom ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-100' : 'bg-slate-100 text-slate-600'
          }`}
        >
          {isCustom ? 'Custom format' : doc.format ? 'Custom (switched off)' : 'Standard'}
        </span>
      </div>

      <OperationField label="Format" required>
        <input
          ref={patternRef}
          className={`${inputClass} font-mono`}
          value={input.pattern}
          maxLength={100}
          disabled={!canUpdate}
          onChange={(e) => set('pattern', e.target.value)}
        />
      </OperationField>
      {canUpdate && (
        <div className="-mt-2 flex flex-wrap gap-1.5">
          {TOKENS.map((token) => (
            <button
              key={token}
              type="button"
              title={TOKEN_HELP[token]}
              onClick={() => insertToken(token)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
            >
              {token}
            </button>
          ))}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <OperationField label="Number digits" help="1 → 0001 with 4 digits">
          <input
            type="number"
            min={1}
            max={10}
            className={inputClass}
            value={input.seq_padding}
            disabled={!canUpdate}
            onChange={(e) => set('seq_padding', Number(e.target.value))}
          />
        </OperationField>
        <OperationField label="Restart counting">
          <select
            className={inputClass}
            value={input.reset_period}
            disabled={!canUpdate}
            onChange={(e) => set('reset_period', e.target.value as ResetPeriod)}
          >
            {RESET_PERIODS.map((period) => (
              <option key={period} value={period}>
                {RESET_LABELS[period]}
              </option>
            ))}
          </select>
        </OperationField>
        <OperationField label="Start from">
          <input
            type="number"
            min={1}
            className={inputClass}
            value={input.start_number}
            disabled={!canUpdate}
            onChange={(e) => set('start_number', Number(e.target.value))}
          />
        </OperationField>
      </div>

      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input
          type="checkbox"
          className="h-4 w-4 rounded border-slate-300 text-indigo-600"
          checked={input.active}
          disabled={!canUpdate}
          onChange={(e) => set('active', e.target.checked)}
        />
        Use this format for new documents
      </label>

      <div className="rounded-xl bg-slate-50 px-3 py-2 text-sm">
        {previewError ? (
          <span className="text-rose-600">{previewError}</span>
        ) : (
          <>
            <span className="text-slate-500">Preview: </span>
            <span className="font-mono font-semibold text-slate-900">{preview || '…'}</span>
            {!input.active && <span className="ml-2 text-xs text-amber-700">(switched off: standard {doc.standard_example} is used)</span>}
          </>
        )}
      </div>

      {message && <OperationNotice type="error">{message}</OperationNotice>}

      {canUpdate && (
        <div className="flex flex-wrap justify-end gap-2">
          {doc.format && canDelete && (
            <button
              type="button"
              onClick={reset}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
            >
              <RotateCcw className="h-4 w-4" /> Use standard number
            </button>
          )}
          <button
            type="button"
            onClick={save}
            disabled={busy || Boolean(previewError)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
          >
            {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save
          </button>
        </div>
      )}
    </section>
  );
}

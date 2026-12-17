'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ClipboardList, Download, FileUp, LoaderCircle, Upload } from 'lucide-react';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { useConfirm } from '@/components/confirm-dialog';
import { OpeningImportReview, type ImportDraft } from '@/components/opening-import-review';
import { OperationHeader, OperationNotice } from '@/components/operation-ui';

type ImportType = {
  type: string;
  label: string;
  columns: string[];
  /** The user's uploaded rows that are not published yet. */
  draft: { rows: number; file_name: string; updated_at: string } | null;
};
type Result = { ok: boolean; message: string };

/** Order to import in: master data first, then the balances that refer to it. */
const ORDER = ['customers', 'guarantors', 'suppliers', 'stock', 'customer_balances', 'supplier_balances', 'cheques', 'advances'];

const NOTES: Record<string, string> = {
  customers: 'Codes are created by the system. Later sheets can refer to customers by NIC.',
  guarantors: 'Codes are created by the system.',
  suppliers: 'Type is normal or service (normal when empty). Later sheets can refer to suppliers by exact name.',
  stock: 'store = store name. serial_numbers separated by commas. Non-batch items take the cost given only while they have no stock.',
  customer_balances: 'Give customer_code or customer_nic.',
  supplier_balances: 'Give supplier_code or supplier_name.',
  cheques: 'bank_name and branch (code or name) as set up under Banks & Branches.',
  advances: 'Give customer_code or customer_nic.',
};

export default function OpeningImportPage() {
  const { user, hasPermission } = useAuth();
  const confirm = useConfirm();
  const canRead = hasPermission('opening-balances', 'can_read');
  const canCreate = hasPermission('opening-balances', 'can_create');
  const [types, setTypes] = useState<ImportType[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [review, setReview] = useState<{ type: ImportType; draft: ImportDraft } | null>(null);
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});

  const loadTypes = useCallback(() => {
    api
      .get<ImportType[]>('/v1/opening-balances/import-types')
      .then((response) => {
        const list = response.data ?? [];
        setTypes([...list].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type)));
      })
      .catch((loadError) => setError(getApiErrorMessage(loadError)));
  }, []);

  useEffect(() => {
    if (user && canRead) loadTypes();
  }, [canRead, loadTypes, user]);

  /** Opens the review screen with a new upload, or with the saved draft when no file is given. */
  async function openReview(type: ImportType, file?: File) {
    const path = `/v1/opening-balances/import/${type.type}/draft`;
    setBusy(type.type);
    try {
      let response;
      if (file) {
        const form = new FormData();
        form.append('file', file);
        response = await api.postForm<ImportDraft>(path, form);
      } else {
        response = await api.get<ImportDraft>(path);
      }
      setResults({});
      if (response.data) setReview({ type, draft: response.data });
    } catch (openError) {
      setResults((current) => ({ ...current, [type.type]: { ok: false, message: getApiErrorMessage(openError) } }));
      loadTypes();
    } finally {
      setBusy(null);
    }
  }

  async function upload(type: ImportType, file: File) {
    if (type.draft) {
      const accepted = await confirm({
        title: 'Replace the unpublished rows?',
        message: `${type.draft.rows} row(s) from ${type.draft.file_name} are waiting for review. Uploading ${file.name} removes them.`,
        confirmLabel: 'Replace',
        tone: 'warning',
      });
      if (!accepted) return;
    }
    await openReview(type, file);
  }

  function closeReview(result?: Record<string, Result>) {
    setReview(null);
    setResults(result ?? {});
    loadTypes();
  }

  async function template(type: ImportType) {
    try {
      await api.download(`/v1/opening-balances/import/${type.type}/template`, `opening-${type.type}-template.csv`);
    } catch (downloadError) {
      setError(getApiErrorMessage(downloadError));
    }
  }

  if (!canRead) {
    return <OperationNotice type="warning">You do not have permission to view opening balances.</OperationNotice>;
  }

  if (review) {
    const { type, draft } = review;
    return (
      <OpeningImportReview
        type={type.type}
        label={type.label}
        columns={type.columns}
        draft={draft}
        onClose={() => closeReview()}
        onPublished={(message) => closeReview({ [type.type]: { ok: true, message } })}
      />
    );
  }

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Opening Balances"
        title="Bulk Import (Excel / CSV)"
        icon={FileUp}
        description="Upload go-live data from a spreadsheet instead of typing it in. After uploading you review the rows: correct, remove or add records, then publish. Each row is checked exactly like the entry screen, and nothing is saved to the database until you publish."
      />

      {error && <OperationNotice type="error">{error}</OperationNotice>}
      <OperationNotice type="warning">
        Import in the order shown: customers, guarantors and suppliers first, then stock and the balances that refer to them. Use an Excel file (.xlsx, .xls, .xlsm), .ods, .csv, .tsv or .txt with the template&apos;s header row; only the first sheet is read, and columns marked * are required. Dates as YYYY-MM-DD. Names or codes that are not found (store, item, customer, supplier, bank, branch) can be matched to the right record after uploading. Opening HP agreements and seized goods are entered on their own pages.
      </OperationNotice>

      <div className="grid gap-4 lg:grid-cols-2">
        {types.map((type, index) => {
          const result = results[type.type];
          return (
            <div key={type.type} className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">{index + 1}. {type.label}</h2>
                  <p className="mt-1 text-xs text-slate-500">{NOTES[type.type]}</p>
                </div>
                <button type="button" onClick={() => template(type)} className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:border-indigo-200 hover:text-indigo-700">
                  <Download className="h-3.5 w-3.5" /> Template
                </button>
              </div>
              <p className="mt-3 break-words font-mono text-[11px] leading-5 text-slate-500">{type.columns.join(', ')}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <input
                  ref={(element) => { inputs.current[type.type] = element; }}
                  type="file"
                  accept=".xlsx,.xls,.xlsm,.ods,.csv,.tsv,.txt"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = ''; // Lets the same file be chosen again.
                    if (file) void upload(type, file);
                  }}
                />
                <button
                  type="button"
                  disabled={!canCreate || busy !== null}
                  onClick={() => inputs.current[type.type]?.click()}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {busy === type.type ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  {busy === type.type ? 'Reading…' : 'Upload file'}
                </button>
                {type.draft && (
                  <button
                    type="button"
                    disabled={!canCreate || busy !== null}
                    onClick={() => void openReview(type)}
                    title={type.draft.file_name}
                    className="inline-flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-700 hover:bg-amber-100 disabled:opacity-60"
                  >
                    <ClipboardList className="h-4 w-4" /> Continue review ({type.draft.rows.toLocaleString()} rows)
                  </button>
                )}
              </div>
              {result && (
                <div className="mt-4">
                  <OperationNotice type={result.ok ? 'success' : 'error'}>{result.message}</OperationNotice>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

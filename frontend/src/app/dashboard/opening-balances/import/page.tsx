'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, FileUp, LoaderCircle, Upload } from 'lucide-react';
import { ApiError, api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { OperationHeader, OperationNotice } from '@/components/operation-ui';

type ImportType = { type: string; label: string; columns: string[] };
type RowError = { row: number; messages: string[] };
type Result = { type: string; ok: boolean; message: string; rowErrors: RowError[] };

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
  const canRead = hasPermission('opening-balances', 'can_read');
  const canCreate = hasPermission('opening-balances', 'can_create');
  const [types, setTypes] = useState<ImportType[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, Result>>({});
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => {
    if (!user || !canRead) return;
    api
      .get<ImportType[]>('/v1/opening-balances/import-types')
      .then((response) => {
        const list = response.data ?? [];
        setTypes([...list].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type)));
      })
      .catch((loadError) => setError(getApiErrorMessage(loadError)));
  }, [canRead, user]);

  async function upload(type: ImportType, file: File) {
    setBusy(type.type);
    const form = new FormData();
    form.append('file', file);
    try {
      const response = await api.postForm<{ imported: number }>(`/v1/opening-balances/import/${type.type}`, form);
      setResults((current) => ({ ...current, [type.type]: { type: type.type, ok: true, message: response.message, rowErrors: [] } }));
    } catch (uploadError) {
      const rowErrors = uploadError instanceof ApiError
        ? ((uploadError.data as { row_errors?: RowError[] } | undefined)?.row_errors ?? [])
        : [];
      setResults((current) => ({ ...current, [type.type]: { type: type.type, ok: false, message: getApiErrorMessage(uploadError), rowErrors } }));
    } finally {
      setBusy(null);
      const input = inputs.current[type.type];
      if (input) input.value = '';
    }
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

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Opening Balances"
        title="Bulk Import (Excel / CSV)"
        icon={FileUp}
        description="Upload go-live data from a spreadsheet instead of typing it in. Each row is checked exactly like the entry screen. If any row has a problem, nothing from that file is saved and every problem row is listed by its line number, so fix the file and upload it again."
      />

      {error && <OperationNotice type="error">{error}</OperationNotice>}
      <OperationNotice type="warning">
        Import in the order shown: customers, guarantors and suppliers first, then stock and the balances that refer to them. Use .xlsx (first sheet) or .csv with the template&apos;s header row; columns marked * are required. Dates as YYYY-MM-DD. Opening HP agreements and seized goods are entered on their own pages.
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
              <div className="mt-4">
                <input
                  ref={(element) => { inputs.current[type.type] = element; }}
                  type="file"
                  accept=".xlsx,.csv"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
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
                  {busy === type.type ? 'Importing…' : 'Upload file'}
                </button>
              </div>
              {result && (
                <div className="mt-4">
                  <OperationNotice type={result.ok ? 'success' : 'error'}>{result.message}</OperationNotice>
                  {result.rowErrors.length > 0 && (
                    <div className="mt-2 max-h-64 overflow-y-auto rounded-xl border border-rose-100">
                      <table className="min-w-full text-xs">
                        <thead className="sticky top-0 bg-rose-50 text-left font-semibold text-rose-700">
                          <tr><th className="px-3 py-2">Line</th><th className="px-3 py-2">Problem</th></tr>
                        </thead>
                        <tbody className="divide-y divide-rose-50">
                          {result.rowErrors.map((rowError) => (
                            <tr key={rowError.row}>
                              <td className="px-3 py-1.5 font-mono text-slate-600">{rowError.row}</td>
                              <td className="px-3 py-1.5 text-slate-700">{rowError.messages.join(' ')}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

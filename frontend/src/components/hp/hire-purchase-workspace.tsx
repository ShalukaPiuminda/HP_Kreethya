'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRightLeft,
  Banknote,
  Calculator,
  CalendarClock,
  CalendarDays,
  Eye,
  FileText,
  Hash,
  History,
  Layers,
  MapPin,
  PencilLine,
  Percent,
  Phone,
  Plus,
  Printer,
  RotateCcw,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Truck,
  UserCheck,
  UserRound,
  Users,
  Wallet,
  Warehouse,
} from 'lucide-react';
import {
  LoadingTableRow,
  OperationActions,
  OperationField,
  OperationHeader,
  OperationMetric,
  OperationModal,
  OperationNotice,
  StatusPill,
} from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { BranchBadge } from '@/components/branch-switcher';
import { useBranchScope } from '@/lib/branch-scope';
import { useUrlQuery } from '@/lib/url-query';
import {
  type HpAgreement,
  type HpInstallment,
  type HpOptions,
  type HpPayment,
  type HpSchemeTerms,
  type HpSummary,
  installmentSplits,
  money,
  paymentReceiptNo,
  schemeOptions,
  schemeTermsError,
  schemeTermsFrom,
  schemeTermsPayload,
  shortDate,
  today,
} from '@/lib/hp';
import { CustomSchemeTerms } from '@/components/hp/custom-scheme-terms';
import { useAuth } from '@/lib/auth-context';
import { smsNote } from '@/lib/sms';
import { ChequeEntryFields } from '@/components/cheque-entry-fields';
import { HP_EDIT_MODULE } from '@/lib/record-edit';
import { SearchSelect } from '@/components/search-select';
import { lineWarranties, warrantySummary } from '@/lib/warranty';
import {
  Badge,
  Field,
  fieldClass,
  FormSection,
  IconSlot,
  iconInputClass,
  StickyFormFooter,
  SummaryCard,
  SummaryHighlight,
  SummaryRow,
} from '@/components/invoice-form-ui';
import { IssueSeizureOrderModal } from '@/components/dashboard/hp-seizure-panel';
import { HP_RESCHEDULE_MODULE, type ReschedulePreview, seizurePrintPath } from '@/lib/hp-seizures';
import { dueDayFromDate, termsFromAgreement, useInterestOnDocumentCharge } from '@/components/hp/hp-form-shared';
import { hpFormOptions, hpFormResult } from '@/lib/hp-options';

/**
 * HP Agreements screen. With openingOnly (Opening Balances → Opening HP Agreements) it lists only
 * agreements brought in from the old system and offers only the Opening HP form.
 */
export function HirePurchaseWorkspace({ openingOnly = false }: { openingOnly?: boolean } = {}) {
  const { hasPermission, featureEnabled, isSuperAdmin, isDeveloper } = useAuth();
  // Managers may list several branches' agreements; another branch's agreement opens read only.
  const { withBranches } = useBranchScope();
  const [agreements, setAgreements] = useState<HpAgreement[]>([]);
  const [options, setOptions] = useState<HpOptions | null>(null);
  const [summary, setSummary] = useState<HpSummary | null>(null);
  const [selected, setSelected] = useState<HpAgreement | null>(null);
  const [search, setSearch] = useState('');
  useUrlQuery(setSearch);
  // Opens the agreement linked from a notification (e.g. "Collection submitted" → ?agreement=123).
  useUrlQuery((value) => {
    const id = Number(value);
    if (id) void openAgreement(id);
  }, 'agreement');
  const [status, setStatus] = useState('');
  /** '' all, 'opening' only agreements brought in from the old system, 'new' only those created here. */
  const [agreementType, setAgreementType] = useState<'' | 'opening' | 'new'>(openingOnly ? 'opening' : '');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [action, setAction] = useState<AgreementAction | null>(null);
  const router = useRouter();

  // The agreement list depends on search/status; options and summary do not,
  // so typing in the search box only refetches the list.
  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const query = new URLSearchParams();
      if (search) query.set('search', search);
      if (status) query.set('status', status);
      if (agreementType) query.set('type', agreementType);
      const listPath = query.toString() ? `/v1/hp?${query}` : '/v1/hp';
      const list = await api.getAll<HpAgreement>(withBranches(listPath));
      setAgreements(list.data || []);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error, 'Unable to load hire purchase agreements.') });
    } finally {
      setLoading(false);
    }
  }, [search, status, agreementType, withBranches]);

  const loadMeta = useCallback(async () => {
    try {
      const [optionResponse, summaryResponse] = await Promise.all([
        hpFormOptions.load(),
        api.get<HpSummary>('/v1/hp/summary'),
      ]);
      setOptions(optionResponse);
      setSummary(summaryResponse.data || null);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error, 'Unable to load hire purchase agreements.') });
    }
  }, []);

  /** Full refresh (after saves): list, options and summary. */
  const load = useCallback(async () => {
    await Promise.all([loadList(), loadMeta()]);
  }, [loadList, loadMeta]);

  useEffect(() => {
    const timer = window.setTimeout(loadMeta, 0);
    return () => window.clearTimeout(timer);
  }, [loadMeta]);

  useEffect(() => {
    // Debounce only while typing a search; the initial/status load runs immediately.
    const timer = window.setTimeout(loadList, search ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [loadList, search]);

  // Back from a form page (new / edit / opening HP): show what was saved.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const result = hpFormResult.take();
      if (!result) return;
      setSelected(result.agreement);
      setNotice({ type: 'success', text: result.text });
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  // Opened from the installment form (collectDownPaymentPath): go straight to the down payment form.
  const canUpdate = hasPermission('hire-purchase', 'can_update');
  useEffect(() => {
    const timer = window.setTimeout(async () => {
      const url = new URL(window.location.href);
      const id = Number(url.searchParams.get('collect_down_payment'));
      if (!id) return;
      // Removed so a refresh does not open the form again.
      url.searchParams.delete('collect_down_payment');
      window.history.replaceState(null, '', url);
      try {
        const agreement = (await api.get<HpAgreement>(`/v1/hp/${id}`)).data;
        if (!agreement) return;
        setSelected(agreement);
        if (canUpdate && !agreement.read_only_other_branch && agreement.status === 'active' && Number(agreement.down_payment_outstanding || 0) > 0) {
          setAction('downpayment');
        }
      } catch (error) {
        setNotice({ type: 'error', text: getApiErrorMessage(error) });
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [canUpdate]);

  async function openAgreement(id: number) {
    try {
      const response = await api.get<HpAgreement>(`/v1/hp/${id}`);
      setSelected(response.data || null);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    }
  }

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow={openingOnly ? 'Opening Balances' : 'Credit Operations'}
        title={openingOnly ? 'Opening HP Agreements' : 'Hire Purchase Agreements'}
        description={openingOnly
          ? 'Running agreements brought in from the old system: paid instalments, arrears and previous penalty. The outstanding posts Dr HP Receivable / Cr 3001 Opening Balance Equity; stock is not touched.'
          : 'Create stock-backed contracts, import opening agreements, review repayment schedules, manage returns, and settle agreements through pay-at-once.'}
        icon={ScrollText}
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
          {hasPermission('hire-purchase', 'can_create') ? (
            <div className="flex flex-wrap gap-2">
              <Link href={openingOnly ? '/dashboard/opening-balances/hp/new' : '/dashboard/hire-purchase/opening'} className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-white px-4 py-2.5 text-sm font-semibold text-indigo-700 hover:bg-indigo-50">
                <Plus className="h-4 w-4" /> Opening HP
              </Link>
              {!openingOnly && <Link href="/dashboard/hire-purchase/new" className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-200 hover:bg-indigo-700">
                <Plus className="h-4 w-4" /> New agreement
              </Link>}
            </div>
          ) : null}
          </div>
        }
      />

      {notice && <OperationNotice type={notice.type}>{notice.text}</OperationNotice>}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <OperationMetric label="Active agreements" value={String(summary?.active_agreements || 0)} tone="indigo" />
        <OperationMetric label="Outstanding" value={money(summary?.total_outstanding)} tone="amber" />
        <OperationMetric label="Collected" value={money(summary?.total_collected)} tone="emerald" />
        <OperationMetric label="Overdue installments" value={String(summary?.overdue_installments || 0)} tone={summary?.overdue_installments ? 'rose' : 'slate'} />
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row">
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search agreement, customer, NIC or mobile no." className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-indigo-400" />
          <select value={status} onChange={(event) => setStatus(event.target.value)} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm">
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="completed">Completed</option>
            <option value="converted">Converted</option>
            <option value="returned">Returned</option>
            <option value="seized">Seized</option>
            <option value="rescheduled">Rescheduled</option>
          </select>
          {!openingOnly && <div className="inline-flex shrink-0 rounded-xl border border-slate-200 bg-slate-50 p-1 text-sm" role="group" aria-label="Agreement type">
            {([['', 'All'], ['new', 'New HP'], ['opening', 'Opening HP']] as const).map(([value, label]) => (
              <button
                key={value || 'all'}
                type="button"
                onClick={() => setAgreementType(value)}
                aria-pressed={agreementType === value}
                className={`rounded-lg px-3 py-1.5 font-semibold transition ${agreementType === value ? 'bg-white text-indigo-700 shadow-sm ring-1 ring-inset ring-slate-200' : 'text-slate-500 hover:text-slate-700'}`}
              >
                {label}
              </button>
            ))}
          </div>}
        </div>
        <div className="content-scrollbar overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3">Agreement</th>
                <th className="px-5 py-3">Customer</th>
                <th className="px-5 py-3">Contract</th>
                <th className="px-5 py-3">Outstanding</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={6} label="Loading agreements..." />
              ) : agreements.length === 0 ? (
                <tr><td colSpan={6} className="px-5 py-14 text-center text-slate-400">No agreements match this view.</td></tr>
              ) : agreements.map((agreement) => (
                <tr key={agreement.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-4">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900">{agreement.agreement_no}<BranchBadge code={agreement.BC} /></div>
                    <div className="text-xs text-slate-500">{shortDate(agreement.invoice_date)} · {agreement.schema_type}</div>
                    {agreement.is_opening && (
                      <div
                        className="mt-1 mr-1 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200"
                        title={agreement.opening_reference_no ? `Old agreement no. ${agreement.opening_reference_no}` : 'Brought in from the old system'}
                      >
                        <History className="h-3 w-3" />
                        Opening HP
                      </div>
                    )}
                    {(agreement.edit_count ?? 0) > 0 && (
                      <div
                        className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700"
                        title={agreement.last_edited_by ? `Last edited by ${agreement.last_edited_by}` : undefined}
                      >
                        <PencilLine className="h-3 w-3" />
                        Edited{(agreement.edit_count ?? 0) > 1 ? ` ×${agreement.edit_count}` : ''}
                      </div>
                    )}
                  </td>
                  <td className="px-5 py-4"><div className="font-medium text-slate-800">{agreement.customer_name}</div><div className="text-xs text-slate-500">{[agreement.customer_nic, agreement.customer_phone].filter(Boolean).join(' · ')}</div></td>
                  <td className="px-5 py-4 font-medium">{money(agreement.contract_amount)}</td>
                  <td className="px-5 py-4 font-semibold text-amber-700">{money(agreement.outstanding_amount)}</td>
                  <td className="px-5 py-4"><StatusPill status={agreement.status} /></td>
                  <td className="px-5 py-4 text-right">
                    <button onClick={() => openAgreement(agreement.id)} className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-indigo-600 hover:bg-indigo-50"><Eye className="h-4 w-4" /> View</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {selected && (
        <AgreementDetail
          agreement={selected}
          // Another branch's agreement is view only: switch branch to work on it.
          canUpdate={!selected.read_only_other_branch && hasPermission('hire-purchase', 'can_update')}
          canEdit={!selected.read_only_other_branch && featureEnabled('hp_agreement_edit') && hasPermission(HP_EDIT_MODULE, 'can_update')}
          canReschedule={!selected.read_only_other_branch && hasPermission(HP_RESCHEDULE_MODULE, 'can_create')}
          // Issuing a seizing order is restricted to the developer and Super Admin accounts.
          canSeize={!selected.read_only_other_branch && (isDeveloper || isSuperAdmin)}
          onEdit={() => router.push(`/dashboard/hire-purchase/${selected.id}/edit`)}
          onClose={() => setSelected(null)}
          onAction={setAction}
          onOpenAgreement={(id) => void openAgreement(id)}
        />
      )}

      {selected && action === 'reschedule' && options && (
        <RescheduleModal
          agreement={selected}
          options={options}
          onClose={() => setAction(null)}
          onSaved={(agreement, message) => {
            setAction(null);
            setSelected(agreement);
            setNotice({ type: 'success', text: message || `Balance rescheduled to ${agreement.agreement_no}.` });
            load();
          }}
        />
      )}

      {selected && action === 'seize' && (
        <IssueSeizureOrderModal
          target={{
            id: selected.id,
            agreement_no: selected.agreement_no,
            customer_name: selected.customer_name,
            outstanding: Number(selected.outstanding_amount || 0) + Number(selected.down_payment_outstanding || 0),
          }}
          onClose={() => setAction(null)}
          onIssued={(seizure) => {
            setAction(null);
            router.push(seizurePrintPath(seizure.seizure_no));
          }}
        />
      )}

      {selected && action === 'downpayment' && options && (
        <DownPaymentModal
          agreement={selected}
          options={options}
          onClose={() => setAction(null)}
          onSaved={(agreement, message) => {
            setAction(null);
            setSelected(agreement);
            setNotice({ type: 'success', text: `Down payment collected.${smsNote(message)}` });
            load();
          }}
        />
      )}

      {selected && (action === 'convert' || action === 'return') && options && (
        <AgreementActionModal
          agreement={selected}
          action={action}
          options={options}
          onClose={() => setAction(null)}
          onSaved={(agreement, message) => {
            setAction(null);
            setSelected(agreement);
            setNotice({ type: 'success', text: action === 'convert' ? `Agreement paid at once.${smsNote(message)}` : 'Agreement return posted.' });
            load();
          }}
        />
      )}
    </div>
  );
}

type AgreementAction = 'convert' | 'return' | 'downpayment' | 'reschedule' | 'seize';

function AgreementDetail({ agreement, canUpdate, canEdit, canReschedule, canSeize, onEdit, onClose, onAction, onOpenAgreement }: { agreement: HpAgreement; canUpdate: boolean; canEdit: boolean; canReschedule: boolean; canSeize: boolean; onEdit: () => void; onClose: () => void; onAction: (action: AgreementAction) => void; onOpenAgreement: (id: number) => void }) {
  const downPaymentDue = Number(agreement.down_payment_outstanding || 0);
  const downPaymentAgreed = Number(agreement.down_payment || 0);
  const openSeizure = agreement.seizures?.find((seizure) => seizure.status === 'ordered');
  const isActive = agreement.status === 'active';
  const splits = installmentSplits(agreement);
  const [paymentsFor, setPaymentsFor] = useState<HpInstallment | null>(null);
  return (
    <>
    <OperationModal title={agreement.agreement_no} description={`${agreement.customer_name} · ${agreement.customer_nic}`} onClose={onClose} width="max-w-6xl">
      <div className="space-y-6 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3"><StatusPill status={agreement.status} />{agreement.is_opening && <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700">Opening HP</span>}<div className="flex flex-wrap gap-2"><Link href={`/dashboard/hire-purchase/${agreement.id}/print/agreement`} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700"><Printer className="h-4 w-4" /> Agreement</Link><Link href={`/dashboard/hire-purchase/${agreement.id}/print/downpayment`} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700"><Printer className="h-4 w-4" /> Down payment</Link><Link href={`/dashboard/hire-purchase/${agreement.id}/print/invoice`} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700"><Printer className="h-4 w-4" /> Invoice</Link><Link href={`/dashboard/hire-purchase/${agreement.id}/delivery-order`} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700"><Truck className="h-4 w-4" /> Delivery Order</Link>{canEdit && agreement.status === 'active' && !agreement.is_opening && <button onClick={onEdit} className="inline-flex items-center gap-2 rounded-xl border border-amber-200 px-4 py-2 text-sm font-semibold text-amber-700 hover:bg-amber-50 disabled:opacity-50"><PencilLine className="h-4 w-4" /> Edit agreement</button>}{canUpdate && agreement.status === 'active' && <><button onClick={() => onAction('convert')} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white"><ArrowRightLeft className="h-4 w-4" /> Pay at once</button><button onClick={() => onAction('return')} className="inline-flex items-center gap-2 rounded-xl border border-rose-200 px-4 py-2 text-sm font-semibold text-rose-700"><RotateCcw className="h-4 w-4" /> Return agreement</button></>}</div></div>
        {isActive && !openSeizure && (canReschedule || canSeize) && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {canReschedule && (
              <button onClick={() => onAction('reschedule')} className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 px-4 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50"><CalendarClock className="h-4 w-4" /> Reschedule balance</button>
            )}
            {canSeize && (
              <button onClick={() => onAction('seize')} className="inline-flex items-center gap-2 rounded-xl border border-rose-200 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50"><ShieldAlert className="h-4 w-4" /> Issue seizing order</button>
            )}
          </div>
        )}
        {openSeizure && (
          <OperationNotice type="warning">
            Seizing order <Link href={seizurePrintPath(openSeizure.seizure_no)} className="font-semibold underline">{openSeizure.seizure_no}</Link> was issued on {shortDate(openSeizure.order_date)}. Collect the goods or cancel the order on the <Link href="/dashboard/hp-seizures" className="font-semibold underline">Seized Items</Link> page.
          </OperationNotice>
        )}
        {(agreement.rescheduled_from || agreement.rescheduled_to) && (
          <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-xl border border-indigo-100 bg-indigo-50/60 px-4 py-3 text-sm text-slate-700">
            {agreement.rescheduled_from && (
              <span>Rescheduled from <button onClick={() => onOpenAgreement(agreement.rescheduled_from!.id)} className="font-semibold text-indigo-700 underline">{agreement.rescheduled_from.agreement_no}</button></span>
            )}
            {agreement.rescheduled_to && (
              <span>Balance moved to <button onClick={() => onOpenAgreement(agreement.rescheduled_to!.id)} className="font-semibold text-indigo-700 underline">{agreement.rescheduled_to.agreement_no}</button></span>
            )}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"><OperationMetric label="Contract" value={money(agreement.contract_amount)} /><OperationMetric label="Advance used" value={money(agreement.advance_applied)} tone="emerald" /><OperationMetric label="Down-payment due" value={money(agreement.down_payment_outstanding)} tone={Number(agreement.down_payment_outstanding) ? 'rose' : 'slate'} /><OperationMetric label="Installment outstanding" value={money(agreement.outstanding_amount)} tone="amber" /><OperationMetric label="Monthly target" value={money(agreement.instalment)} tone="indigo" /></div>
        {downPaymentDue > 0 && (
          <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-rose-200 bg-rose-50/70 px-5 py-4">
            <div>
              <h3 className="flex items-center gap-2 font-bold text-rose-900"><AlertTriangle className="h-4 w-4" /> Down payment balance</h3>
              <div className="mt-1.5 flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-600">
                <span>Agreed <span className="font-semibold tabular-nums text-slate-900">{money(downPaymentAgreed)}</span></span>
                <span>Received <span className="font-semibold tabular-nums text-emerald-700">{money(Math.max(0, downPaymentAgreed - downPaymentDue))}</span></span>
                <span>Remaining <span className="font-bold tabular-nums text-rose-700">{money(downPaymentDue)}</span></span>
              </div>
            </div>
            {canUpdate && agreement.status === 'active' && (
              <button onClick={() => onAction('downpayment')} className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700"><Banknote className="h-4 w-4" /> Collect down payment</button>
            )}
          </section>
        )}
        <section><h3 className="mb-3 font-bold text-slate-900">Items</h3><div className="overflow-hidden rounded-xl border border-slate-200"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr><th className="px-4 py-3">Item</th><th className="px-4 py-3">Batch</th><th className="px-4 py-3">Qty</th><th className="px-4 py-3">Value</th></tr></thead><tbody className="divide-y divide-slate-100">{agreement.details.map((detail) => <tr key={detail.id}><td className="px-4 py-3"><div className="font-medium">{detail.item_code}</div><div className="text-xs text-slate-500">{detail.item_description}</div>{(() => { const text = warrantySummary(lineWarranties(agreement.warranties, detail.item_code, detail.serial_numbers, detail.batch_no)); return text ? <div className={`mt-0.5 text-xs font-semibold ${text === 'Warranty cancelled' ? 'text-rose-600' : 'text-emerald-700'}`}>{text}</div> : null; })()}</td><td className="px-4 py-3">{detail.batch_no || '—'}</td><td className="px-4 py-3">{detail.qty}</td><td className="px-4 py-3">{money(detail.net_value)}</td></tr>)}</tbody></table></div></section>
        <section><h3 className="mb-3 font-bold text-slate-900">Repayment schedule</h3><div className="content-scrollbar max-h-80 overflow-auto rounded-xl border border-slate-200"><table className="w-full text-sm"><thead className="sticky top-0 bg-slate-50 text-center text-xs uppercase text-slate-500"><tr><th className="px-4 py-3">No.</th><th className="px-4 py-3">Due</th><th className="px-4 py-3">Target</th><th className="px-4 py-3">Capital</th><th className="px-4 py-3">Interest</th><th className="px-4 py-3">Balance</th><th className="px-4 py-3">Status</th></tr></thead><tbody className="divide-y divide-slate-100 text-center">{agreement.instalments.map((installment) => <tr key={installment.id}><td className="px-4 py-3">#{installment.instalment_no}</td><td className="px-4 py-3">{shortDate(installment.instalment_date)}</td><td className="px-4 py-3">{money(installment.base_amount)}</td><td className="px-4 py-3">{splits ? money(splits.get(installment.id)?.capital) : '—'}</td><td className="px-4 py-3">{splits ? money(splits.get(installment.id)?.interest) : '—'}</td><td className="px-4 py-3 font-semibold">{money(installment.balance_amount)}</td><td className="px-4 py-3"><div className="flex items-center justify-center gap-2"><StatusPill status={installment.status} /><span className="inline-flex h-6 w-6 shrink-0 items-center justify-center">{installment.payments.length > 0 && <button type="button" onClick={() => setPaymentsFor(installment)} title="View payments" className="inline-flex h-6 w-6 items-center justify-center rounded-full border-0 bg-indigo-50 text-indigo-600 outline-none transition hover:bg-indigo-100"><Eye className="h-3.5 w-3.5" /></button>}</span></div></td></tr>)}</tbody></table></div></section>
        {agreement.agreement_note && <section><h3 className="mb-3 font-bold text-slate-900">Note</h3><p className="whitespace-pre-wrap break-words rounded-xl border border-slate-200 px-4 py-3 text-sm text-slate-700">{agreement.agreement_note}</p></section>}
        <section><h3 className="mb-3 font-bold text-slate-900">Agreement timeline</h3><div className="space-y-3">{agreement.histories.map((history) => <div key={history.id} className="flex gap-3 rounded-xl border border-slate-200 p-4"><span className="mt-1 h-2.5 w-2.5 rounded-full bg-indigo-500" /><div><div className="text-sm font-semibold capitalize text-slate-900">{history.event.replaceAll('_', ' ')}</div><div className="text-xs text-slate-500">{shortDate(history.event_date)} · {history.UID}</div>{history.description && <p className="mt-1 text-sm text-slate-600">{history.description}</p>}</div></div>)}</div></section>
      </div>
    </OperationModal>
    {paymentsFor && <InstallmentPaymentsModal installment={paymentsFor} onClose={() => setPaymentsFor(null)} />}
    </>
  );
}

/** Where a payment came from: a GPS-verified field visit (with a Directions link), or a desk/office collection with no location. */
function paymentLocation(payment: HpPayment) {
  const visit = payment.submission?.visit;
  if (!visit) return null;
  const lat = visit.actual_latitude ?? visit.customer_latitude;
  const lng = visit.actual_longitude ?? visit.customer_longitude;
  if (lat == null || lng == null) return null;
  return { lat, lng, distance: visit.distance_from_customer };
}

function InstallmentPaymentsModal({ installment, onClose }: { installment: HpInstallment; onClose: () => void }) {
  return (
    <OperationModal title={`Installment #${installment.instalment_no} payments`} description={`Due ${shortDate(installment.instalment_date)}`} onClose={onClose} width="max-w-2xl">
      <div className="space-y-3 p-6">
        {installment.payments.length === 0 ? (
          <p className="text-sm text-slate-500">No payments recorded yet.</p>
        ) : (
          installment.payments.map((payment) => {
            const location = paymentLocation(payment);
            const reversed = payment.status === 'returned';
            return (
              <div key={payment.id} className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 ${reversed ? 'border-rose-200 bg-rose-50/40' : 'border-slate-200'}`}>
                <div>
                  <div className="flex items-center gap-2">
                    <span className={`font-semibold ${reversed ? 'text-slate-500 line-through' : 'text-slate-900'}`}>{money(payment.total_amount)}</span>
                    {reversed && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-700">Reversed</span>}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">{shortDate(payment.payment_date)} · {paymentReceiptNo(payment)} · <span className="capitalize">{payment.payment_method}</span></div>
                  {reversed && payment.return_reason && <div className="mt-1 text-xs text-rose-700">Reason: {payment.return_reason}</div>}
                </div>
                {location ? (
                  <a href={`https://www.google.com/maps/dir/?api=1&destination=${location.lat},${location.lng}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 underline">
                    <MapPin className="h-3.5 w-3.5" /> Directions
                    {location.distance != null && <span className="font-normal text-slate-400">({Number(location.distance).toFixed(0)}m from customer)</span>}
                  </a>
                ) : (
                  <span className="text-xs text-slate-400">{payment.submission ? 'Location not recorded' : 'Collected at the office'}</span>
                )}
              </div>
            );
          })
        )}
      </div>
    </OperationModal>
  );
}

function AgreementActionModal({ agreement, action, options, onClose, onSaved }: { agreement: HpAgreement; action: 'convert' | 'return'; options: HpOptions; onClose: () => void; onSaved: (agreement: HpAgreement, message?: string) => void }) {
  const showPaidInterest = useAuth().featureEnabled('paid_interest_on_pay_at_once');
  const [date, setDate] = useState(today());
  const [discount, setDiscount] = useState('0');
  const installmentOutstanding = Number(agreement.outstanding_amount || 0);
  const downPaymentDue = Number(agreement.down_payment_outstanding || 0);
  // Any unpaid down payment is settled together with the installments.
  const outstanding = Math.round((installmentOutstanding + downPaymentDue) * 100) / 100;
  const [amount, setAmount] = useState(String(outstanding));
  const financedTotal = Number(agreement.due_amount || 0);
  // Interest is spread evenly across the installments, so the unpaid share of the
  // total interest matches the unpaid share of the financed amount.
  const remainingInterest = financedTotal > 0
    ? Math.min(installmentOutstanding, Math.round(installmentOutstanding * (Number(agreement.instalment_amount || 0) / financedTotal) * 100) / 100)
    : 0;
  const balanceWithoutInterest = Math.round((outstanding - remainingInterest) * 100) / 100;
  // Total interest on the agreement; what is not remaining has been paid with the installments so far.
  const totalInterest = Number(agreement.instalment_amount || 0);
  const paidInterest = Math.max(0, Math.round((totalInterest - remainingInterest) * 100) / 100);
  const applyDiscount = (nextDiscount: string) => {
    setDiscount(nextDiscount);
    setAmount(String(Math.max(0, Math.round((outstanding - Number(nextDiscount || 0)) * 100) / 100)));
  };
  const [method, setMethod] = useState('cash');
  const [bankId, setBankId] = useState('');
  const [storeId, setStoreId] = useState(String(agreement.store_id));
  const [reason, setReason] = useState('');
  const [refund, setRefund] = useState('0');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cheque, setCheque] = useState({
    bank_id: '',
    bank_branch_id: '',
    cheque_no: '',
    account_no: '',
    date: today(),
  });

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = action === 'convert'
        ? await api.post<HpAgreement>(`/v1/hp/${agreement.id}/pay-at-once`, {
            conversion_date: date,
            amount: Number(amount),
            discount: Number(discount || 0),
            payment_method: method,
            bank_detail_id: bankId ? Number(bankId) : null,
            cheque: method === 'cheque'
              ? {
                  bank_id: Number(cheque.bank_id),
                  bank_branch_id: Number(cheque.bank_branch_id),
                  cheque_no: cheque.cheque_no,
                  account_no: cheque.account_no,
                  due_date: cheque.date,
                }
              : null,
          })
        : await api.post<HpAgreement>(`/v1/hp/${agreement.id}/return`, {
            return_date: date,
            store_id: Number(storeId),
            reason,
            refund_amount: Number(refund || 0),
            refund_method: method,
            bank_detail_id: bankId ? Number(bankId) : null,
          });
      if (response.data) onSaved(response.data, response.message);
    } catch (submitError) {
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <OperationModal title={action === 'convert' ? 'Pay agreement at once' : 'Return hire purchase agreement'} onClose={onClose} width="max-w-xl">
      <form onSubmit={submit} className="space-y-4 p-6">
        {error && <OperationNotice type="error">{error}</OperationNotice>}
        <OperationField label={action === 'convert' ? 'Payment date' : 'Return date'} required><input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" /></OperationField>
        {action === 'convert' ? <>
          <OperationField label="Outstanding balance"><input disabled value={money(outstanding)} className="w-full rounded-xl border border-slate-200 bg-slate-100 px-3 py-2.5" /></OperationField>
          {downPaymentDue > 0 && (
            <p className="-mt-2 text-xs text-rose-600">Includes down payment balance of {money(downPaymentDue)}.</p>
          )}
          <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 px-4 py-3">
            {showPaidInterest && !agreement.is_opening && (
              <div className="mb-2 space-y-1 border-b border-indigo-100 pb-2 text-xs text-slate-600">
                <div className="flex items-center justify-between gap-3">
                  <span>Total interest</span>
                  <span className="tabular-nums">{money(totalInterest)}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium text-emerald-700">Interest paid</span>
                  <span className="font-semibold tabular-nums text-emerald-700">{money(paidInterest)}</span>
                </div>
              </div>
            )}
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="font-medium text-slate-700">Remaining interest</span>
              <span className="font-bold tabular-nums text-indigo-900">{money(remainingInterest)}</span>
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-3 text-xs text-slate-500">
              <span>Balance without interest</span>
              <span className="tabular-nums">{money(balanceWithoutInterest)}</span>
            </div>
            {agreement.is_opening ? (
              <p className="mt-2 text-xs text-slate-500">Opening agreements have no recorded interest.</p>
            ) : remainingInterest > 0 && (
              <button
                type="button"
                onClick={() => applyDiscount(String(remainingInterest))}
                className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
              >
                <Percent className="h-3.5 w-3.5" />
                Give remaining interest as discount
              </button>
            )}
          </div>
          <OperationField label="Settlement discount"><input type="number" step="0.01" min="0" value={discount} onChange={(event) => applyDiscount(event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" /></OperationField>
          <OperationField label="Settlement amount" required><input type="number" step="0.01" min="0" value={amount} onChange={(event) => setAmount(event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" /></OperationField>
        </> : <>
          <OperationField label="Return store" required><SearchSelect value={storeId} onChange={setStoreId} options={options.stores.map((store) => ({ value: String(store.id), label: store.name }))} placeholder="Select store" searchPlaceholder="Search stores..." className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5" /></OperationField>
          <OperationField label="Return reason" required><textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" /></OperationField>
          <OperationField label="Customer refund"><input type="number" step="0.01" min="0" value={refund} onChange={(event) => setRefund(event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" /></OperationField>
        </>}
        <OperationField label="Payment method" required><select value={method} onChange={(event) => setMethod(event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5"><option value="cash">Cash</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option>{action === 'convert' && <option value="cheque">Cheque</option>}</select></OperationField>
        {['card', 'bank_transfer'].includes(method) && <OperationField label="Bank account" required><SearchSelect value={bankId} onChange={setBankId} options={options.bank_accounts.map((bank) => ({ value: String(bank.id), label: bank.bank_name, description: bank.account_no }))} placeholder="Select account" searchPlaceholder="Search bank accounts..." className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5" /></OperationField>}
        {action === 'convert' && method === 'cheque' && <ChequeEntryFields banks={options.cheque_banks} value={cheque} onChange={setCheque} />}
        <OperationActions saving={saving} submitLabel={action === 'convert' ? 'Pay at once' : 'Post return'} onCancel={onClose} disabled={action === 'return' && !reason} />
      </form>
    </OperationModal>
  );
}

/** Each item's share of the balance being rescheduled (same split as the server; the last line takes the remainder). */
function rescheduleLineValues(details: HpAgreement['details'], balance: number): number[] {
  const total = details.reduce((sum, detail) => sum + Number(detail.net_value || 0), 0);
  let allocated = 0;
  return details.map((detail, index) => {
    const value = index === details.length - 1
      ? Math.round((balance - allocated) * 100) / 100
      : Math.round((total > 0 ? balance * Number(detail.net_value || 0) / total : balance / details.length) * 100) / 100;
    allocated = Math.round((allocated + value) * 100) / 100;
    return value;
  });
}

/**
 * Reschedule: the HP form opened with the agreement's values. The remaining balance is financed
 * again under the chosen scheme on a new linked agreement (smaller installments); this agreement
 * closes as "rescheduled". Customer and goods stay the same, so only the terms are editable.
 */
function RescheduleModal({ agreement, options, onClose, onSaved }: { agreement: HpAgreement; options: HpOptions; onClose: () => void; onSaved: (agreement: HpAgreement, message?: string) => void }) {
  const { featureEnabled } = useAuth();
  const optionalGuarantors = featureEnabled('optional_guarantors');
  const [date, setDate] = useState(today());
  const [schemaType, setSchemaType] = useState(agreement.schema_type);
  const [dueDay, setDueDay] = useState(String(agreement.instalment_due_date || dueDayFromDate(today())));
  const [guarantor1, setGuarantor1] = useState(agreement.guarantor_1_code || '');
  const [guarantor2, setGuarantor2] = useState(agreement.guarantor_2_code || '');
  const [reason, setReason] = useState('');
  const selectedSchema = options.schemas.find((schema) => schema.SchemaType === schemaType);
  const isCustom = Boolean(selectedSchema?.is_custom);
  // Starts from the agreement being rescheduled; another scheme brings its own default.
  const interestOnDoc = useInterestOnDocumentCharge(selectedSchema, agreement.interest_on_document_charge);
  const [terms, setTerms] = useState<HpSchemeTerms | null>(() => {
    if (!selectedSchema?.is_custom) return null;
    return termsFromAgreement(agreement, schemeTermsFrom(selectedSchema));
  });
  const termsError = isCustom && terms ? schemeTermsError(terms) : null;
  const [preview, setPreview] = useState<ReschedulePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const schemePayload = isCustom && terms && !termsError ? schemeTermsPayload(terms) : null;
  const schemeKey = JSON.stringify(schemePayload);

  const installmentOutstanding = Number(agreement.outstanding_amount || 0);
  const downPaymentDue = Number(agreement.down_payment_outstanding || 0);
  const balance = preview?.balance ?? Math.round((installmentOutstanding + downPaymentDue) * 100) / 100;
  const details = agreement.details.filter((detail) => detail.qty - detail.returned_qty > 0);
  const lineValues = rescheduleLineValues(details, balance);
  const guarantorName = (code: string) => options.guarantors.find((guarantor) => guarantor.Code === code)?.name;
  const calc = preview?.calculation;
  const currentInstallment = Number(agreement.instalment || 0);
  const paidInstallments = agreement.instalments.filter((installment) => installment.status === 'paid').length;

  useEffect(() => {
    if (!schemaType || termsError) return;
    const timer = window.setTimeout(async () => {
      try {
        const response = await api.post<ReschedulePreview>(`/v1/hp/${agreement.id}/reschedule/preview`, {
          schema_type: schemaType,
          scheme: JSON.parse(schemeKey),
          interest_on_document_charge: interestOnDoc.payload,
        });
        setPreview(response.data || null);
        setPreviewError(null);
      } catch (loadError) {
        setPreview(null);
        setPreviewError(getApiErrorMessage(loadError, 'Could not calculate the new installment plan.'));
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [agreement.id, schemaType, schemeKey, termsError, interestOnDoc.payload]);

  function chooseScheme(value: string) {
    setSchemaType(value);
    setPreview(null);
    const schema = options.schemas.find((item) => item.SchemaType === value);
    setTerms(schema?.is_custom ? schemeTermsFrom(schema) : null);
    interestOnDoc.reset();
  }

  const blockReason = !date
    ? 'Enter the reschedule date.'
    : !schemaType
      ? 'Select the new scheme.'
      : !optionalGuarantors && !guarantor1
        ? 'Select the primary guarantor.'
        : !dueDay || Number(dueDay) < 1 || Number(dueDay) > 31
          ? 'Enter an installment due day from 1 to 31.'
          : termsError
            ?? (previewError || (!calc ? 'Calculating the new installment plan...' : null))
            ?? (reason.trim().length < 3 ? 'Enter the reason for the reschedule.' : null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (blockReason) return;
    setSaving(true);
    setError(null);
    try {
      const response = await api.post<HpAgreement>(`/v1/hp/${agreement.id}/reschedule`, {
        invoice_date: date,
        schema_type: schemaType,
        scheme: schemePayload,
        interest_on_document_charge: interestOnDoc.payload,
        instalment_due_date: Number(dueDay),
        guarantor_1_code: guarantor1 || null,
        guarantor_2_code: guarantor1 && guarantor2 ? guarantor2 : null,
        reason: reason.trim(),
      });
      if (response.data) onSaved(response.data, response.message);
    } catch (submitError) {
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <OperationModal
      title={`Reschedule ${agreement.agreement_no}`}
      description="The remaining balance becomes a new agreement with new installments. This agreement closes as rescheduled; the goods stay with the customer and no stock moves."
      icon={CalendarClock}
      onClose={() => !saving && onClose()}
      width="max-w-[1440px]"
    >
      <form onSubmit={submit} className="space-y-6 p-6">
        {error && <OperationNotice type="error">{error}</OperationNotice>}

        <FormSection icon={FileText} title="Agreement Details" subtitle="Same customer and store as the current agreement.">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-12">
            <Field label="Reschedule Date" required className="xl:col-span-2">
              <IconSlot icon={CalendarDays}>
                <input type="date" value={date} onChange={(event) => { setDate(event.target.value); setDueDay(dueDayFromDate(event.target.value)); }} className={iconInputClass} required />
              </IconSlot>
            </Field>
            <Field label="Replaces Agreement" className="xl:col-span-3">
              <IconSlot icon={Hash}>
                <input value={agreement.agreement_no} disabled className={`${iconInputClass} bg-slate-100`} />
              </IconSlot>
            </Field>
            <Field label="Customer" className="md:col-span-2 xl:col-span-4">
              <IconSlot icon={UserRound}>
                <input value={`${agreement.customer_name} · ${agreement.customer_code}`} disabled className={`${iconInputClass} bg-slate-100`} />
              </IconSlot>
            </Field>
            <Field label="Store" className="md:col-span-2 xl:col-span-3">
              <IconSlot icon={Warehouse}>
                <input value={options.stores.find((store) => store.id === agreement.store_id)?.name ?? '—'} disabled className={`${iconInputClass} bg-slate-100`} />
              </IconSlot>
            </Field>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
            <span className="inline-flex items-center gap-2 font-semibold text-slate-900"><UserRound className="h-4 w-4 text-indigo-500" />{agreement.customer_name}</span>
            {agreement.customer_nic && <span className="inline-flex items-center gap-1.5"><Hash className="h-3.5 w-3.5 text-slate-400" />{agreement.customer_nic}</span>}
            {agreement.customer_phone && <span className="inline-flex items-center gap-1.5"><Phone className="h-3.5 w-3.5 text-slate-400" />{agreement.customer_phone}</span>}
            {agreement.customer_address && <span className="inline-flex min-w-0 items-center gap-1.5"><MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" /><span className="truncate">{agreement.customer_address}</span></span>}
          </div>
        </FormSection>

        <FormSection icon={ShieldCheck} title="Guarantors & Scheme" subtitle="Who backs the new agreement and how the balance is repaid.">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-12">
            <Field label="Primary Guarantor" hint={optionalGuarantors ? 'Optional' : undefined} required={!optionalGuarantors} className="md:col-span-2 xl:col-span-4">
              <IconSlot icon={UserCheck}>
                <SearchSelect value={guarantor1} onChange={(value) => { setGuarantor1(value); if (!value || guarantor2 === value) setGuarantor2(''); }} options={options.guarantors.map((guarantor) => ({ value: guarantor.Code, label: guarantor.name, description: guarantor.NIC }))} placeholder={optionalGuarantors ? 'No guarantor' : 'Select primary guarantor'} emptyOption={optionalGuarantors ? 'No guarantor' : undefined} searchPlaceholder="Search by name or NIC..." className={iconInputClass} required={!optionalGuarantors} />
              </IconSlot>
            </Field>
            <Field label="Second Guarantor" className="xl:col-span-3">
              <IconSlot icon={Users}>
                <SearchSelect value={guarantor2} disabled={!guarantor1} onChange={setGuarantor2} options={options.guarantors.filter((guarantor) => guarantor.Code !== guarantor1).map((guarantor) => ({ value: guarantor.Code, label: guarantor.name, description: guarantor.NIC }))} title="Select second guarantor" emptyOption="Not required" searchPlaceholder="Search by name or NIC..." className={iconInputClass} />
              </IconSlot>
            </Field>
            <Field label="New Scheme" required className="xl:col-span-3">
              <IconSlot icon={Layers}>
                <SearchSelect value={schemaType} onChange={chooseScheme} options={schemeOptions(options.schemas)} placeholder="Select scheme" searchPlaceholder="Search schemes..." className={iconInputClass} required />
              </IconSlot>
            </Field>
            <Field label="Installment Due Day" required className="xl:col-span-2">
              <IconSlot icon={CalendarClock}>
                <input type="number" min="1" max="31" value={dueDay} onChange={(event) => setDueDay(event.target.value)} className={`${iconInputClass} tabular-nums`} required />
              </IconSlot>
            </Field>
          </div>
          {selectedSchema && !isCustom && (
            <div className="mt-4 flex flex-wrap gap-2">
              <Badge icon={CalendarClock} tone="indigo">{selectedSchema.NoOfInstallment} installments</Badge>
              <Badge icon={Percent}>Rate {Number(selectedSchema.InstallmentRate)}%{featureEnabled('hp_monthly_interest') ? ' / month' : ''}</Badge>
              <Badge icon={FileText}>
                Document charge{' '}
                {selectedSchema.DocumentChargeType === 'fixed'
                  ? `LKR ${Number(selectedSchema.DocumentChargeAmount || 0).toLocaleString()}`
                  : selectedSchema.DocumentChargeType === 'range'
                    ? 'Tiered range'
                    : `${Number(selectedSchema.DocumentCharagePrecentage)}%`}
              </Badge>
              <Badge icon={Banknote}>No down payment on a reschedule</Badge>
            </div>
          )}
          {(agreement.guarantor_1_code !== (guarantor1 || null) || (agreement.guarantor_2_code || '') !== guarantor2) && (
            <p className="mt-3 text-xs text-amber-700">
              Guarantors changed from {[agreement.guarantor_1_code, agreement.guarantor_2_code].filter(Boolean).map((code) => guarantorName(code!) || code).join(', ') || 'none'}.
            </p>
          )}
        </FormSection>

        <FormSection icon={ShoppingCart} title="Contract Items" subtitle="The goods stay with the customer. Each item carries its share of the remaining balance." bodyClassName="p-0">
          <div className="content-scrollbar overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Item</th>
                  <th className="px-5 py-3">Batch / serials</th>
                  <th className="px-5 py-3 text-right">Qty</th>
                  <th className="px-5 py-3 text-right">Original value</th>
                  <th className="px-5 py-3 text-right">Rescheduled value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {details.map((detail, index) => (
                  <tr key={detail.id}>
                    <td className="px-5 py-3"><div className="font-medium text-slate-900">{detail.item_code}</div><div className="text-xs text-slate-500">{detail.item_description}</div></td>
                    <td className="px-5 py-3 text-slate-600">{[detail.batch_no, ...(detail.serial_numbers || [])].filter(Boolean).join(', ') || '—'}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{detail.qty - detail.returned_qty}</td>
                    <td className="px-5 py-3 text-right tabular-nums text-slate-500">{money(detail.net_value)}</td>
                    <td className="px-5 py-3 text-right font-semibold tabular-nums text-slate-900">{money(lineValues[index])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </FormSection>

        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="min-w-0 space-y-6">
            {isCustom && terms && <CustomSchemeTerms className="shadow-sm" terms={terms} onChange={setTerms} error={termsError} interestOnDocumentCharge={interestOnDoc} />}
            <FormSection icon={Wallet} title="Current Agreement" subtitle="What the customer has paid and still owes.">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <OperationMetric label="Contract" value={money(agreement.contract_amount)} />
                <OperationMetric label="Paid so far" value={money(agreement.paid_amount)} tone="emerald" help={`${paidInstallments} of ${agreement.instalments.length} installments paid`} />
                <OperationMetric label="Installments unpaid" value={money(installmentOutstanding)} tone="amber" />
                <OperationMetric label="Current installment" value={money(currentInstallment)} tone="indigo" />
              </div>
              {downPaymentDue > 0 && (
                <p className="mt-3 text-xs text-slate-600">Includes unpaid down payment of <span className="font-semibold text-rose-700">{money(downPaymentDue)}</span>.</p>
              )}
              {preview && preview.unpaid_penalty > 0 && (
                <div className="mt-3"><OperationNotice type="warning">Late charges of {money(preview.unpaid_penalty)} are not carried to the new agreement. Collect or waive them first if needed.</OperationNotice></div>
              )}
              <div className="mt-4">
                <Field label="Reason for reschedule" required>
                  <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} placeholder="e.g. Customer cannot pay the current installment" className={fieldClass} required />
                </Field>
              </div>
            </FormSection>
          </div>

          <SummaryCard icon={Calculator} title="New Agreement Summary" meta={`${details.length} ${details.length === 1 ? 'line' : 'lines'}`}>
            <div className="space-y-2.5 px-5 py-4">
              <SummaryRow label="Installments unpaid" value={money(installmentOutstanding)} />
              {downPaymentDue > 0 && <SummaryRow label="Down payment unpaid" value={money(downPaymentDue)} />}
              <SummaryHighlight label="Balance to reschedule" value={money(balance)} />
            </div>
            {calc ? (
              <>
                <div className="space-y-2.5 border-t border-slate-200 px-5 py-4">
                  {calc.interest_on_document_charge && (
                    <>
                      <SummaryRow label="Document charge" value={money(calc.document_charge)} />
                      <SummaryRow label="Balance + document charge" value={money(calc.interest_base)} />
                    </>
                  )}
                  <SummaryRow label="Interest" value={money(calc.interest_amount)} />
                  {!calc.interest_on_document_charge && <SummaryRow label="Document charge" value={money(calc.document_charge_in_capital ? calc.document_charge : 0)} />}
                  {Number(calc.rounding_adjustment || 0) > 0 && <SummaryRow label="Installment round-up" value={`+ ${money(calc.rounding_adjustment)}`} tone="rose" />}
                  <SummaryRow label="New HP value" value={money(calc.gross_hp_amount)} />
                </div>
                <div className="flex items-center justify-between border-t border-indigo-200 bg-indigo-50 px-5 py-4">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-indigo-800"><CalendarClock className="h-4 w-4" />Monthly × {calc.no_of_installments}</span>
                  <span className="text-lg font-bold tabular-nums text-indigo-950">{money(calc.installment_monthly)}</span>
                </div>
                {currentInstallment > 0 && (
                  <div className="border-t border-slate-200 px-5 py-3 text-xs text-slate-500">
                    Was {money(currentInstallment)} a month
                    {calc.installment_monthly < currentInstallment && <span className="font-semibold text-emerald-700"> · {money(currentInstallment - calc.installment_monthly)} less</span>}
                  </div>
                )}
              </>
            ) : previewError ? (
              <div className="flex items-start gap-2 border-t border-rose-200 bg-rose-50 px-5 py-4 text-xs font-medium text-rose-700">
                <Calculator className="mt-px h-4 w-4 shrink-0 text-rose-500" />
                {previewError}
              </div>
            ) : (
              <div className="flex items-start gap-2 border-t border-slate-200 bg-slate-50 px-5 py-4 text-xs text-slate-500">
                <Calculator className="mt-px h-4 w-4 shrink-0 text-slate-400" />
                Calculating the new installment plan...
              </div>
            )}
          </SummaryCard>
        </div>

        <StickyFormFooter
          blockReason={blockReason}
          readyText={`Ready to reschedule${calc ? ` · ${calc.no_of_installments} × ${money(calc.installment_monthly)}` : ''}`}
          saving={saving}
          savingLabel="Rescheduling..."
          submitLabel="Reschedule Agreement"
          submitIcon={CalendarClock}
          onCancel={onClose}
        />
      </form>
    </OperationModal>
  );
}

function DownPaymentModal({ agreement, options, onClose, onSaved }: { agreement: HpAgreement; options: HpOptions; onClose: () => void; onSaved: (agreement: HpAgreement, message?: string) => void }) {
  const balance = Number(agreement.down_payment_outstanding || 0);
  const [date, setDate] = useState(today());
  const [amount, setAmount] = useState(String(balance));
  const [method, setMethod] = useState('cash');
  const [bankId, setBankId] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cheque, setCheque] = useState({ bank_id: '', bank_branch_id: '', cheque_no: '', account_no: '', date: today() });
  const value = Number(amount || 0);
  const remaining = Math.max(0, Math.round((balance - value) * 100) / 100);
  const invalid = value <= 0 || value > balance + 0.009;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await api.post<HpAgreement>(`/v1/hp/${agreement.id}/down-payment`, {
        payment_date: date,
        amount: value,
        payment_method: method,
        bank_detail_id: bankId ? Number(bankId) : null,
        note: note || null,
        cheque: method === 'cheque'
          ? {
              bank_id: Number(cheque.bank_id),
              bank_branch_id: Number(cheque.bank_branch_id),
              cheque_no: cheque.cheque_no,
              account_no: cheque.account_no,
              due_date: cheque.date,
            }
          : null,
      });
      if (response.data) onSaved(response.data, response.message);
    } catch (submitError) {
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <OperationModal title="Collect down payment balance" description={`${agreement.agreement_no} · ${agreement.customer_name}`} onClose={onClose} width="max-w-xl">
      <form onSubmit={submit} className="space-y-4 p-6">
        {error && <OperationNotice type="error">{error}</OperationNotice>}
        <div className="grid grid-cols-3 gap-3 rounded-xl border border-rose-100 bg-rose-50/60 px-4 py-3 text-sm">
          <div><div className="text-xs text-slate-500">Agreed</div><div className="font-semibold tabular-nums">{money(agreement.down_payment)}</div></div>
          <div><div className="text-xs text-slate-500">Balance due</div><div className="font-bold tabular-nums text-rose-700">{money(balance)}</div></div>
          <div><div className="text-xs text-slate-500">After this</div><div className="font-semibold tabular-nums">{money(remaining)}</div></div>
        </div>
        <OperationField label="Payment date" required><input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" /></OperationField>
        <OperationField label="Amount received" required>
          <input type="number" step="0.01" min="0" max={balance} value={amount} onChange={(event) => setAmount(event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" />
          {value > balance + 0.009 && <p className="mt-1 text-xs text-rose-600">Cannot exceed the balance of {money(balance)}.</p>}
        </OperationField>
        <OperationField label="Payment method" required><select value={method} onChange={(event) => { setMethod(event.target.value); if (['card', 'bank_transfer'].includes(event.target.value) && !bankId) setBankId(options.bank_accounts[0]?.id?.toString() || ''); }} className="w-full rounded-xl border border-slate-200 px-3 py-2.5"><option value="cash">Cash</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option><option value="cheque">Cheque</option></select></OperationField>
        {['card', 'bank_transfer'].includes(method) && <OperationField label="Bank account" required><SearchSelect value={bankId} onChange={setBankId} options={options.bank_accounts.map((bank) => ({ value: String(bank.id), label: bank.bank_name, description: bank.account_no }))} placeholder="Select account" searchPlaceholder="Search bank accounts..." className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5" /></OperationField>}
        {method === 'cheque' && <ChequeEntryFields banks={options.cheque_banks} value={cheque} onChange={setCheque} />}
        <OperationField label="Note"><textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" /></OperationField>
        <OperationActions saving={saving} submitLabel="Collect payment" onCancel={onClose} disabled={invalid} />
      </form>
    </OperationModal>
  );
}

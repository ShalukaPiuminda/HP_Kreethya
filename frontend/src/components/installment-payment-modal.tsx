'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Banknote, Calculator, CircleDollarSign, CreditCard, HandCoins, History, Landmark, ListChecks, LoaderCircle, type LucideIcon, Printer, RotateCcw, ScrollText } from 'lucide-react';
import { ChequeEntryFields } from '@/components/cheque-entry-fields';
import type { CollectSuggestion } from '@/components/hp-agreement-statement';
import { OperationActions, OperationField, OperationMetric, OperationModal, OperationNotice, StatusPill } from '@/components/operation-ui';
import { SearchSelect } from '@/components/search-select';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { allocateInstallmentPayment, collectDownPaymentPath, type HpInstallmentCollection, type HpOptions, installmentReceiptPath, installmentSplits, money, openInstallmentReceipt, paymentReceiptNo, shortDate, today } from '@/lib/hp';

const METHODS: { value: string; label: string; icon: LucideIcon }[] = [
  { value: 'cash', label: 'Cash', icon: Banknote },
  { value: 'card', label: 'Card', icon: CreditCard },
  { value: 'bank_transfer', label: 'Bank transfer', icon: Landmark },
  { value: 'cheque', label: 'Cheque', icon: ScrollText },
];

const inputClass = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100';

const round2 = (value: number) => Math.round(value * 100) / 100;
/** Amounts inside tables and formulas: no currency, always two decimals. */
const plain = (value: number) => value.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 86_400_000);

function Panel({ icon: Icon, title, aside, children }: { icon: LucideIcon; title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900"><Icon className="h-4 w-4 text-indigo-600" /> {title}</h3>
        {aside}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

export function InstallmentPaymentModal({ data, suggestion, options, canPay, onClose, onPaid }: {
  /** The installment as loaded for today. */
  data: HpInstallmentCollection;
  suggestion?: CollectSuggestion;
  options: HpOptions;
  canPay: boolean;
  onClose: () => void;
  onPaid: (message?: string) => void;
}) {
  const { instalment } = data;
  const agreement = instalment.sum;
  const { featureEnabled, hasPermission } = useAuth();
  const receiptsEnabled = featureEnabled('installment_receipts');
  // Shown as a reminder only: it is collected from the Hire Purchase page, never by this payment.
  const downPaymentDue = Number(agreement?.down_payment_outstanding || 0);
  const canCollectDownPayment = agreement?.status === 'active' && hasPermission('hire-purchase', 'can_update');

  const [paymentDate, setPaymentDate] = useState(today());
  // Penalties depend on the payment date, so the schedule is reloaded when it changes.
  const [loaded, setLoaded] = useState({ date: paymentDate, schedule: data.schedule });
  const [amountInput, setAmountInput] = useState<string | null>(null);
  const [method, setMethod] = useState('cash');
  const [bankId, setBankId] = useState('');
  const [discount, setDiscount] = useState('');
  const [waive, setWaive] = useState(false);
  const [note, setNote] = useState('');
  const [cheque, setCheque] = useState({ bank_id: '', bank_branch_id: '', cheque_no: '', account_no: '', date: today() });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshing = loaded.date !== paymentDate;
  useEffect(() => {
    if (!refreshing || !paymentDate) return;
    let active = true;
    api.get<HpInstallmentCollection>(`/v1/installments/${instalment.id}?as_of=${paymentDate}`)
      .then((response) => {
        if (!active || !response.data) return;
        setLoaded({ date: paymentDate, schedule: response.data.schedule });
        setError(null);
      })
      .catch((loadError) => { if (active) setError(getApiErrorMessage(loadError)); });
    return () => { active = false; };
  }, [instalment.id, paymentDate, refreshing]);

  const splits = useMemo(() => installmentSplits({
    instalment_amount: agreement?.instalment_amount ?? 0,
    due_amount: agreement?.due_amount ?? 0,
    is_opening: Boolean(agreement?.is_opening),
    instalments: loaded.schedule,
  }), [agreement, loaded.schedule]);

  // The rows a payment can reach: this installment, then the later unpaid ones.
  const openRows = loaded.schedule.filter((row) => row.id >= instalment.id && ['pending', 'partial'].includes(row.status));
  // From the statement several installments may be collected at once.
  const duePrincipal = suggestion ? suggestion.principal : Number(instalment.balance_amount);
  const dueRows = openRows.filter((_, index) =>
    openRows.slice(0, index).reduce((sum, row) => sum + Number(row.balance_amount), 0) < duePrincipal - 0.009);
  // Opening HP: penalty owed from the previous system. Collected first; waived with the calculated penalty.
  const previousPenalty = Number(data.previous_penalty || 0);
  const calculatedPenalty = round2(dueRows.reduce((sum, row) => sum + Number(row.estimated_penalty || 0), 0));
  const duePenalty = waive ? 0 : round2(calculatedPenalty + previousPenalty);
  const discountValue = Number(discount || 0);
  const suggestedAmount = round2(Math.max(0, duePrincipal - discountValue) + duePenalty);
  const amount = amountInput ?? String(suggestedAmount);

  const allocation = allocateInstallmentPayment({
    rows: openRows, splits, amount: Number(amount || 0), discount: discountValue, waivePenalty: waive, previousPenalty,
  });
  const exceeds = allocation.unapplied > 0;
  const nothingEntered = Number(amount || 0) <= 0 && discountValue <= 0;

  const split = splits?.get(instalment.id);
  const baseAmount = Number(instalment.base_amount || 0);
  const interestTotal = Number(agreement?.instalment_amount || 0);
  const hpTotal = Number(agreement?.due_amount || 0);
  const interestPercent = split && baseAmount > 0 ? (split.interest / baseAmount) * 100 : 0;
  const daysOverdue = daysBetween(instalment.instalment_date, paymentDate || today());

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    // Opened before the request so the browser does not block it as a pop-up (receipts feature only).
    const printWindow = receiptsEnabled ? window.open('', '_blank') : null;
    printWindow?.document.write('<p style="font-family:sans-serif;padding:24px;color:#475569">Preparing receipt...</p>');
    try {
      const res = await api.post<{ receipt_no?: string | null }>(`/v1/installments/${instalment.id}/pay`, {
        payment_date: paymentDate,
        amount: Number(amount),
        payment_method: method,
        bank_detail_id: bankId ? Number(bankId) : null,
        discount: discountValue,
        waive_penalty: waive,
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
      const receiptNo = res.data?.receipt_no;
      if (receiptNo && printWindow && !printWindow.closed) {
        printWindow.location.replace(installmentReceiptPath(receiptNo));
      } else {
        printWindow?.close();
        if (receiptNo && receiptsEnabled) openInstallmentReceipt(receiptNo);
      }
      onPaid(res.message);
    } catch (submitError) {
      printWindow?.close();
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  const breakdown = (
    <Panel icon={Calculator} title={`Installment #${instalment.instalment_no}: capital & interest`} aside={<span className="text-sm font-bold tabular-nums text-slate-900">{money(baseAmount)}</span>}>
      {split ? (
        <div className="space-y-4">
          <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
            <div className="bg-indigo-500" style={{ width: `${100 - interestPercent}%` }} />
            <div className="bg-amber-400" style={{ width: `${interestPercent}%` }} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500"><span className="h-2 w-2 rounded-full bg-indigo-500" /> Capital · {(100 - interestPercent).toFixed(2)}%</div>
              <div className="mt-0.5 font-bold tabular-nums text-slate-900">{money(split.capital)}</div>
            </div>
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500"><span className="h-2 w-2 rounded-full bg-amber-400" /> Interest · {interestPercent.toFixed(2)}%</div>
              <div className="mt-0.5 font-bold tabular-nums text-slate-900">{money(split.interest)}</div>
            </div>
          </div>
          <dl className="space-y-2 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
            <div className="flex justify-between gap-3"><dt>Agreement total to pay by installments</dt><dd className="font-semibold tabular-nums">{plain(hpTotal)}</dd></div>
            <div className="flex justify-between gap-3"><dt>Total interest in it</dt><dd className="font-semibold tabular-nums">{plain(interestTotal)}</dd></div>
            <div className="border-t border-slate-200 pt-2">
              <dt className="font-semibold text-slate-700">Interest = installment × total interest ÷ agreement total</dt>
              <dd className="mt-0.5 tabular-nums">{plain(baseAmount)} × {plain(interestTotal)} ÷ {plain(hpTotal)} = <strong>{plain(split.interest)}</strong></dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-700">Capital = installment − interest</dt>
              <dd className="mt-0.5 tabular-nums">{plain(baseAmount)} − {plain(split.interest)} = <strong>{plain(split.capital)}</strong></dd>
            </div>
          </dl>
        </div>
      ) : <p className="text-sm text-slate-500">The interest of this opening agreement is not recorded, so the installment cannot be split into capital and interest.</p>}
    </Panel>
  );

  const history = instalment.payments?.length > 0 && (
    <Panel icon={History} title="Earlier payments">
      <ul className="-my-2 divide-y divide-slate-100">
        {instalment.payments.map((payment) => {
          const isVoid = Boolean(payment.status) && payment.status !== 'posted';
          return (
            <li key={payment.id} className="flex items-center gap-3 py-2 text-sm">
              <span className={isVoid ? 'text-slate-400 line-through' : 'text-slate-600'}>{shortDate(payment.payment_date)} · <span className="capitalize">{payment.payment_method.replaceAll('_', ' ')}</span></span>
              {isVoid && <StatusPill status={payment.status!} />}
              <span className={`ml-auto font-semibold tabular-nums ${isVoid ? 'text-slate-400 line-through' : 'text-slate-900'}`}>{money(payment.total_amount)}</span>
              {receiptsEnabled && <button type="button" onClick={() => openInstallmentReceipt(paymentReceiptNo(payment))} title="Print receipt" aria-label="Print receipt" className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-indigo-50 hover:text-indigo-700"><Printer className="h-3.5 w-3.5" /></button>}
            </li>
          );
        })}
      </ul>
    </Panel>
  );

  return (
    <OperationModal
      title={`${instalment.agreement_no} · Installment #${instalment.instalment_no}`}
      description={[agreement?.customer_name, agreement?.customer_nic, agreement?.customer_phone].filter(Boolean).join(' · ')}
      icon={HandCoins}
      onClose={onClose}
      width="max-w-5xl"
    >
      <form onSubmit={submit}>
        <div className="space-y-5 p-6">
          {error && <OperationNotice type="error">{error}</OperationNotice>}
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
            <StatusPill status={instalment.status} />
            <span>Due <strong className="text-slate-900">{shortDate(instalment.instalment_date)}</strong></span>
            {canPay && daysOverdue > 0 && <span className="rounded-full bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 ring-1 ring-inset ring-rose-200">{daysOverdue} day{daysOverdue === 1 ? '' : 's'} overdue</span>}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <OperationMetric label="Installment balance" value={money(duePrincipal)} tone="indigo" help={suggestion?.label ?? `Of ${money(baseAmount)}`} />
            <OperationMetric label="Penalty" value={money(duePenalty)} tone={duePenalty ? 'rose' : 'emerald'} help={waive ? 'Waived' : duePenalty ? (previousPenalty > 0 ? `Incl. ${money(previousPenalty)} previous penalty` : `As of ${shortDate(loaded.date)}`) : 'No penalty'} />
            <OperationMetric label="Total due" value={money(duePrincipal + duePenalty)} tone="amber" help={dueRows.length > 1 ? `${dueRows.length} installments` : 'Balance + penalty'} />
          </div>
          {downPaymentDue > 0 && (
            <OperationNotice type="error" popup={false}>
              Remaining down payment balance: <strong>{money(downPaymentDue)}</strong>. It is not included in the total due and must be collected separately from the Hire Purchase page.
              {canCollectDownPayment && <Link href={collectDownPaymentPath(agreement!.id)} className="mt-2 flex w-fit items-center gap-2 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700"><CircleDollarSign className="h-4 w-4" /> Collect down payment</Link>}
            </OperationNotice>
          )}
          {previousPenalty > 0 && <OperationNotice type="warning">Previous penalty of {money(previousPenalty)} was brought forward from the old system. It is collected before the installment.</OperationNotice>}

          {canPay ? (
            <div className="grid items-start gap-5 lg:grid-cols-2">
              <div className="space-y-4">
                <OperationField label="Payment amount" required help="Anything extra is carried into the next unpaid installment.">
                  <div className="relative">
                    <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-400">Rs</span>
                    <input type="number" step="0.01" min="0" required value={amount} onChange={(event) => setAmountInput(event.target.value)} className={`${inputClass} py-3 pl-11 text-xl font-bold tabular-nums text-slate-950`} />
                  </div>
                </OperationField>
                {amountInput !== null && Number(amountInput || 0) !== suggestedAmount && (
                  <button type="button" onClick={() => setAmountInput(null)} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"><RotateCcw className="h-3.5 w-3.5" /> Use total due {money(suggestedAmount)}</button>
                )}
                <fieldset>
                  <legend className="mb-1.5 text-xs font-semibold text-slate-700">Payment method *</legend>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {METHODS.map(({ value, label, icon: Icon }) => (
                      <button key={value} type="button" aria-pressed={method === value} onClick={() => setMethod(value)} className={`flex flex-col items-center gap-1.5 rounded-xl border px-2 py-3 text-xs font-semibold transition ${method === value ? 'border-indigo-500 bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500' : 'border-slate-200 text-slate-600 hover:border-indigo-200 hover:bg-slate-50'}`}>
                        <Icon className="h-5 w-5" /> {label}
                      </button>
                    ))}
                  </div>
                </fieldset>
                {['card', 'bank_transfer'].includes(method) && <OperationField label="Bank account" required><SearchSelect value={bankId} onChange={setBankId} options={options.bank_accounts.map((bank) => ({ value: String(bank.id), label: bank.bank_name, description: bank.account_no }))} placeholder="Select account" searchPlaceholder="Search bank accounts..." className={inputClass} /></OperationField>}
                {/* The cheque fields spread over five columns on wide screens; this column fits two. */}
                {method === 'cheque' && <div className="[&>div]:md:grid-cols-2! [&>div]:xl:grid-cols-2!"><ChequeEntryFields banks={options.cheque_banks} value={cheque} onChange={setCheque} /></div>}
                <div className="grid gap-4 sm:grid-cols-2">
                  <OperationField label="Payment date" required><input type="date" required value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} className={inputClass} /></OperationField>
                  <OperationField label="Discount"><input type="number" step="0.01" min="0" placeholder="0.00" value={discount} onChange={(event) => setDiscount(event.target.value)} className={inputClass} /></OperationField>
                </div>
                {(calculatedPenalty + previousPenalty > 0 || waive) && (
                  <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">
                    <input type="checkbox" checked={waive} onChange={(event) => { setWaive(event.target.checked); setAmountInput(null); }} className="h-4 w-4 accent-amber-600" />
                    Waive penalty of {money(calculatedPenalty + previousPenalty)}
                  </label>
                )}
                <OperationField label="Collection note"><textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} placeholder="Optional" className={inputClass} /></OperationField>
              </div>

              <div className="space-y-4">
                {breakdown}
                <Panel icon={ListChecks} title="How this payment is applied" aside={refreshing && <LoaderCircle className="h-4 w-4 animate-spin text-indigo-600" aria-label="Updating penalty" />}>
                  {allocation.lines.length === 0 && allocation.previousPenalty <= 0 ? <p className="text-sm text-slate-500">Enter an amount to see how it is applied.</p> : (
                    <div className="content-scrollbar max-h-64 overflow-auto">
                      <table className="w-full text-right text-xs tabular-nums text-slate-700">
                        <thead className="text-slate-500">
                          <tr><th className="pb-2 text-left font-semibold">Installment</th><th className="pb-2 pl-3 font-semibold">Penalty</th>{splits ? <><th className="pb-2 pl-3 font-semibold">Interest</th><th className="pb-2 pl-3 font-semibold">Capital</th></> : <th className="pb-2 pl-3 font-semibold">Installment paid</th>}<th className="pb-2 pl-3 font-semibold">Balance after</th></tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {allocation.previousPenalty > 0 && <tr><td className="py-2 text-left font-semibold">Previous penalty</td><td className="py-2 pl-3">{plain(allocation.previousPenalty)}</td><td colSpan={splits ? 3 : 2} /></tr>}
                          {allocation.lines.map((line) => (
                            <tr key={line.id}>
                              <td className="py-2 text-left"><span className="font-semibold">#{line.instalmentNo}</span>{line.discount > 0 && <span className="block text-emerald-700">Discount {plain(line.discount)}</span>}</td>
                              <td className="py-2 pl-3">{line.penalty > 0 ? plain(line.penalty) : '—'}</td>
                              {splits ? <><td className="py-2 pl-3">{plain(line.interest)}</td><td className="py-2 pl-3">{plain(line.capital)}</td></> : <td className="py-2 pl-3">{plain(line.principal)}</td>}
                              <td className={`py-2 pl-3 font-semibold ${line.balanceAfter > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>{line.balanceAfter > 0 ? plain(line.balanceAfter) : 'Paid'}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="border-t border-slate-200 font-bold text-slate-900">
                          <tr><td className="pt-2 text-left">Total</td><td className="pt-2 pl-3">{plain(allocation.totals.penalty)}</td>{splits ? <><td className="pt-2 pl-3">{plain(allocation.totals.interest)}</td><td className="pt-2 pl-3">{plain(allocation.totals.capital)}</td></> : <td className="pt-2 pl-3">{plain(allocation.totals.principal)}</td>}<td /></tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                  {exceeds && <p className="mt-3 text-xs font-semibold text-rose-600">{plain(allocation.unapplied)} is more than the remaining agreement balance. Reduce the amount or discount.</p>}
                </Panel>
                {history}
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-3 rounded-xl bg-slate-100 p-4 text-sm text-slate-600"><CircleDollarSign className="h-5 w-5" /> {['pending', 'partial'].includes(instalment.status) ? 'You do not have permission to collect this installment.' : 'This installment is no longer payable.'}</div>
              <div className="grid items-start gap-5 lg:grid-cols-2">{breakdown}{history}</div>
            </>
          )}
        </div>
        {canPay && (
          <div className="sticky bottom-0 z-30 bg-white px-6 pb-5">
            <OperationActions saving={saving} submitLabel={`Record payment · ${money(amount)}`} onCancel={onClose} disabled={refreshing || exceeds || nothingEntered} />
          </div>
        )}
      </form>
    </OperationModal>
  );
}

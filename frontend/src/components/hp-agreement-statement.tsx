'use client';

import { useEffect, useState } from 'react';
import { CalendarClock, CircleDollarSign, FileText, HandCoins, LoaderCircle, MessageSquareText, Package, Printer, Receipt, Wallet } from 'lucide-react';
import { ReceiptCorrectionsSection } from '@/components/installment-receipt-corrections';
import { OperationMetric, OperationModal, OperationNotice, StatusPill } from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { type HpAgreementStatement, type HpInstallment, installmentSplits, money, openInstallmentReceipt, paymentReceiptNo, shortDate, today } from '@/lib/hp';

/** What the cashier is about to collect, used to pre-fill the payment form. */
export type CollectSuggestion = { principal: number; penalty: number; label: string };

const num = (value: string | number | null | undefined) => Number(value || 0);

function ScheduleStatus({ row }: { row: HpInstallment }) {
  const open = row.status === 'pending' || row.status === 'partial';
  const days = Number(row.days_overdue || 0);
  if (open && days > 0) {
    return <span className="inline-flex rounded-full bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 ring-1 ring-inset ring-rose-200">Overdue · {days}d</span>;
  }
  if (open && row.instalment_date.slice(0, 10) === today()) {
    return <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700 ring-1 ring-inset ring-amber-200">Due today</span>;
  }
  if (row.status === 'pending') {
    return <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600 ring-1 ring-inset ring-slate-200">Upcoming</span>;
  }
  return <StatusPill status={row.status} />;
}

export function AgreementStatementModal({
  agreementId,
  reloadKey,
  canPay,
  canSms,
  onClose,
  onCollect,
  onChanged,
}: {
  agreementId: number;
  /** Bump to refetch after a payment. */
  reloadKey: number;
  canPay: boolean;
  canSms: boolean;
  onClose: () => void;
  onCollect: (instalmentId: number, suggestion: CollectSuggestion) => void;
  /** Called after a receipt is edited or cancelled, so the parent list can refresh. */
  onChanged?: () => void;
}) {
  const [data, setData] = useState<HpAgreementStatement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [smsState, setSmsState] = useState<{ sending: boolean; message?: string }>({ sending: false });
  const [localKey, setLocalKey] = useState(0);
  const [correctionNotice, setCorrectionNotice] = useState<string | null>(null);
  // Receipt printing and receipt corrections are separate developer-switched features.
  const { featureEnabled } = useAuth();
  const receipts = featureEnabled('installment_receipts');
  const corrections = featureEnabled('installment_corrections');

  useEffect(() => {
    let active = true;
    api.get<HpAgreementStatement>(`/v1/hp/installments/agreements/${agreementId}`)
      .then((response) => { if (active) { setData(response.data || null); setError(null); } })
      .catch((loadError) => { if (active) setError(getApiErrorMessage(loadError)); });
    return () => { active = false; };
  }, [agreementId, reloadKey, localKey]);

  async function sendSms() {
    setSmsState({ sending: true });
    try {
      const response = await api.post(`/v1/sms/arrears/${agreementId}`, {});
      setSmsState({ sending: false, message: response.message || 'Arrears SMS sent.' });
    } catch (smsError) {
      setSmsState({ sending: false, message: getApiErrorMessage(smsError) });
    }
  }

  const agreement = data?.agreement;
  const totals = data?.totals;
  const splits = agreement ? installmentSplits(agreement) : null;
  const splitTotal = (part: 'capital' | 'interest') => [...(splits?.values() ?? [])].reduce((sum, split) => sum + split[part], 0);
  const open = agreement?.status === 'active';
  const collect: { id: number; suggestion: CollectSuggestion } | null = totals?.next_instalment_id
    ? totals.arrears_amount > 0
      ? { id: totals.next_instalment_id, suggestion: { principal: totals.arrears_amount, penalty: totals.estimated_penalty, label: `Arrears for ${totals.arrears_count} installment(s)` } }
      : { id: totals.next_instalment_id, suggestion: { principal: totals.next_due_amount, penalty: 0, label: 'Next installment' } }
    : null;

  return (
    <OperationModal
      title={agreement ? `${agreement.agreement_no} · Statement` : 'Agreement statement'}
      description={agreement ? [agreement.customer_name, agreement.customer_nic, agreement.customer_phone].filter(Boolean).join(' · ') : undefined}
      icon={FileText}
      onClose={onClose}
      width="max-w-[min(96vw,110rem)]"
    >
      <div className="space-y-6 p-6">
        {error && <div className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</div>}
        {!data && !error && <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500"><LoaderCircle className="h-5 w-5 animate-spin" /> Loading statement...</div>}
        {agreement && totals && (
          <>
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-gradient-to-br from-slate-50 to-white">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 px-5 py-3">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Agreement details</span>
                <StatusPill status={agreement.status} />
              </div>
              <div className="grid gap-px bg-slate-200/70 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  { icon: Receipt, label: 'Invoice', value: agreement.invoice_no, sub: shortDate(agreement.invoice_date) },
                  { icon: CalendarClock, label: 'Scheme', value: agreement.schema_type, sub: `${totals.instalment_count} installment(s)` },
                  { icon: Wallet, label: 'Contract amount', value: money(agreement.contract_amount), sub: 'Total agreement value' },
                  { icon: HandCoins, label: 'Down payment', value: money(agreement.down_payment), sub: Number(agreement.down_payment_outstanding || 0) > 0 ? `Balance ${money(agreement.down_payment_outstanding)} due` : 'Paid' },
                ].map(({ icon: Icon, label, value, sub }) => (
                  <div key={label} className="flex items-start gap-3 bg-white px-5 py-4">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600"><Icon className="h-4 w-4" /></span>
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-500">{label}</div>
                      <div className="truncate font-semibold text-slate-900" title={String(value ?? '')}>{value || '—'}</div>
                      <div className="text-xs text-slate-400">{sub}</div>
                    </div>
                  </div>
                ))}
              </div>
              {agreement.details?.length > 0 && (
                <div className="space-y-3 border-t border-slate-200/70 bg-slate-50/60 px-5 py-4">
                  <div className="flex items-center gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Items</h3>
                    <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-xs font-semibold tabular-nums text-slate-600">{agreement.details.length}</span>
                  </div>
                  <ul className="space-y-2">
                    {agreement.details.map((line, index) => (
                      <li key={index} className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:items-center sm:px-4">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600"><Package aria-hidden="true" className="h-5 w-5" /></span>
                        <div className="min-w-0 flex-1 self-center">
                          <p className="break-words text-sm font-semibold leading-6 text-slate-800">{line.item_description}</p>
                        </div>
                        <div className="flex shrink-0 flex-col items-center gap-0.5 rounded-lg bg-indigo-50 px-3 py-1.5 text-indigo-700">
                          <span className="text-[10px] font-semibold uppercase tracking-wide">Qty</span>
                          <span className="text-sm font-bold tabular-nums leading-5">{line.qty}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <OperationMetric label="Installment total" value={money(totals.schedule_amount)} help={`${totals.instalment_count} installment(s)`} />
              <OperationMetric label="Paid" value={money(totals.paid_principal)} tone="emerald" help={`${totals.paid_count} of ${totals.instalment_count} fully paid`} />
              <OperationMetric label="Outstanding" value={money(totals.outstanding)} tone="amber" help={totals.next_due_date ? `Next due ${shortDate(totals.next_due_date)}` : 'Nothing left to pay'} />
              <OperationMetric label="Arrears" value={money(totals.arrears_amount)} tone={totals.arrears_amount > 0 ? 'rose' : 'emerald'} help={totals.arrears_count ? `${totals.arrears_count} overdue installment(s)` : 'Up to date'} />
              <OperationMetric label="Payable now" value={money(totals.payable_now)} tone={totals.payable_now > 0 ? 'rose' : 'emerald'} help={totals.estimated_penalty + (totals.previous_penalty ?? 0) > 0 ? `incl. ${money(totals.estimated_penalty + (totals.previous_penalty ?? 0))} penalty${totals.previous_penalty ? ` (${money(totals.previous_penalty)} previous)` : ''}` : 'No penalty'} />
            </div>

            <section>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold text-slate-900">Installments &amp; payments</h3>
                <span className="text-xs text-slate-500">Payments are listed under the installment they paid.{receipts ? ' Use Print to reprint a receipt.' : ''}</span>
              </div>
              <div className="content-scrollbar max-h-[60vh] overflow-auto rounded-xl border border-slate-200">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 z-10 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-3">#</th>
                      <th className="px-4 py-3">Due date</th>
                      <th className="px-4 py-3">Paid date</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                      <th className="px-4 py-3 text-right">Capital</th>
                      <th className="px-4 py-3 text-right">Interest</th>
                      <th className="px-4 py-3 text-right">Paid</th>
                      <th className="px-4 py-3 text-right">Discount</th>
                      <th className="px-4 py-3 text-right">Penalty paid</th>
                      <th className="px-4 py-3 text-right">Est. penalty</th>
                      <th className="px-4 py-3 text-right">Balance</th>
                      <th className="px-4 py-3">Status</th>
                      {receipts && <th className="px-4 py-3 text-center">Receipt</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                  {agreement.instalments.map((row) => {
                    const penalty = num(row.estimated_penalty);
                    const rowPayments = [...(row.payments || [])].sort((a, b) => a.payment_date.localeCompare(b.payment_date) || a.id - b.id);
                    return (
                        <tr key={row.id} className={`align-top ${Number(row.days_overdue || 0) > 0 ? 'bg-rose-50/40' : row.status === 'paid' ? 'text-slate-500' : ''}`}>
                          <td className="px-4 py-3 font-semibold">{row.instalment_no}</td>
                          <td className="px-4 py-3">{shortDate(row.instalment_date)}</td>
                          <td className="px-4 py-2.5">
                            {rowPayments.length === 0 ? (
                              <div className="py-0.5 text-slate-400">—</div>
                            ) : (
                              <div className="flex flex-col gap-1">
                                {rowPayments.map((payment) => {
                                  const isVoid = !!payment.status && payment.status !== 'posted';
                                  return (
                                    <div key={payment.id} className={`flex h-8 items-center gap-1.5 whitespace-nowrap ${isVoid ? 'text-slate-400' : ''}`} title={`${payment.payment_method.replaceAll('_', ' ')} · ${money(payment.total_amount)}${isVoid ? ` · ${payment.status}` : ''}`}>
                                      <span className={isVoid ? 'line-through' : ''}>{shortDate(payment.payment_date)}</span>
                                      {isVoid && <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-rose-600">{payment.status}</span>}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">{money(row.base_amount)}</td>
                          <td className="px-4 py-3 text-right">{splits ? money(splits.get(row.id)?.capital) : '—'}</td>
                          <td className="px-4 py-3 text-right">{splits ? money(splits.get(row.id)?.interest) : '—'}</td>
                          <td className="px-4 py-3 text-right">{num(row.amount_pay) ? money(row.amount_pay) : '—'}</td>
                          <td className="px-4 py-3 text-right">{num(row.discount) ? money(row.discount) : '—'}</td>
                          <td className="px-4 py-3 text-right">{num(row.penalty_amount) ? money(row.penalty_amount) : '—'}</td>
                          <td className={`px-4 py-3 text-right ${penalty > 0 ? 'font-semibold text-rose-700' : 'text-slate-400'}`}>{penalty > 0 ? money(penalty) : '—'}</td>
                          <td className="px-4 py-3 text-right font-semibold">{money(row.balance_amount)}</td>
                          <td className="px-4 py-3"><ScheduleStatus row={row} /></td>
                          {receipts && (
                          <td className="px-4 py-2.5">
                            {rowPayments.length === 0 ? (
                              <div className="text-center text-slate-400">—</div>
                            ) : (
                              <div className="flex flex-col items-center gap-1">
                                {rowPayments.map((payment) => {
                                  const receiptNo = paymentReceiptNo(payment);
                                  const label = `Print receipt ${receiptNo} · ${shortDate(payment.payment_date)} · ${payment.payment_method.replaceAll('_', ' ')} · ${money(payment.total_amount)}`;
                                  return (
                                    <button key={payment.id} type="button" onClick={() => openInstallmentReceipt(receiptNo)} title={label} aria-label={label} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700">
                                      <Printer className="h-4 w-4" />
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                          )}
                        </tr>
                    );
                  })}
                  </tbody>
                  <tfoot className="sticky bottom-0 border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
                    <tr>
                      <td className="px-4 py-3" colSpan={3}>Total</td>
                      <td className="px-4 py-3 text-right">{money(totals.schedule_amount)}</td>
                      <td className="px-4 py-3 text-right">{splits ? money(splitTotal('capital')) : '—'}</td>
                      <td className="px-4 py-3 text-right">{splits ? money(splitTotal('interest')) : '—'}</td>
                      <td className="px-4 py-3 text-right">{money(totals.paid_principal)}</td>
                      <td className="px-4 py-3 text-right">{money(totals.discount)}</td>
                      <td className="px-4 py-3 text-right">{money(totals.penalty_paid)}</td>
                      <td className="px-4 py-3 text-right text-rose-700">{money(totals.estimated_penalty)}</td>
                      <td className="px-4 py-3 text-right">{money(totals.outstanding)}</td>
                      <td className="px-4 py-3" colSpan={2} />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>

            {correctionNotice && <OperationNotice type="success">{correctionNotice}</OperationNotice>}
            {corrections && (
            <ReceiptCorrectionsSection
              instalments={agreement.instalments}
              agreementOpen={agreement.status === 'active' || agreement.status === 'completed'}
              onChanged={(message) => {
                setCorrectionNotice(message);
                setLocalKey((key) => key + 1);
                onChanged?.();
              }}
            />
            )}

            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 pt-5">
              {smsState.message && <span className="mr-auto text-sm text-slate-500">{smsState.message}</span>}
              {canSms && totals.arrears_count > 0 && (
                <button type="button" onClick={() => void sendSms()} disabled={smsState.sending} className="inline-flex items-center gap-2 rounded-xl border border-amber-200 px-4 py-2.5 text-sm font-semibold text-amber-700 hover:bg-amber-50 disabled:opacity-50">
                  {smsState.sending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <MessageSquareText className="h-4 w-4" />} Send arrears SMS
                </button>
              )}
              {canPay && open && collect && (
                <button type="button" onClick={() => onCollect(collect.id, collect.suggestion)} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700">
                  <CircleDollarSign className="h-4 w-4" />
                  {totals.arrears_amount > 0 ? `Collect arrears · ${money(totals.payable_now)}` : `Pay next installment · ${money(totals.next_due_amount)}`}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </OperationModal>
  );
}

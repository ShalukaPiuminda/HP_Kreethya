import { money, shortDate } from '@/lib/hp';
import type { SeizedUnitInfo, SeizureFinancials } from '@/lib/inventory';
import type { ItemCurrentPrices } from '@/lib/hp-seizures';

type Tone = 'default' | 'good' | 'bad';

function Figure({ label, value, help, tone = 'default' }: { label: string; value: string; help?: string; tone?: Tone }) {
  const color = tone === 'good' ? 'text-emerald-700' : tone === 'bad' ? 'text-rose-700' : 'text-slate-900';
  return (
    <div className="min-w-0">
      <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`text-sm font-semibold tabular-nums ${color}`}>{value}</div>
      {help && <div className="text-[11px] text-slate-500">{help}</div>}
    </div>
  );
}

/** Installments and interest of the agreement the goods were seized from. */
export function SeizureFinancialsGrid({ financials }: { financials: SeizureFinancials | null | undefined }) {
  if (!financials) return <p className="text-xs text-slate-500">Agreement figures are not available.</p>;
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
      <Figure label="Contract amount" value={money(financials.contract_amount)} help={`Down payment ${money(financials.down_payment)}`} />
      <Figure label="Monthly installment" value={money(financials.monthly_instalment)} help={`${financials.instalments_total} installments`} />
      <Figure
        label="Installments paid"
        value={`${financials.instalments_paid} / ${financials.instalments_total}`}
        help={`${money(financials.instalment_paid_amount)}${financials.instalments_part_paid ? ` · ${financials.instalments_part_paid} part-paid` : ''}`}
        tone="good"
      />
      <Figure label="Installments remaining" value={String(financials.instalments_remaining)} help={money(financials.instalment_remaining_amount)} tone="bad" />
      <Figure label="Total interest" value={money(financials.interest_total)} />
      <Figure label="Interest paid" value={money(financials.interest_paid)} tone="good" />
      <Figure label="Unpaid interest" value={money(financials.interest_unpaid)} tone="bad" />
      <Figure label="Capital unpaid" value={money(financials.capital_unpaid)} help={`Capital paid ${money(financials.capital_paid)}`} />
    </div>
  );
}

/** Where a seized unit came from and what it is worth: shown on sale lines and the Seized Items page. */
export function SeizedUnitDetails({ info, resalePrice, compact = false }: { info: SeizedUnitInfo; resalePrice?: number; compact?: boolean }) {
  return (
    <div className="space-y-3 rounded-xl border border-rose-100 bg-rose-50/50 p-3 text-left">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-slate-600">
        <div>
          <span className="font-semibold text-rose-700">{info.seizure_no}</span>
          {info.agreement_no && <> · Agreement {info.agreement_no}</>}
          {info.customer_name && <> · {info.customer_name}</>}
        </div>
        {info.collected_date && <div>Collected {shortDate(info.collected_date)}</div>}
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <Figure label="Original sale price" value={money(info.original_unit_price)} />
        <Figure label="Purchase (stock) value" value={money(info.purchase_value)} />
        <Figure label="Resale price" value={money(resalePrice ?? info.resale_price)} tone="good" />
        <Figure label="Written off" value={money(info.written_off_amount)} help={`Balance at seizure ${money(info.outstanding_at_seizure)}`} tone="bad" />
      </div>
      {!compact && <div className="border-t border-rose-100 pt-3"><SeizureFinancialsGrid financials={info.financials} /></div>}
      {compact && info.financials && (
        <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-rose-100 pt-3 sm:grid-cols-4">
          <Figure label="Installments paid" value={`${info.financials.instalments_paid} / ${info.financials.instalments_total}`} help={money(info.financials.instalment_paid_amount)} tone="good" />
          <Figure label="Remaining" value={String(info.financials.instalments_remaining)} help={money(info.financials.instalment_remaining_amount)} tone="bad" />
          <Figure label="Interest paid" value={money(info.financials.interest_paid)} tone="good" />
          <Figure label="Unpaid interest" value={money(info.financials.interest_unpaid)} tone="bad" />
        </div>
      )}
      {info.condition_note && <div className="text-xs italic text-slate-600">Condition: {info.condition_note}</div>}
    </div>
  );
}

/** The item's current purchase / sale price; batch items list every batch in stock. */
export function CurrentItemPrices({ prices }: { prices: ItemCurrentPrices | null | undefined }) {
  if (!prices) return null;
  return (
    <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wide text-slate-600">Current item prices</span>
        <span className="text-xs text-slate-500">
          Item master: purchase <span className="font-semibold tabular-nums text-slate-800">{money(prices.standard_purchase_price)}</span>
          {' · '}sale <span className="font-semibold tabular-nums text-slate-800">{money(prices.standard_sales_price)}</span>
        </span>
      </div>
      {prices.is_batch && (
        prices.batches.length === 0 ? (
          <p className="text-xs text-slate-500">No batches in stock.</p>
        ) : (
          <div className="content-scrollbar overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="py-1.5 pr-3">Batch</th>
                  <th className="py-1.5 pr-3">Store</th>
                  <th className="py-1.5 pr-3 text-right">Qty</th>
                  <th className="py-1.5 pr-3 text-right">Purchase price</th>
                  <th className="py-1.5 text-right">Sale price</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {prices.batches.map((batch) => (
                  <tr key={`${batch.batch_no}-${batch.store_name}`} className={batch.seizure_no ? 'bg-rose-50/70' : ''}>
                    <td className="py-1.5 pr-3 font-medium text-slate-800">
                      {batch.batch_no}
                      {batch.seizure_no && <span className="ml-1.5 rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">Seized</span>}
                    </td>
                    <td className="py-1.5 pr-3 text-slate-600">{batch.store_name ?? '—'}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600">{batch.qty_in_hand}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums text-slate-800">{money(batch.purchase_price)}</td>
                    <td className="py-1.5 text-right tabular-nums font-semibold text-slate-900">{money(batch.sales_price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  );
}

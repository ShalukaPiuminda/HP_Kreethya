'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Calculator,
  CalendarDays,
  CheckCircle2,
  Hash,
  History,
  Layers,
  Package,
  Percent,
  Plus,
  RotateCcw,
  ScrollText,
  ShieldAlert,
  Tag,
  ShoppingCart,
  StickyNote,
  Trash2,
  UserCheck,
  UserRound,
  Users,
  Wallet,
  Warehouse,
  Info,
} from 'lucide-react';
import { OperationNotice } from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { customerDetail, customerKeywords } from '@/lib/customer-search';
import { parseSerialNumbers } from '@/lib/inventory';
import {
  type HpAgreement,
  type HpCalculation,
  type HpOptions,
  type HpSchemeTerms,
  generateOpeningSchedule,
  money,
  openingMaxArrears,
  openingOverdueCount,
  schemeFlag,
  schemeOptions,
  schemeTermsError,
  schemeTermsFrom,
  schemeTermsPayload,
  shortDate,
  today,
} from '@/lib/hp';
import { CustomSchemeTerms } from '@/components/hp/custom-scheme-terms';
import { SearchSelect } from '@/components/search-select';
import {
  Field,
  fieldClass,
  IconSlot,
  iconInputClass,
  LineField,
  LineNumber,
  MoneyInput,
  StickyFormFooter,
  SummaryCard,
  SummaryHighlight,
  SummaryRow,
  FormPanel,
  FormGroup,
  FormPanelTitle,
} from '@/components/invoice-form-ui';
import { FormPage, useLeaveGuard, FormPageBody, formPageFormClass } from '@/components/form-page';
import { useInterestOnDocumentCharge } from '@/components/hp/hp-form-shared';
import { HintTooltip } from '@/components/hint-tooltip';

type OpeningLineForm = {
  item_code: string;
  qty: string;
  unit_price: string;
  net_value: string;
  batch_no: string;
  serial_numbers: string;
};

type OpeningInstallmentForm = {
  instalment_no: string;
  instalment_date: string;
  base_amount: string;
  amount_pay: string;
  balance_amount: string;
};

type OpeningFormValues = {
  invoice_date: string;
  reference_no: string;
  opening_reference_no: string;
  customer_code: string;
  guarantor_1_code: string;
  guarantor_2_code: string;
  schema_type: string;
  store_id: string;
  opening_note: string;
  /** As-of date the balance is brought into the books (GL / ledger posting date). */
  opening_date: string;
  down_payment: string;
  penalty_rate: string;
  paid_count: string;
  arrears: string;
  /** Penalty still owed from the old system; collected before installments. */
  previous_penalty: string;
};

const emptyOpeningLine = (): OpeningLineForm => ({
  item_code: '',
  qty: '1',
  unit_price: '',
  net_value: '',
  batch_no: '',
  serial_numbers: '',
});

const emptyOpeningForm = (): OpeningFormValues => ({
  invoice_date: today(),
  reference_no: '',
  opening_reference_no: '',
  customer_code: '',
  guarantor_1_code: '',
  guarantor_2_code: '',
  schema_type: '',
  store_id: '',
  opening_note: '',
  opening_date: today(),
  down_payment: '',
  penalty_rate: '',
  paid_count: '0',
  arrears: '',
  previous_penalty: '0',
});

/** Item row, sized by the form column: # · item · qty · unit price · value · serials · remove in one row when it fits, else stacked with labels. */
const openingLineGrid = '@3xl/main:grid-cols-[1.25rem_minmax(0,2.2fr)_4rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)_2rem] @3xl/main:gap-1.5';
const lineLabel = '@3xl/main:sr-only';
const scheduleInputClass = 'h-7 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100';

type OpeningRowStatus = 'paid' | 'partial' | 'overdue' | 'upcoming';

const OPENING_STATUS: Record<OpeningRowStatus, { label: string; pill: string; bar: string; row: string }> = {
  paid: { label: 'Paid', pill: 'bg-emerald-50 text-emerald-700 ring-emerald-200', bar: 'bg-emerald-500', row: '' },
  partial: { label: 'Part paid', pill: 'bg-amber-50 text-amber-700 ring-amber-200', bar: 'bg-amber-400', row: 'bg-amber-50/30' },
  overdue: { label: 'Overdue', pill: 'bg-rose-50 text-rose-700 ring-rose-200', bar: 'bg-rose-500', row: 'bg-rose-50/30' },
  upcoming: { label: 'Upcoming', pill: 'bg-slate-100 text-slate-600 ring-slate-200', bar: 'bg-slate-300', row: '' },
};

/** Brings a running agreement in from the old system, as a full page. */
export function OpeningAgreementForm({ options, backHref, onSaved }: { options: HpOptions; backHref: string; onSaved: (agreement: HpAgreement) => void }) {
  const [form, setForm] = useState(emptyOpeningForm);
  const [lines, setLines] = useState<OpeningLineForm[]>([emptyOpeningLine()]);
  const [installments, setInstallments] = useState<OpeningInstallmentForm[]>([]);
  /** Once the user edits a generated row, input changes no longer overwrite the schedule. */
  const [rowsEdited, setRowsEdited] = useState(false);
  const [calculation, setCalculation] = useState<HpCalculation | null>(null);
  const [calculationError, setCalculationError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedSchema = options.schemas.find((schema) => schema.SchemaType === form.schema_type);
  const interestOnDoc = useInterestOnDocumentCharge(selectedSchema);
  // Custom scheme: every term is entered for this agreement (starts from the scheme defaults).
  const [schemeTerms, setSchemeTerms] = useState<HpSchemeTerms | null>(null);
  // Only what the user can type counts as a change; the generated schedule does not until a row is edited.
  const snapshot = JSON.stringify([form, lines, schemeTerms, rowsEdited]);
  const [initialSnapshot] = useState(snapshot);
  const leave = useLeaveGuard(snapshot !== initialSnapshot, backHref, saving);
  const customTerms = selectedSchema?.is_custom ? schemeTerms : null;
  const customTermsError = customTerms ? schemeTermsError(customTerms) : null;
  const schemePayloadKey = customTerms && !customTermsError ? JSON.stringify(schemeTermsPayload(customTerms)) : '';
  const itemTotal = lines.reduce((total, line) => total + Number(line.net_value || 0), 0);
  const downPayment = Number(form.down_payment || 0);
  const paidCount = Math.max(0, Math.floor(Number(form.paid_count || 0)));
  const installmentCount = calculation?.no_of_installments ?? 0;
  const overdueCount = calculation ? openingOverdueCount(form.invoice_date, form.opening_date, installmentCount) : 0;
  const maxArrears = calculation
    ? openingMaxArrears(calculation, { agreementDate: form.invoice_date, openingDate: form.opening_date, paidCount })
    : 0;
  const arrears = form.arrears === '' ? maxArrears : Number(form.arrears || 0);
  const inputError = form.opening_date < form.invoice_date
    ? 'Opening date cannot be before the agreement date.'
    : calculation && paidCount > installmentCount
      ? `This scheme has only ${installmentCount} installments.`
      : calculation && (arrears < 0 || arrears > maxArrears + 0.009)
        ? `Arrears cannot exceed ${money(maxArrears)} (unpaid on installments due by the opening date).`
        : null;

  const scheduleTotal = installments.reduce((total, row) => total + Number(row.base_amount || 0), 0);
  const paidTotal = installments.reduce((total, row) => total + Number(row.amount_pay || 0), 0);
  const balanceTotal = installments.reduce((total, row) => total + Number(row.balance_amount || 0), 0);
  const upfront = (calculation?.down_payment ?? 0) + (calculation?.upfront_document_charge ?? 0);
  const contractTotal = upfront + scheduleTotal;
  const installmentRowsValid = installments.length > 0 && installments.every((row) => {
    const base = Number(row.base_amount || 0);
    const paid = Number(row.amount_pay || 0);
    const balance = Number(row.balance_amount || 0);
    return base > 0 && Math.abs(base - paid - balance) < 0.01;
  });

  // Scheme terms for the item value and down payment (same calculation as a new HP).
  useEffect(() => {
    if (!form.schema_type || itemTotal <= 0 || downPayment > itemTotal || customTermsError) {
      const clearTimer = window.setTimeout(() => { setCalculation(null); setCalculationError(null); }, 0);
      return () => window.clearTimeout(clearTimer);
    }
    const timer = window.setTimeout(async () => {
      try {
        const response = await api.post<HpCalculation>('/v1/hp/calculate', {
          schema_type: form.schema_type,
          net_amount: itemTotal,
          down_payment: downPayment,
          scheme: schemePayloadKey ? JSON.parse(schemePayloadKey) : null,
          interest_on_document_charge: interestOnDoc.payload,
        });
        setCalculation(response.data || null);
        setCalculationError(null);
      } catch (calcError) {
        setCalculation(null);
        setCalculationError(getApiErrorMessage(calcError, 'Could not calculate the installment plan.'));
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [form.schema_type, itemTotal, downPayment, schemePayloadKey, customTermsError, interestOnDoc.payload]);

  const generated = useMemo(() => (
    calculation && !inputError
      ? generateOpeningSchedule(calculation, { agreementDate: form.invoice_date, openingDate: form.opening_date, paidCount, arrears })
      : null
  ), [calculation, inputError, form.invoice_date, form.opening_date, paidCount, arrears]);

  // Keep the schedule in step with the inputs until the user edits a row by hand.
  useEffect(() => {
    if (rowsEdited) return;
    const timer = window.setTimeout(() => setInstallments(generated ?? []), 0);
    return () => window.clearTimeout(timer);
  }, [generated, rowsEdited]);

  function selectScheme(value: string) {
    const schema = options.schemas.find((candidate) => candidate.SchemaType === value);
    const recommended = schema ? Math.round(itemTotal * Number(schema.DownpaymentPrecentage || 0)) / 100 : 0;
    setSchemeTerms(schema?.is_custom ? schemeTermsFrom(schema) : null);
    interestOnDoc.reset();
    setForm({
      ...form,
      schema_type: value,
      penalty_rate: schema ? String(Number(schema.PanaltyCharage || 0)) : '',
      down_payment: schema && schemeFlag(schema.DownpaymentRequired, true) ? String(recommended) : '0',
    });
  }

  function regenerate() {
    setRowsEdited(false);
    setInstallments(generated ?? []);
  }

  function updateLine(index: number, patch: Partial<OpeningLineForm>) {
    setLines((current) => current.map((line, lineIndex) => lineIndex === index ? { ...line, ...patch } : line));
  }

  function updateInstallment(index: number, patch: Partial<OpeningInstallmentForm>) {
    setRowsEdited(true);
    setInstallments((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row));
  }

  function updateInstallmentAmount(index: number, field: 'base_amount' | 'amount_pay' | 'balance_amount', value: string) {
    setRowsEdited(true);
    setInstallments((current) => current.map((row, rowIndex) => {
      if (rowIndex !== index) return row;
      const next = { ...row, [field]: value };
      if (field === 'base_amount' || field === 'amount_pay') {
        next.balance_amount = String(Math.max(0, Number(next.base_amount || 0) - Number(next.amount_pay || 0)));
      }
      return next;
    }));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await api.post<HpAgreement>('/v1/hp/opening', {
        invoice_date: form.invoice_date,
        opening_date: form.opening_date,
        down_payment: downPayment,
        penalty_rate: customTerms
          ? Number(customTerms.PanaltyCharage || 0)
          : form.penalty_rate === '' ? null : Number(form.penalty_rate),
        scheme: schemePayloadKey ? JSON.parse(schemePayloadKey) : null,
        interest_on_document_charge: interestOnDoc.payload,
        previous_penalty: Number(form.previous_penalty || 0),
        reference_no: form.reference_no || null,
        opening_reference_no: form.opening_reference_no || null,
        opening_note: form.opening_note || null,
        customer_code: form.customer_code,
        guarantor_1_code: form.guarantor_1_code || null,
        guarantor_2_code: form.guarantor_2_code || null,
        schema_type: form.schema_type,
        store_id: Number(form.store_id),
        items: lines.map((line) => ({
          item_code: line.item_code,
          qty: Number(line.qty),
          unit_price: Number(line.unit_price || 0),
          net_value: Number(line.net_value || 0),
          batch_no: line.batch_no || null,
          serial_numbers: parseSerialNumbers(line.serial_numbers),
        })),
        installments: installments.map((row) => ({
          instalment_no: Number(row.instalment_no),
          instalment_date: row.instalment_date,
          base_amount: Number(row.base_amount || 0),
          amount_pay: Number(row.amount_pay || 0),
          balance_amount: Number(row.balance_amount || 0),
        })),
      });
      if (response.data) onSaved(response.data);
    } catch (submitError) {
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  const selectedCustomer = options.customers.find((customer) => customer.Code === form.customer_code);
  const linesValid = lines.every((line) => line.item_code && Number(line.qty || 0) > 0 && Number(line.net_value || 0) > 0);
  const scheduleArrears = installments
    .filter((row) => row.instalment_date <= form.opening_date)
    .reduce((total, row) => total + Number(row.balance_amount || 0), 0);
  const previousPenalty = Number(form.previous_penalty || 0);
  const rowStatus = (row: OpeningInstallmentForm): OpeningRowStatus => {
    const balance = Number(row.balance_amount || 0);
    if (balance <= 0.009) return 'paid';
    if (row.instalment_date <= form.opening_date) return Number(row.amount_pay || 0) > 0 ? 'partial' : 'overdue';
    return 'upcoming';
  };
  const statusCounts = installments.reduce<Record<OpeningRowStatus, number>>((counts, row) => {
    counts[rowStatus(row)] += 1;
    return counts;
  }, { paid: 0, partial: 0, overdue: 0, upcoming: 0 });

  const blockReason = !form.customer_code
    ? 'Select the customer.'
    : !form.store_id
      ? 'Select the store.'
      : !linesValid
        ? 'Add each item with its quantity and value.'
        : !form.schema_type
          ? 'Select the HP scheme.'
          : customTermsError || calculationError || inputError
            || (!calculation
              ? 'Calculating the repayment plan...'
              : !installmentRowsValid
                ? 'Each installment needs paid + balance equal to its amount.'
                : balanceTotal <= 0
                  ? 'Nothing is outstanding. An opening HP needs an unpaid balance.'
                  : null);

  const actions = (
    <StickyFormFooter
      page
      blockReason={blockReason}
      readyText={`Ready to create · ${money(balanceTotal)} outstanding${previousPenalty > 0 ? ` + ${money(previousPenalty)} penalty` : ''}`}
      saving={saving}
      savingLabel="Creating..."
      submitLabel="Create Opening HP"
      submitIcon={CheckCircle2}
      onCancel={leave}
    />
  );

  const summary = (
    <SummaryCard page icon={Calculator} title="Opening Summary" meta={calculation ? `${calculation.no_of_installments} × ${money(calculation.installment_monthly)}` : undefined}>
      <div className="space-y-1.5 px-4 py-3">
        <SummaryRow label="HP amount (items)" value={money(itemTotal)} />
        <SummaryRow label="Down payment" value={calculation?.down_payment_required === false ? 'Not required' : `− ${money(calculation?.down_payment ?? downPayment)}`} />
        {calculation ? (
          <>
            <SummaryRow label="Principal" value={money(calculation.principal)} />
            {calculation.interest_on_document_charge && (
              <>
                <SummaryRow label="Document charge" value={money(calculation.document_charge)} />
                <SummaryRow label="Balance + document charge" value={money(calculation.interest_base)} />
              </>
            )}
            <SummaryRow label="Interest" value={money(calculation.interest_amount + calculation.rounding_adjustment)} />
            {!calculation.interest_on_document_charge && <SummaryRow label={calculation.document_charge_in_capital ? 'Document charge' : 'Document charge (upfront)'} value={money(calculation.document_charge)} />}
            <div className="pt-1"><SummaryHighlight label="Contract total" value={money(contractTotal)} /></div>
          </>
        ) : (
          <p className="rounded-xl bg-slate-50 px-3 py-3 text-xs text-slate-500">The plan appears once a scheme is selected and items have values.</p>
        )}
      </div>
      <div className="space-y-1.5 border-t border-slate-200 px-4 py-3">
        <SummaryRow label="Paid before opening" value={money(upfront + paidTotal)} tone="emerald" />
        <SummaryRow label="Arrears on opening date" value={money(scheduleArrears)} tone={scheduleArrears > 0 ? 'rose' : undefined} />
        <SummaryRow label="Previous penalty due" value={money(previousPenalty)} tone={previousPenalty > 0 ? 'rose' : undefined} />
        <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-900 px-4 py-3 text-white">
          <span className="text-sm font-semibold">Opening outstanding</span>
          <span className="text-xl font-bold tabular-nums">{money(balanceTotal)}</span>
        </div>
        {statusCounts.upcoming > 0 && installments.length > 0 && (
          <p className="text-xs text-slate-500">Next due {shortDate(installments.find((row) => rowStatus(row) === 'upcoming')?.instalment_date)} · {statusCounts.upcoming} still to come</p>
        )}
      </div>
    </SummaryCard>
  );

  return (
    <FormPage
      title="Opening Hire Purchase"
      description="Bring an agreement from the old system. Enter what was sold and where it stands today. No stock is dispatched."
      icon={History}
      onBack={leave}
      dense
    >
      <form onSubmit={submit} className={formPageFormClass}>
        {error && <OperationNotice type="error">{error}</OperationNotice>}

        <FormPageBody summary={summary} actions={actions}>
        <FormPanel label="Customer and agreement">
          <FormGroup title="Customer" icon={UserRound}>
            <div className="grid grid-cols-2 gap-[var(--row-gap)] @2xl/main:grid-cols-12">
            <Field label="Customer" required className="col-span-2 @2xl/main:col-span-5">
              <IconSlot icon={UserRound}>
                <SearchSelect value={form.customer_code} onChange={(value) => setForm({ ...form, customer_code: value })} options={options.customers.map((customer) => ({ value: customer.Code, label: customer.name, description: customerDetail(customer), keywords: customerKeywords(customer) }))} placeholder="Select customer" searchPlaceholder="Search by name or NIC..." className={iconInputClass} />
              </IconSlot>
            </Field>
            <Field label="Primary guarantor" hint="Optional" className="col-span-2 @2xl/main:col-span-4">
              <IconSlot icon={UserCheck}>
                <SearchSelect value={form.guarantor_1_code} onChange={(value) => setForm({ ...form, guarantor_1_code: value, guarantor_2_code: !value || form.guarantor_2_code === value ? '' : form.guarantor_2_code })} options={options.guarantors.map((guarantor) => ({ value: guarantor.Code, label: guarantor.name, description: guarantor.NIC }))} placeholder="No guarantor" emptyOption="No guarantor" searchPlaceholder="Search by name or NIC..." className={iconInputClass} />
              </IconSlot>
            </Field>
            <Field label="Second guarantor" hint="Optional" className="col-span-2 @2xl/main:col-span-3">
              <IconSlot icon={Users}>
                <SearchSelect value={form.guarantor_2_code} onChange={(value) => setForm({ ...form, guarantor_2_code: value })} options={options.guarantors.filter((guarantor) => guarantor.Code !== form.guarantor_1_code).map((guarantor) => ({ value: guarantor.Code, label: guarantor.name, description: guarantor.NIC }))} placeholder={form.guarantor_1_code ? 'No second guarantor' : 'Select the primary first'} emptyOption="No second guarantor" searchPlaceholder="Search by name or NIC..." className={iconInputClass} disabled={!form.guarantor_1_code} />
              </IconSlot>
            </Field>
            </div>
            {selectedCustomer?.address && <p className="mt-1 truncate text-xs text-slate-500">{selectedCustomer.address}</p>}
          </FormGroup>
          <FormGroup title="Old Agreement" icon={History}>
            <div className="flex flex-wrap gap-[var(--row-gap)]">
            <Field label="Agreement date" required className="grow basis-[9.5rem]">
              <IconSlot icon={CalendarDays}>
                <input type="date" value={form.invoice_date} max={form.opening_date} onChange={(event) => setForm({ ...form, invoice_date: event.target.value })} className={iconInputClass} required />
              </IconSlot>
            </Field>
            <Field label="Old agreement no." className="grow basis-[8.5rem]">
              <IconSlot icon={Hash}>
                <input value={form.opening_reference_no} onChange={(event) => setForm({ ...form, opening_reference_no: event.target.value })} placeholder="From old system" className={iconInputClass} />
              </IconSlot>
            </Field>
            <Field label="Store" required className="grow basis-[9rem]">
              <IconSlot icon={Warehouse}>
                <SearchSelect value={form.store_id} onChange={(value) => setForm({ ...form, store_id: value })} options={options.stores.map((store) => ({ value: String(store.id), label: store.name }))} placeholder="Select store" searchPlaceholder="Search stores..." className={iconInputClass} />
              </IconSlot>
            </Field>
            <Field label="Reference" className="grow basis-[7rem]">
              <IconSlot icon={Tag}>
                <input value={form.reference_no} onChange={(event) => setForm({ ...form, reference_no: event.target.value })} placeholder="Optional" className={iconInputClass} />
              </IconSlot>
            </Field>
            </div>
          </FormGroup>
        </FormPanel>

        <FormPanel label="Items" className={`flex flex-col overflow-hidden ${lines.length > 1 ? 'lg:min-h-[9.5rem] lg:shrink' : 'shrink-0'}`}>
          <div className="flex shrink-0 items-center gap-3 border-b border-slate-200 px-[var(--panel-p)] py-1.5 text-xs text-slate-500">
            <FormPanelTitle icon={ShoppingCart}>Items</FormPanelTitle>
            <span className="min-w-0 truncate">What the customer took. Stock is not touched.</span>
            <button type="button" onClick={() => setLines([...lines, emptyOpeningLine()])} className="ml-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-3 font-semibold text-white shadow-sm hover:bg-indigo-700"><Plus className="h-3.5 w-3.5" /> Add item</button>
          </div>
          <div className={`hidden border-b border-slate-200 bg-slate-50/80 shrink-0 px-[var(--panel-p)] py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 @3xl/main:grid ${openingLineGrid}`}>
            <span className="text-center">#</span>
            <span>Item</span>
            <span>Qty</span>
            <span>Unit price</span>
            <span>Line value</span>
            <span>Serial numbers</span>
            <span className="sr-only">Remove</span>
          </div>
          <div className="min-h-0 divide-y divide-slate-100 overflow-y-auto">
            {lines.map((line, index) => (
              <div key={index} className={`grid grid-cols-2 gap-2 px-[var(--panel-p)] py-1.5 @xl/main:grid-cols-12 @3xl/main:items-center ${openingLineGrid}`}>
                <div className="hidden @3xl/main:flex @3xl/main:justify-center"><LineNumber value={index + 1} /></div>
                <LineField label="Item" required className="col-span-2 @xl/main:col-span-7 @3xl/main:col-span-1" labelClassName={lineLabel}>
                  <IconSlot icon={Package}>
                    <SearchSelect value={line.item_code} onChange={(value) => { const item = options.items.find((candidate) => candidate.item_code === value); const unitPrice = String(item?.standard_sales_price || ''); updateLine(index, { item_code: value, unit_price: unitPrice, net_value: String(Number(unitPrice || 0) * Number(line.qty || 1)) }); }} options={options.items.map((item) => ({ value: item.item_code, label: `${item.item_code} - ${item.item_description}` }))} placeholder="Select item" searchPlaceholder="Search by code or description..." className={iconInputClass} />
                  </IconSlot>
                </LineField>
                <LineField label="Qty" required className="@xl/main:col-span-2 @3xl/main:col-span-1" labelClassName={lineLabel}>
                  <input type="number" min="1" value={line.qty} onFocus={(event) => event.target.select()} onChange={(event) => updateLine(index, { qty: event.target.value, net_value: String(Number(line.unit_price || 0) * Number(event.target.value || 0)) })} className={`${fieldClass} text-right tabular-nums`} />
                </LineField>
                <LineField label="Unit price" required className="@xl/main:col-span-3 @3xl/main:col-span-1" labelClassName={lineLabel}>
                  <MoneyInput icon={Banknote} value={line.unit_price} onChange={(value) => updateLine(index, { unit_price: value, net_value: String(Number(value || 0) * Number(line.qty || 0)) })} />
                </LineField>
                <LineField label="Line value" required className="@xl/main:col-span-4 @3xl/main:col-span-1" labelClassName={lineLabel}>
                  <MoneyInput icon={Banknote} value={line.net_value} onChange={(value) => updateLine(index, { net_value: value })} />
                </LineField>
                <LineField label="Serial numbers" className="@xl/main:col-span-7 @3xl/main:col-span-1" labelClassName={lineLabel}>
                  <input value={line.serial_numbers} onChange={(event) => updateLine(index, { serial_numbers: event.target.value })} placeholder="Optional, comma separated" className={fieldClass} />
                </LineField>
                <div className="flex items-end justify-end @3xl/main:items-center @3xl/main:justify-center">
                  <button type="button" onClick={() => setLines(lines.filter((_, lineIndex) => lineIndex !== index))} disabled={lines.length === 1} title="Remove item" className="rounded-xl p-2 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:pointer-events-none disabled:opacity-30"><Trash2 className="h-4 w-4" /></button>
                </div>
              </div>
            ))}
          </div>
        </FormPanel>

            <FormPanel label="Terms and position on the opening date">
              <FormGroup title="Terms" icon={Percent}>
                <div className="grid grid-cols-2 gap-[var(--row-gap)] @2xl/main:grid-cols-4">
                <Field label="Scheme" required className="@2xl/main:col-span-2">
                  <IconSlot icon={ScrollText}>
                    <SearchSelect value={form.schema_type} onChange={selectScheme} options={schemeOptions(options.schemas, { editable: false, describe: () => undefined })} placeholder="Select scheme" searchPlaceholder="Search schemes..." className={iconInputClass} />
                  </IconSlot>
                </Field>
                {!customTerms && (
                  <Field label="Penalty % per month" required>
                    <IconSlot icon={AlertTriangle}>
                      <input type="number" step="0.01" min="0" max="100" value={form.penalty_rate} onChange={(event) => setForm({ ...form, penalty_rate: event.target.value })} placeholder={selectedSchema ? String(Number(selectedSchema.PanaltyCharage || 0)) : 'Select a scheme'} className={`${iconInputClass} text-right tabular-nums`} />
                    </IconSlot>
                  </Field>
                )}
                <Field label="Opening date" hint="Books date" required>
                  <IconSlot icon={CalendarDays}>
                    <input type="date" value={form.opening_date} min={form.invoice_date} onChange={(event) => setForm({ ...form, opening_date: event.target.value })} className={iconInputClass} required />
                  </IconSlot>
                </Field>
                </div>
                {customTerms && <CustomSchemeTerms compact className="mt-2" terms={customTerms} onChange={setSchemeTerms} error={customTermsError} interestOnDocumentCharge={interestOnDoc} />}
              </FormGroup>
              <FormGroup title="Down Payment" icon={Wallet}>
                <div className="grid grid-cols-2 gap-[var(--row-gap)] @2xl/main:grid-cols-4">
                <Field label="Down payment" hint={calculation && !calculation.down_payment_required ? 'Not required' : 'Collected'}>
                  <IconSlot icon={Wallet}>
                    <input type="number" step="0.01" min="0" value={form.down_payment} onFocus={(event) => event.target.select()} onChange={(event) => setForm({ ...form, down_payment: event.target.value })} disabled={calculation ? !calculation.down_payment_required : false} className={`${iconInputClass} text-right tabular-nums`} />
                  </IconSlot>
                </Field>
                  {calculation?.down_payment_required && Math.abs(calculation.recommended_down_payment - downPayment) >= 0.01 && (
                    <button type="button" onClick={() => setForm({ ...form, down_payment: String(calculation.recommended_down_payment) })} className="self-end h-[var(--field-h)] @2xl/main:col-span-2 text-left text-xs font-semibold text-indigo-700 hover:underline">
                      Use scheme amount {money(calculation.recommended_down_payment)}
                    </button>
                  )}
                </div>
              </FormGroup>
              <FormGroup title="Paid So Far" icon={CheckCircle2}>
                <div className="grid grid-cols-2 gap-[var(--row-gap)] @2xl/main:grid-cols-[1fr_1fr_1fr_1.5fr]">
                <Field label="Installments paid" hint={installmentCount ? `of ${installmentCount}` : undefined}>
                  <IconSlot icon={CheckCircle2}>
                    <input type="number" min="0" max={installmentCount || undefined} value={form.paid_count} onFocus={(event) => event.target.select()} onChange={(event) => setForm({ ...form, paid_count: event.target.value })} className={`${iconInputClass} text-right tabular-nums`} />
                  </IconSlot>
                </Field>
                <Field label="Arrears" hint={calculation ? `max ${money(maxArrears)}` : undefined}>
                  <IconSlot icon={AlertTriangle}>
                    <input type="number" step="0.01" min="0" value={form.arrears} onFocus={(event) => event.target.select()} onChange={(event) => setForm({ ...form, arrears: event.target.value })} placeholder={calculation ? String(maxArrears) : 'Unpaid overdue'} className={`${iconInputClass} text-right tabular-nums`} />
                  </IconSlot>
                </Field>
                <Field label="Previous penalty due">
                  <IconSlot icon={ShieldAlert}>
                    <input type="number" step="0.01" min="0" value={form.previous_penalty} onFocus={(event) => event.target.select()} onChange={(event) => setForm({ ...form, previous_penalty: event.target.value })} className={`${iconInputClass} text-right tabular-nums`} />
                  </IconSlot>
                </Field>
                <div className="flex min-w-0 flex-col justify-end gap-1 text-xs text-slate-500">
                  <HintTooltip content="Arrears stays unpaid on the oldest overdue installments and keeps earning penalty from their original due dates. Previous penalty is only for penalty the old system still holds (for example on installments paid late). It is collected first and can be waived.">
                    <span tabIndex={0} className="inline-flex items-center gap-1 truncate"><Info className="h-3.5 w-3.5 shrink-0" />{calculation ? `${overdueCount} of ${installmentCount} were due by then` : 'Arrears and penalty'}</span>
                  </HintTooltip>
                  {calculation && (
                    <div className="flex h-7 gap-1 [&>button]:flex-1 [&>button]:truncate [&>button]:rounded-lg [&>button]:px-1.5 [&>button]:font-semibold [&>button]:ring-1 [&>button]:ring-inset">
                      <button type="button" onClick={() => setForm({ ...form, paid_count: String(overdueCount), arrears: '0' })} className="bg-emerald-50 text-emerald-700 ring-emerald-200 hover:bg-emerald-100">All due paid</button>
                      <button type="button" onClick={() => setForm({ ...form, arrears: '' })} className="bg-rose-50 text-rose-700 ring-rose-200 hover:bg-rose-100">Unpaid since #{Math.min(paidCount + 1, installmentCount)}</button>
                    </div>
                  )}
                </div>
                </div>
              </FormGroup>
              {(calculationError || inputError) && <p role="alert" className="mt-1.5 text-xs font-semibold text-rose-600">{calculationError || inputError}</p>}
            </FormPanel>

            {/* Takes the height that is left; its rows scroll. */}
            <FormPanel label="Repayment schedule" className="flex shrink-0 flex-col overflow-hidden lg:min-h-[12rem] lg:shrink lg:grow lg:basis-0">
              {installments.length > 0 && (
                <div className={`flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-200 px-[var(--panel-p)] py-1.5 text-xs ${rowsEdited ? 'bg-amber-50 text-amber-800' : 'text-slate-500'}`}>
                  <FormPanelTitle icon={Layers}>Repayment Schedule</FormPanelTitle>
                  <span>{rowsEdited ? 'Edited by hand. Changes to the terms no longer update these rows.' : 'Adjust any amount if the old records differ.'}</span>
                  <span className="flex flex-wrap gap-x-3 @2xl/main:ml-auto">
                    {(['paid', 'partial', 'overdue', 'upcoming'] as const).filter((status) => statusCounts[status] > 0).map((status) => (
                      <span key={status} className="inline-flex items-center gap-1"><span className={`h-2 w-2 rounded-full ${OPENING_STATUS[status].bar}`} />{OPENING_STATUS[status].label} <span className="font-semibold text-slate-900">{statusCounts[status]}</span></span>
                    ))}
                  </span>
                  {rowsEdited && <button type="button" onClick={regenerate} disabled={!generated} className="inline-flex h-6 items-center gap-1 rounded-lg bg-white px-2 font-semibold text-indigo-700 ring-1 ring-inset ring-slate-200 hover:bg-indigo-50 disabled:opacity-50"><RotateCcw className="h-3.5 w-3.5" /> Regenerate</button>}
                </div>
              )}
              {installments.length === 0 ? (
                <div className="m-auto flex items-center gap-2 px-4 py-4 text-sm text-slate-500">
                  <Layers className="h-5 w-5 text-slate-300" />
                  Select a scheme and enter the item values to see the schedule.
                </div>
              ) : (
                <div className="min-h-0 overflow-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead className="sticky top-0 z-20 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="w-12 px-4 py-1 text-center">#</th>
                        <th className="px-3 py-1 text-left">Due date</th>
                        <th className="px-3 py-1 text-right">Amount</th>
                        <th className="px-3 py-1 text-right">Paid</th>
                        <th className="px-3 py-1 text-right">Balance</th>
                        <th className="px-4 py-1 text-left">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {installments.map((row, index) => {
                        const status = OPENING_STATUS[rowStatus(row)];
                        return (
                          <tr key={index} className={status.row}>
                            <td className="px-4 py-0.5 text-center"><LineNumber value={Number(row.instalment_no) || index + 1} /></td>
                            <td className="px-3 py-0.5"><input type="date" value={row.instalment_date} onChange={(event) => updateInstallment(index, { instalment_date: event.target.value })} className={scheduleInputClass} /></td>
                            <td className="px-3 py-0.5"><input type="number" step="0.01" min="0.01" value={row.base_amount} onChange={(event) => updateInstallmentAmount(index, 'base_amount', event.target.value)} className={`${scheduleInputClass} text-right tabular-nums`} /></td>
                            <td className="px-3 py-0.5"><input type="number" step="0.01" min="0" value={row.amount_pay} onChange={(event) => updateInstallmentAmount(index, 'amount_pay', event.target.value)} className={`${scheduleInputClass} text-right tabular-nums`} /></td>
                            <td className="px-3 py-0.5"><input type="number" step="0.01" min="0" value={row.balance_amount} onChange={(event) => updateInstallmentAmount(index, 'balance_amount', event.target.value)} className={`${scheduleInputClass} text-right tabular-nums`} /></td>
                            <td className="px-4 py-0.5"><span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${status.pill}`}>{status.label}</span></td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="sticky bottom-0 z-20 border-t border-slate-200 bg-slate-50 text-sm font-semibold text-slate-900">
                      <tr>
                        <td className="px-4 py-1" colSpan={2}>Total</td>
                        <td className="px-3 py-1 text-right tabular-nums">{money(scheduleTotal)}</td>
                        <td className="px-3 py-1 text-right tabular-nums text-emerald-700">{money(paidTotal)}</td>
                        <td className="px-3 py-1 text-right tabular-nums">{money(balanceTotal)}</td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </FormPanel>
            <FormPanel label="Opening note">
              <FormGroup title="Note" icon={StickyNote}>
                <input value={form.opening_note} onChange={(event) => setForm({ ...form, opening_note: event.target.value })} placeholder="Where these figures came from, e.g. ledger page" title={form.opening_note || undefined} aria-label="Opening note" className={fieldClass} />
              </FormGroup>
            </FormPanel>
        </FormPageBody>
      </form>
    </FormPage>
  );
}

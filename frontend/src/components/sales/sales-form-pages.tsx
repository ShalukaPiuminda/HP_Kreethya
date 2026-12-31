'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FormUnavailable, RefreshWarning, useFormOptions } from '@/components/form-page-status';
import { SalesBlockers } from '@/components/sales/sales-blockers';
import { SalesInvoiceForm, type SalesInvoiceEdit } from '@/components/sales/sales-invoice-form';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { useBranchScope } from '@/lib/branch-scope';
import { type RecordEditCheck, SALES_INVOICE_EDIT_MODULE } from '@/lib/record-edit';
import type { SalesInvoice } from '@/lib/sales';
import { salesCreateBlockers, salesFormOptions, salesFormResult } from '@/lib/sales-options';

const back = { backHref: '/dashboard/sales', backLabel: 'Back to sales invoices' };

/** Back to the list, which shows the message. */
function useReturnToList() {
  const router = useRouter();
  return (text: string) => {
    salesFormResult.set({ text });
    router.push(back.backHref);
  };
}

export function NewSalesInvoicePage() {
  const { hasPermission } = useAuth();
  const { current: workingBranch } = useBranchScope();
  const allowed = hasPermission('sales', 'can_read') && hasPermission('sales', 'can_create');
  const { options, error } = useFormOptions(salesFormOptions, allowed);
  const finish = useReturnToList();

  if (!allowed) return <FormUnavailable error="You do not have permission to create sales invoices." {...back} />;
  if (!options) return <FormUnavailable error={error} {...back} />;
  const blockers = salesCreateBlockers(options);
  if (blockers.length > 0) return <FormUnavailable error={<SalesBlockers blockers={blockers} branch={workingBranch} />} {...back} />;
  return (
    <>
      <RefreshWarning error={error} />
      <SalesInvoiceForm options={options} backHref={back.backHref} onSaved={finish} />
    </>
  );
}

export function EditSalesInvoicePage({ id }: { id: string }) {
  const { featureEnabled, hasPermission } = useAuth();
  const { current: workingBranch } = useBranchScope();
  const allowed = featureEnabled('sales_invoice_edit') && hasPermission('sales', 'can_read') && hasPermission(SALES_INVOICE_EDIT_MODULE, 'can_update');
  const [editing, setEditing] = useState<SalesInvoiceEdit | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  // After the invoice, so the slow request never holds it up.
  const { options, error } = useFormOptions(salesFormOptions, allowed && editing !== null);
  const finish = useReturnToList();

  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;

    async function load() {
      try {
        const [checkResponse, invoiceResponse] = await Promise.all([
          api.get<RecordEditCheck>(`/v1/sales-invoices/${id}/edit-check`),
          api.get<SalesInvoice>(`/v1/sales-invoices/${id}`),
        ]);
        if (cancelled) return;
        const check = checkResponse.data;
        const invoice = invoiceResponse.data;
        if (!check || !invoice) return setBlocked('Unable to open the invoice for editing.');
        if (invoice.BC && invoice.BC !== workingBranch) {
          return setBlocked(`Invoice ${invoice.Invoice_no} belongs to another branch. Switch to that branch to edit it.`);
        }
        if (!check.can_edit) {
          return setBlocked(`Invoice ${invoice.Invoice_no} cannot be edited: ${check.blockers.join(' ')}`);
        }
        setEditing({ invoice, check });
      } catch (loadError) {
        if (!cancelled) setBlocked(getApiErrorMessage(loadError, 'Unable to open the invoice for editing.'));
      }
    }

    void load();
    return () => { cancelled = true; };
  }, [allowed, id, workingBranch]);

  if (!allowed) return <FormUnavailable error="You do not have permission to edit sales invoices." {...back} />;
  if (blocked || !editing || !options) return <FormUnavailable error={blocked ?? error} {...back} />;
  return (
    <>
      <RefreshWarning error={error} />
      <SalesInvoiceForm options={options} editing={editing} backHref={back.backHref} onSaved={finish} />
    </>
  );
}

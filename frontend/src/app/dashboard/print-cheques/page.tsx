'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Banknote, LayoutTemplate, ShieldAlert } from 'lucide-react';
import { OperationHeader } from '@/components/operation-ui';
import { ChequePrintPanel } from '@/components/print-design/cheque-print-panel';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import type { PaymentBankAccount, PaymentOptions } from '@/lib/payment-options';

/** Administration > Print Cheques: write supplier cheques and one-off cheques onto bank leaves. */
export default function PrintChequesPage() {
  const { hasPermission, featureEnabled } = useAuth();
  const [bankAccounts, setBankAccounts] = useState<PaymentBankAccount[]>([]);
  const canRead = hasPermission('accounts', 'can_read');
  const canDesign = featureEnabled('print_designer') && hasPermission('print-designer', 'can_update');

  useEffect(() => {
    if (!canRead) return;
    let live = true;
    api
      .get<PaymentOptions>('/v1/payment-options')
      .then((res) => live && setBankAccounts(res.data?.bank_accounts ?? []))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [canRead]);

  if (!canRead) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-16 text-center text-slate-500">
        <ShieldAlert className="mx-auto mb-3 h-8 w-8 text-slate-300" />
        Printing cheques needs access to Accounts.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Administration"
        title="Print Cheques"
        description="Print supplier cheques onto your bank's cheque leaves, or write a one-off cheque. Each bank account can have its own layout."
        icon={Banknote}
        actions={
          canDesign && (
            <Link
              href="/dashboard/developer/print-designer?tab=cheques"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-2xs hover:bg-slate-50"
            >
              <LayoutTemplate className="h-4 w-4" />
              Customize cheque layouts
            </Link>
          )
        }
      />
      <ChequePrintPanel bankAccounts={bankAccounts} />
    </div>
  );
}

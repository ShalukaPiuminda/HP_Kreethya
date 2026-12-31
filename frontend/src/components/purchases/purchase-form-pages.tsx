'use client';

import { useRouter } from 'next/navigation';
import { FormUnavailable, RefreshWarning, useFormOptions } from '@/components/form-page-status';
import { PurchaseReceiptForm } from '@/components/purchases/purchase-receipt-form';
import { useAuth } from '@/lib/auth-context';
import { canReceiveStock, purchaseFormOptions, purchaseFormResult } from '@/lib/purchase-options';

const back = { backHref: '/dashboard/purchases', backLabel: 'Back to purchase receipts' };

export function NewPurchaseReceiptPage() {
  const router = useRouter();
  const { hasPermission } = useAuth();
  const allowed = hasPermission('purchases', 'can_read') && hasPermission('purchases', 'can_create');
  const { options, error } = useFormOptions(purchaseFormOptions, allowed);

  if (!allowed) return <FormUnavailable error="You do not have permission to create purchase receipts." {...back} />;
  if (!options) return <FormUnavailable error={error} {...back} />;
  if (!canReceiveStock(options)) {
    return <FormUnavailable error="Suppliers, items, and at least one store are required before receiving stock." {...back} />;
  }
  return (
    <>
      <RefreshWarning error={error} />
      <PurchaseReceiptForm
        options={options}
        backHref={back.backHref}
        onSaved={(text, receiptId) => {
          purchaseFormResult.set({ text, receiptId });
          router.push(back.backHref);
        }}
      />
    </>
  );
}

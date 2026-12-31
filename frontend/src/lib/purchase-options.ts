import { api } from '@/lib/api';
import { createFormOptions, createFormResult } from '@/lib/form-options';
import type { ChequeBank, PaymentOptions } from '@/lib/payment-options';
import type { PurchaseItemOption, PurchaseOrder, PurchaseStore, SupplierOption } from '@/lib/purchases';

export interface PurchaseFormOptions {
  openOrders: PurchaseOrder[];
  suppliers: SupplierOption[];
  items: PurchaseItemOption[];
  stores: PurchaseStore[];
  chequeBanks: ChequeBank[];
}

export const purchaseFormOptions = createFormOptions<PurchaseFormOptions>(async () => {
  const [orders, suppliers, items, stores, payment] = await Promise.all([
    api.get<PurchaseOrder[]>('/v1/purchase-orders/open'),
    api.getAll<SupplierOption>('/v1/suppliers'),
    api.getAll<PurchaseItemOption>('/v1/items'),
    api.getAll<PurchaseStore>('/v1/stores'),
    api.get<PaymentOptions>('/v1/payment-options'),
  ]);
  return {
    openOrders: orders.data ?? [],
    suppliers: suppliers.data ?? [],
    items: items.data ?? [],
    stores: stores.data ?? [],
    chequeBanks: payment.data?.cheque_banks ?? [],
  };
});

/** Message shown by the receipt list after the GRN page saved; the id offers its print-outs. */
export const purchaseFormResult = createFormResult<{ text: string; receiptId: number | null }>();

/** Suppliers, items and a store are all needed to receive stock. */
export function canReceiveStock({ suppliers, items, stores }: PurchaseFormOptions) {
  return suppliers.length > 0 && items.length > 0 && stores.length > 0;
}

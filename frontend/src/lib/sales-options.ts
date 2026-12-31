import { api } from '@/lib/api';
import { createFormOptions, createFormResult } from '@/lib/form-options';
import type { StockItem, Store } from '@/lib/inventory';
import type { ChequeBank, PaymentBankAccount, PaymentOptions } from '@/lib/payment-options';
import type { SalesCustomer, Salesperson } from '@/lib/sales';

export interface SalesFormOptions {
  /** Customers are searched on the server; the form only needs to know that there are some. */
  hasCustomers: boolean;
  inventory: StockItem[];
  stores: Store[];
  salespeople: Salesperson[];
  chequeBanks: ChequeBank[];
  bankAccounts: PaymentBankAccount[];
}

export const salesFormOptions = createFormOptions<SalesFormOptions>(async () => {
  const [customers, stock, stores, salespeople, payment] = await Promise.all([
    api.getPage<SalesCustomer>('/v1/customers', { perPage: 1 }),
    api.getAll<StockItem>('/v1/stock'),
    api.getAll<Store>('/v1/stores'),
    api.getAll<Salesperson>('/v1/salesmen'),
    api.get<PaymentOptions>('/v1/payment-options'),
  ]);
  return {
    hasCustomers: (customers.meta?.total ?? customers.data?.length ?? 0) > 0,
    inventory: stock.data ?? [],
    stores: stores.data ?? [],
    salespeople: salespeople.data ?? [],
    chequeBanks: payment.data?.cheque_banks ?? [],
    bankAccounts: payment.data?.bank_accounts ?? [],
  };
});

/** Message shown by the invoice list after a form page saved. */
export const salesFormResult = createFormResult<{ text: string }>();

/** What this branch still needs before it can sell. */
export function salesCreateBlockers({ hasCustomers, stores, inventory }: SalesFormOptions) {
  // Items are shared by every branch but stock is not: a new branch can sell only after it receives stock.
  const hasStock = inventory.some((item) => item.total_qty > 0);
  return [
    ...(!hasCustomers ? [{ key: 'customers', text: 'Add a customer.', links: [{ href: '/dashboard/customers', label: 'Customers' }] }] : []),
    ...(stores.length === 0 ? [{ key: 'stores', text: 'Add a store for this branch.', links: [{ href: '/dashboard/stores', label: 'Stores' }] }] : []),
    ...(!hasStock
      ? [{
          key: 'stock',
          text: inventory.length === 0 ? 'Add items and receive stock.' : 'This branch has no stock yet. Receive stock with a purchase receipt, a transfer from another branch, or opening stock.',
          links: [
            { href: '/dashboard/purchases', label: 'Purchase Receipts' },
            { href: '/dashboard/branch-transfers', label: 'Branch Transfers' },
            { href: '/dashboard/opening-balances', label: 'Opening stock' },
          ],
        }]
      : []),
  ];
}

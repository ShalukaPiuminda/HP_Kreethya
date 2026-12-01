import type { StockItem } from '@/lib/inventory';

/** Role permission modules the Super Admin grants for editing posted documents (can_update). */
export const SALES_INVOICE_EDIT_MODULE = 'sales-invoice-edit';
export const HP_EDIT_MODULE = 'hp-edit';

/** Response of GET /v1/sales-invoices/{id}/edit-check and GET /v1/hp/{id}/edit-check. */
export interface RecordEditCheck {
  invoice_no: string;
  can_edit: boolean;
  blockers: string[];
  day_closed: boolean;
  can_override_closed_day: boolean;
  edit_count: number;
}

export interface SoldLine {
  item_code: string;
  batch_no: string | null;
  qty: number;
  serial_numbers?: string[] | null;
}

/**
 * The stock list as it will be once the document being edited is reversed: its own
 * quantities and serials are back in the store, so they stay selectable on the form.
 */
export function restoreSoldStock(inventory: StockItem[], storeId: number, lines: SoldLine[]): StockItem[] {
  return inventory.map((item) => {
    const own = lines.filter((line) => line.item_code === item.item_code);
    if (own.length === 0) return item;

    const qty = own.reduce((sum, line) => sum + Number(line.qty || 0), 0);
    const storeName = item.stores.find((store) => store.store_id === storeId)?.store_name ?? '';
    const stores = item.stores.some((store) => store.store_id === storeId)
      ? item.stores.map((store) => (store.store_id === storeId ? { ...store, qty_in_hand: store.qty_in_hand + qty } : store))
      : [...item.stores, { store_id: storeId, store_name: storeName, location: null, qty_in_hand: qty }];
    const batches = item.batches.map((batch) => {
      if (batch.store_id !== storeId) return batch;
      const batchQty = own
        .filter((line) => line.batch_no === batch.batch_no)
        .reduce((sum, line) => sum + Number(line.qty || 0), 0);
      return batchQty > 0 ? { ...batch, qty_in_hand: batch.qty_in_hand + batchQty } : batch;
    });
    const known = new Set(item.available_serials.map((serial) => serial.serial_no));
    const serials = own
      .flatMap((line) => line.serial_numbers ?? [])
      .filter((serialNo) => !known.has(serialNo))
      .map((serialNo) => ({ serial_no: serialNo, store_id: storeId, store_name: storeName }));

    return {
      ...item,
      total_qty: item.total_qty + qty,
      stores,
      batches,
      available_serials: [...item.available_serials, ...serials],
    };
  });
}

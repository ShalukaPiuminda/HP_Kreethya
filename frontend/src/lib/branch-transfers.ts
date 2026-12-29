export type BranchTransferStatus = 'in_transit' | 'received' | 'cancelled' | 'rejected';

export interface BranchTransferLine {
  id: number;
  item_code: string;
  batch_no: string | null;
  qty: number;
  unit_cost: string;
  sales_price: string;
  serial_numbers: string[] | null;
  item?: { item_code: string; item_description: string; is_batch: boolean; is_serialized: boolean } | null;
}

export interface BranchTransfer {
  id: number;
  transfer_no: string;
  transfer_date: string;
  from_bc: string;
  to_bc: string;
  from_store_id: number;
  to_store_id: number | null;
  status: BranchTransferStatus;
  total_cost: string;
  note: string | null;
  sent_by: string;
  sent_at: string | null;
  received_by: string | null;
  received_at: string | null;
  closed_reason: string | null;
  lines: BranchTransferLine[];
  from_store?: { id: number; name: string } | null;
  to_store?: { id: number; name: string } | null;
  from_branch?: { bccode: string; name: string } | null;
  to_branch?: { bccode: string; name: string } | null;
}

export interface BranchTransferOptions {
  branches: { bccode: string; name: string; phone: string | null }[];
  incoming_in_transit: number;
}

/** Stock of one item in another branch (GET /v1/stock/{item}/branches). */
export interface OtherBranchStock {
  bccode: string;
  branch_name: string;
  phone: string | null;
  address: string | null;
  qty_in_hand: number;
  in_transit_qty: number;
}

export const transferStatusLabel: Record<BranchTransferStatus, string> = {
  in_transit: 'In transit',
  received: 'Received',
  cancelled: 'Cancelled',
  rejected: 'Rejected',
};

export const transferStatusClass: Record<BranchTransferStatus, string> = {
  in_transit: 'bg-amber-100 text-amber-800',
  received: 'bg-emerald-100 text-emerald-800',
  cancelled: 'bg-slate-100 text-slate-600',
  rejected: 'bg-rose-100 text-rose-700',
};

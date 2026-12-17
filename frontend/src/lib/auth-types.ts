export type PermissionAction =
  | 'can_read'
  | 'can_create'
  | 'can_update'
  | 'can_delete';

export interface Permission {
  id: number;
  role_id: number;
  module: string;
  can_create: boolean;
  can_read: boolean;
  can_update: boolean;
  can_delete: boolean;
}

/**
 * Features switched on per installation by the developer account (all default off).
 * 'sms' is a paid add-on (shown locked); the rest are hidden while off.
 */
export type FeatureKey =
  | 'print_designer'
  | 'sms'
  | 'wholesale_pricing'
  | 'custom_hp_scheme'
  | 'split_down_payment'
  | 'optional_guarantors'
  | 'paid_interest_on_pay_at_once'
  | 'customers_as_guarantors'
  | 'installment_receipts'
  | 'installment_corrections'
  | 'hp_monthly_interest'
  | 'hp_interest_on_document_charge'
  | 'sell_above_max_price'
  | 'purchase_return'
  | 'sales_invoice_edit'
  | 'hp_agreement_edit'
  | 'number_formats'
  | 'hp_extras';

export type FeatureMap = Partial<Record<FeatureKey, boolean>> & {
  /** Developer has allowed client users to open the SMS setup page. */
  sms_setup?: boolean;
};

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  role_id: number;
  BC: string;
  /** Hidden vendor account that switches paid features on and off. */
  is_developer?: boolean;
  role: {
    id: number;
    name: string;
    description: string;
    permissions?: Permission[];
  };
}

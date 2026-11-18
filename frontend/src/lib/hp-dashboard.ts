import type { ReportPoint } from './reports';

export interface HPArrearsRow {
  id: number;
  invoice_no: string;
  agreement_no: string;
  customer_code: string;
  customer_name: string | null;
  customer_phone: string | null;
  schema_type: string;
  overdue_instalments: number;
  arrears_amount: number;
  outstanding_amount: number;
  oldest_due_date: string;
  days_overdue: number;
}

export interface HPDueWindow {
  instalments: number;
  amount: number;
}

export interface HPDashboard {
  period: { from: string; to: string };
  as_of: string;
  portfolio: {
    active_agreements: number;
    active_contract_value: number;
    active_paid: number;
    active_outstanding: number;
    status_counts: { status: 'active' | 'completed' | 'converted' | 'returned'; agreements: number }[];
  };
  arrears: {
    amount: number;
    agreements: number;
    instalments: number;
    outstanding_at_risk: number;
    portfolio_at_risk_percent: number | null;
    ageing: { key: string; label: string; agreements: number; amount: number }[];
    top: HPArrearsRow[];
  };
  due: {
    today: HPDueWindow;
    next_7_days: HPDueWindow;
    next_30_days: HPDueWindow;
  };
  activity: {
    new_agreements: number;
    new_agreement_value: number;
    down_payments: number;
    document_charges: number;
    payments: number;
    collections: number;
    principal_collected: number;
    penalty_collected: number;
    discounts: number;
    due_in_period: number;
    collection_rate_percent: number | null;
  };
  daily: { due: ReportPoint[]; collected: ReportPoint[] };
  schemes: { schema_type: string; agreements: number; outstanding: number }[];
}

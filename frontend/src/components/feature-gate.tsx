'use client';

import { LockKeyhole, Phone, Mail, Sparkles } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import type { FeatureKey } from '@/lib/auth-types';

export const FEATURE_INFO: Record<FeatureKey, { label: string; description: string; premium?: boolean }> = {
  print_designer: {
    label: 'Print Designer',
    description: 'Let users with Print Designer edit permission customize and publish document layouts.',
  },
  number_formats: {
    label: 'Number Formats',
    description: 'Let users with Number Formats permission define how HP agreement, HP invoice and sales invoice numbers are built.',
  },
  sms: {
    label: 'SMS Notifications',
    description:
      'Automatically text customers when they pay an installment or invoice, remind them before the due date, and alert them about arrears.',
    premium: true,
  },
  wholesale_pricing: {
    label: 'Wholesale Pricing',
    description:
      'Wholesale and retail prices per item and batch, wholesale ranges on GRN, a price-type toggle on sales and hire purchase, and discount range hints.',
  },
  custom_hp_scheme: {
    label: 'Custom HP Scheme',
    description: 'Enter custom scheme terms (installments, rate, charges) on a hire purchase agreement instead of only picking a saved scheme.',
  },
  split_down_payment: {
    label: 'Split Down Payment',
    description: 'Accept partial down payments on hire purchase agreements, leaving the balance to collect later.',
  },
  optional_guarantors: {
    label: 'Optional Guarantors',
    description: 'Allow creating hire purchase agreements without requiring a primary guarantor.',
  },
  paid_interest_on_pay_at_once: {
    label: 'Paid Interest on Pay-at-Once',
    description: 'Show total interest and paid interest breakdown when paying off an agreement at once.',
  },
  customers_as_guarantors: {
    label: 'Customers Available as Guarantors',
    description: 'Allow customers with a valid NIC to automatically be available and registered as guarantors.',
  },
  installment_receipts: {
    label: 'Printable Installment Receipts',
    description: 'Printable installment receipts on payment collection and reprint from the agreement statement.',
  },
  installment_corrections: {
    label: 'Receipt Corrections',
    description: 'Correct or cancel recorded installment receipts with reason and audit log (granted per role).',
  },
  hp_monthly_interest: {
    label: 'Monthly HP Interest Rate',
    description:
      'ON: a scheme rate is monthly (interest = principal × rate × installments). OFF: the rate is a flat total (interest = principal × rate).',
  },
  hp_interest_on_document_charge: {
    label: 'Interest on Document Charge',
    description:
      'Show a toggle on schemes and Custom agreements that adds the document charge to the balance after down payment before interest is calculated.',
  },
  sell_above_max_price: {
    label: 'Sell Above Maximum Price',
    description:
      'Allow sales invoices and hire purchase agreements to sell items at unit prices above their configured maximum price.',
  },
  purchase_return: {
    label: 'Purchase Returns',
    description: 'Return received GRN items to the supplier, reducing stock and the supplier payable.',
  },
  sales_invoice_edit: {
    label: 'Sales Invoice Editing',
    description: 'Edit posted sales invoices: stock and books are reversed and re-posted under the same number (granted per role; closed days need Super Admin).',
  },
  hp_agreement_edit: {
    label: 'HP Agreement Editing',
    description: 'Edit hire purchase agreements before any collection: stock, schedule and books are reversed and re-posted (granted per role; closed days need Super Admin).',
  },
  hp_extras: {
    label: 'Hire Purchase Extras',
    description: 'Split down payment, optional guarantors, paid interest on pay-at-once, and customers available as guarantors.',
  },
};

// Vendor contact shown on locked features. Override in frontend .env.local.
const VENDOR_PHONE = process.env.NEXT_PUBLIC_VENDOR_PHONE || '';
const VENDOR_EMAIL = process.env.NEXT_PUBLIC_VENDOR_EMAIL || '';

export function FeatureLockedPanel({ feature }: { feature: FeatureKey }) {
  const info = FEATURE_INFO[feature];

  return (
    <div className="mx-auto max-w-2xl rounded-3xl border border-amber-200 bg-gradient-to-br from-amber-50 via-white to-white p-10 text-center shadow-sm">
      <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-100 text-amber-600 ring-1 ring-inset ring-amber-200">
        <LockKeyhole className="h-8 w-8" />
      </span>
      <p className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-bold uppercase tracking-[0.14em] text-amber-700">
        <Sparkles className="h-3.5 w-3.5" />
        Premium feature
      </p>
      <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-950">{info.label}</h1>
      <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-slate-500">{info.description}</p>
      <p className="mx-auto mt-6 max-w-lg text-sm font-semibold text-slate-800">
        This feature is not activated for your system. Contact us to enable it.
      </p>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-3 text-sm">
        {VENDOR_PHONE && (
          <a
            href={`tel:${VENDOR_PHONE}`}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 font-semibold text-slate-700 shadow-sm hover:bg-slate-50"
          >
            <Phone className="h-4 w-4" />
            {VENDOR_PHONE}
          </a>
        )}
        {VENDOR_EMAIL && (
          <a
            href={`mailto:${VENDOR_EMAIL}?subject=${encodeURIComponent(`Enable ${info.label}`)}`}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-950 px-4 py-2 font-semibold text-white shadow-sm hover:bg-slate-800"
          >
            <Mail className="h-4 w-4" />
            {VENDOR_EMAIL}
          </a>
        )}
      </div>
    </div>
  );
}

/** Renders children only when the paid feature is enabled for this system. */
export function FeatureGate({ feature, children }: { feature: FeatureKey; children: React.ReactNode }) {
  const { featureEnabled } = useAuth();

  if (!featureEnabled(feature)) {
    if (!FEATURE_INFO[feature]?.premium) {
      return (
        <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          <LockKeyhole className="mx-auto mb-3 h-7 w-7 text-slate-300" />
          {FEATURE_INFO[feature]?.label ?? 'This feature'} is not enabled for this system.
        </div>
      );
    }
    return <FeatureLockedPanel feature={feature} />;
  }

  return <>{children}</>;
}

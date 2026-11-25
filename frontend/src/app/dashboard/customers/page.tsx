'use client';

import { BadgeCheck, Lock, UsersRound } from 'lucide-react';
import { CrudWorkspace, type CrudRecord } from '@/components/crud-workspace';
import { useAuth } from '@/lib/auth-context';
import { nicFormHooks, normalizeNic, parseNic } from '@/lib/nic';
import { CustomerLocationInput } from '@/components/customer-location-input';

interface CustomerRecord extends CrudRecord {
  Code: string;
  name: string;
  NIC: string | null;
  phone: string | null;
  /** Optional extra contact number (landline or another mobile). */
  phone2: string | null;
  address: string | null;
  latitude: string | null;
  longitude: string | null;
  location_note: string | null;
  advance_balance: string;
  /** True once the customer has a credit sale or HP agreement. */
  nic_locked?: boolean;
  /** True when this customer is also listed as a guarantor. */
  is_guarantor?: boolean;
}

/** True when this edit changes the NIC of a locked customer. */
function changingLockedNic(editing: CustomerRecord | null, nic: unknown) {
  return Boolean(editing?.nic_locked) && normalizeNic(String(nic ?? '')) !== normalizeNic(editing?.NIC);
}

export default function CustomersPage() {
  const { hasPermission, featureEnabled } = useAuth();
  // "Customers are also guarantors" belongs to the HP extras developer switch.
  const customersAsGuarantors = featureEnabled('hp_extras');
  const canEditLockedNic = hasPermission('customer-nic', 'can_update');
  const nicHooks = nicFormHooks<CustomerRecord>({ updatesLinkedRecords: true, optional: true });

  return (
    <CrudWorkspace<CustomerRecord>
      title="Customers"
      description="Maintain customer identity, contact details, and the profiles used by sales and hire purchase."
      endpoint="/v1/customers"
      module="customers"
      singular="Customer"
      plural="Customers"
      icon={UsersRound}
      initialValues={{ name: '', NIC: '', nic_change_reason: '', phone: '', phone2: '', address: '', latitude: '', longitude: '', location_note: '', is_guarantor: '1' }}
      renderFormExtra={(values, onChange) => <CustomerLocationInput values={values} onChange={onChange} />}
      searchKeys={['Code', 'name', 'NIC', 'phone', 'phone2']}
      preparePayload={(payload, editing) => {
        const prepared: Record<string, unknown> = nicHooks.preparePayload(payload);
        // The "Also a guarantor" toggle is hidden for now: every new customer
        // with a NIC is added to Guarantors automatically (a guarantor needs a NIC).
        if (customersAsGuarantors && !editing && normalizeNic(String(prepared.NIC ?? '')) !== '') {
          prepared.is_guarantor = true;
        } else if (!customersAsGuarantors) {
          delete prepared.is_guarantor;
        }
        return prepared;
      }}
      validateSubmit={(payload, editing) => {
        const nicProblem = nicHooks.validateSubmit(payload, editing);
        if (nicProblem) return nicProblem;

        if (payload.is_guarantor === true && normalizeNic(String(payload.NIC ?? '')) === '') {
          return 'A guarantor needs a NIC. Enter the NIC, or turn off "Also a guarantor".';
        }

        if (changingLockedNic(editing, payload.NIC)) {
          if (normalizeNic(String(payload.NIC ?? '')) === '') {
            return 'The NIC cannot be removed: this customer has credit sales or HP agreements, which need a NIC.';
          }
          if (!canEditLockedNic) {
            return 'This customer has credit sales or HP agreements, so their NIC is locked. Ask a manager or admin with the "Edit NIC" permission.';
          }
          if (String(payload.nic_change_reason ?? '').trim().length < 5) {
            return 'Give a reason for changing the NIC (at least 5 characters).';
          }
        }

        return null;
      }}
      confirmSubmit={(payload, editing) => {
        const message = nicHooks.confirmSubmit(payload, editing);
        const reason = String(payload.nic_change_reason ?? '').trim();
        return message && reason ? `${message}\n\nReason: ${reason}` : message;
      }}
      renderConfirmation={(payload, message) => {
        const details = parseNic(String(payload.NIC ?? ''));
        return (
          <div className="space-y-4">
            <div className="flex items-center gap-3 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4">
              <BadgeCheck aria-hidden="true" className="h-6 w-6 shrink-0 text-indigo-600" />
              <div className="min-w-0">
                <p className="break-words text-sm font-semibold text-slate-900">{String(payload.name ?? '')}</p>
                <p className="mt-1 break-all font-mono text-lg font-bold tracking-wide text-indigo-700">{details?.nic || 'No NIC provided'}</p>
              </div>
            </div>
            {details && (
              <dl className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 p-4 text-sm">
                {[
                  ['NIC format', details.format === 'new' ? 'New · 12 digits' : 'Old · 9 digits + letter'],
                  ['Gender', details.gender],
                  ['Date of birth', `${details.birthday} ${details.birthYear}`],
                ].map(([label, value]) => <div key={label} className={label === 'Date of birth' ? 'col-span-2' : ''}><dt className="text-xs text-slate-500">{label}</dt><dd className="mt-1 font-semibold text-slate-800">{value}</dd></div>)}
              </dl>
            )}
            <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
              {message.split('\n').filter((line) => line && !line.startsWith('Please confirm') && !/^(Format|Born|Gender):/.test(line)).map((line, index) => <p key={index}>{line}</p>)}
            </div>
          </div>
        );
      }}
      fields={[
        { name: 'latitude', label: 'Latitude', type: 'hidden', nullable: true },
        { name: 'longitude', label: 'Longitude', type: 'hidden', nullable: true },
        { name: 'location_note', label: 'Location note', type: 'hidden', nullable: true },
        {
          name: 'name',
          label: 'Customer name',
          required: true,
          placeholder: 'Full name',
        },
        {
          name: 'NIC',
          label: 'NIC',
          placeholder: '901234567V or 199012304567',
          maxLength: 15,
          disabled: (editing) => Boolean(editing?.nic_locked) && !canEditLockedNic,
          help: (editing) => {
            if (!editing?.nic_locked) {
              return 'Optional for cash customers; required for credit sales and HP. Old: 9 digits + V/X. New: 12 digits.';
            }
            return canEditLockedNic
              ? 'Locked: this customer has credit sales or HP agreements. You can change it, but a reason is required.'
              : 'Locked: this customer has credit sales or HP agreements. Only a manager or admin with the "Edit NIC" permission can change it.';
          },
        },
        {
          name: 'nic_change_reason',
          label: 'Reason for NIC change',
          type: 'textarea',
          nullable: true,
          required: true,
          placeholder: 'e.g. Typo correction, or new NIC card issued',
          help: 'Saved in the change history with your name.',
          span: 2,
          hidden: (editing, values) => !changingLockedNic(editing, values.NIC),
        },
        {
          name: 'phone',
          label: 'Mobile number',
          type: 'mobile',
          nullable: true,
          placeholder: '07XXXXXXXX',
          help: 'Used for payment and arrears SMS.',
        },
        {
          name: 'phone2',
          label: 'Other phone (optional)',
          type: 'tel',
          nullable: true,
          maxLength: 15,
          placeholder: 'Landline or another mobile',
          help: 'Extra contact number. Not used for SMS.',
        },
        {
          name: 'address',
          label: 'Address',
          type: 'textarea',
          nullable: true,
          placeholder: 'Postal address',
          span: 2,
        },
        {
          name: 'is_guarantor',
          label: 'Also a guarantor',
          type: 'toggle',
          span: 2,
          // Hidden for now (always on for new customers, see preparePayload). Remove this line to show it again.
          hidden: () => true,
          help: (editing) => editing?.is_guarantor
            ? 'Listed in Guarantors with these details. Turn off to remove them from Guarantors (not allowed if they guarantee an HP agreement).'
            : 'Turn on to add this customer to Guarantors with the same name, NIC, phone and address. Needs a NIC.',
        },
      ]}
      columns={[
        {
          key: 'Code',
          label: 'Code',
          render: (record) => (
            <span className="font-mono text-xs font-semibold text-slate-700">
              {record.Code}
            </span>
          ),
        },
        {
          key: 'name',
          label: 'Customer',
          render: (record) => (
            <div>
              <div className="font-semibold text-slate-900">{record.name}</div>
              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                {record.NIC || <span className="italic text-slate-400">No NIC</span>}
                {record.nic_locked && (
                  <span
                    title="NIC locked: credit sales or HP agreements exist"
                    className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700"
                  >
                    <Lock className="h-2.5 w-2.5" /> Locked
                  </span>
                )}
                {/* Guarantor badge hidden for now: change `false` back to `record.is_guarantor` to show it. */}
                {false && record.is_guarantor && (
                  <span
                    title="Also listed as a guarantor"
                    className="inline-flex items-center rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700"
                  >
                    Guarantor
                  </span>
                )}
              </div>
            </div>
          ),
        },
        {
          key: 'phone',
          label: 'Phone',
          render: (record) => (
            <div>
              <div>{record.phone || <span className="text-xs text-slate-400">—</span>}</div>
              {record.phone2 && <div className="mt-0.5 text-xs text-slate-500">{record.phone2}</div>}
            </div>
          ),
        },
        {
          key: 'location', label: 'Location',
          render: (record) => record.latitude != null && record.longitude != null ? (
            <div className="space-y-1">
              <a href={`https://www.google.com/maps/dir/?api=1&destination=${record.latitude},${record.longitude}`} target="_blank" rel="noopener noreferrer" className="font-semibold text-indigo-700 underline">Directions ↗</a>
              {record.location_note && <p className="max-w-48 break-words text-xs text-slate-500">{record.location_note}</p>}
            </div>
          ) : <span className="text-xs text-slate-400">Not added</span>,
        },
        {
          key: 'advance_balance',
          label: 'Advance Balance',
          render: (record) => (
            <span className="font-medium text-slate-700">
              LKR {Number(record.advance_balance || 0).toLocaleString()}
            </span>
          ),
        },
      ]}
    />
  );
}

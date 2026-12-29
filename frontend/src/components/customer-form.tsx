'use client';

import { useEffect } from 'react';
import { CheckCircle2, LoaderCircle, Lock, MapPinned, Phone, UserRound, type LucideIcon } from 'lucide-react';
import { useAreaRouteOptions } from '@/components/customer-area-route-fields';
import { CustomerLocationInput } from '@/components/customer-location-input';
import { MobileInput } from '@/components/mobile-input';
import { NicInput } from '@/components/nic-input';
import { SearchSelect } from '@/components/search-select';
import { normalizeNic, parseNic } from '@/lib/nic';

type Values = Record<string, string>;

interface EditingCustomer {
  Code: string;
  NIC: string | null;
  advance_balance: string;
  nic_locked?: boolean;
}

/** True when this edit changes the NIC of a locked customer. */
export function changingLockedNic(editing: EditingCustomer | null, nic: unknown) {
  return Boolean(editing?.nic_locked) && normalizeNic(String(nic ?? '')) !== normalizeNic(editing?.NIC);
}

const inputClass =
  'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500';

function Section({ icon: Icon, title, description, children }: {
  icon: LucideIcon;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-slate-200 p-4 sm:p-5">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
          <Icon aria-hidden="true" className="h-4.5 w-4.5" />
        </span>
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>
          <p className="mt-0.5 text-xs text-slate-500">{description}</p>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

function Field({ label, required = false, help, className = '', children }: {
  label: string;
  required?: boolean;
  help?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="mb-1.5 block text-xs font-semibold text-slate-700">
        {label}
        {required && <span className="text-rose-500"> *</span>}
      </span>
      {children}
      {help && <span className="mt-1.5 block text-xs leading-5 text-slate-500">{help}</span>}
    </label>
  );
}

export function CustomerForm({ values, setValues, editing, canEditLockedNic, saving, onCancel }: {
  values: Values;
  setValues: React.Dispatch<React.SetStateAction<Values>>;
  editing: EditingCustomer | null;
  canEditLockedNic: boolean;
  saving: boolean;
  onCancel: () => void;
}) {
  const { areaOptions, routeOptions, areaIdForRoute } = useAreaRouteOptions();
  const set = (patch: Values) => setValues((current) => ({ ...current, ...patch }));

  // Some customers predate the area_id column and only ever got a route_id;
  // backfill the area in the form so the route shows up (it's nested under its area).
  useEffect(() => {
    if (!values.area_id && values.route_id) {
      const derived = areaIdForRoute(values.route_id);
      if (derived) setValues((current) => ({ ...current, area_id: derived }));
    }
  }, [values.area_id, values.route_id, areaIdForRoute, setValues]);

  const locked = Boolean(editing?.nic_locked);
  const nicDetails = parseNic(values.NIC);
  const nicHelp = locked
    ? canEditLockedNic
      ? 'Locked: this customer has credit sales or HP agreements. You can change it, but a reason is required.'
      : 'Locked: this customer has credit sales or HP agreements. Only a manager or admin with the "Edit NIC" permission can change it.'
    : 'Optional for cash customers; required for credit sales and HP. Old: 9 digits + V/X. New: 12 digits.';

  return (
    <>
      {editing && (
        <div className="mb-5 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl bg-slate-50 px-4 py-3 text-sm">
          <span className="text-slate-500">
            Code <span className="ml-1 font-mono font-bold text-slate-900">{editing.Code}</span>
          </span>
          <span className="text-slate-500">
            Advance balance <span className="ml-1 font-bold text-slate-900">LKR {Number(editing.advance_balance || 0).toLocaleString()}</span>
          </span>
          {locked && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700">
              <Lock aria-hidden="true" className="h-3 w-3" /> NIC locked
            </span>
          )}
        </div>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="space-y-5">
          <Section icon={UserRound} title="Identity" description="Who the customer is.">
            <Field label="Customer name" required className="sm:col-span-2">
              <input
                value={values.name ?? ''}
                onChange={(event) => set({ name: event.target.value })}
                placeholder="Full name"
                maxLength={100}
                required
                className={inputClass}
              />
            </Field>
            <div className="sm:col-span-2">
              <Field label="NIC" help={nicHelp}>
                <NicInput
                  value={values.NIC ?? ''}
                  onChange={(NIC) => set({ NIC })}
                  original={editing?.NIC ?? null}
                  showDetails={false}
                  disabled={locked && !canEditLockedNic}
                  className={`${inputClass} tracking-wide`}
                />
              </Field>
              {nicDetails && (
                <p role="status" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
                  <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
                  <span>{nicDetails.gender}</span>
                  <span>Born {nicDetails.birthday} {nicDetails.birthYear}</span>
                  <span>{nicDetails.format === 'new' ? 'New format' : 'Old format'}</span>
                </p>
              )}
            </div>
            {changingLockedNic(editing, values.NIC) && (
              <Field label="Reason for NIC change" required help="Saved in the change history with your name." className="sm:col-span-2">
                <textarea
                  value={values.nic_change_reason ?? ''}
                  onChange={(event) => set({ nic_change_reason: event.target.value })}
                  placeholder="e.g. Typo correction, or new NIC card issued"
                  maxLength={255}
                  rows={2}
                  required
                  className={`resize-y ${inputClass}`}
                />
              </Field>
            )}
          </Section>

          <Section icon={Phone} title="Contact" description="How to reach the customer.">
            <Field label="Mobile number" help="Used for payment and arrears SMS.">
              <MobileInput value={values.phone ?? ''} onChange={(phone) => set({ phone })} className={inputClass} />
            </Field>
            <Field label="Other phone" help="Optional. Not used for SMS.">
              <MobileInput
                allowLandline
                value={values.phone2 ?? ''}
                onChange={(phone2) => set({ phone2 })}
                placeholder="Landline or another mobile"
                className={inputClass}
              />
            </Field>
          </Section>
        </div>

        <div className="space-y-5">
          <Section icon={MapPinned} title="Address and route" description="Where to deliver and collect.">
            <Field label="Address" className="sm:col-span-2">
              <textarea
                value={values.address ?? ''}
                onChange={(event) => set({ address: event.target.value })}
                placeholder="Postal address"
                rows={3}
                className={`resize-y ${inputClass}`}
              />
            </Field>
            <Field label="Area">
              <SearchSelect
                value={values.area_id ?? ''}
                // A route belongs to one area, so a new area clears it.
                onChange={(area_id) => {
                  if (area_id !== values.area_id) set({ area_id, route_id: '' });
                }}
                options={areaOptions}
                placeholder="Select area"
                emptyOption="No area"
                searchPlaceholder="Search area..."
                className={inputClass}
              />
            </Field>
            <Field label="Route">
              <SearchSelect
                value={values.route_id ?? ''}
                onChange={(route_id) => set({ route_id })}
                options={routeOptions(values.area_id)}
                placeholder={values.area_id ? 'Select route' : 'Select an area first'}
                emptyOption="No route"
                searchPlaceholder="Search route..."
                disabled={!values.area_id}
                className={inputClass}
              />
            </Field>
          </Section>

          <CustomerLocationInput values={values} onChange={setValues} />
        </div>
      </div>

      <div className="sticky bottom-0 z-10 -mx-6 -mb-6 mt-6 flex justify-end gap-3 border-t border-slate-200 bg-white/95 px-6 py-4 backdrop-blur">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-100 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-60"
        >
          {saving && <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />}
          {editing ? 'Save changes' : 'Create customer'}
        </button>
      </div>
    </>
  );
}

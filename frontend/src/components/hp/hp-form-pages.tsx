'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FormUnavailable, RefreshWarning, useFormOptions } from '@/components/form-page-status';
import { AgreementForm, type AgreementEdit } from '@/components/hp/agreement-form';
import { OpeningAgreementForm } from '@/components/hp/opening-agreement-form';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import type { HpAgreement } from '@/lib/hp';
import { hpFormOptions, hpFormResult } from '@/lib/hp-options';
import { HP_EDIT_MODULE, type RecordEditCheck, restoreSoldStock } from '@/lib/record-edit';
import { smsNote } from '@/lib/sms';

const HP_LIST = '/dashboard/hire-purchase';

/** Back to the list, which shows the message and opens the saved agreement. */
function useReturnToList(backHref: string) {
  const router = useRouter();
  return (agreement: HpAgreement, text: string) => {
    hpFormResult.set({ agreement, text });
    router.push(backHref);
  };
}

export function NewAgreementPage() {
  const allowed = useAuth().hasPermission('hire-purchase', 'can_create');
  const { options, error } = useFormOptions(hpFormOptions, allowed);
  const finish = useReturnToList(HP_LIST);

  if (!allowed) return <FormUnavailable error="You do not have permission to create hire purchase agreements." backHref={HP_LIST} backLabel="Back to agreements" />;
  if (!options) return <FormUnavailable error={error} backHref={HP_LIST} backLabel="Back to agreements" />;
  return (
    <>
      <RefreshWarning error={error} />
      <AgreementForm
        options={options}
        backHref={HP_LIST}
        onSaved={(agreement, message) => finish(agreement, `Agreement ${agreement.agreement_no} created.${smsNote(message)}`)}
      />
    </>
  );
}

export function OpeningAgreementPage({ backHref = HP_LIST }: { backHref?: string }) {
  const allowed = useAuth().hasPermission('hire-purchase', 'can_create');
  const { options, error } = useFormOptions(hpFormOptions, allowed);
  const finish = useReturnToList(backHref);

  if (!allowed) return <FormUnavailable error="You do not have permission to create opening HP agreements." backHref={backHref} backLabel="Back to agreements" />;
  if (!options) return <FormUnavailable error={error} backHref={backHref} backLabel="Back to agreements" />;
  return (
    <>
      <RefreshWarning error={error} />
      <OpeningAgreementForm
        options={options}
        backHref={backHref}
        onSaved={(agreement) => finish(agreement, `Opening HP ${agreement.agreement_no} created.`)}
      />
    </>
  );
}

export function EditAgreementPage({ id }: { id: string }) {
  const { featureEnabled, hasPermission } = useAuth();
  const allowed = featureEnabled('hp_agreement_edit') && hasPermission(HP_EDIT_MODULE, 'can_update');
  const [editing, setEditing] = useState<AgreementEdit | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  // After the agreement, so the slow request never holds it up.
  const { options, error } = useFormOptions(hpFormOptions, allowed && editing !== null);
  const finish = useReturnToList(HP_LIST);

  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;

    async function load() {
      try {
        const agreement = (await api.get<HpAgreement>(`/v1/hp/${id}`)).data;
        if (cancelled) return;
        if (!agreement) return setBlocked('Agreement not found.');
        if (agreement.read_only_other_branch) {
          return setBlocked(`Agreement ${agreement.agreement_no} belongs to another branch. Switch to that branch to edit it.`);
        }
        const check = (await api.get<RecordEditCheck>(`/v1/hp/${agreement.id}/edit-check`)).data;
        if (cancelled) return;
        if (!check) return setBlocked('Unable to open the agreement for editing.');
        if (!check.can_edit) {
          return setBlocked(`Agreement ${agreement.agreement_no} cannot be edited: ${check.blockers.join(' ')}`);
        }
        setEditing({ agreement, check });
      } catch (loadError) {
        if (!cancelled) setBlocked(getApiErrorMessage(loadError, 'Unable to open the agreement for editing.'));
      }
    }

    void load();
    return () => { cancelled = true; };
  }, [allowed, id]);

  // The agreement's own stock goes back on save, so it stays selectable on the form.
  const editOptions = useMemo(() => (editing && options ? {
    ...options,
    items: restoreSoldStock(options.items, editing.agreement.store_id, editing.agreement.details.map((detail) => ({
      item_code: detail.item_code,
      batch_no: detail.batch_no ?? null,
      qty: detail.qty,
      serial_numbers: detail.serial_numbers,
    }))),
  } : null), [editing, options]);

  if (!allowed) return <FormUnavailable error="You do not have permission to edit hire purchase agreements." backHref={HP_LIST} backLabel="Back to agreements" />;
  if (blocked || !editing || !editOptions) return <FormUnavailable error={blocked ?? error} backHref={HP_LIST} backLabel="Back to agreements" />;
  return (
    <>
      <RefreshWarning error={error} />
      <AgreementForm
        options={editOptions}
        editing={editing}
        backHref={HP_LIST}
        onSaved={(agreement) => finish(agreement, `Agreement ${agreement.agreement_no} updated. Stock, schedule and the books were re-posted.`)}
      />
    </>
  );
}

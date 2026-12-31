'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowLeft, LoaderCircle } from 'lucide-react';
import { OperationNotice } from '@/components/operation-ui';
import { getApiErrorMessage } from '@/lib/api';
import type { FormOptions } from '@/lib/form-options';

/** Shown instead of a form page while it loads, or when it cannot be opened. */
export function FormUnavailable({ error, backHref, backLabel }: { error: React.ReactNode; backHref: string; backLabel: string }) {
  if (!error) {
    return (
      <div className="py-20 text-center text-sm text-slate-400">
        <LoaderCircle className="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-600" />
        Loading the form...
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <Link href={backHref} className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600">
        <ArrowLeft className="h-4 w-4" /> {backLabel}
      </Link>
      <OperationNotice type="error" popup={false}>{error}</OperationNotice>
    </div>
  );
}

/** The form opened from the saved copy but the refresh failed: still usable, since the server checks everything on save. */
export function RefreshWarning({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div className="mb-3">
      <OperationNotice type="warning">The latest stock and details could not be loaded, so what is shown may be out of date. {error}</OperationNotice>
    </div>
  );
}

/**
 * The form's data. Starts from the copy the list page loaded, so the form opens at once, then swaps in a
 * fresh one; what the user has typed is kept by the form and not affected.
 */
export function useFormOptions<T>(source: FormOptions<T>, enabled: boolean) {
  const [options, setOptions] = useState<T | null>(source.saved);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    source.load({ join: true }).then((fresh) => {
      if (cancelled) return;
      if (fresh) setOptions(fresh);
      else setError('Unable to load the form.');
    }).catch((loadError) => {
      if (!cancelled) setError(getApiErrorMessage(loadError, 'Unable to load the form.'));
    });
    return () => { cancelled = true; };
  }, [source, enabled]);

  return { options, error };
}

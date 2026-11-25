'use client';

/** Lets a print page use the developer's design instead of its standard layout. */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { DesignedDocument } from '@/components/print-design/designed-document';
import { api } from '@/lib/api';
import type { DesignDocumentKey, DocData, PrintTemplate } from '@/lib/print-design/types';

export interface PrintParty {
  name?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  logo?: string | null;
}

interface ActiveDesign {
  template: PrintTemplate | null;
  company: PrintParty | null;
  branch: PrintParty | null;
}

export interface PrintDesignState {
  status: 'loading' | 'standard' | 'custom' | 'error';
  design: ActiveDesign | null;
  /** Safe to open the print dialog automatically. */
  canPrint: boolean;
  onLaidOut: () => void;
}

export function usePrintDesign(key: DesignDocumentKey): PrintDesignState {
  const [loaded, setLoaded] = useState<{ key: DesignDocumentKey; design: ActiveDesign | null } | null>(null);
  const [laidOut, setLaidOut] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .get<ActiveDesign>(`/v1/print-designs/${key}`)
      .then((res) => active && setLoaded({ key, design: res.data ?? null }))
      .catch(() => active && setLoaded({ key, design: null }));
    return () => {
      active = false;
    };
  }, [key]);

  const onLaidOut = useCallback(() => setLaidOut(true), []);
  const current = loaded?.key === key ? loaded : null;
  const status = !current ? 'loading' : !current.design ? 'error' : current.design.template ? 'custom' : 'standard';

  return {
    status,
    design: current?.design ?? null,
    canPrint: status === 'standard' || (status === 'custom' && laidOut),
    onLaidOut,
  };
}

/** Adds the values every document shares: company, branch, print time and the reprint mark. */
export function withCommonFields(
  data: DocData,
  company: PrintParty | null | undefined,
  branch: PrintParty | null | undefined,
  printCount = 0
): DocData {
  return {
    ...data,
    logo: company?.logo ?? null,
    fields: {
      ...data.fields,
      'company.name': company?.name || 'HP-Kreethya',
      'company.address': company?.address || branch?.address || '',
      'company.phone': company?.phone || branch?.phone || '',
      'company.email': company?.email || '',
      'branch.name': branch?.name || '',
      'branch.phone': branch?.phone || '',
      'branch.address': branch?.address || '',
      printed_at: new Date().toLocaleString('en-LK'),
      reprint: printCount >= 1 ? `REPRINT (Copy ${printCount + 1})` : '',
    },
  };
}

/**
 * Shows `children` (the standard layout) unless the developer activated a design for
 * this document, in which case every entry of `documents` prints with that design.
 */
export function CustomPrint({
  state,
  documents,
  printCount = 0,
  children,
}: {
  state: PrintDesignState;
  documents: () => DocData[];
  printCount?: number;
  children: ReactNode;
}) {
  if (state.status === 'loading') {
    return <div className="p-12 text-center text-slate-400 print:hidden">Preparing document...</div>;
  }

  const { design } = state;
  if (state.status === 'custom' && design?.template) {
    const template = design.template;
    const list = documents().map((data) => withCommonFields(data, design.company, design.branch, printCount));

    return (
      <div className="space-y-6 print:space-y-0">
        {list.map((data, index) => (
          <DesignedDocument key={index} template={template} data={data} onLaidOut={state.onLaidOut} />
        ))}
      </div>
    );
  }

  return (
    <>
      {state.status === 'error' && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 print:hidden">
          Could not check for a custom print design, so the standard layout is shown. Reload before printing on pre-printed forms.
        </div>
      )}
      {children}
    </>
  );
}

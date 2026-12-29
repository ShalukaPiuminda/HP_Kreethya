import { api } from '@/lib/api';
import type { SearchSelectLoader } from '@/components/search-select';

type Party = { Code: string; name: string; phone?: string | null; NIC?: string | null };

/** Server-side customer / supplier search for the Opening Balances forms (lists can be large). */
export function partyLoader(kind: 'customers' | 'suppliers'): SearchSelectLoader {
  return async (query, page, perPage) => {
    const response = await api.getPage<Party>(`/v1/${kind}`, { page, perPage, search: query });
    return {
      options: (response.data || []).map((party) => ({
        value: party.Code,
        label: `${party.Code} - ${party.name}`,
        description: [party.NIC, party.phone].filter(Boolean).join(' · ') || null,
      })),
      total: response.meta?.total ?? 0,
    };
  };
}

export const customerLoader = partyLoader('customers');

import { api } from '@/lib/api';
import { createFormOptions, createFormResult } from '@/lib/form-options';
import type { HpAgreement, HpOptions } from '@/lib/hp';

/** Customers, schemes, stock... for the HP forms. */
export const hpFormOptions = createFormOptions<HpOptions>(
  async () => (await api.get<HpOptions>('/v1/hp/options')).data || null,
);

/** What an HP form page saved, shown by the agreement list it returns to. */
export const hpFormResult = createFormResult<{ agreement: HpAgreement; text: string }>();

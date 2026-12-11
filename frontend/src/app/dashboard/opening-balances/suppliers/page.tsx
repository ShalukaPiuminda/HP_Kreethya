'use client';

import { Truck } from 'lucide-react';
import { OpeningPartyBalances } from '@/components/opening-party-balances';

export default function OpeningSupplierBalancesPage() {
  return <OpeningPartyBalances kind="suppliers" icon={Truck} />;
}

'use client';

import { UsersRound } from 'lucide-react';
import { OpeningPartyBalances } from '@/components/opening-party-balances';

export default function OpeningCustomerBalancesPage() {
  return <OpeningPartyBalances kind="customers" icon={UsersRound} />;
}

import { FeatureGate } from '@/components/feature-gate';

export default function PurchaseReturnsLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate feature="purchase_return">{children}</FeatureGate>;
}

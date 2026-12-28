import { AppShell } from '@/components/app-shell';
import { CashierSessionProvider } from '@/components/cashier-session-provider';

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <CashierSessionProvider>
      <AppShell>{children}</AppShell>
    </CashierSessionProvider>
  );
}

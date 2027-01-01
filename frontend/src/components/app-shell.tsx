'use client';

import { useEffect, useMemo, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowLeftRight,
  BadgeDollarSign,
  BadgeCheck,
  BadgePercent,
  Banknote,
  CalendarCheck2,
  Wallet,
  Barcode,
  BookOpen,
  Boxes,
  Calculator,
  BriefcaseBusiness,
  Building2,
  CalendarClock,
  ChartNoAxesCombined,
  ChevronDown,
  ClipboardList,
  ClipboardPen,
  ContactRound,
  Database,
  Factory,
  FileChartColumn,
  FileClock,
  FileWarning,
  FolderTree,
  Gavel,
  GitBranch,
  HandCoins,
  History,
  Landmark,
  LayoutDashboard,
  LogOut,
  Map,
  Menu,
  Settings2,
  MoreHorizontal,
  MessageSquareWarning,
  Package,
  PackageCheck,
  PackageX,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  ReceiptText,
  RefreshCcw,
  RotateCcw,
  ScanSearch,
  ScrollText,
  ShieldCheck,
  ShoppingCart,
  Store,
  Tags,
  Truck,
  UserCog,
  UserRoundCheck,
  UsersRound,
  WalletCards,
  FolderInput,
  FileUp,
  Wrench,
  X,
  FileCode2,
  KeyRound,
  LockKeyhole,
  MessageSquareText,
  SlidersHorizontal,
  Target,
  Printer,
  Hash,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { useFieldTabbing } from '@/lib/use-popup-keyboard';
import { GlobalSearch, GlobalSearchTrigger, type SearchablePage } from '@/components/global-search';
import type { FeatureKey } from '@/lib/auth-types';
import { FEATURE_INFO } from '@/components/feature-gate';
import { HelpDeskRobotCompanion } from '@/components/helpdesk-robot-companion';
import { NotificationToastStack } from '@/components/notification-toast-stack';
import { ThemeSegmented, ThemeToggleButton } from '@/components/theme-toggle';
import {
  NotificationsProvider,
  useNotifications,
} from '@/lib/notifications-context';
import { NotificationBellButton } from '@/components/notification-bell';
import { CashierSessionBanner, useCashierSession } from '@/components/cashier-session-provider';
import { BranchBar, BranchPicker, useBranchSwitch } from '@/components/branch-switcher';
import { useConfirm } from '@/components/confirm-dialog';
import { useLogoFlight } from '@/lib/logo-flight-context';
import './app-shell-entrance.css';

interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  module?: string;
  superAdminOnly?: boolean;
  developerOnly?: boolean;
  action?: 'can_read' | 'can_create' | 'can_update';
  /** Paid feature: shown to everyone with a lock badge until the developer enables it. */
  feature?: FeatureKey;
  /** Only shown when the developer allows client users to open the SMS setup page. */
  requiresSmsSetup?: boolean;
  /** Highlight only on this exact path (a child route has its own nav item). */
  exact?: boolean;
}

interface NavGroup {
  label: string;
  /** Groups with an icon collapse; a group without one (Main) shows its items flat. */
  icon?: LucideIcon;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Main',
    items: [{ label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard }],
  },
  {
    label: 'Master Data',
    icon: UsersRound,
    items: [
      {
        label: 'Customers',
        href: '/dashboard/customers',
        icon: UsersRound,
        module: 'customers',
      },
      {
        label: 'Items',
        href: '/dashboard/items',
        icon: Package,
        module: 'items',
      },
      {
        label: 'Suppliers',
        href: '/dashboard/suppliers',
        icon: Truck,
        module: 'suppliers',
      },
      {
        label: 'Guarantors',
        href: '/dashboard/guarantors',
        icon: UserRoundCheck,
        module: 'guarantors',
      },
      {
        label: 'Collectors',
        href: '/dashboard/collectors',
        icon: UsersRound,
        module: 'collectors',
      },
      { label: 'Seizers', href: '/dashboard/seizers', icon: Gavel, module: 'seizers' },
      {
        label: 'Schemes',
        href: '/dashboard/schemas',
        icon: FileChartColumn,
        module: 'schemas',
      },
    ],
  },
  {
    // Go-live: everything brought in from the old system, each posted against 3001 Opening Balance Equity.
    label: 'Opening Balances',
    icon: FolderInput,
    items: [
      { label: 'Overview & Checklist', href: '/dashboard/opening-balances', icon: ClipboardList, module: 'opening-balances', exact: true },
      { label: 'Ledger Balances', href: '/dashboard/opening-balances/ledger', icon: Landmark, module: 'accounts' },
      { label: 'Bank Balances', href: '/dashboard/opening-balances/banks', icon: Banknote, module: 'opening-balances' },
      { label: 'Opening Stock', href: '/dashboard/opening-balances/stock', icon: Boxes, module: 'items' },
      { label: 'Opening HP Agreements', href: '/dashboard/opening-balances/hp', icon: ScrollText, module: 'hire-purchase' },
      { label: 'Customer Outstanding', href: '/dashboard/opening-balances/customers', icon: UsersRound, module: 'opening-balances' },
      { label: 'Supplier Outstanding', href: '/dashboard/opening-balances/suppliers', icon: Truck, module: 'opening-balances' },
      { label: 'Cheques in Hand', href: '/dashboard/opening-balances/cheques', icon: BadgeCheck, module: 'opening-balances' },
      { label: 'Customer Advances', href: '/dashboard/opening-balances/advances', icon: WalletCards, module: 'opening-balances' },
      { label: 'Seized Goods', href: '/dashboard/opening-balances/seized', icon: PackageX, module: 'opening-balances' },
      { label: 'Bulk Import (Excel/CSV)', href: '/dashboard/opening-balances/import', icon: FileUp, module: 'opening-balances' },
    ],
  },
  {
    label: 'Product Setup',
    icon: Package,
    items: [
      {
        label: 'Categories',
        href: '/dashboard/categories',
        icon: FolderTree,
        module: 'categories',
      },
      {
        label: 'Brands',
        href: '/dashboard/brands',
        icon: Tags,
        module: 'brands',
      },
      {
        label: 'Makes & Models',
        href: '/dashboard/makes',
        icon: Factory,
        module: 'makes',
      },
      {
        label: 'Colors',
        href: '/dashboard/colors',
        icon: Palette,
        module: 'colors',
      },
      {
        label: 'Stores',
        href: '/dashboard/stores',
        icon: Store,
        module: 'stores',
      },
      {
        label: 'Departments',
        href: '/dashboard/departments',
        icon: Building2,
        module: 'departments',
      },
    ],
  },
  {
    label: 'Operations Setup',
    icon: Settings2,
    items: [
      {
        label: 'Areas & Routes',
        href: '/dashboard/areas',
        icon: Map,
        module: 'areas',
      },
      {
        label: 'Banks & Branches',
        href: '/dashboard/banks',
        icon: Landmark,
        module: 'banks',
      },
      {
        label: 'Salespeople',
        href: '/dashboard/salespeople',
        icon: ContactRound,
        module: 'salesmen',
      },
      {
        label: 'Assigned Areas & Routes',
        href: '/dashboard/collector-assignments',
        icon: CalendarClock,
        module: 'collector-assignments',
      },
      {
        label: 'Return Reasons',
        href: '/dashboard/sales-return-reasons',
        icon: MessageSquareWarning,
        module: 'sales-return-reasons',
      },
      {
        label: 'Companies',
        href: '/dashboard/companies',
        icon: BriefcaseBusiness,
        module: 'companies',
      },
      {
        label: 'ERP Branches',
        href: '/dashboard/branches',
        icon: GitBranch,
        module: 'branches',
      },
    ],
  },
  {
    label: 'Sales',
    icon: ShoppingCart,
    items: [
      {
        label: 'Invoices',
        href: '/dashboard/sales',
        icon: ReceiptText,
        module: 'sales',
      },
      {
        label: 'Sales Returns',
        href: '/dashboard/sales-returns',
        icon: RotateCcw,
        module: 'sales',
      },
      {
        label: 'Customer Payments',
        href: '/dashboard/customer-payments',
        icon: WalletCards,
        module: 'sales',
      },
      { label: 'Credit Customers', href: '/dashboard/credit-customers', icon: UserRoundCheck, module: 'sales' },
    ],
  },
  {
    label: 'Hire Purchase',
    icon: ScrollText,
    items: [
      {
        label: 'HP Agreements',
        href: '/dashboard/hire-purchase',
        icon: ScrollText,
        module: 'hire-purchase',
      },
      {
        label: 'Field Collections',
        href: '/dashboard/recovery-collections',
        icon: HandCoins,
        module: 'hp-recovery',
      },
      {
        label: 'Day End Remittances',
        href: '/dashboard/day-end-remittances',
        icon: Banknote,
        module: 'hp-recovery',
      },
      {
        label: 'Collector Targets',
        href: '/dashboard/recovery-targets',
        icon: Target,
        module: 'hp-recovery',
      },
      {
        label: 'Collector Summary',
        href: '/dashboard/recovery-summary',
        icon: ChartNoAxesCombined,
        module: 'hp-recovery',
      },
      {
        label: 'Installments',
        href: '/dashboard/installments',
        icon: CalendarClock,
        module: 'installments',
      },
      {
        label: 'HP to Cash',
        href: '/dashboard/hp-conversion',
        icon: RefreshCcw,
        module: 'hire-purchase',
      },
      {
        label: 'Reminder Letters',
        href: '/dashboard/reminder-letters',
        icon: FileWarning,
        module: 'reminder-letters',
      },
      { label: 'Seized Items', href: '/dashboard/hp-seizures', icon: PackageX, module: 'hp-seizure' },
    ],
  },
  {
    label: 'Purchases',
    icon: Truck,
    items: [
      {
        label: 'Purchase Orders',
        href: '/dashboard/purchase-orders',
        icon: ClipboardList,
        module: 'purchases',
      },
      {
        label: 'Purchase Receipts',
        href: '/dashboard/purchases',
        icon: PackageCheck,
        module: 'purchases',
      },
      { label: 'Purchase Returns', href: '/dashboard/purchase-returns', icon: RotateCcw, module: 'purchases', feature: 'purchase_return' },
      {
        label: 'Supplier Payments',
        href: '/dashboard/supplier-payments',
        icon: HandCoins,
        module: 'purchases',
        exact: true,
      },
      { label: 'Supplier Statement', href: '/dashboard/supplier-payments/statement', icon: ReceiptText, module: 'purchases' },
      {
        label: 'Barcode Printing',
        href: '/dashboard/barcode-printing',
        icon: Barcode,
        module: 'purchases',
      },
    ],
  },
  {
    label: 'Inventory',
    icon: Boxes,
    items: [
      {
        label: 'Stock Levels',
        href: '/dashboard/stock',
        icon: Boxes,
        module: 'items',
      },
      {
        label: 'Stock Transfers',
        href: '/dashboard/stock-transfers',
        icon: ArrowLeftRight,
        module: 'items',
      },
      { label: 'Branch Transfers', href: '/dashboard/branch-transfers', icon: Truck, module: 'branch-transfers' },

      {
        label: 'Price Revisions',
        href: '/dashboard/price-revisions',
        icon: BadgePercent,
        module: 'price-revisions',
      },
      {
        label: 'Stock Adjustments',
        href: '/dashboard/stock-adjustments',
        icon: ClipboardPen,
        module: 'stock-adjustments',
      },

      {
        label: 'Reorder Alerts',
        href: '/dashboard/reorder-alerts',
        icon: FileClock,
        module: 'items',
      },
    ],
  },
  {
    label: 'Service',
    icon: Wrench,
    items: [
      {
        label: 'Service Tickets',
        href: '/dashboard/service',
        icon: Wrench,
        module: 'service',
      },
    ],
  },
  {
    label: 'Warranty',
    icon: ShieldCheck,
    items: [
      {
        label: 'Warranty Claims',
        href: '/dashboard/warranty-claims',
        icon: ShieldCheck,
        module: 'warranty-claims',
      },
      {
        label: 'Serial Lookup',
        href: '/dashboard/warranty-lookup',
        icon: ScanSearch,
        module: 'warranty-lookup',
      },
    ],
  },
  {
    label: 'Cashier',
    icon: Wallet,
    items: [
      { label: 'Cashier Close', href: '/dashboard/cashier-close', icon: Wallet, module: 'cashier-sessions', action: 'can_create' },
      { label: 'Cashier Sessions', href: '/dashboard/cashier-sessions', icon: History, module: 'cashier-sessions' },
      { label: 'Business Day Close', href: '/dashboard/day-close', icon: CalendarCheck2, module: 'business-day-close' },
    ],
  },
  {
    label: 'Banking',
    icon: Landmark,
    items: [
      { label: 'Bank Accounts & Book', href: '/dashboard/banking', icon: BookOpen, module: 'accounts' },
      { label: 'Cheque Clearing', href: '/dashboard/cheques', icon: BadgeCheck, module: 'accounts' },
      { label: 'Print Cheques', href: '/dashboard/print-cheques', icon: Banknote, module: 'accounts' },
    ],
  },
  {
    label: 'Accounts',
    icon: Calculator,
    items: [
      { label: 'Chart of Accounts', href: '/dashboard/chart-of-accounts', icon: Landmark, module: 'accounts' },
      { label: 'Journal Entries', href: '/dashboard/journals', icon: BookOpen, module: 'accounts' },
      { label: 'Payment Vouchers', href: '/dashboard/vouchers', icon: Banknote, module: 'accounts' },
      { label: 'Expenses', href: '/dashboard/expenses', icon: BadgeDollarSign, module: 'accounts' },
    ],
  },
  {
    label: 'Reports',
    icon: ChartNoAxesCombined,
    items: [
      { label: 'All Reports', href: '/dashboard/reports', icon: ChartNoAxesCombined, module: 'reports' },
      { label: 'Monthly Snapshot', href: '/dashboard/monthly-snapshot', icon: CalendarClock, module: 'monthly-snapshot' },
      { label: 'Report Builder', href: '/dashboard/report-builder', icon: FileCode2, developerOnly: true },
    ],
  },
  {
    label: 'Administration',
    icon: UserCog,
    items: [
      {
        label: 'Users',
        href: '/dashboard/users',
        icon: UserCog,
        superAdminOnly: true,
      },
      {
        label: 'Roles & Permissions',
        href: '/dashboard/roles',
        icon: ShieldCheck,
        superAdminOnly: true,
      },
      {
        label: 'Backups & Refresh',
        href: '/dashboard/backups',
        icon: Database,
        superAdminOnly: true,
      },
      {
        label: 'Activity Log',
        href: '/dashboard/activity-logs',
        icon: History,
        superAdminOnly: true,
      },
      {
        label: 'Target Setup',
        href: '/dashboard/targets',
        icon: Target,
        superAdminOnly: true,
      },
      { label: 'Print Designer', href: '/dashboard/developer/print-designer', icon: Printer, module: 'print-designer', feature: 'print_designer', action: 'can_update' },
      { label: 'Number Formats', href: '/dashboard/number-formats', icon: Hash, module: 'number-format', feature: 'number_formats' },
      {
        label: 'SMS Notifications',
        href: '/dashboard/sms',
        icon: MessageSquareText,
        module: 'sms',
        feature: 'sms',
        exact: true,
      },
      {
        label: 'SMS Setup',
        href: '/dashboard/sms/setup',
        icon: SlidersHorizontal,
        requiresSmsSetup: true,
      },
    ],
  },
  {
    label: 'Developer',
    icon: KeyRound,
    items: [
      { label: 'Feature Control', href: '/dashboard/developer', icon: KeyRound, developerOnly: true, exact: true },
      { label: 'Print Designer', href: '/dashboard/developer/print-designer', icon: Printer, developerOnly: true },
      { label: 'SMS Settings', href: '/dashboard/developer/sms-settings', icon: SlidersHorizontal, developerOnly: true },
    ],
  },
];

/** Full-page entry forms (HP, sales invoice and purchase receipt): on large screens they fill the screen without page scrolling. */
const FORM_PAGE_ROUTE = /^\/dashboard\/(hire-purchase\/(new|opening|[^/]+\/edit)|opening-balances\/hp\/new|sales\/(new|[^/]+\/edit)|purchases\/new)\/?$/;

function isActivePath(pathname: string, href: string, exact = false) {
  if (exact) return pathname === href;
  if (href === '/dashboard') return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AppShell({ children }: { children: React.ReactNode }) {
  useFieldTabbing();
  const {
    user,
    isAuthenticated,
    isSuperAdmin,
    isDeveloper,
    loading,
    logout,
    hasPermission,
    featureEnabled,
    smsSetupVisible,
  } = useAuth();
  const {
    branches: branchOptions,
    switching: switchingBranch,
    error: branchError,
    change: changeBranch,
  } = useBranchSwitch();
  const router = useRouter();
  const pathname = usePathname();
  const isPrintDesigner = pathname?.startsWith('/dashboard/developer/print-designer');
  const [mobileOpen, setMobileOpen] = useState(false);
  // Entry form pages start with the sidebar collapsed for room; the user's own choice applies everywhere else.
  const isFormPage = FORM_PAGE_ROUTE.test(pathname ?? '');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [formSidebarCollapsed, setFormSidebarCollapsed] = useState(true);
  const collapsed = isFormPage ? formSidebarCollapsed : sidebarCollapsed;
  const setCollapsed = isFormPage ? setFormSidebarCollapsed : setSidebarCollapsed;
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const cashier = useCashierSession();
  const confirm = useConfirm();
  const { registerSidebarLogo, consumeShellEntrance, revealGateOpen } = useLogoFlight();
  // Captured once on mount: true only for the one mount right after a Logo
  // Flight (sign-in), never again for a later re-render or a plain refresh.
  const [playShellEntrance] = useState(() => consumeShellEntrance());
  // Stays hidden (not just "about to animate in") until the flight says the
  // logo has actually left centre — otherwise the real dashboard shows
  // through while the logo is still only halfway through the flight.
  const waitingForReveal = playShellEntrance && !revealGateOpen;
  const showShellEntrance = playShellEntrance && revealGateOpen;

  // A cashier who signs out with an open session leaves the drawer unreconciled; warn first.
  const signOut = async () => {
    if (cashier.session) {
      const leave = await confirm({
        title: 'Your cashier session is still open',
        message:
          'Close your cashier session before signing out so the next cashier can take over the cash. Sign out anyway? You can close it when you sign in again.',
        confirmLabel: 'Sign out anyway',
        tone: 'warning',
      });
      if (!leave) {
        router.push('/dashboard/cashier-close');
        return;
      }
    }
    await logout();
    // A full reload (not router.replace) so /login mounts completely fresh —
    // a soft client-side navigation can reuse the route's previous render,
    // whose intro animation already finished and stays in its end state.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign('/login');
  };
  const navGroups = useMemo(
    () =>
      NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter((item) => {
          if (item.developerOnly) return isDeveloper;
          if (item.requiresSmsSetup) return smsSetupVisible && hasPermission('sms-setup', 'can_read');
          // Locked paid features stay visible so users know they can be bought; optional modules stay hidden.
          if (item.feature && !featureEnabled(item.feature)) return !!FEATURE_INFO[item.feature]?.premium;
          if (item.superAdminOnly) return isSuperAdmin;
          if (!item.module) return true;
          return hasPermission(item.module, item.action ?? 'can_read');
        }),
      })).filter((group) => group.items.length > 0),
    [featureEnabled, hasPermission, isDeveloper, isSuperAdmin, smsSetupVisible],
  );
  // Universal search offers the same screens the sidebar shows this user.
  const searchablePages = useMemo<SearchablePage[]>(
    () =>
      navGroups.flatMap((group) =>
        group.items.map((item) => ({ label: item.label, href: item.href, group: group.label, icon: item.icon }))
      ),
    [navGroups]
  );
  const activeGroupLabel = useMemo(
    () => {
      if (isDeveloper && isPrintDesigner) return 'Developer';
      return navGroups.find((group) =>
        group.items.some((item) => isActivePath(pathname, item.href, item.exact))
      )?.label || navGroups[0]?.label || 'Main';
    },
    [isDeveloper, isPrintDesigner, navGroups, pathname]
  );
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);
  const selectedGroup = expandedGroup ?? activeGroupLabel;

  const currentPage =
    navGroups
      .flatMap((group) => group.items)
      .find((item) => isActivePath(pathname, item.href, item.exact))?.label ||
    'Dashboard';

  useEffect(() => {
    if (!loading && !isAuthenticated) {
      if (pathname !== '/login') {
        sessionStorage.setItem(
          'redirect_after_login',
          pathname || '/dashboard',
        );
      }
      // A full reload, not router.replace — this also fires for an
      // out-of-band sign-out (token expiry mid-session), and signOut()
      // below already hard-navigates for its own case. Keeping both paths
      // on the same hard navigation means there's only ever one way this
      // can happen, instead of two redirects racing each other.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/login');
    }
  }, [isAuthenticated, loading, pathname]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setMobileOpen(false);
      setExpandedGroup(null);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-5 bg-slate-50">
        <div className="relative flex h-28 w-28 items-center justify-center">
          <span className="absolute inset-0 animate-spin rounded-full border-[5px] border-indigo-100 border-t-indigo-600" aria-hidden="true" />
          <span className="relative flex h-20 w-20 items-center justify-center overflow-hidden rounded-full bg-slate-950 shadow-sm">
            <Image src="/login-logo.png" alt="" fill sizes="80px" quality={100} style={{ objectFit: 'contain' }} />
          </span>
        </div>
        <p className="text-base font-semibold text-slate-500">Loading workspace...</p>
      </div>
    );
  }

  if (!isAuthenticated) return null;

  const initials = (user?.username || 'HP')
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <NotificationsProvider>
      <div className="relative flex h-screen overflow-hidden bg-slate-50 text-slate-950 print:block print:h-auto print:overflow-visible print:bg-white">
        {mobileOpen && (
          <button
            type="button"
            aria-label="Close navigation"
            className="fixed inset-0 z-40 bg-slate-950/50 backdrop-blur-sm lg:hidden"
            onClick={() => setMobileOpen(false)}
          />
        )}


      <aside
        className={`fixed inset-y-0 left-0 z-50 flex shrink-0 p-3 transition-all duration-300 print:hidden lg:absolute lg:inset-y-0 lg:left-0 ${
          isPrintDesigner
            ? '-translate-x-full lg:-translate-x-full'
            : mobileOpen
            ? 'translate-x-0'
            : '-translate-x-full lg:translate-x-0'
        } ${collapsed ? 'w-[100px]' : 'w-[296px]'} ${showShellEntrance ? 'shell-entrance-sidebar' : ''}`}
        style={waitingForReveal ? { opacity: 0 } : undefined}
      >
        <div className="flex h-full w-full flex-col overflow-hidden rounded-[28px] border border-slate-200 bg-white shadow-[0_8px_30px_-12px_rgba(15,23,42,0.15)]">
          {/* Brand */}
          <div className={`flex items-center gap-2 pb-5 pt-5 ${collapsed ? 'flex-col px-2' : 'justify-between px-5'}`}>
            <Link href="/dashboard" className="flex min-w-0 items-center gap-3" title="HP-Kreethya">
              <span
                ref={registerSidebarLogo}
                className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-slate-950 shadow-sm"
              >
                <Image src="/login-logo.png" alt="" fill sizes="40px" quality={100} style={{ objectFit: 'contain' }} />
              </span>
              {!collapsed && (
                <span className="min-w-0">
                  <span className="block truncate text-[15px] font-extrabold uppercase tracking-[0.08em] text-slate-950">
                    HP-Kreethya
                  </span>
                  <span className="block truncate text-[11px] font-medium text-slate-500">Operations workspace</span>
                </span>
              )}
            </Link>

            <HeaderNotificationBell />

            <button
              type="button"
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="hidden rounded-xl p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-900 lg:inline-flex"
              onClick={() => setCollapsed((value) => !value)}
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>

            <button
              type="button"
              aria-label="Close navigation"
              className="rounded-xl p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-950 lg:hidden"
              onClick={() => setMobileOpen(false)}
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Universal search (Ctrl+K) */}
          <div className={`pb-3 ${collapsed ? 'px-2' : 'px-4'}`}>
            <GlobalSearchTrigger collapsed={collapsed} />
          </div>

          {/* Navigation */}
          <nav className={`sidebar-scrollbar min-h-0 flex-1 overflow-y-auto pb-3 ${collapsed ? 'px-3' : 'px-3 pr-2'}`}>
            {navGroups.map((group, groupIndex) => {
              // A group without an icon (Main) is shown as plain top-level items.
              const flat = !group.icon;
              const open = collapsed || flat || selectedGroup === group.label;
              const groupActive = group.items.some((item) => isActivePath(pathname, item.href, item.exact));
              const GroupIcon = group.icon;

              return (
                <div
                  key={group.label}
                  className={groupIndex === 0 ? '' : collapsed ? 'mt-2 border-t border-slate-100 pt-2' : 'mt-0.5'}
                >
                  {!collapsed && GroupIcon && (
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() =>
                        setExpandedGroup((current) => ((current ?? activeGroupLabel) === group.label ? '' : group.label))
                      }
                      className={`group/label flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-left text-[13.5px] transition ${
                        groupActive ? 'font-semibold text-slate-950' : 'font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-950'
                      }`}
                    >
                      <GroupIcon
                        className={`h-[18px] w-[18px] shrink-0 ${groupActive ? 'text-indigo-600' : 'text-slate-500 group-hover/label:text-slate-800'}`}
                        strokeWidth={1.8}
                      />
                      <span className="min-w-0 flex-1 truncate">{group.label}</span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
                      />
                    </button>
                  )}

                  <div
                    className={`${open ? 'block' : 'hidden'} ${
                      !collapsed && !flat ? 'mb-1 ml-[22px] mt-0.5 space-y-0.5 border-l border-slate-200 pl-2.5' : 'space-y-0.5'
                    }`}
                  >
                    {group.items.map((item) => {
                      const active = isActivePath(pathname, item.href, item.exact);
                      const Icon = item.icon;
                      const locked = !!item.feature && !featureEnabled(item.feature);
                      const child = !collapsed && !flat;

                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          aria-current={active ? 'page' : undefined}
                          title={locked ? `${item.label} (Premium - contact us to enable)` : collapsed ? item.label : undefined}
                          className={`group relative flex items-center rounded-xl transition ${
                            collapsed
                              ? 'mx-auto h-11 w-11 justify-center rounded-2xl'
                              : child
                                ? 'gap-2.5 px-2.5 py-1.5 text-[13px]'
                                : 'gap-3 rounded-2xl px-3 py-2 text-[13.5px]'
                          } ${
                            active
                              ? 'nav-beam bg-indigo-50 font-semibold text-indigo-700'
                              : 'nav-beam-hover font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-950'
                          }`}
                        >
                          <Icon
                            className={`shrink-0 transition ${child ? 'h-4 w-4' : 'h-[18px] w-[18px]'} ${
                              active ? 'text-indigo-600' : 'text-slate-400 group-hover:text-slate-700'
                            }`}
                            strokeWidth={1.8}
                          />
                          {!collapsed && (
                            <>
                              <span className="min-w-0 flex-1 truncate">{item.label}</span>
                              {locked && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-700">
                                  <LockKeyhole className="h-3 w-3" />
                                  Premium
                                </span>
                              )}
                            </>
                          )}
                          {collapsed && locked && (
                            <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber-400 ring-2 ring-white" />
                          )}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </nav>

          {/* User */}
          <div className="relative p-3 pt-2">
            {userMenuOpen && (
              <>
                <button
                  type="button"
                  aria-label="Close account menu"
                  className="fixed inset-0 z-10 cursor-default"
                  onClick={() => setUserMenuOpen(false)}
                />
                <div
                  role="menu"
                  className={`absolute bottom-full left-3 z-20 mb-2 overflow-hidden rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl shadow-slate-900/10 ${
                    collapsed ? 'w-56' : 'right-3'
                  }`}
                >
                  <div className="px-3 py-2">
                    <p className="truncate text-sm font-semibold text-slate-900">{user?.username}</p>
                    <p className="truncate text-xs text-slate-500">
                      {user?.role?.name} · Branch {user?.BC}
                    </p>
                  </div>
                  {branchOptions.length > 1 && (
                    <>
                      <div className="my-1 h-px bg-slate-100" />
                      <div className="px-1.5 pb-1 pt-1">
                        <p className="mb-1 px-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Branch</p>
                        <div className="max-h-48 overflow-y-auto">
                          {branchOptions.map((branch) => {
                            const current = branch.bccode === user?.BC;
                            return (
                              <button
                                key={branch.bccode}
                                type="button"
                                role="menuitemradio"
                                aria-checked={current}
                                disabled={current || switchingBranch !== null}
                                onClick={() => void changeBranch(branch.bccode)}
                                className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-sm transition ${
                                  current ? 'bg-indigo-50 font-semibold text-indigo-700' : 'text-slate-700 hover:bg-slate-50'
                                } disabled:cursor-default`}
                              >
                                <span className="w-12 shrink-0 font-mono text-xs">{branch.bccode}</span>
                                <span className="min-w-0 flex-1 truncate">{branch.name}</span>
                                {switchingBranch === branch.bccode && <span className="text-xs text-slate-400">…</span>}
                              </button>
                            );
                          })}
                        </div>
                        {branchError && <p className="px-1.5 pt-1 text-xs text-rose-600">{branchError}</p>}
                      </div>
                    </>
                  )}
                  <div className="my-1 h-px bg-slate-100" />
                  <div className="px-1.5 pb-1.5 pt-1">
                    <p className="mb-1.5 px-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Theme</p>
                    <ThemeSegmented />
                  </div>
                  <div className="my-1 h-px bg-slate-100" />
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-rose-600 transition hover:bg-rose-50"
                    onClick={() => {
                      setUserMenuOpen(false);
                      void signOut();
                    }}
                  >
                    <LogOut className="h-4 w-4" /> Sign out
                  </button>
                </div>
              </>
            )}

            {collapsed ? (
              <button
                type="button"
                aria-label="Account menu"
                aria-haspopup="menu"
                aria-expanded={userMenuOpen}
                title={user?.username}
                onClick={() => setUserMenuOpen((value) => !value)}
                className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-500 text-xs font-bold text-white shadow-sm ring-4 ring-white transition hover:brightness-110"
              >
                {initials}
              </button>
            ) : (
              <div className="flex items-center gap-3 rounded-2xl bg-slate-50 p-2.5 ring-1 ring-slate-200/70">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-500 text-xs font-bold text-white">
                  {initials}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-slate-950">{user?.username}</span>
                  <span className="block truncate text-xs text-slate-500">
                    {user?.role?.name} · {user?.BC}
                  </span>
                </span>
                <ThemeToggleButton className="-mr-1.5" />
                <button
                  type="button"
                  aria-label="Account menu"
                  aria-haspopup="menu"
                  aria-expanded={userMenuOpen}
                  onClick={() => setUserMenuOpen((value) => !value)}
                  className="rounded-xl p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      </aside>

      <GlobalSearch pages={searchablePages} />

      <div className="flex h-screen min-w-0 flex-1 flex-col overflow-hidden print:block print:h-auto print:overflow-visible">
        <header className={`sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-slate-200/80 bg-white/90 px-4 backdrop-blur print:hidden lg:hidden ${isPrintDesigner ? 'hidden' : ''}`}>
          <button
            type="button"
            aria-label="Open navigation"
            className="rounded-xl border border-slate-200 p-2 text-slate-600 shadow-sm"
            onClick={() => setMobileOpen(true)}
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-900">
              {currentPage}
            </p>
            {branchError && <p className="truncate text-[11px] text-rose-600">{branchError}</p>}
          </div>
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <BranchPicker
              compact
              current={user?.BC}
              branches={branchOptions}
              switching={switchingBranch !== null}
              onChange={(bc) => void changeBranch(bc)}
            />
            <GlobalSearchTrigger compact />
            <HeaderNotificationBell />
            <ThemeToggleButton />
          </div>
        </header>

        <main
          className={`content-scrollbar min-h-0 min-w-0 flex-1 overflow-y-auto print:block print:overflow-visible ${showShellEntrance ? 'shell-entrance-main' : ''}`}
          style={waitingForReveal ? { opacity: 0 } : undefined}
        >
          {/* On desktop the floating sidebar overlays the left of <main>; this padding keeps
              content clear of it while full-bleed backgrounds can run underneath. */}
          <div
            className={`flex flex-col transition-[padding] ${isFormPage ? 'min-h-full lg:h-full lg:min-h-0' : 'min-h-full'} duration-300 print:block print:pl-0 ${
              isPrintDesigner
                ? 'h-screen overflow-hidden lg:pl-0'
                : collapsed
                ? 'lg:pl-[100px]'
                : 'lg:pl-[296px]'
            }`}
          >
            {/* Desktop: the working branch, top right, so it is always clear which branch's data is shown. */}
            {/* The dashboard shows it inside its greeting sky instead (GreetingHero topSlot). */}
            {!isPrintDesigner && pathname !== '/dashboard' && (
              // On a form page it shares the top row with the form's title (or the cashier banner).
              <div className={`relative z-20 mx-auto w-full max-w-[1600px] shrink-0 -mb-2 px-4 pt-3 sm:px-6 print:hidden ${isFormPage ? 'lg:mb-0 lg:h-0 lg:p-0' : 'lg:-mb-5 lg:px-8'}`}>
                <div className={isFormPage ? 'lg:absolute lg:right-4 lg:top-1.5' : undefined}>
                  <BranchBar />
                </div>
              </div>
            )}
            {/* The dashboard shows this banner inside its greeting sky instead (GreetingHero topSlot). */}
            {cashier.session && !isPrintDesigner && pathname !== '/dashboard/cashier-close' && pathname !== '/dashboard' && (
              <div className={`relative mx-auto w-full max-w-[1600px] shrink-0 px-4 pt-3 sm:px-6 print:hidden ${isFormPage ? 'z-10 lg:pl-4 lg:pr-60 lg:pt-1.5' : 'z-20 lg:px-8'}`}>
                <CashierSessionBanner />
              </div>
            )}
            <div
              className={
                isPrintDesigner
                  ? 'h-full w-full flex-1 p-0 print-sheet overflow-hidden flex flex-col'
                  : `mx-auto w-full max-w-[1600px] flex-1 p-4 sm:p-6 print-sheet print:max-w-none ${isFormPage ? 'lg:flex lg:min-h-0 lg:flex-col lg:px-4 lg:pb-2 lg:pt-2' : 'lg:p-8'}`
              }
            >
              {children}
            </div>
            {!isPrintDesigner && (
              <footer className={`mx-auto flex w-full max-w-[1600px] items-center justify-center gap-2.5 border-t border-slate-200/80 px-4 py-3 text-xs font-medium text-slate-500 sm:px-6 lg:px-8 print:hidden ${isFormPage ? 'lg:hidden' : ''}`}>
                Developed by
                <a
                  href="https://www.kreethya.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Kreethya — visit www.kreethya.com"
                  title="www.kreethya.com"
                  className="group rounded-md px-1 py-0.5 transition hover:-translate-y-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                >
                  {/* Soft glow keeps the dark-green wordmark legible on the dark theme. */}
                  <Image
                    src="/kreethya-logo.webp"
                    alt="Kreethya"
                    width={1520}
                    height={378}
                    className="brand-glow h-5 w-auto"
                  />
                </a>
              </footer>
            )}
          </div>
        </main>
      </div>

      {!isPrintDesigner && <HelpDeskRobotCompanion startMinimized={isFormPage} />}
      <NotificationToastBridge />
    </div>
    </NotificationsProvider>
  );
}

function NotificationToastBridge() {
  const { toastQueue, dismissToast } = useNotifications();
  return (
    <NotificationToastStack toasts={toastQueue} onDismiss={dismissToast} />
  );
}

/** The bell icon itself, placed in the sidebar/header chrome so it's reachable from every page (not just the dashboard home tab). */
function HeaderNotificationBell({ variant, className }: { variant?: 'ghost' | 'solid'; className?: string }) {
  const { notifications, unreadCount, markRead, markAllRead } = useNotifications();
  return (
    <NotificationBellButton
      notifications={notifications}
      unreadCount={unreadCount}
      onMarkRead={markRead}
      onMarkAllRead={markAllRead}
      variant={variant}
      className={className}
    />
  );
}

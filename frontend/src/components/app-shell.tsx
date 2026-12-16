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
  Barcode,
  Boxes,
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
  Wrench,
  X,
  FileCode2,
  KeyRound,
  LockKeyhole,
  MessageSquareText,
  SlidersHorizontal,
  Target,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { useFieldTabbing } from '@/lib/use-popup-keyboard';
import type { FeatureKey } from '@/lib/auth-types';
import { HelpDeskRobotCompanion } from '@/components/helpdesk-robot-companion';
import { NotificationToastStack } from '@/components/notification-toast-stack';
import { ThemeSegmented, ThemeToggleButton } from '@/components/theme-toggle';
import {
  NotificationsProvider,
  useNotifications,
} from '@/lib/notifications-context';

interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  module?: string;
  superAdminOnly?: boolean;
  developerOnly?: boolean;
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
        label: 'Schemes',
        href: '/dashboard/schemas',
        icon: FileChartColumn,
        module: 'schemas',
      },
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
        label: 'Collectors',
        href: '/dashboard/collectors',
        icon: UsersRound,
        module: 'collectors',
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
      {
        label: 'Supplier Payments',
        href: '/dashboard/supplier-payments',
        icon: HandCoins,
        module: 'purchases',
      },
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
    label: 'Accounts',
    icon: Landmark,
    items: [
      {
        label: 'Cheque Clearing',
        href: '/dashboard/cheques',
        icon: BadgeCheck,
        module: 'accounts',
      },
      {
        label: 'Chart of Accounts',
        href: '/dashboard/chart-of-accounts',
        icon: Landmark,
        module: 'accounts',
      },
      {
        label: 'Payment Vouchers',
        href: '/dashboard/vouchers',
        icon: Banknote,
        module: 'accounts',
      },
      {
        label: 'Expenses',
        href: '/dashboard/expenses',
        icon: BadgeDollarSign,
        module: 'accounts',
      },
      {
        label: 'Banking',
        href: '/dashboard/banking',
        icon: Landmark,
        module: 'accounts',
      },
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
      {
        label: 'Reports',
        href: '/dashboard/reports',
        icon: ChartNoAxesCombined,
        module: 'reports',
      },
      {
        label: 'Report Builder',
        href: '/dashboard/report-builder',
        icon: FileCode2,
        developerOnly: true,
      },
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
      {
        label: 'Feature Control',
        href: '/dashboard/developer',
        icon: KeyRound,
        developerOnly: true,
      },
    ],
  },
];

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
  const router = useRouter();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const navGroups = useMemo(
    () =>
      NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter((item) => {
          if (item.developerOnly) return isDeveloper;
          if (item.requiresSmsSetup)
            return smsSetupVisible && hasPermission('sms-setup', 'can_read');
          // Locked paid features stay visible so users know they can be bought.
          if (item.feature && !featureEnabled(item.feature)) return true;
          if (item.superAdminOnly) return isSuperAdmin;
          if (!item.module) return true;
          return hasPermission(item.module, 'can_read');
        }),
      })).filter((group) => group.items.length > 0),
    [featureEnabled, hasPermission, isDeveloper, isSuperAdmin, smsSetupVisible],
  );
  const activeGroupLabel = useMemo(
    () =>
      navGroups.find((group) =>
        group.items.some((item) =>
          isActivePath(pathname, item.href, item.exact),
        ),
      )?.label ||
      navGroups[0]?.label ||
      'Main',
    [navGroups, pathname],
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
      router.replace('/login');
    }
  }, [isAuthenticated, loading, pathname, router]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setMobileOpen(false);
      setExpandedGroup(null);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex items-center gap-3 text-sm font-semibold text-slate-500">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
          Loading workspace...
        </div>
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
          className={`fixed inset-y-0 left-0 z-50 flex shrink-0 p-3 transition-all duration-300 print:hidden lg:absolute lg:inset-y-0 lg:left-0 lg:translate-x-0 ${
            mobileOpen ? 'translate-x-0' : '-translate-x-full'
          } ${collapsed ? 'w-[100px]' : 'w-[296px]'}`}
        >
          <div className="flex h-full w-full flex-col overflow-hidden rounded-[28px] border border-slate-200 bg-white shadow-[0_8px_30px_-12px_rgba(15,23,42,0.15)]">
            {/* Brand */}
            <div
              className={`flex items-center gap-2 pb-5 pt-5 ${collapsed ? 'flex-col px-2' : 'justify-between px-5'}`}
            >
              <Link
                href="/dashboard"
                className="flex min-w-0 items-center gap-3"
                title="HP-Kreethya"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-slate-950 text-white shadow-sm">
                  <ShoppingCart className="h-5 w-5" strokeWidth={2.2} />
                </span>
                {!collapsed && (
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-extrabold uppercase tracking-[0.08em] text-slate-950">
                      HP-Kreethya
                    </span>
                    <span className="block truncate text-[11px] font-medium text-slate-500">
                      Operations workspace
                    </span>
                  </span>
                )}
              </Link>

              <button
                type="button"
                title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                className="hidden rounded-xl p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-900 lg:inline-flex"
                onClick={() => setCollapsed((value) => !value)}
              >
                {collapsed ? (
                  <PanelLeftOpen className="h-4 w-4" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" />
                )}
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

            {/* Navigation */}
            <nav
              className={`sidebar-scrollbar min-h-0 flex-1 overflow-y-auto pb-3 ${collapsed ? 'px-3' : 'px-3 pr-2'}`}
            >
              {navGroups.map((group, groupIndex) => {
                // A group without an icon (Main) is shown as plain top-level items.
                const flat = !group.icon;
                const open = collapsed || flat || selectedGroup === group.label;
                const groupActive = group.items.some((item) =>
                  isActivePath(pathname, item.href, item.exact),
                );
                const GroupIcon = group.icon;

                return (
                  <div
                    key={group.label}
                    className={
                      groupIndex === 0
                        ? ''
                        : collapsed
                          ? 'mt-2 border-t border-slate-100 pt-2'
                          : 'mt-0.5'
                    }
                  >
                    {!collapsed && GroupIcon && (
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() =>
                          setExpandedGroup((current) =>
                            (current ?? activeGroupLabel) === group.label
                              ? ''
                              : group.label,
                          )
                        }
                        className={`group/label flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-left text-[13.5px] transition ${
                          groupActive
                            ? 'font-semibold text-slate-950'
                            : 'font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-950'
                        }`}
                      >
                        <GroupIcon
                          className={`h-[18px] w-[18px] shrink-0 ${groupActive ? 'text-indigo-600' : 'text-slate-500 group-hover/label:text-slate-800'}`}
                          strokeWidth={1.8}
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {group.label}
                        </span>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
                        />
                      </button>
                    )}

                    <div
                      className={`${open ? 'block' : 'hidden'} ${
                        !collapsed && !flat
                          ? 'mb-1 ml-[22px] mt-0.5 space-y-0.5 border-l border-slate-200 pl-2.5'
                          : 'space-y-0.5'
                      }`}
                    >
                      {group.items.map((item) => {
                        const active = isActivePath(
                          pathname,
                          item.href,
                          item.exact,
                        );
                        const Icon = item.icon;
                        const locked =
                          !!item.feature && !featureEnabled(item.feature);
                        const child = !collapsed && !flat;

                        return (
                          <Link
                            key={item.href}
                            href={item.href}
                            aria-current={active ? 'page' : undefined}
                            title={
                              locked
                                ? `${item.label} (Premium - contact us to enable)`
                                : collapsed
                                  ? item.label
                                  : undefined
                            }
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
                                active
                                  ? 'text-indigo-600'
                                  : 'text-slate-400 group-hover:text-slate-700'
                              }`}
                              strokeWidth={1.8}
                            />
                            {!collapsed && (
                              <>
                                <span className="min-w-0 flex-1 truncate">
                                  {item.label}
                                </span>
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
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {user?.username}
                      </p>
                      <p className="truncate text-xs text-slate-500">
                        {user?.role?.name} · Branch {user?.BC}
                      </p>
                    </div>
                    <div className="my-1 h-px bg-slate-100" />
                    <div className="px-1.5 pb-1.5 pt-1">
                      <p className="mb-1.5 px-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        Theme
                      </p>
                      <ThemeSegmented />
                    </div>
                    <div className="my-1 h-px bg-slate-100" />
                    <button
                      type="button"
                      role="menuitem"
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-rose-600 transition hover:bg-rose-50"
                      onClick={() => {
                        setUserMenuOpen(false);
                        logout();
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
                    <span className="block truncate text-sm font-semibold text-slate-950">
                      {user?.username}
                    </span>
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

        <div className="flex h-screen min-w-0 flex-1 flex-col overflow-hidden print:block print:h-auto print:overflow-visible">
          <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-slate-200/80 bg-white/90 px-4 backdrop-blur print:hidden lg:hidden">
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
              <p className="truncate text-xs text-slate-500">
                {user?.BC} branch
              </p>
            </div>
            <ThemeToggleButton className="ml-auto" />
          </header>

          <main className="content-scrollbar min-h-0 min-w-0 flex-1 overflow-y-auto print:block print:overflow-visible">
            {/* On desktop the floating sidebar overlays the left of <main>; this padding keeps
              content clear of it while full-bleed backgrounds can run underneath. */}
            <div
              className={`flex min-h-full flex-col transition-[padding] duration-300 print:block print:pl-0 ${collapsed ? 'lg:pl-[100px]' : 'lg:pl-[296px]'}`}
            >
              <div className="mx-auto w-full max-w-[1600px] flex-1 p-4 sm:p-6 lg:p-8 print-sheet print:max-w-none">
                {children}
              </div>
              <footer className="mx-auto flex w-full max-w-[1600px] items-center justify-center gap-2.5 border-t border-slate-200/80 px-4 py-3 text-xs font-medium text-slate-500 sm:px-6 lg:px-8 print:hidden">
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
            </div>
          </main>
        </div>

        <HelpDeskRobotCompanion />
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

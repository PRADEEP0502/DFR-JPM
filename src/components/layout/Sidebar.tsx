import React from 'react';
import {
  LayoutDashboard,
  FileSpreadsheet,
  AlertTriangle,
  Users,
  Calculator,
  FolderCheck,
  Tags,
  FileText,
  GitFork,
  Route,
  Settings,
  LogOut,
  Menu,
  X,
  LucideIcon,
} from 'lucide-react';
import { DfrUser } from '../../types/dfr';
import { isTallyTrackerAuthorized, isAdminSettingsAuthorized } from '../../services/authService';

export type ViewTab =
  | 'dashboard'
  | 'register'
  | 'critical'
  | 'by_holder'
  | 'tally'
  | 'filing'
  | 'process_flow'
  | 'labels'
  | 'category_mapping'
  | 'reports'
  | 'settings';

interface NavItem {
  id: ViewTab;
  label: string;
  short?: string;
  icon: LucideIcon;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', short: 'Home', icon: LayoutDashboard },
  { id: 'register', label: 'Bill Register', short: 'Bills', icon: FileSpreadsheet },
  { id: 'critical', label: 'Critical (A-10)', short: 'Critical', icon: AlertTriangle },
  { id: 'by_holder', label: 'By Holder', short: 'Holders', icon: Users },
  { id: 'tally', label: 'Tally Tracker', short: 'Tally', icon: Calculator },
  { id: 'filing', label: 'Filing', icon: FolderCheck },
  { id: 'reports', label: 'Reports / Export', short: 'Reports', icon: FileText },
  { id: 'labels', label: 'Labels Manager', short: 'Labels', icon: Tags },
  { id: 'category_mapping', label: 'Category Mappings', short: 'Categories', icon: GitFork },
  { id: 'process_flow', label: 'Process Flow', icon: Route },
  { id: 'settings', label: 'Admin Settings', short: 'Settings', icon: Settings },
];

const allowedItems = (user: DfrUser) =>
  NAV_ITEMS.filter(
    i =>
      (i.id !== 'tally' || isTallyTrackerAuthorized(user)) &&
      (i.id !== 'settings' || isAdminSettingsAuthorized(user))
  );

interface NavProps {
  currentTab: ViewTab;
  onSelectTab: (tab: ViewTab) => void;
  criticalCount: number;
  currentUser: DfrUser;
  onLogout: () => void;
}

const NAV_GROUPS: { title: string; ids: ViewTab[] }[] = [
  { title: 'Overview', ids: ['dashboard', 'register', 'critical', 'by_holder'] },
  { title: 'Accounts', ids: ['tally', 'filing', 'reports'] },
  { title: 'Setup', ids: ['labels', 'category_mapping', 'process_flow', 'settings'] },
];

/** Desktop navigation */
export const Sidebar: React.FC<NavProps & { isOpen: boolean }> = ({
  currentTab,
  onSelectTab,
  criticalCount,
  currentUser,
  onLogout,
  isOpen,
}) => {
  const items = allowedItems(currentUser);
  return (
    <aside className={`${isOpen ? 'hidden lg:flex' : 'hidden'} h-full w-64 shrink-0 flex-col border-r border-slate-200 bg-white uppercase print:hidden`}>
      <div className="flex h-16 shrink-0 items-center gap-3 border-b border-slate-200 px-4">
        <img src="/jpm_logo.jpg" alt="" className="h-10 w-10 shrink-0 rounded-full bg-white object-cover" />
        <div className="min-w-0">
          <p className="whitespace-nowrap text-[12.5px] font-bold leading-5 tracking-tight text-slate-900">Junior Processing Mill</p>
          <p className="truncate text-[11px] font-medium tracking-wider text-slate-500">Bill Flow Register</p>
        </div>
      </div>
      <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-4">
        {NAV_GROUPS.map(group => (
          <div key={group.title}>
            <p className="mb-1 px-3 text-[11px] font-semibold tracking-widest text-slate-500">{group.title}</p>
            {items
              .filter(item => group.ids.includes(item.id))
              .map(({ id, label, icon: Icon }) => {
                const active = currentTab === id;
                return (
                  <button
                    key={id}
                    onClick={() => onSelectTab(id)}
                    aria-current={active ? 'page' : undefined}
                    className={`flex min-h-[40px] w-full items-center gap-3 rounded-lg px-3 text-[13px] uppercase tracking-wide transition ${
                      active ? 'bg-sky-50 font-semibold text-sky-800' : 'font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className={`h-[18px] w-[18px] shrink-0 ${active ? 'text-sky-700' : 'text-slate-400'}`} />
                    <span className="flex-1 whitespace-nowrap text-left">{label}</span>
                    {id === 'critical' && criticalCount > 0 && (
                      <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white">{criticalCount}</span>
                    )}
                  </button>
                );
              })}
          </div>
        ))}
      </nav>
      <div className="flex shrink-0 items-center gap-3 border-t border-slate-200 p-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-800 text-sm font-semibold text-white">
          {currentUser.full_name.charAt(0)}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-slate-900">{currentUser.full_name.replace(/_/g, ' ')}</p>
          <p className="truncate text-[11px] tracking-wide text-slate-500">{currentUser.department}</p>
        </div>
        <button
          onClick={onLogout}
          aria-label="Log out"
          title="Log out"
          className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </aside>
  );
};

/** Phone and tablet navigation: four main tabs plus a "More" sheet */
export const BottomNav: React.FC<NavProps & { moreOpen: boolean; onMoreChange: (open: boolean) => void }> = ({
  currentTab,
  onSelectTab,
  criticalCount,
  currentUser,
  onLogout,
  moreOpen,
  onMoreChange,
}) => {
  const items = allowedItems(currentUser);
  const fourth: ViewTab = isTallyTrackerAuthorized(currentUser) ? 'tally' : 'by_holder';
  const mainIds: ViewTab[] = ['dashboard', 'register', 'critical', fourth];
  const main = mainIds.map(id => items.find(i => i.id === id)!);
  const rest = items.filter(i => !mainIds.includes(i.id));
  const inRest = rest.some(i => i.id === currentTab);

  const tabClass = (active: boolean) =>
    `relative flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 text-[11px] uppercase ${
      active ? 'font-semibold text-sky-700' : 'font-medium text-slate-500'
    }`;

  return (
    <>
      {moreOpen && (
        <div className="modal-overlay z-30 lg:hidden" onClick={() => onMoreChange(false)}>
          <div className="w-full max-w-lg bg-white pb-[calc(72px+env(safe-area-inset-bottom))]" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 border-b border-slate-100 p-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-800 font-semibold text-white">
                {currentUser.full_name.charAt(0)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-slate-900">{currentUser.full_name.replace(/_/g, ' ')}</p>
                <p className="truncate text-sm text-slate-500">{currentUser.department}</p>
              </div>
              <button
                onClick={onLogout}
                className="flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-semibold uppercase text-red-600 active:bg-red-50"
              >
                <LogOut className="h-4 w-4" /> Log out
              </button>
            </div>
            <nav className="grid grid-cols-3 gap-2 p-4">
              {rest.map(({ id, label, short, icon: Icon }) => (
                <button
                  key={id}
                  onClick={() => onSelectTab(id)}
                  aria-label={label}
                  className={`flex min-h-[84px] flex-col items-center justify-center gap-2 rounded-2xl border p-2 text-center text-xs font-semibold uppercase active:bg-slate-100 ${
                    currentTab === id ? 'border-sky-300 bg-sky-50 text-sky-800' : 'border-slate-200 text-slate-700'
                  }`}
                >
                  <Icon className="h-6 w-6 text-sky-700" />
                  {short || label}
                </button>
              ))}
            </nav>
          </div>
        </div>
      )}
      <nav className="z-40 flex shrink-0 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden">
        {main.map(({ id, label, short, icon: Icon }) => {
          const active = currentTab === id && !moreOpen;
          return (
            <button key={id} onClick={() => onSelectTab(id)} aria-label={label} aria-current={active ? 'page' : undefined} className={tabClass(active)}>
              <span className="relative">
                <Icon className="h-[22px] w-[22px]" />
                {id === 'critical' && criticalCount > 0 && (
                  <span className="absolute -right-3 -top-1.5 min-w-[18px] rounded-full bg-red-600 px-1 text-center text-[11px] font-semibold leading-[18px] text-white">
                    {criticalCount > 99 ? '99+' : criticalCount}
                  </span>
                )}
              </span>
              {short || label}
            </button>
          );
        })}
        <button onClick={() => onMoreChange(!moreOpen)} aria-label="More" aria-expanded={moreOpen} className={tabClass(moreOpen || inRest)}>
          {moreOpen ? <X className="h-[22px] w-[22px]" /> : <Menu className="h-[22px] w-[22px]" />}
          More
        </button>
      </nav>
    </>
  );
};

import React, { useState, useEffect } from 'react';
import { RefreshCw, Search, PanelLeft, X, ArrowLeft } from 'lucide-react';
import { SyncState } from '../../types/dfr';

interface TopBarProps {
  title: string;
  syncState: SyncState;
  onSyncNow: () => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onToggleSidebar: () => void;
}

const syncText = (s: SyncState): string => {
  if (s.last_error) return 'Sync failed';
  if (!s.last_synced_at) return 'Not synced yet';
  const mins = Math.max(0, Math.floor((Date.now() - new Date(s.last_synced_at).getTime()) / 60000));
  if (mins < 1) return 'Synced just now';
  if (mins < 60) return `Synced ${mins}m ago`;
  const hours = Math.floor(mins / 60);
  return hours < 24 ? `Synced ${hours}h ago` : `Synced ${Math.floor(hours / 24)}d ago`;
};

export const TopBar: React.FC<TopBarProps> = ({ title, syncState, onSyncNow, searchQuery, onSearchChange, onToggleSidebar }) => {
  const [searching, setSearching] = useState(false);
  const [, tick] = useState(0);

  useEffect(() => {
    const t = setInterval(() => tick(n => n + 1), 15000);
    return () => clearInterval(t);
  }, []);

  const searchBox = (autoFocus: boolean) => (
    <div className="relative w-full max-w-md">
      <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input
        type="search"
        autoFocus={autoFocus}
        aria-label="Search bills"
        placeholder="Supplier, BR No, Bill No"
        value={searchQuery}
        onChange={e => onSearchChange(e.target.value)}
        className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-9 text-sm text-slate-900 placeholder-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none focus:ring-1 focus:ring-sky-500"
      />
      {searchQuery && (
        <button
          onClick={() => onSearchChange('')}
          aria-label="Clear search"
          className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center text-slate-400 hover:text-slate-700"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );

  const failed = !!syncState.last_error;

  return (
    <header className="z-20 shrink-0 border-b border-slate-200 bg-white pt-[env(safe-area-inset-top)] print:hidden">
      <div className="flex h-14 items-center gap-2 px-3 sm:px-6 lg:h-16">
        <button
          onClick={onToggleSidebar}
          aria-label="Show or hide the menu"
          className="hidden h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 lg:flex"
        >
          <PanelLeft className="h-5 w-5" />
        </button>

        {searching ? (
          <div className="flex flex-1 items-center gap-1 lg:hidden">
            <button
              onClick={() => {
                setSearching(false);
                onSearchChange('');
              }}
              aria-label="Close search"
              className="flex h-11 w-10 shrink-0 items-center justify-center text-slate-600"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            {searchBox(true)}
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2.5 lg:hidden">
            <img src="/jpm_logo.jpg" alt="" className="h-8 w-8 rounded-full object-cover" />
            <span className="truncate font-heading text-[17px] text-slate-900">{title}</span>
          </div>
        )}
        <div className="hidden flex-1 lg:block">{searchBox(false)}</div>

        {!searching && (
          <button
            onClick={() => setSearching(true)}
            aria-label="Search bills"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-600 active:bg-slate-100 lg:hidden"
          >
            <Search className="h-5 w-5" />
          </button>
        )}
        <button
          onClick={onSyncNow}
          disabled={syncState.is_syncing}
          title={syncState.last_error || 'Get the latest bills from the ERP'}
          aria-label="Sync now"
          className={`flex h-11 min-w-[44px] items-center justify-center gap-2 rounded-xl text-sm font-medium hover:bg-slate-100 lg:h-10 lg:border lg:border-slate-200 lg:px-3 ${
            failed ? 'text-red-600' : 'text-slate-600'
          }`}
        >
          <RefreshCw className={`h-5 w-5 lg:h-4 lg:w-4 ${syncState.is_syncing ? 'animate-spin text-sky-600' : ''}`} />
          <span className="hidden lg:inline">{syncText(syncState)}</span>
        </button>
      </div>
      {failed && (
        <p role="alert" className="border-t border-red-100 bg-red-50 px-4 py-1.5 text-xs font-medium text-red-700">
          ERP sync failed. Showing the last saved data.
        </p>
      )}
    </header>
  );
};

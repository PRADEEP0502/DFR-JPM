import React, { useState, useEffect, useRef } from 'react';
import { Sidebar, BottomNav, NAV_ITEMS, ViewTab } from './components/layout/Sidebar';
import { TopBar } from './components/layout/TopBar';
import { DashboardView } from './components/dashboard/DashboardView';
import { BillRegisterView } from './components/register/BillRegisterView';
import { CriticalA10View } from './components/views/CriticalA10View';
import { ByHolderView } from './components/views/ByHolderView';
import { TallyTrackerView } from './components/views/TallyTrackerView';
import { FilingView } from './components/views/FilingView';
import { LabelsManagerView } from './components/views/LabelsManagerView';
import { CategoryMappingView } from './components/views/CategoryMappingView';
import { ReportsView } from './components/views/ReportsView';
import { ProcessFlowView } from './components/views/ProcessFlowView';
import { AdminSettingsView } from './components/views/AdminSettingsView';
import { LoginView } from './components/auth/LoginView';
import { BillDetailDrawer } from './components/drawers/BillDetailDrawer';
import { HandoverModal } from './components/modals/HandoverModal';
import { dfrService } from './services/dfrService';
import { authService, isTallyTrackerAuthorized, isAdminSettingsAuthorized } from './services/authService';
import { BillRegisterItem, DfrUser, ProcessStage, isDeletedBill } from './types/dfr';
import { RefreshCw, ShieldAlert } from 'lucide-react';

/** Pages that show bills: before the first sync they would show misleading zeros. */
const BILL_TABS: ViewTab[] = ['dashboard', 'register', 'critical', 'by_holder', 'tally', 'filing', 'reports'];

export const App: React.FC = () => {
  const [currentTab, setCurrentTab] = useState<ViewTab>('dashboard');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [currentUser, setCurrentUser] = useState<DfrUser | null>(() => {
    const session = authService.restoreSession();
    return session ? session.user : null;
  });

  const [selectedBill, setSelectedBill] = useState<BillRegisterItem | null>(null);
  const [handoverBill, setHandoverBill] = useState<BillRegisterItem | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [moreOpen, setMoreOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const toastTimer = useRef<number>();

  // Browser / phone back button: closes an open bill first, then returns to the previous page
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      setSelectedBill(null);
      setHandoverBill(null);
      setMoreOpen(false);
      setCurrentTab((e.state?.tab as ViewTab) || 'dashboard');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    mainRef.current?.scrollTo(0, 0);
  }, [currentTab]);

  const openTab = (tab: ViewTab) => {
    setMoreOpen(false);
    if (tab === currentTab) {
      mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    window.history.pushState({ tab }, '');
    setCurrentTab(tab);
  };

  const openBill = (bill: BillRegisterItem) => {
    window.history.pushState({ tab: currentTab, bill: bill.header_id }, '');
    setSelectedBill(bill);
  };

  const closeBill = () => {
    if (window.history.state?.bill) window.history.back();
    else setSelectedBill(null);
  };

  const [registerFilters, setRegisterFilters] = useState<{
    holder: string;
    stage: string;
    band: string;
    label: string;
    nonce: number;
  }>({
    holder: 'ALL',
    stage: 'ALL',
    band: 'ALL',
    label: 'ALL',
    nonce: 0,
  });

  const navigateToRegister = (
    filters: Partial<{ holder: string; stage: string; band: string; label: string }>
  ) => {
    setRegisterFilters(prev => ({
      holder: filters.holder !== undefined ? filters.holder : 'ALL',
      stage: filters.stage !== undefined ? filters.stage : 'ALL',
      band: filters.band !== undefined ? filters.band : 'ALL',
      label: filters.label !== undefined ? filters.label : 'ALL',
      nonce: prev.nonce + 1,
    }));
    openTab('register');
  };

  // Subscribe to service changes and trigger initial live sync
  const [, setTick] = useState(0);

  // Sync as soon as someone is signed in (including right after login)
  const currentUserId = currentUser?.id;
  useEffect(() => {
    if (currentUserId) dfrService.syncErpBillsNow(true).catch(() => {});
  }, [currentUserId]);

  useEffect(() => {
    // Check and restore persistent authenticated session
    const session = authService.restoreSession();
    if (session) {
      setCurrentUser(session.user);
    }

    dfrService.onError(showToast);

    const handleWindowFocus = () => {
      dfrService.syncErpBillsNow(true).catch(() => {});
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        dfrService.syncErpBillsNow(true).catch(() => {});
      }
    };

    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const unsubDfr = dfrService.subscribe(() => {
      setTick(t => t + 1);
    });

    const unsubAuth = authService.subscribe(() => {
      const sess = authService.getCurrentSession();
      setCurrentUser(sess ? sess.user : null);
      setTick(t => t + 1);
    });

    return () => {
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      unsubDfr();
      unsubAuth();
    };
  }, []);

  const users = dfrService.getUsers();
  const bills = dfrService.getBillRegister(true);
  const labels = dfrService.getLabels();
  const alerts = dfrService.getAlerts();
  const syncState = dfrService.getSyncState();
  const waitingForBills = !syncState.last_synced_at && BILL_TABS.includes(currentTab);

  const criticalCount = bills.filter(
    b =>
      !isDeletedBill(b) &&
      b.age_band === 'A-10' &&
      b.bill_status !== 'PAID' &&
      b.bill_status !== 'CLOSED' &&
      b.dfr_status !== 'PAID' &&
      b.dfr_status !== 'TALLY_DONE' &&
      b.tally_status !== 'EXPORTED' &&
      b.tally_status !== 'POSTED'
  ).length;

  const showToast = (msg: string) => {
    setToastMessage(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMessage(null), 3500);
  };

  const handleSyncNow = async () => {
    try {
      const state = await dfrService.syncErpBillsNow(true);
      if (state.last_error) {
        showToast(`Sync warning: ${state.last_error}`);
      } else {
        showToast(`Up to date: ${state.total_count} bills`);
      }
    } catch (err: any) {
      showToast(`Sync failed: ${err.message || 'ERP connection error'}`);
    }
  };

  const handleConfirmHandover = async (toHolderId: string, toStage: ProcessStage, note: string) => {
    if (!handoverBill || !currentUser) return;
    const { header_id, br_no } = handoverBill;
    setHandoverBill(null);
    if (await dfrService.confirmHandover(header_id, toHolderId, toStage, note)) {
      showToast(`${br_no} handed over`);
    }
    setSelectedBill(null);
  };

  const handleAcknowledgeAlert = (alertId: number) => {
    if (!currentUser) return;
    dfrService.acknowledgeAlert(alertId);
  };

  const handleLogout = () => {
    setMoreOpen(false);
    setSelectedBill(null);
    setHandoverBill(null);
    setCurrentTab('dashboard');
    window.history.replaceState({ tab: 'dashboard' }, '');
    authService.logout();
    setCurrentUser(null);
  };

  const navProps = {
    currentTab,
    onSelectTab: openTab,
    criticalCount,
    onLogout: handleLogout,
  };

  // If user is not authenticated, render Login View
  if (!currentUser) {
    return (
      <LoginView
        onLoginSuccess={user => {
          setCurrentUser(user);
          window.history.replaceState({ tab: 'dashboard' }, '');
        }}
      />
    );
  }

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-slate-50 font-sans text-slate-900 print:h-auto print:overflow-visible">
      <Sidebar {...navProps} currentUser={currentUser} isOpen={isSidebarOpen} />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          title={NAV_ITEMS.find(i => i.id === currentTab)?.label || 'DFR'}
          syncState={syncState}
          onSyncNow={handleSyncNow}
          searchQuery={searchQuery}
          onSearchChange={q => {
            setSearchQuery(q);
            if (q.trim() && currentTab !== 'register') openTab('register');
          }}
          onToggleSidebar={() => setIsSidebarOpen(prev => !prev)}
        />

        {/* View Switcher Container */}
        <main ref={mainRef} className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain p-3 sm:p-5 lg:p-6 print:overflow-visible">
          {waitingForBills && (
            <div role="status" className="flex flex-col items-center gap-3 px-4 py-24 text-center text-sm text-slate-600">
              {syncState.last_error ? (
                <>
                  <p>Could not load bills from the ERP.</p>
                  <button
                    onClick={handleSyncNow}
                    className="min-h-[44px] rounded-xl bg-slate-900 px-5 font-semibold text-white hover:bg-slate-800"
                  >
                    Try again
                  </button>
                </>
              ) : (
                <>
                  <RefreshCw className="h-6 w-6 animate-spin text-slate-400" />
                  <p>Loading bills from the ERP…</p>
                </>
              )}
            </div>
          )}
          <div className={`mx-auto max-w-[1600px] ${waitingForBills ? 'hidden' : ''}`}>
          {currentTab === 'dashboard' && (
            <DashboardView
              bills={bills}
              users={users}
              alerts={alerts}
              currentUser={currentUser}
              onSelectTab={openTab}
              onSelectBill={openBill}
              onAcknowledgeAlert={handleAcknowledgeAlert}
              onSelectHolder={holderId => navigateToRegister({ holder: holderId })}
              onSelectStage={stage => navigateToRegister({ stage: stage })}
              onSelectBand={band => navigateToRegister({ band: band })}
            />
          )}

          {currentTab === 'register' && (
            <BillRegisterView
              bills={bills}
              users={users}
              labels={labels}
              searchQuery={searchQuery}
              onSelectBill={openBill}
              initialLabelFilter={registerFilters.label}
              initialHolderFilter={registerFilters.holder}
              initialStageFilter={registerFilters.stage}
              initialBandFilter={registerFilters.band}
              filterNonce={registerFilters.nonce}
            />
          )}

          {currentTab === 'critical' && (
            <CriticalA10View
              bills={bills}
              alerts={alerts}
              currentUser={currentUser}
              onSelectBill={openBill}
              onAcknowledgeAlert={handleAcknowledgeAlert}
            />
          )}

          {currentTab === 'by_holder' && (
            <ByHolderView
              bills={bills}
              users={users}
              onSelectTab={openTab}
              onSelectBill={openBill}
              onSelectHolder={holderId => navigateToRegister({ holder: holderId })}
            />
          )}

          {currentTab === 'tally' && (
            isTallyTrackerAuthorized(currentUser) ? (
              <TallyTrackerView
                bills={bills}
                currentUser={currentUser}
                onSelectBill={openBill}
                onRefresh={() => setTick(t => t + 1)}
              />
            ) : (
              <div className="bg-white rounded-3xl border border-rose-200 p-8 text-center space-y-4 shadow-sm max-w-lg mx-auto my-12 animate-in fade-in zoom-in-95 duration-200">
                <div className="w-16 h-16 rounded-3xl bg-rose-100 text-rose-600 flex items-center justify-center mx-auto shadow-inner">
                  <ShieldAlert className="w-8 h-8" />
                </div>
                <div>
                  <h2 className="text-lg font-black text-slate-900">Access Denied</h2>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Tally Tracker access is strictly restricted to <strong>ACCOUNTS, JMD, MD, MD_MAM,</strong> and <strong>DFR_ADMIN</strong> user accounts only.
                  </p>
                </div>
                <button
                  onClick={() => openTab('dashboard')}
                  className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl transition cursor-pointer"
                >
                  Return to Dashboard
                </button>
              </div>
            )
          )}

          {currentTab === 'filing' && (
            <FilingView
              bills={bills}
              currentUser={currentUser}
              onSelectBill={openBill}
              onRefresh={() => setTick(t => t + 1)}
            />
          )}

          {currentTab === 'process_flow' && <ProcessFlowView />}

          {currentTab === 'labels' && (
            <LabelsManagerView
              labels={labels}
              bills={bills}
              onRefresh={() => setTick(t => t + 1)}
              onSelectLabel={labelId => navigateToRegister({ label: labelId })}
            />
          )}

          {currentTab === 'category_mapping' && (
            <CategoryMappingView
              mappings={dfrService.getCategoryMappings()}
              users={users}
              onRefresh={() => setTick(t => t + 1)}
            />
          )}

          {currentTab === 'reports' && <ReportsView bills={bills} users={users} />}

          {currentTab === 'settings' && (
            isAdminSettingsAuthorized(currentUser) ? (
              <AdminSettingsView
                currentUser={currentUser}
                onRefresh={() => setTick(t => t + 1)}
                bills={bills}
                onSelectBill={openBill}
              />
            ) : (
              <div className="bg-white rounded-3xl border border-rose-200 p-8 text-center space-y-4 shadow-sm max-w-lg mx-auto my-12 animate-in fade-in zoom-in-95 duration-200">
                <div className="w-16 h-16 rounded-3xl bg-rose-100 text-rose-600 flex items-center justify-center mx-auto shadow-inner">
                  <ShieldAlert className="w-8 h-8" />
                </div>
                <div>
                  <h2 className="text-lg font-black text-slate-900">Access Denied</h2>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Admin Settings & Audit Logs are strictly restricted to <strong>MD, JMD, MD_MAM,</strong> and <strong>DFR_ADMIN</strong> user accounts only.
                  </p>
                </div>
                <button
                  onClick={() => openTab('dashboard')}
                  className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl transition cursor-pointer"
                >
                  Return to Dashboard
                </button>
              </div>
            )
          )}
          </div>
        </main>
        <BottomNav {...navProps} currentUser={currentUser} moreOpen={moreOpen} onMoreChange={setMoreOpen} />
      </div>

      {/* Bill Detail Drawer */}
      {selectedBill && (
        <BillDetailDrawer
          bill={bills.find(b => b.header_id === selectedBill.header_id) || selectedBill}
          users={users}
          labels={labels}
          currentUser={currentUser}
          onClose={closeBill}
          onOpenHandover={() => {
            setHandoverBill(selectedBill);
          }}
          onRefresh={() => setTick(t => t + 1)}
        />
      )}

      {/* Handover Checkpoint Modal */}
      {handoverBill && (
        <HandoverModal
          bill={handoverBill}
          users={users}
          currentUser={currentUser}
          onClose={() => setHandoverBill(null)}
          onConfirm={handleConfirmHandover}
        />
      )}

      {toastMessage && (
        <div
          role="status"
          className="fixed inset-x-4 bottom-[calc(72px+env(safe-area-inset-bottom))] z-[60] mx-auto w-fit max-w-sm rounded-xl bg-slate-900 px-4 py-3 text-sm font-medium text-white shadow-lg lg:inset-x-auto lg:bottom-6 lg:right-6"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
};

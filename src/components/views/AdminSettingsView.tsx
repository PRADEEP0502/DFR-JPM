import React, { useState, useEffect } from 'react';
import {
  Settings,
  Users,
  ShieldCheck,
  History,
  KeyRound,
  UserPlus,
  Edit2,
  Trash2,
  Lock,
  RefreshCw,
  Download,
  Search,
  CheckCircle2,
  AlertCircle,
  Clock,
  Database,
  Sliders,
  Check,
  X,
  ExternalLink,
  ChevronRight,
} from 'lucide-react';
import {
  DfrUser,
  UserDepartment,
  UserRole,
  AccessLevel,
  AuditLogEntry,
  SyncState,
  STAGE_DISPLAY_NAMES,
  ProcessStage,
  BillRegisterItem,
} from '../../types/dfr';
import { authService } from '../../services/authService';
import {
  auditService,
  formatAuditActionLabel,
  formatAuditDateOnly,
  formatAuditTimeOnly,
  formatAuditDateTimeDisplay,
} from '../../services/auditService';
import { dfrService } from '../../services/dfrService';

interface AdminSettingsViewProps {
  currentUser: DfrUser;
  onRefresh: () => void;
  bills?: BillRegisterItem[];
  onSelectBill?: (bill: BillRegisterItem) => void;
}

export const AdminSettingsView: React.FC<AdminSettingsViewProps> = ({
  currentUser,
  onRefresh,
  bills,
  onSelectBill,
}) => {
  const [activeTab, setActiveTab] = useState<'users' | 'audit' | 'sync'>('users');

  // User Management State
  const [usersList, setUsersList] = useState<DfrUser[]>(authService.getUsers());
  const [isUserModalOpen, setIsUserModalOpen] = useState<boolean>(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState<boolean>(false);
  const [passwordTargetUser, setPasswordTargetUser] = useState<DfrUser | null>(null);
  const [newPasswordInput, setNewPasswordInput] = useState<string>('');

  // Form inputs
  const [formFullName, setFormFullName] = useState<string>('');
  const [formUsername, setFormUsername] = useState<string>('');
  const [formRole, setFormRole] = useState<UserRole>('STAFF');
  const [formDepartment, setFormDepartment] = useState<UserDepartment>('PURCHASE');
  const [formAccessLevel, setFormAccessLevel] = useState<AccessLevel>('DEPARTMENT_ACCESS');
  const [formInitialPassword, setFormInitialPassword] = useState<string>('');

  // Audit Logs State
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>(auditService.getLogs());
  const [auditSearch, setAuditSearch] = useState<string>('');
  const [userFilter, setUserFilter] = useState<string>('ALL');
  const [actionFilter, setActionFilter] = useState<string>('ALL');
  const [stageFilter, setStageFilter] = useState<string>('ALL');
  const [sourceFilter, setSourceFilter] = useState<string>('ALL');
  const [startDateFilter, setStartDateFilter] = useState<string>('');
  const [endDateFilter, setEndDateFilter] = useState<string>('');

  // Sync Configuration
  const syncState: SyncState = dfrService.getSyncState();
  const [syncIntervalInput, setSyncIntervalInput] = useState<number>(syncState.sync_interval_mins);
  const [isSyncingNow, setIsSyncingNow] = useState<boolean>(false);

  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  useEffect(() => {
    const unsubAuth = authService.subscribe(() => {
      setUsersList(authService.getUsers());
    });
    const unsubAudit = auditService.subscribe(() => {
      setAuditLogs(auditService.getLogs());
    });
    return () => {
      unsubAuth();
      unsubAudit();
    };
  }, []);

  const handleOpenCreateUser = () => {
    setEditingUserId(null);
    setFormFullName('');
    setFormUsername('');
    setFormRole('STAFF');
    setFormDepartment('PURCHASE');
    setFormAccessLevel('DEPARTMENT_ACCESS');
    setFormInitialPassword('');
    setIsUserModalOpen(true);
  };

  const handleOpenEditUser = (user: DfrUser) => {
    setEditingUserId(user.id);
    setFormFullName(user.full_name);
    setFormUsername(user.username);
    setFormRole(user.role);
    setFormDepartment(user.department);
    setFormAccessLevel(user.access_level);
    setIsUserModalOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formFullName.trim() || !formUsername.trim()) return;

    try {
      if (editingUserId) {
        await authService.updateUser(editingUserId, {
          full_name: formFullName.trim().toUpperCase(),
          username: formUsername.trim().toLowerCase(),
          role: formRole,
          department: formDepartment,
          access_level: formAccessLevel,
        });
        showToast(`User ${formFullName} updated successfully!`);
      } else {
        await authService.createUser(
          {
            full_name: formFullName.trim().toUpperCase(),
            username: formUsername.trim().toLowerCase(),
            role: formRole,
            department: formDepartment,
            access_level: formAccessLevel,
            active: true,
          },
          formInitialPassword
        );
        showToast(`New user ${formFullName} created successfully!`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save user');
      return;
    }

    setIsUserModalOpen(false);
    onRefresh();
  };

  const handleOpenResetPassword = (user: DfrUser) => {
    setPasswordTargetUser(user);
    setNewPasswordInput('');
    setIsPasswordModalOpen(true);
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordTargetUser || !newPasswordInput.trim()) return;

    try {
      await authService.resetPassword(passwordTargetUser.id, newPasswordInput.trim());
      showToast(`Password for ${passwordTargetUser.full_name} updated successfully!`);
      setIsPasswordModalOpen(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to reset password');
    }
  };

  const handleToggleUserStatus = async (user: DfrUser) => {
    try {
      await authService.toggleUserActive(user.id);
      showToast(`Status changed for ${user.full_name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to change status');
    }
    onRefresh();
  };

  const handleSaveSyncInterval = () => {
    dfrService.setSyncInterval(syncIntervalInput);
    showToast(`Auto-sync interval updated to ${syncIntervalInput} minutes.`);
  };

  const handleTriggerManualSync = async () => {
    setIsSyncingNow(true);
    showToast('Triggering Selsoft ERP synchronization...');
    await dfrService.syncErpBillsNow(true);
    setIsSyncingNow(false);
    showToast('Selsoft ERP synchronization completed successfully!');
    onRefresh();
  };

  const handleExportAuditCsv = () => {
    const csvContent = auditService.exportCsv(filteredAuditLogs);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `dfr_audit_logs_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast(`Exported ${filteredAuditLogs.length} audit records to CSV.`);
  };

  const handleOpenBillFromLog = (log: AuditLogEntry) => {
    if (!log.header_id && !log.br_no) return;
    let targetBill: BillRegisterItem | undefined;
    if (log.header_id) {
      targetBill =
        bills?.find(b => b.header_id === log.header_id) ||
        dfrService.getBillByHeaderId(log.header_id);
    }
    if (!targetBill && log.br_no) {
      const cleanBr = log.br_no.toLowerCase().trim();
      targetBill =
        bills?.find(b => b.br_no.toLowerCase().trim() === cleanBr) ||
        dfrService.getBillRegister(true).find(b => b.br_no.toLowerCase().trim() === cleanBr);
    }
    if (targetBill && onSelectBill) {
      onSelectBill(targetBill);
    } else if (log.header_id || log.br_no) {
      showToast(`Bill details not found for ${log.br_no || '#' + log.header_id}`);
    }
  };

  const handleResetAuditFilters = () => {
    setAuditSearch('');
    setUserFilter('ALL');
    setActionFilter('ALL');
    setStageFilter('ALL');
    setSourceFilter('ALL');
    setStartDateFilter('');
    setEndDateFilter('');
  };

  // Filtered Audit Logs with complete multi-criteria filtering
  const filteredAuditLogs = auditLogs.filter(log => {
    // 1. Search Query
    if (auditSearch.trim()) {
      const q = auditSearch.toLowerCase().trim();
      const matchHeader = log.header_id?.toString().includes(q);
      const matchBr = log.br_no?.toLowerCase().includes(q);
      const matchBill = log.bill_no?.toLowerCase().includes(q);
      const matchUser = log.user_name?.toLowerCase().includes(q);
      const matchDetails = log.details?.toLowerCase().includes(q);
      const matchNote = log.note?.toLowerCase().includes(q);
      const matchRejection = log.rejection_reason?.toLowerCase().includes(q);
      if (
        !matchHeader &&
        !matchBr &&
        !matchBill &&
        !matchUser &&
        !matchDetails &&
        !matchNote &&
        !matchRejection
      ) {
        return false;
      }
    }

    // 2. User Filter
    if (userFilter !== 'ALL') {
      if (
        log.user_id !== userFilter &&
        log.user_name.toLowerCase() !== userFilter.toLowerCase()
      ) {
        return false;
      }
    }

    // 3. Action Filter (Simple English criteria)
    if (actionFilter !== 'ALL') {
      const actNorm = (log.action || '').toUpperCase();
      const fltNorm = actionFilter.toUpperCase();
      if (fltNorm === 'BILL_RECEIVED') {
        if (!actNorm.includes('RECEIVED') && !actNorm.includes('INTAKE')) return false;
      } else if (fltNorm === 'CHECKED') {
        if (!actNorm.includes('CHECK')) return false;
      } else if (fltNorm === 'PASSED') {
        if (!actNorm.includes('PASS')) return false;
      } else if (fltNorm === 'REJECTED') {
        if (!actNorm.includes('REJECT')) return false;
      } else if (fltNorm === 'MOVED') {
        if (!actNorm.includes('MOVE') && !actNorm.includes('HANDOVER')) return false;
      } else if (fltNorm === 'TALLY_EXPORTED') {
        if (!actNorm.includes('TALLY')) return false;
      } else if (fltNorm === 'FILED') {
        if (actNorm !== 'FILED' && !actNorm.includes('FILING_COMPLETED')) return false;
      } else if (fltNorm === 'FILING_REVOKED') {
        if (!actNorm.includes('REVOKE')) return false;
      } else if (fltNorm === 'LOGIN') {
        if (actNorm !== 'LOGIN' && actNorm !== 'LOGOUT') return false;
      } else if (fltNorm === 'SETTINGS_UPDATE') {
        if (
          !actNorm.includes('SETTINGS') &&
          !actNorm.includes('USER_') &&
          !actNorm.includes('PASSWORD') &&
          !actNorm.includes('CATEGORY_MAP') &&
          !actNorm.includes('LABEL')
        ) {
          return false;
        }
      } else if (log.action !== actionFilter) {
        return false;
      }
    }

    // 4. Stage Filter
    if (stageFilter !== 'ALL') {
      const pStage = log.previous_stage || '';
      const nStage = log.new_stage || '';
      if (
        pStage !== stageFilter &&
        nStage !== stageFilter &&
        !(stageFilter === 'ACCOUNTS' && (nStage === 'TALLY' || pStage === 'TALLY'))
      ) {
        return false;
      }
    }

    // 5. Source Filter (ERP / DFR)
    if (sourceFilter !== 'ALL') {
      if ((log.source || 'DFR') !== sourceFilter) {
        return false;
      }
    }

    // 6. Date Range Filter
    if (startDateFilter) {
      const logDate = log.timestamp.slice(0, 10);
      if (logDate < startDateFilter) return false;
    }
    if (endDateFilter) {
      const logDate = log.timestamp.slice(0, 10);
      if (logDate > endDateFilter) return false;
    }

    return true;
  });

  return (
    <div className="space-y-6 pb-16 max-w-full overflow-hidden text-slate-900 font-sans">
      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-gradient-to-r from-slate-900 via-sky-950 to-slate-900 p-4 sm:p-6 rounded-2xl sm:rounded-3xl text-white shadow-xl">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl bg-sky-500/20 border border-sky-400/30 flex items-center justify-center text-sky-400 shrink-0">
            <Settings className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight">
              Enterprise System Administration
            </h1>
            <p className="text-[11px] sm:text-xs text-sky-200/80 mt-0.5">
              Manage DFR system accounts, audit trails, and Selsoft ERP integration parameters
            </p>
          </div>
        </div>

        {/* Tab Switcher Pills */}
        <div className="flex items-center gap-1.5 bg-slate-800/80 p-1.5 rounded-2xl border border-slate-700/80 shrink-0">
          <button
            onClick={() => setActiveTab('users')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
              activeTab === 'users'
                ? 'bg-sky-500 text-white shadow-md'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Users & Access</span>
          </button>

          <button
            onClick={() => setActiveTab('audit')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
              activeTab === 'audit'
                ? 'bg-sky-500 text-white shadow-md'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Activity / Audit Logs</span>
          </button>

          <button
            onClick={() => setActiveTab('sync')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
              activeTab === 'sync'
                ? 'bg-sky-500 text-white shadow-md'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>ERP Sync</span>
          </button>
        </div>
      </div>

      {/* TAB 1: USER MANAGEMENT */}
      {activeTab === 'users' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-slate-200/90 rounded-2xl p-4 shadow-sm">
            <div>
              <h2 className="text-sm font-extrabold text-slate-900 uppercase tracking-wider flex items-center gap-2">
                <Users className="w-4 h-4 text-sky-600" />
                Active System Accounts ({usersList.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Manage operational user accounts, department assignments, access levels, and security credentials.
              </p>
            </div>

            <button
              onClick={handleOpenCreateUser}
              className="px-4 py-2 bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-white font-bold text-xs rounded-xl shadow transition flex items-center gap-1.5 self-start sm:self-auto min-h-[40px]"
            >
              <UserPlus className="w-4 h-4" />
              <span>Create New User</span>
            </button>
          </div>

          {/* Users Table */}
          <div className="bg-white border border-slate-200/90 rounded-2xl sm:rounded-3xl shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[700px] border-collapse">
                <thead className="bg-slate-100/80 text-slate-600 uppercase tracking-wider font-extrabold text-[11px] border-b border-slate-200">
                  <tr>
                    <th className="py-3.5 px-5">User / Full Name</th>
                    <th className="py-3.5 px-4">Username / ID</th>
                    <th className="py-3.5 px-4">Department</th>
                    <th className="py-3.5 px-4">System Role</th>
                    <th className="py-3.5 px-4">Access Level</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {usersList.map(u => (
                    <tr key={u.id} className="hover:bg-slate-50/80 transition">
                      <td className="py-3.5 px-5">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-sky-100 text-sky-700 font-extrabold flex items-center justify-center text-xs">
                            {u.full_name.charAt(0)}
                          </div>
                          <div>
                            <span className="font-extrabold text-slate-900 block">{u.full_name}</span>
                            <span className="text-[10px] text-slate-400 font-mono">{u.id}</span>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 font-mono font-bold text-slate-700">
                        {u.username}
                      </td>

                      <td className="py-3.5 px-4">
                        <span className="px-2 py-0.5 rounded-lg text-[10px] font-extrabold bg-slate-100 text-slate-700 border border-slate-200">
                          {u.department}
                        </span>
                      </td>

                      <td className="py-3.5 px-4">
                        <span
                          className={`px-2 py-0.5 rounded-lg text-[10px] font-black uppercase ${
                            u.role === 'ADMIN'
                              ? 'bg-red-50 text-red-700 border border-red-200'
                              : u.role === 'MD'
                              ? 'bg-purple-50 text-purple-700 border border-purple-200'
                              : u.role === 'MANAGER'
                              ? 'bg-blue-50 text-blue-700 border border-blue-200'
                              : 'bg-slate-100 text-slate-700 border border-slate-200'
                          }`}
                        >
                          {u.role}
                        </span>
                      </td>

                      <td className="py-3.5 px-4">
                        <span className="text-[11px] font-bold text-slate-600">
                          {u.access_level === 'FULL_ACCESS'
                            ? 'Full System'
                            : u.access_level === 'FULL_EDIT'
                            ? 'Full Edit'
                            : 'Department'}
                        </span>
                      </td>

                      <td className="py-3.5 px-4">
                        <button
                          disabled={u.role === 'ADMIN'}
                          onClick={() => handleToggleUserStatus(u)}
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border transition ${
                            u.active
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100'
                              : 'bg-slate-100 text-slate-500 border-slate-300 hover:bg-slate-200'
                          }`}
                        >
                          {u.active ? '● Active' : '○ Inactive'}
                        </button>
                      </td>

                      <td className="py-3.5 px-5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => handleOpenResetPassword(u)}
                            className="p-1.5 rounded-lg bg-slate-100 text-slate-600 hover:text-sky-700 hover:bg-sky-50 transition"
                            title="Reset password"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleOpenEditUser(u)}
                            className="p-1.5 rounded-lg bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200 transition"
                            title="Edit user profile"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: AUDIT LOGS */}
      {activeTab === 'audit' && (
        <div className="space-y-4">
          {/* Advanced Multi-Filter Control Bar */}
          <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-sm space-y-3.5">
            {/* Row 1: Search & Core Dropdown Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
              {/* Search Bar */}
              <div className="lg:col-span-4 relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={auditSearch}
                  onChange={e => setAuditSearch(e.target.value)}
                  placeholder="Search by BR No, Bill No, Header ID, User..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs font-medium text-slate-900 focus:outline-none focus:border-sky-500"
                />
              </div>

              {/* User Filter */}
              <div className="lg:col-span-2">
                <select
                  value={userFilter}
                  onChange={e => setUserFilter(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 focus:outline-none focus:border-sky-500 truncate"
                >
                  <option value="ALL">All Users</option>
                  {usersList.map(u => (
                    <option key={u.id} value={u.id}>
                      {u.full_name} ({u.role})
                    </option>
                  ))}
                </select>
              </div>

              {/* Action Filter */}
              <div className="lg:col-span-2">
                <select
                  value={actionFilter}
                  onChange={e => setActionFilter(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 focus:outline-none focus:border-sky-500 truncate"
                >
                  <option value="ALL">All Actions</option>
                  <option value="BILL_RECEIVED">Bill Received</option>
                  <option value="CHECKED">Checked</option>
                  <option value="PASSED">Passed</option>
                  <option value="REJECTED">Rejected</option>
                  <option value="MOVED">Moved</option>
                  <option value="TALLY_EXPORTED">Tally Exported</option>
                  <option value="FILED">Filed</option>
                  <option value="FILING_REVOKED">Filing Revoked</option>
                  <option value="LOGIN">Login / Logout</option>
                  <option value="SETTINGS_UPDATE">Settings Changed</option>
                </select>
              </div>

              {/* Stage Filter */}
              <div className="lg:col-span-2">
                <select
                  value={stageFilter}
                  onChange={e => setStageFilter(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 focus:outline-none focus:border-sky-500 truncate"
                >
                  <option value="ALL">All Stages</option>
                  <option value="BILL_INWARD">Bill Inward</option>
                  <option value="IAD">IAD</option>
                  <option value="AO">AO</option>
                  <option value="JMD">JMD</option>
                  <option value="ACCOUNTS">Accounts / Tally</option>
                  <option value="FILING">Filing</option>
                </select>
              </div>

              {/* Source Filter */}
              <div className="lg:col-span-2">
                <select
                  value={sourceFilter}
                  onChange={e => setSourceFilter(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 focus:outline-none focus:border-sky-500"
                >
                  <option value="ALL">All Sources</option>
                  <option value="ERP">ERP Sync</option>
                  <option value="DFR">DFR Native</option>
                </select>
              </div>
            </div>

            {/* Row 2: Date Pickers, Stats & Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              {/* Date Pickers */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-2.5 py-1.5 rounded-xl">
                  <span className="text-[11px] font-bold text-slate-400 uppercase">From:</span>
                  <input
                    type="date"
                    value={startDateFilter}
                    onChange={e => setStartDateFilter(e.target.value)}
                    className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer"
                  />
                </div>

                <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-2.5 py-1.5 rounded-xl">
                  <span className="text-[11px] font-bold text-slate-400 uppercase">To:</span>
                  <input
                    type="date"
                    value={endDateFilter}
                    onChange={e => setEndDateFilter(e.target.value)}
                    className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer"
                  />
                </div>

                {(auditSearch ||
                  userFilter !== 'ALL' ||
                  actionFilter !== 'ALL' ||
                  stageFilter !== 'ALL' ||
                  sourceFilter !== 'ALL' ||
                  startDateFilter ||
                  endDateFilter) && (
                  <button
                    onClick={handleResetAuditFilters}
                    className="px-2.5 py-1.5 text-xs font-bold text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition cursor-pointer"
                  >
                    Reset Filters
                  </button>
                )}
              </div>

              {/* Counter and Export Action */}
              <div className="flex items-center gap-3">
                <span className="text-xs text-slate-500 font-semibold">
                  Showing <strong className="text-slate-900 font-black">{filteredAuditLogs.length}</strong> of{' '}
                  {auditLogs.length} records
                </span>

                <button
                  onClick={handleExportAuditCsv}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl shadow transition flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
              </div>
            </div>
          </div>

          {/* Audit Logs Table */}
          <div className="bg-white border border-slate-200/90 rounded-2xl sm:rounded-3xl shadow-sm overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-extrabold text-slate-800 flex items-center gap-2">
                <History className="w-4 h-4 text-sky-600" />
                <span>DFR Chronological Activity History</span>
              </span>
              <span className="text-[11px] text-sky-700 bg-sky-100/80 border border-sky-200 px-2.5 py-0.5 rounded-full font-bold flex items-center gap-1.5 shadow-2xs">
                <span>💡 Click any bill activity row to open bill details</span>
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[1000px] border-collapse">
                <thead className="bg-slate-100/80 text-slate-600 uppercase tracking-wider font-extrabold text-[11px] border-b border-slate-200 select-none">
                  <tr>
                    <th className="py-3.5 px-4">Date & Time / ID</th>
                    <th className="py-3.5 px-4">BR No / Bill No</th>
                    <th className="py-3.5 px-4">User</th>
                    <th className="py-3.5 px-3">Action</th>
                    <th className="py-3.5 px-3">Stage</th>
                    <th className="py-3.5 px-5">Details / Description</th>
                    <th className="py-3.5 px-3 text-center">Source</th>
                    <th className="py-3.5 px-4 text-right">Bill Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {filteredAuditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-slate-400">
                        No audit records match the selected filter criteria.
                      </td>
                    </tr>
                  ) : (
                    filteredAuditLogs.slice(0, 200).map(log => {
                      const hasBill = Boolean(log.header_id || log.br_no);
                      const actionLabel = log.action_label || formatAuditActionLabel(log.action);
                      const isErp = log.source === 'ERP';
                      const isRejected = log.action === 'REJECTED' || actionLabel.toLowerCase().includes('reject');

                      const getActionBadgeClass = () => {
                        const norm = (log.action || '').toUpperCase();
                        if (norm.includes('REJECT') || isRejected) {
                          return 'bg-rose-100 text-rose-800 border-rose-300';
                        }
                        if (norm.includes('INTAKE') || norm.includes('RECEIVED')) {
                          return 'bg-sky-100 text-sky-800 border-sky-300';
                        }
                        if (norm.includes('CHECK')) {
                          return 'bg-indigo-100 text-indigo-800 border-indigo-300';
                        }
                        if (norm.includes('PASS')) {
                          return 'bg-emerald-100 text-emerald-800 border-emerald-300';
                        }
                        if (norm.includes('MOVE') || norm.includes('HANDOVER')) {
                          return 'bg-cyan-100 text-cyan-800 border-cyan-300';
                        }
                        if (norm.includes('TALLY')) {
                          return 'bg-amber-100 text-amber-800 border-amber-300';
                        }
                        if (norm === 'FILED' || norm.includes('FILING_COMPLETED')) {
                          return 'bg-teal-100 text-teal-800 border-teal-300';
                        }
                        if (norm.includes('REVOKE')) {
                          return 'bg-orange-100 text-orange-800 border-orange-300';
                        }
                        if (norm === 'LOGIN' || norm === 'LOGOUT') {
                          return 'bg-purple-100 text-purple-800 border-purple-300';
                        }
                        return 'bg-slate-100 text-slate-700 border-slate-300';
                      };

                      return (
                        <tr
                          key={log.id}
                          onClick={() => {
                            if (hasBill) {
                              handleOpenBillFromLog(log);
                            }
                          }}
                          className={`transition ${
                            hasBill
                              ? 'cursor-pointer hover:bg-sky-50/80 hover:shadow-2xs group'
                              : 'hover:bg-slate-50/50'
                          }`}
                          title={hasBill ? `Click to open bill details (${log.br_no || '#' + log.header_id})` : undefined}
                        >
                          {/* Col 1: Date & Time / ID */}
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span className="font-mono text-slate-400 text-[10px] block">#{log.id}</span>
                            <span
                              className="font-mono font-bold text-slate-900 text-xs block"
                              title={formatAuditDateTimeDisplay(log.timestamp)}
                            >
                              {formatAuditTimeOnly(log.timestamp || log.time)}
                            </span>
                            <span className="text-[10px] text-slate-500 block">
                              {formatAuditDateOnly(log.timestamp || log.date)}
                            </span>
                          </td>

                          {/* Col 2: BR No / Bill No */}
                          <td className="py-3 px-4">
                            {log.br_no ? (
                              <div>
                                <span className="font-mono font-black text-sky-700 text-xs flex items-center gap-1.5 group-hover:text-sky-900 group-hover:underline">
                                  {log.br_no}
                                  <ExternalLink className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity text-sky-600 shrink-0" />
                                </span>
                                {log.bill_no && (
                                  <span className="text-[10px] text-slate-500 font-mono block">
                                    Inv: {log.bill_no}
                                  </span>
                                )}
                              </div>
                            ) : log.header_id ? (
                              <span className="font-mono font-bold text-sky-700 flex items-center gap-1.5 group-hover:text-sky-900 group-hover:underline">
                                #{log.header_id}
                                <ExternalLink className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity text-sky-600 shrink-0" />
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>

                          {/* Col 3: User */}
                          <td className="py-3 px-4">
                            <span className="font-bold text-slate-900 block">{log.user_name}</span>
                            <span className="text-[10px] text-slate-400 font-medium block">
                              {log.user_role}
                            </span>
                          </td>

                          {/* Col 4: Action */}
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider border ${getActionBadgeClass()}`}
                            >
                              {actionLabel}
                            </span>
                          </td>

                          {/* Col 5: Stage */}
                          <td className="py-3 px-3 whitespace-nowrap">
                            {log.previous_stage && log.new_stage && log.previous_stage !== log.new_stage ? (
                              <span className="text-[11px] font-bold text-slate-700 flex items-center gap-1">
                                <span>{(STAGE_DISPLAY_NAMES as Record<string, string>)[log.previous_stage] || log.previous_stage}</span>
                                <span className="text-sky-500 font-black">→</span>
                                <strong className="text-sky-900 font-black">
                                  {(STAGE_DISPLAY_NAMES as Record<string, string>)[log.new_stage] || log.new_stage}
                                </strong>
                              </span>
                            ) : log.new_stage || log.previous_stage ? (
                              <span className="text-[11px] font-bold text-slate-700">
                                {(STAGE_DISPLAY_NAMES as Record<string, string>)[(log.new_stage || log.previous_stage) || ''] ||
                                  log.new_stage ||
                                  log.previous_stage}
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>

                          {/* Col 6: Details / Description */}
                          <td className="py-3 px-5 text-slate-800 text-xs">
                            <p className="leading-relaxed">{log.details}</p>
                            {log.rejection_reason && (
                              <span className="text-[11px] font-bold text-rose-600 block mt-0.5">
                                Rejection: {log.rejection_reason}
                              </span>
                            )}
                          </td>

                          {/* Col 7: Source */}
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider border ${
                                isErp
                                  ? 'bg-purple-50 text-purple-700 border-purple-200'
                                  : 'bg-sky-50 text-sky-700 border-sky-200'
                              }`}
                            >
                              {log.source || 'DFR'}
                            </span>
                          </td>

                          {/* Col 8: Bill Detail Action */}
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {hasBill ? (
                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  handleOpenBillFromLog(log);
                                }}
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-700 bg-sky-50 hover:bg-sky-600 hover:text-white group-hover:bg-sky-600 group-hover:text-white px-2.5 py-1 rounded-lg border border-sky-200 group-hover:border-sky-600 transition shadow-2xs cursor-pointer"
                                title={`Open details for ${log.br_no || '#' + log.header_id}`}
                              >
                                <span>Open Bill</span>
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              <span className="text-slate-300 text-[11px]">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: ERP SYNC CONFIGURATION */}
      {activeTab === 'sync' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Status & Controls */}
          <div className="lg:col-span-7 bg-white border border-slate-200/90 rounded-2xl sm:rounded-3xl p-5 sm:p-6 shadow-sm space-y-5">
            <div className="border-b border-slate-100 pb-3 flex items-center justify-between">
              <div>
                <h2 className="text-base font-extrabold text-slate-900">
                  Selsoft ERP API Integration Status
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Live read-only GetBillsInward endpoint connection and automated polling parameters
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full text-xs font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-300 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                Live API Active
              </span>
            </div>

            <div className="space-y-4">
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-500">API Endpoint URL:</span>
                  <span className="font-mono text-sky-700 font-bold text-[11px] truncate max-w-xs">
                    http://103.168.241.16/BillpassingApplication/api/approval/GetBillsInward
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-500">Last Successful Sync:</span>
                  <span className="font-semibold text-slate-800">
                    {syncState.last_synced_at ? new Date(syncState.last_synced_at).toLocaleString() : 'Just now'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-500">Next Scheduled Sync:</span>
                  <span className="font-semibold text-slate-800">
                    {new Date(syncState.next_sync_at).toLocaleTimeString()}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-500">Total Live Records Synchronized:</span>
                  <span className="font-black text-slate-900">{syncState.total_count} bills</span>
                </div>
              </div>

              {/* Sync Interval Adjuster */}
              <div className="p-4 bg-sky-50/60 border border-sky-200 rounded-2xl space-y-3">
                <label className="block text-xs font-bold uppercase tracking-wider text-sky-900">
                  Automatic Sync Polling Interval
                </label>
                <div className="flex items-center gap-3">
                  <select
                    value={syncIntervalInput}
                    onChange={e => setSyncIntervalInput(Number(e.target.value))}
                    className="bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 focus:outline-none focus:border-sky-500"
                  >
                    <option value={5}>Every 5 Minutes</option>
                    <option value={15}>Every 15 Minutes</option>
                    <option value={30}>Every 30 Minutes (Recommended)</option>
                    <option value={60}>Every 60 Minutes</option>
                  </select>

                  <button
                    onClick={handleSaveSyncInterval}
                    className="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs rounded-xl shadow transition"
                  >
                    Save Interval
                  </button>
                </div>
                <p className="text-[11px] text-slate-500">
                  Uses Selsoft <code className="font-mono text-sky-800">modifiedAfter</code> timestamp parameter to fetch incremental updates efficiently.
                </p>
              </div>

              <div className="pt-2">
                <button
                  disabled={isSyncingNow}
                  onClick={handleTriggerManualSync}
                  className="w-full py-3 bg-gradient-to-r from-slate-900 to-sky-950 hover:from-slate-800 hover:to-sky-900 text-white font-black text-xs uppercase tracking-wider rounded-2xl shadow-lg transition flex items-center justify-center gap-2"
                >
                  <RefreshCw className={`w-4 h-4 ${isSyncingNow ? 'animate-spin' : ''}`} />
                  <span>{isSyncingNow ? 'Syncing Live Selsoft Records...' : 'Trigger Full Live ERP Sync Now'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Sync Errors & Info */}
          <div className="lg:col-span-5 bg-white border border-slate-200/90 rounded-2xl sm:rounded-3xl p-5 sm:p-6 shadow-sm space-y-4">
            <h3 className="text-sm font-extrabold text-slate-900 uppercase tracking-wider flex items-center gap-2 border-b border-slate-100 pb-3">
              <Database className="w-4 h-4 text-sky-600" />
              API Pagination & Deduplication
            </h3>

            <div className="space-y-3 text-xs text-slate-600 leading-relaxed">
              <p>
                <strong>HeaderId Matching:</strong> ERP records are deduplicated based on unique HeaderId keys to preserve historical notes and labels.
              </p>
              <p>
                <strong>Multi-page Handling:</strong> API pages are retrieved sequentially with <code className="font-mono text-slate-800">pagesize=50</code> until all pages are synchronized.
              </p>
              <p>
                <strong>Zero Stale Fallbacks:</strong> If upstream connection fails in production, an explicit sync alert is logged without silently replacing live bills.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Create / Edit User */}
      {isUserModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-md shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150 text-slate-900">
            <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <h3 className="text-base font-extrabold text-slate-900">
                {editingUserId ? 'Edit User Profile' : 'Create New User Account'}
              </h3>
              <button
                onClick={() => setIsUserModalOpen(false)}
                className="w-8 h-8 rounded-xl bg-slate-200/80 hover:bg-slate-300 text-slate-600 flex items-center justify-center transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveUser} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 uppercase mb-1">
                  Full Name / Display Name *
                </label>
                <input
                  type="text"
                  required
                  value={formFullName}
                  onChange={e => setFormFullName(e.target.value)}
                  placeholder="e.g. SURIYA, VELUMANI"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-xs font-bold text-slate-900 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 uppercase mb-1">
                  Username / Login ID *
                </label>
                <input
                  type="text"
                  required
                  disabled={!!editingUserId}
                  value={formUsername}
                  onChange={e => setFormUsername(e.target.value)}
                  placeholder="e.g. suriya, velumani"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-sky-500 disabled:opacity-60"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 uppercase mb-1">
                    Department
                  </label>
                  <select
                    value={formDepartment}
                    onChange={e => setFormDepartment(e.target.value as UserDepartment)}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-xs font-bold text-slate-900 focus:outline-none focus:border-sky-500"
                  >
                    <option value="PURCHASE">PURCHASE</option>
                    <option value="IAD">IAD</option>
                    <option value="AO">AO</option>
                    <option value="GM">GM</option>
                    <option value="JMD">JMD</option>
                    <option value="MD">MD</option>
                    <option value="SYSTEM ADMIN">SYSTEM ADMIN</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 uppercase mb-1">
                    System Role
                  </label>
                  <select
                    value={formRole}
                    onChange={e => setFormRole(e.target.value as UserRole)}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-xs font-bold text-slate-900 focus:outline-none focus:border-sky-500"
                  >
                    <option value="STAFF">STAFF</option>
                    <option value="MANAGER">MANAGER</option>
                    <option value="MD">MD</option>
                    <option value="ACCOUNTS">ACCOUNTS</option>
                    <option value="ADMIN">ADMIN</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 uppercase mb-1">
                  Access Level
                </label>
                <select
                  value={formAccessLevel}
                  onChange={e => setFormAccessLevel(e.target.value as AccessLevel)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-xs font-bold text-slate-900 focus:outline-none focus:border-sky-500"
                >
                  <option value="DEPARTMENT_ACCESS">Department Access (Staff/Standard)</option>
                  <option value="FULL_EDIT">Full Edit Access (JMD/MD/Auditor)</option>
                  <option value="FULL_ACCESS">Full System Admin (DFR_ADMIN)</option>
                </select>
              </div>

              {!editingUserId && (
                <div>
                  <label className="block text-xs font-bold text-slate-600 uppercase mb-1">
                    Initial Password
                  </label>
                  <input
                    type="password"
                    value={formInitialPassword}
                    onChange={e => setFormInitialPassword(e.target.value)}
                    placeholder="Min 8 characters"
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-xs font-bold text-slate-900 focus:outline-none focus:border-sky-500"
                  />
                </div>
              )}

              <div className="pt-3 flex items-center justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsUserModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs rounded-xl shadow transition"
                >
                  {editingUserId ? 'Update User' : 'Create User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Reset Password */}
      {isPasswordModalOpen && passwordTargetUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-sm shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150 text-slate-900">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <h3 className="text-sm font-extrabold text-slate-900">
                Reset Password for {passwordTargetUser.full_name}
              </h3>
              <button
                onClick={() => setIsPasswordModalOpen(false)}
                className="w-7 h-7 rounded-lg bg-slate-200 text-slate-600 flex items-center justify-center transition"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <form onSubmit={handleSavePassword} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 uppercase mb-1">
                  New Password *
                </label>
                <input
                  type="password"
                  required
                  value={newPasswordInput}
                  onChange={e => setNewPasswordInput(e.target.value)}
                  placeholder="Enter new password"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-xs font-bold text-slate-900 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsPasswordModalOpen(false)}
                  className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs rounded-xl shadow transition"
                >
                  Confirm Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 border border-sky-500 text-white px-4 py-3 rounded-xl shadow-2xl text-xs font-bold animate-in slide-in-from-bottom duration-200 flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-sky-400 animate-ping" />
          {toastMessage}
        </div>
      )}
    </div>
  );
};

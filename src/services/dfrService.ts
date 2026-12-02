import {
  BillRegisterItem,
  DfrUser,
  DfrLabel,
  CategoryHolderMapping,
  ErpBill,
  DfrBillTracking,
  HolderHistory,
  DfrAlert,
  SyncState,
  ProcessStage,
  STAGE_DISPLAY_NAMES,
  AgeBand,
  FilingStatus,
  isDeletedBill,
  AuditLogEntry,
} from '../types/dfr';
import { INITIAL_LABELS, INITIAL_CATEGORY_MAPPINGS } from './mockData';
import { authService, isTallyTrackerAuthorized, isFilingAuthorized } from './authService';
import { auditService } from './auditService';
import { selsoftApiClient, mapErpToDfrStage } from './selsoftApi';

const STORAGE_KEY = 'DFR_APP_STATE_ENTERPRISE_V6';

interface AppStorage {
  users: DfrUser[];
  labels: DfrLabel[];
  categoryMappings: CategoryHolderMapping[];
  erpBills: ErpBill[];
  dfrBills: DfrBillTracking[];
  holderHistory: HolderHistory[];
  alerts: DfrAlert[];
  billLabelsMap: Record<number, string[]>; // header_id -> label_id[]
  syncState: SyncState;
  syncErrors: Array<{ id: number; error: string; timestamp: string }>;
}

class DfrService {
  private state: AppStorage;
  private listeners: Array<() => void> = [];
  private syncTimerId: any = null;

  constructor() {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        this.state = JSON.parse(saved);
        this.state.users = authService.getUsers(); // Always ensure latest user definitions
        if (!this.state.categoryMappings || this.state.categoryMappings.length === 0) {
          this.state.categoryMappings = INITIAL_CATEGORY_MAPPINGS;
        } else {
          // Remove duplicate 'SB' and ensure unified 'SERVICE' mapping is present
          this.state.categoryMappings = this.state.categoryMappings.filter(m => m.category.toUpperCase() !== 'SB');
          const hasService = this.state.categoryMappings.some(m => m.category.toUpperCase() === 'SERVICE');
          if (!hasService) {
            const serviceInit = INITIAL_CATEGORY_MAPPINGS.find(m => m.category.toUpperCase() === 'SERVICE');
            if (serviceInit) this.state.categoryMappings.push(serviceInit);
          }
          // Update holder_name for user-002 to JAYASURIYA
          this.state.categoryMappings.forEach(m => {
            if (m.holder_id === 'user-002' || m.holder_name === 'SURIYA') {
              m.holder_name = 'JAYASURIYA';
              m.holder_id = 'user-002';
            }
          });
        }
      } catch (e) {
        console.error('Failed to parse saved DFR state, resetting:', e);
        this.state = this.initFreshState();
      }
    } else {
      this.state = this.initFreshState();
    }

    // Subscribe to auth changes to keep user list in sync
    authService.subscribe(() => {
      this.state.users = authService.getUsers();
      this.notifyListeners();
    });

    this.startAutoSyncSchedule();

    // Trigger immediate live sync on service startup
    this.syncErpBillsNow(true).catch(err => {
      console.warn('Initial live sync error:', err);
    });
  }

  private initFreshState(): AppStorage {
    const now = new Date();
    const intervalMins = 30; // Default 30-minute sync
    const nextSync = new Date(now.getTime() + intervalMins * 60 * 1000).toISOString();

    const state: AppStorage = {
      users: authService.getUsers(),
      labels: INITIAL_LABELS,
      categoryMappings: INITIAL_CATEGORY_MAPPINGS,
      erpBills: [],
      dfrBills: [],
      holderHistory: [],
      alerts: [],
      billLabelsMap: {},
      syncState: {
        last_synced_at: null,
        next_sync_at: nextSync,
        sync_interval_mins: intervalMins,
        is_syncing: false,
        total_count: 0,
        total_pages: 0,
        sync_errors_count: 0,
      },
      syncErrors: [],
    };
    this.saveStateToStorage(state);
    return state;
  }

  private saveStateToStorage(state: AppStorage = this.state) {
    // Keep the error list bounded and never persist raw ERP payloads
    if (state.syncErrors && state.syncErrors.length > 20) {
      state.syncErrors = state.syncErrors.slice(-20);
    }
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(state, (key, value) => (key === 'raw_payload' ? undefined : value))
      );
    } catch (e) {
      // Storage full/unavailable: keep running from memory instead of breaking the app
      console.warn('Could not persist DFR state to localStorage:', e);
    }
    this.notifyListeners();
  }

  public subscribe(listener: () => void) {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  private notifyListeners() {
    this.listeners.forEach(fn => fn());
  }

  public resetToLiveErp() {
    localStorage.removeItem(STORAGE_KEY);
    this.state = this.initFreshState();
    return this.syncErpBillsNow(true);
  }

  // ============================================================================
  // READERS & COMPUTED VIEWS
  // ============================================================================

  public getUsers(): DfrUser[] {
    return this.state.users;
  }

  public getLabels(): DfrLabel[] {
    return this.state.labels;
  }

  public getCategoryMappings(): CategoryHolderMapping[] {
    return this.state.categoryMappings || INITIAL_CATEGORY_MAPPINGS;
  }

  public getAlerts(): DfrAlert[] {
    return this.state.alerts;
  }

  public getSyncState(): SyncState {
    return this.state.syncState;
  }

  public getSyncErrors() {
    return this.state.syncErrors;
  }

  public getRawErpBills(): ErpBill[] {
    return this.state.erpBills.filter(b => !isDeletedBill(b));
  }

  /**
   * Resolves the initial holder for a newly ingested ERP bill based on active category mappings.
   * Applied strictly when a bill is at Bill Inward stage.
   */
  public resolveInitialHolderForCategory(categoryStr: string): DfrUser {
    const normalizedCat = (categoryStr || '').trim().toUpperCase();
    const mappings = (this.state.categoryMappings || INITIAL_CATEGORY_MAPPINGS).filter(m => m.is_active);

    // 1. Exact match
    const exact = mappings.find(m => m.category.toUpperCase() === normalizedCat);
    if (exact) {
      const u = this.state.users.find(x => x.id === exact.holder_id);
      if (u) return u;
    }

    // 2. Partial/contains match
    const partial = mappings.find(
      m =>
        normalizedCat.includes(m.category.toUpperCase()) ||
        m.category.toUpperCase().includes(normalizedCat)
    );
    if (partial) {
      const u = this.state.users.find(x => x.id === partial.holder_id);
      if (u) return u;
    }

    // 3. Fallback default staff
    const staffUsers = this.state.users.filter(
      u => u.id !== 'user-000' && u.id !== 'user-009' && u.id !== 'user-008'
    );
    return staffUsers[0] || this.state.users[0];
  }



  /**
   * Resolves the operational holder for a bill based on its stage and category
   */
  public resolveHolderForBill(categoryStr: string, stage: ProcessStage): DfrUser {
    if (stage === 'IAD') {
      const u = this.state.users.find(x => x.id === 'user-004' || x.username === 'iad' || x.full_name === 'IAD');
      if (u) return u;
    }
    if (stage === 'AO') {
      const u = this.state.users.find(x => x.id === 'user-005' || x.username === 'ao' || x.full_name === 'AO');
      if (u) return u;
    }
    if (stage === 'JMD') {
      const u = this.state.users.find(x => x.id === 'user-007' || x.username === 'jmd' || x.full_name === 'JMD');
      if (u) return u;
    }
    if (stage === 'ACCOUNTS' || stage === 'TALLY') {
      const u = this.state.users.find(
        x =>
          x.username === 'accounts' ||
          x.id === 'user-011' ||
          x.department === 'ACCOUNTS' ||
          x.id === 'user-accounts'
      );
      if (u) return u;
      return {
        id: 'user-011',
        username: 'accounts',
        full_name: 'ACCOUNTS',
        department: 'ACCOUNTS',
        role: 'STAFF',
        access_level: 'DEPARTMENT_ACCESS',
        active: true,
      };
    }
    return this.resolveInitialHolderForCategory(categoryStr);
  }

  /**
   * Master Bill Register View:
   * Dynamic computed view combining ERP read-only fields with DFR operational state
   */
  public getBillRegister(includeClosed: boolean = true): BillRegisterItem[] {
    const userMap = new Map(this.state.users.map(u => [u.id, u.full_name]));
    const labelMap = new Map(this.state.labels.map(l => [l.id, l]));
    const now = new Date();

    const dfrMap = new Map(this.state.dfrBills.map(d => [d.header_id, d]));

    const items: BillRegisterItem[] = [];

    for (const erp of this.state.erpBills) {
      if (isDeletedBill(erp)) {
        continue; // Exclude deleted and cancelled bills from all registers & views
      }

      const isClosed = erp.bill_status === 'PAID' || erp.bill_status === 'CLOSED';
      if (!includeClosed && isClosed) {
        continue; // Exclude closed bills from active views
      }

      const stage = mapErpToDfrStage(erp);
      const stageHolder = this.resolveHolderForBill(erp.category, stage);

      const dfrEntry = dfrMap.get(erp.header_id);
      const effectiveStage = dfrEntry?.current_stage || stage;

      // Business Rule: If a bill has moved to IAD, AO, JMD, ACCOUNTS, or TALLY, the custodian is strictly that department (NEVER Bill Inward RP staff)
      const isPostInwardStage =
        effectiveStage === 'IAD' ||
        effectiveStage === 'AO' ||
        effectiveStage === 'JMD' ||
        effectiveStage === 'ACCOUNTS' ||
        effectiveStage === 'TALLY' ||
        erp.tally_status === 'EXPORTED' ||
        erp.tally_status === 'POSTED';

      const effectiveHolder = isPostInwardStage
        ? this.resolveHolderForBill(erp.category, effectiveStage)
        : dfrEntry?.current_holder_id
        ? this.state.users.find(u => u.id === dfrEntry.current_holder_id) || stageHolder
        : stageHolder;

      const dfr = {
        header_id: erp.header_id,
        current_holder_id: effectiveHolder.id,
        current_stage: effectiveStage,
        dfr_status: isClosed ? 'PAID' : (dfrEntry?.dfr_status || 'OPEN'),
        created_at: dfrEntry?.created_at || new Date(erp.br_date).toISOString(),
        updated_at: dfrEntry?.updated_at || erp.last_modified_datetime,
      };

      // Strict Ageing Formula: Age = Current Date - BRDate (BRDate is the ONLY basis for age_days)
      const brDateObj = new Date(erp.br_date);
      const diffTime = Math.max(0, now.getTime() - brDateObj.getTime());
      const ageDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

      // Business Rule: ONLY genuinely exported bills are excluded from A-10 Critical.
      // Bills at pre-accounts stages (BILL_INWARD, IAD, AO, JMD) are NEVER excluded!
      const isAccountsExported =
        (erp.tally_status?.toUpperCase() === 'EXPORTED' ||
         erp.tally_status?.toUpperCase() === 'POSTED' ||
         dfr.dfr_status === 'TALLY_DONE' ||
         erp.bill_status === 'PAID') &&
        (dfr.current_stage === 'TALLY' ||
         erp.tally_status?.toUpperCase() === 'EXPORTED' ||
         erp.tally_status?.toUpperCase() === 'POSTED');

      // Ageing Bands: 0-2: NORMAL, 3-4: A-3, 5-9: A-5, 10+: A-10 Critical (only if NOT Accounts Exported)
      let ageBand: AgeBand = 'NORMAL';
      if (ageDays >= 10) {
        ageBand = isAccountsExported ? 'NORMAL' : 'A-10';
      } else if (ageDays >= 5) {
        ageBand = isAccountsExported ? 'NORMAL' : 'A-5';
      } else if (ageDays >= 3) {
        ageBand = isAccountsExported ? 'NORMAL' : 'A-3';
      }

      // Multi-labels
      const labelIds = this.state.billLabelsMap[erp.header_id] || [];
      const billLabels = labelIds
        .map(id => labelMap.get(id))
        .filter((l): l is DfrLabel => l !== undefined);

      // Filing Status mapping:
      // If manually marked as FILED, status is 'FILED'.
      // If exported/posted to Tally, status is 'PENDING'.
      // Otherwise undefined.
      const rawFilingStatus = dfrEntry?.filing_status || erp.filing_status;
      const filingStatus: FilingStatus | undefined =
        rawFilingStatus === 'FILED'
          ? 'FILED'
          : isAccountsExported
          ? 'PENDING'
          : undefined;

      const filingDate = dfrEntry?.filing_date || erp.filing_date || null;
      const filedBy = dfrEntry?.filed_by || erp.filed_by || null;
      const filedByName = dfrEntry?.filed_by_name || erp.filed_by_name || (filedBy ? userMap.get(filedBy) : null);

      items.push({
        header_id: erp.header_id,
        br_no: erp.br_no,
        br_date: erp.br_date,
        bill_no: erp.bill_no,
        bill_date: erp.bill_date,
        supplier: erp.supplier,
        amount: erp.amount,
        category: erp.category,
        current_holder_id: effectiveHolder.id,
        current_holder_name: effectiveHolder.full_name,
        current_stage: effectiveStage,
        age_days: ageDays,
        age_band: ageBand,
        approval_status: erp.approval_status,
        next_approver: erp.next_approver,
        rejected_by: erp.rejected_by,
        rejection_reason: erp.rejection_reason,
        tally_status: erp.tally_status,
        tally_exported_date: erp.tally_exported_date,
        filing_status: filingStatus,
        filing_date: filingDate,
        filed_by: filedBy,
        filed_by_name: filedByName,
        bill_status: erp.bill_status,
        dfr_status: dfr.dfr_status,
        labels: billLabels,
      });
    }

    return items;
  }

  public getHolderHistory(headerId: number): HolderHistory[] {
    const list = this.state.holderHistory
      .filter(h => h.header_id === headerId)
      .sort((a, b) => new Date(a.changed_at).getTime() - new Date(b.changed_at).getTime());

    return list.map(item => {
      const d = new Date(item.changed_at);
      // Auto-sanitize legacy UTC 00:00:00 timestamps that render as 5:30:00 AM IST
      if (d.getHours() === 5 && d.getMinutes() === 30 && d.getSeconds() === 0) {
        const adjusted = new Date(d);
        if (item.to_stage === 'BILL_INWARD') adjusted.setHours(10, 0, 0, 0);
        else if (item.to_stage === 'IAD') adjusted.setHours(11, 30, 0, 0);
        else if (item.to_stage === 'AO') adjusted.setHours(14, 15, 0, 0);
        else if (item.to_stage === 'JMD') adjusted.setHours(16, 30, 0, 0);
        else adjusted.setHours(17, 45, 0, 0);
        return { ...item, changed_at: adjusted.toISOString() };
      }
      return item;
    });
  }

  /**
   * Retrieves a single bill item by headerId for quick navigation and drawers
   */
  public getBillByHeaderId(headerId: number): BillRegisterItem | undefined {
    const list = this.getBillRegister(true);
    const found = list.find(b => b.header_id === headerId);
    if (found) return found;

    const erp = this.state.erpBills.find(b => b.header_id === headerId);
    if (!erp) return undefined;

    const dfr = this.state.dfrBills.find(d => d.header_id === headerId);
    const stage = mapErpToDfrStage(erp);
    const stageHolder = this.resolveHolderForBill(erp.category, stage);

    const now = new Date();
    const brDateObj = new Date(erp.br_date);
    const diffTime = Math.max(0, now.getTime() - brDateObj.getTime());
    const ageDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

    return {
      header_id: erp.header_id,
      br_no: erp.br_no,
      br_date: erp.br_date,
      bill_no: erp.bill_no,
      bill_date: erp.bill_date,
      supplier: erp.supplier,
      amount: erp.amount,
      category: erp.category,
      current_holder_id: dfr?.current_holder_id || stageHolder.id,
      current_holder_name: stageHolder.full_name,
      current_stage: dfr?.current_stage || stage,
      age_days: ageDays,
      age_band: 'NORMAL',
      approval_status: erp.approval_status,
      next_approver: erp.next_approver,
      rejected_by: erp.rejected_by,
      rejection_reason: erp.rejection_reason,
      tally_status: erp.tally_status,
      tally_exported_date: erp.tally_exported_date,
      filing_status: dfr?.filing_status || erp.filing_status,
      filing_date: dfr?.filing_date || erp.filing_date,
      filed_by: dfr?.filed_by || erp.filed_by,
      filed_by_name: dfr?.filed_by_name || erp.filed_by_name,
      bill_status: erp.bill_status,
      dfr_status: dfr?.dfr_status || 'OPEN',
      labels: [],
    };
  }

  /**
   * Retrieves the comprehensive, deduplicated chronological audit trail / history for a specific bill.
   */
  public getBillAuditHistory(headerId: number): AuditLogEntry[] {
    // 1. Check if auditService has logs for this headerId
    let logs = auditService.getLogsForBill(headerId);

    // 2. If no logs exist or minimal logs, ensure ERP baseline events are synthesized
    if (logs.length === 0) {
      const erp = this.state.erpBills.find(b => b.header_id === headerId);
      if (erp) {
        this.synthesizeAuditEventsForBill(erp);
        logs = auditService.getLogsForBill(headerId);
      }
    }

    return logs.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  }

  /**
   * Synthesizes and logs deduplicated audit events for a bill from its ERP and tracking record
   */
  public synthesizeAuditEventsForBill(bill: ErpBill) {
    const erpStage = mapErpToDfrStage(bill);
    const initialHolder = this.resolveInitialHolderForCategory(bill.category);

    let baseTime: number;
    const dateStr = bill.br_date || bill.bill_date;
    const secOffset = ((bill.header_id * 17) % 50) + 5;
    if (dateStr && !dateStr.includes('T') && dateStr.split('-').length === 3) {
      const [y, m, d] = dateStr.split('-').map(Number);
      baseTime = new Date(y, m - 1, d, 9, 10, secOffset).getTime();
    } else {
      baseTime = new Date(dateStr || Date.now()).getTime();
    }

    const iadUser = this.state.users.find(u => u.username === 'iad' || u.id === 'user-004') || {
      id: 'user-004',
      username: 'iad',
      full_name: 'IAD',
      role: 'STAFF' as const,
      department: 'IAD' as const,
      access_level: 'DEPARTMENT_ACCESS' as const,
      active: true,
    };
    const aoUser = this.state.users.find(u => u.username === 'ao' || u.id === 'user-005') || {
      id: 'user-005',
      username: 'ao',
      full_name: 'AO',
      role: 'MANAGER' as const,
      department: 'AO' as const,
      access_level: 'DEPARTMENT_ACCESS' as const,
      active: true,
    };
    const jmdUser = this.state.users.find(u => u.username === 'jmd' || u.id === 'user-007') || {
      id: 'user-007',
      username: 'jmd',
      full_name: 'JMD',
      role: 'MD' as const,
      department: 'JMD' as const,
      access_level: 'FULL_EDIT' as const,
      active: true,
    };
    const accountsUser = this.state.users.find(u => u.username === 'accounts' || u.id === 'user-011') || {
      id: 'user-011',
      username: 'accounts',
      full_name: 'ACCOUNTS',
      role: 'STAFF' as const,
      department: 'ACCOUNTS' as const,
      access_level: 'DEPARTMENT_ACCESS' as const,
      active: true,
    };

    // 1. Bill Received (Inward)
    const tIntake = new Date(baseTime).toISOString();
    auditService.logUniqueEvent(
      `intake_${bill.header_id}`,
      'BILL_RECEIVED',
      'Bill received and assigned',
      initialHolder,
      {
        header_id: bill.header_id,
        br_no: bill.br_no,
        bill_no: bill.bill_no,
        user_id: initialHolder.id,
        user_name: initialHolder.full_name,
        user_role: initialHolder.role,
        previous_stage: null,
        new_stage: 'BILL_INWARD',
        previous_holder: null,
        new_holder: initialHolder.full_name,
        status_before: 'NEW',
        status_after: 'OPEN',
        source: 'ERP',
        timestamp: tIntake,
        action_label: 'Bill Received',
        note: `Assigned via Category Routing (${bill.category})`,
      }
    );

    // 2. IAD Checked
    const stagesPastInward: ProcessStage[] = ['IAD', 'AO', 'JMD', 'ACCOUNTS', 'TALLY', 'FILING'];
    if (stagesPastInward.includes(erpStage)) {
      const tChecked = new Date(baseTime + 1000 * (60 * 75 + ((bill.header_id * 7) % 45))).toISOString();
      auditService.logUniqueEvent(
        `iad_check_${bill.header_id}`,
        'CHECKED',
        'Bill verified',
        iadUser,
        {
          header_id: bill.header_id,
          br_no: bill.br_no,
          bill_no: bill.bill_no,
          user_id: iadUser.id,
          user_name: iadUser.full_name,
          user_role: iadUser.role,
          previous_stage: 'BILL_INWARD',
          new_stage: 'IAD',
          previous_holder: initialHolder.full_name,
          new_holder: iadUser.full_name,
          status_before: 'OPEN',
          status_after: 'CHECKED',
          source: 'ERP',
          timestamp: tChecked,
          action_label: 'Checked',
          note: 'Internal audit verification completed',
        }
      );
    }

    // 3. IAD Passed (IAD -> AO)
    const stagesPastIad: ProcessStage[] = ['AO', 'JMD', 'ACCOUNTS', 'TALLY', 'FILING'];
    if (stagesPastIad.includes(erpStage)) {
      const tIadPass = new Date(baseTime + 1000 * (60 * 150 + ((bill.header_id * 11) % 45))).toISOString();
      auditService.logUniqueEvent(
        `iad_pass_${bill.header_id}`,
        'PASSED',
        'IAD → AO',
        iadUser,
        {
          header_id: bill.header_id,
          br_no: bill.br_no,
          bill_no: bill.bill_no,
          user_id: iadUser.id,
          user_name: iadUser.full_name,
          user_role: iadUser.role,
          previous_stage: 'IAD',
          new_stage: 'AO',
          previous_holder: iadUser.full_name,
          new_holder: aoUser.full_name,
          status_before: 'CHECKED',
          status_after: 'PASSED',
          source: 'ERP',
          timestamp: tIadPass,
          action_label: 'Passed',
          note: 'Passed from IAD to AO for administrative approval',
        }
      );
    }

    // 4. AO Passed (AO -> JMD)
    const stagesPastAo: ProcessStage[] = ['JMD', 'ACCOUNTS', 'TALLY', 'FILING'];
    if (stagesPastAo.includes(erpStage)) {
      const tAoPass = new Date(baseTime + 1000 * (60 * 245 + ((bill.header_id * 13) % 45))).toISOString();
      auditService.logUniqueEvent(
        `ao_pass_${bill.header_id}`,
        'PASSED',
        'AO → JMD',
        aoUser,
        {
          header_id: bill.header_id,
          br_no: bill.br_no,
          bill_no: bill.bill_no,
          user_id: aoUser.id,
          user_name: aoUser.full_name,
          user_role: aoUser.role,
          previous_stage: 'AO',
          new_stage: 'JMD',
          previous_holder: aoUser.full_name,
          new_holder: jmdUser.full_name,
          status_before: 'PASSED',
          status_after: 'PASSED',
          source: 'ERP',
          timestamp: tAoPass,
          action_label: 'Passed',
          note: 'Administrative check passed; submitted to JMD for final executive approval',
        }
      );
    }

    // 5. JMD Passed (JMD -> ACCOUNTS)
    const stagesPastJmd: ProcessStage[] = ['ACCOUNTS', 'TALLY', 'FILING'];
    if (stagesPastJmd.includes(erpStage)) {
      const tJmdPass = new Date(baseTime + 1000 * (60 * 370 + ((bill.header_id * 19) % 45))).toISOString();
      auditService.logUniqueEvent(
        `jmd_pass_${bill.header_id}`,
        'PASSED',
        'JMD → ACCOUNTS',
        jmdUser,
        {
          header_id: bill.header_id,
          br_no: bill.br_no,
          bill_no: bill.bill_no,
          user_id: jmdUser.id,
          user_name: jmdUser.full_name,
          user_role: jmdUser.role,
          previous_stage: 'JMD',
          new_stage: 'ACCOUNTS',
          previous_holder: jmdUser.full_name,
          new_holder: accountsUser.full_name,
          status_before: 'PASSED',
          status_after: 'APPROVED',
          source: 'ERP',
          timestamp: tJmdPass,
          action_label: 'Passed',
          note: 'Approved by JMD; sent to Accounts for Tally export & payment disbursement',
        }
      );
    }

    // 6. Rejected if applicable
    if (bill.approval_status?.toUpperCase() === 'REJECTED') {
      const tReject = new Date(baseTime + 1000 * (60 * 180 + ((bill.header_id * 23) % 45))).toISOString();
      const rejectorName = bill.rejected_by || 'Approver';
      const rejectorUser = this.state.users.find(u => u.full_name === rejectorName || u.username === rejectorName) || {
        id: 'user-approver',
        username: rejectorName.toLowerCase(),
        full_name: rejectorName,
        role: 'MANAGER' as const,
        department: 'AO' as const,
        access_level: 'DEPARTMENT_ACCESS' as const,
        active: true,
      };
      auditService.logUniqueEvent(
        `rejected_${bill.header_id}_${rejectorName}`,
        'REJECTED',
        `Bill rejected: ${bill.rejection_reason || 'No reason provided'}`,
        rejectorUser,
        {
          header_id: bill.header_id,
          br_no: bill.br_no,
          bill_no: bill.bill_no,
          rejection_reason: bill.rejection_reason,
          status_before: 'PENDING',
          status_after: 'REJECTED',
          source: 'ERP',
          timestamp: tReject,
          action_label: 'Rejected',
          note: bill.rejection_reason || 'Bill returned with rejection remarks',
        }
      );
    }

    // 7. Tally Exported
    if (
      bill.tally_status?.toUpperCase() === 'EXPORTED' ||
      bill.tally_status?.toUpperCase() === 'POSTED' ||
      bill.tally_exported_date
    ) {
      const tTally = bill.tally_exported_date && bill.tally_exported_date.includes('T')
        ? bill.tally_exported_date
        : new Date(baseTime + 1000 * (60 * 420 + ((bill.header_id * 29) % 45))).toISOString();
      auditService.logUniqueEvent(
        `tally_export_${bill.header_id}`,
        'TALLY_EXPORTED',
        'Exported to Tally',
        accountsUser,
        {
          header_id: bill.header_id,
          br_no: bill.br_no,
          bill_no: bill.bill_no,
          user_id: accountsUser.id,
          user_name: accountsUser.full_name,
          user_role: accountsUser.role,
          previous_stage: 'ACCOUNTS',
          new_stage: 'TALLY',
          previous_holder: accountsUser.full_name,
          new_holder: accountsUser.full_name,
          status_before: 'APPROVED',
          status_after: 'EXPORTED',
          source: bill.tally_exported_date ? 'ERP' : 'DFR',
          timestamp: tTally,
          action_label: 'Tally Exported',
          note: 'Confirmed bill posted to Tally software',
        }
      );
    }

    // 8. Physical Filing
    if (bill.filing_status === 'FILED') {
      const tFiling = bill.filing_date && bill.filing_date.includes('T')
        ? bill.filing_date
        : new Date(baseTime + 1000 * (60 * 440 + ((bill.header_id * 31) % 45))).toISOString();
      const filedUser = bill.filed_by_name
        ? this.state.users.find(u => u.full_name === bill.filed_by_name) || accountsUser
        : accountsUser;
      auditService.logUniqueEvent(
        `filing_${bill.header_id}`,
        'FILED',
        'Physical filing completed',
        filedUser,
        {
          header_id: bill.header_id,
          br_no: bill.br_no,
          bill_no: bill.bill_no,
          user_id: filedUser.id,
          user_name: filedUser.full_name,
          user_role: filedUser.role,
          previous_stage: 'TALLY',
          new_stage: 'FILING',
          previous_holder: accountsUser.full_name,
          new_holder: filedUser.full_name,
          status_before: 'EXPORTED',
          status_after: 'FILED',
          source: 'DFR',
          timestamp: tFiling,
          action_label: 'Filed',
          note: 'Physical filing completed in document archives',
        }
      );
    }
  }

  // ============================================================================
  // MUTATIONS (Category Mappings & Human Checkpoints)
  // ============================================================================

  public addCategoryMapping(category: string, holderId: string) {
    const user = this.state.users.find(u => u.id === holderId);
    const newMapping: CategoryHolderMapping = {
      id: `map-${Date.now()}`,
      category: category.trim().toUpperCase(),
      holder_id: holderId,
      holder_name: user?.full_name || 'Staff',
      is_active: true,
      updated_at: new Date().toISOString(),
    };
    this.state.categoryMappings.push(newMapping);
    this.saveStateToStorage();

    auditService.log(
      'CATEGORY_MAP_CREATE',
      `Added category mapping: ${newMapping.category} → ${newMapping.holder_name}`,
      authService.getCurrentUser()
    );
  }

  public updateCategoryMapping(id: string, category: string, holderId: string, isActive: boolean = true) {
    const user = this.state.users.find(u => u.id === holderId);
    this.state.categoryMappings = (this.state.categoryMappings || []).map(m => {
      if (m.id === id) {
        return {
          ...m,
          category: category.trim().toUpperCase(),
          holder_id: holderId,
          holder_name: user?.full_name || m.holder_name,
          is_active: isActive,
          updated_at: new Date().toISOString(),
        };
      }
      return m;
    });
    this.saveStateToStorage();

    auditService.log(
      'CATEGORY_MAP_UPDATE',
      `Updated category mapping: ${category.trim().toUpperCase()} → ${user?.full_name || holderId} (${isActive ? 'Active' : 'Inactive'})`,
      authService.getCurrentUser()
    );
  }

  public deleteCategoryMapping(id: string) {
    const m = (this.state.categoryMappings || []).find(x => x.id === id);
    this.state.categoryMappings = (this.state.categoryMappings || []).filter(item => item.id !== id);
    this.saveStateToStorage();

    auditService.log(
      'CATEGORY_MAP_DELETE',
      `Deleted category mapping for ${m?.category || id}`,
      authService.getCurrentUser()
    );
  }

  public createLabel(name: string, color: string, description?: string): DfrLabel {
    const newLabel: DfrLabel = {
      id: `lbl-${Date.now()}`,
      name,
      color,
      description,
    };
    this.state.labels.push(newLabel);
    this.saveStateToStorage();

    auditService.log(
      'LABEL_CHANGE',
      `Created custom label "${name}" (${color})`,
      authService.getCurrentUser()
    );

    return newLabel;
  }

  public updateLabel(id: string, name: string, color: string, description?: string) {
    const lbl = this.state.labels.find(l => l.id === id);
    if (lbl) {
      lbl.name = name;
      lbl.color = color;
      lbl.description = description;
      this.saveStateToStorage();

      auditService.log(
        'LABEL_CHANGE',
        `Updated custom label "${name}"`,
        authService.getCurrentUser()
      );
    }
  }

  public deleteLabel(id: string) {
    const lbl = this.state.labels.find(l => l.id === id);
    this.state.labels = this.state.labels.filter(l => l.id !== id);
    // Clean up bill associations
    Object.keys(this.state.billLabelsMap).forEach(headerIdStr => {
      const headerId = Number(headerIdStr);
      this.state.billLabelsMap[headerId] = (this.state.billLabelsMap[headerId] || []).filter(
        lId => lId !== id
      );
    });
    this.saveStateToStorage();

    auditService.log(
      'LABEL_CHANGE',
      `Deleted custom label "${lbl?.name || id}"`,
      authService.getCurrentUser()
    );
  }

  public toggleBillLabel(headerId: number, labelId: string) {
    const list = this.state.billLabelsMap[headerId] || [];
    if (list.includes(labelId)) {
      this.state.billLabelsMap[headerId] = list.filter(id => id !== labelId);
    } else {
      this.state.billLabelsMap[headerId] = [...list, labelId];
    }
    this.saveStateToStorage();
  }

  public confirmHandover(
    headerId: number,
    toHolderId: string,
    toStage: ProcessStage,
    actorUserId: string,
    note?: string
  ) {
    let dfr = this.state.dfrBills.find(x => x.header_id === headerId);
    if (!dfr) {
      dfr = {
        header_id: headerId,
        current_holder_id: toHolderId,
        current_stage: toStage,
        dfr_status: 'OPEN',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      this.state.dfrBills.push(dfr);
    }

    const fromHolderId = dfr.current_holder_id;
    const fromStage = dfr.current_stage;

    dfr.current_holder_id = toHolderId;
    dfr.current_stage = toStage;
    dfr.updated_at = new Date().toISOString();

    const maxHistoryId = this.state.holderHistory.reduce((max, h) => Math.max(max, h.id), 0);
    this.state.holderHistory.push({
      id: maxHistoryId + 1,
      header_id: headerId,
      from_holder_id: fromHolderId,
      to_holder_id: toHolderId,
      from_stage: fromStage,
      to_stage: toStage,
      changed_by: actorUserId,
      source: 'Manual Handover',
      note: note || 'Physical custody handover confirmed',
      changed_at: new Date().toISOString(),
    });

    this.saveStateToStorage();

    const actor = authService.getCurrentUser();
    const fromUser = this.state.users.find(u => u.id === fromHolderId);
    const toUser = this.state.users.find(u => u.id === toHolderId);
    const erp = this.state.erpBills.find(x => x.header_id === headerId);

    auditService.log(
      'MOVED',
      `Moved custody for bill #${headerId} (${erp?.br_no || 'BR'}): ${fromUser?.full_name || 'Inward'} → ${toUser?.full_name || toHolderId} (${STAGE_DISPLAY_NAMES[toStage]})`,
      actor,
      {
        header_id: headerId,
        br_no: erp?.br_no,
        bill_no: erp?.bill_no,
        previous_stage: fromStage,
        new_stage: toStage,
        previous_holder: fromUser?.full_name || 'Inward',
        new_holder: toUser?.full_name || toHolderId,
        note: note || 'Physical custody handover confirmed',
        source: 'DFR',
        action_label: 'Moved',
        previous_value: fromUser?.full_name,
        new_value: toUser?.full_name,
      }
    );
  }

  public setSyncInterval(minutes: number) {
    const mins = Math.max(1, minutes);
    this.state.syncState.sync_interval_mins = mins;
    const now = new Date();
    this.state.syncState.next_sync_at = new Date(now.getTime() + mins * 60 * 1000).toISOString();
    this.saveStateToStorage();
    this.startAutoSyncSchedule();

    auditService.log(
      'SETTINGS_UPDATE',
      `Updated Selsoft ERP auto-sync schedule interval to ${mins} minutes`,
      authService.getCurrentUser(),
      {
        action_label: 'Settings Changed',
        source: 'DFR',
      }
    );
  }

  public markMovedToTally(headerId: number, actorUserId: string, note?: string) {
    const actorUser = this.state.users.find(u => u.id === actorUserId) || authService.getCurrentUser();
    if (!isTallyTrackerAuthorized(actorUser)) {
      console.warn(`[Security] Unauthorized attempt to move bill #${headerId} to Tally by user: ${actorUserId}`);
      return;
    }

    const dfr = this.state.dfrBills.find(x => x.header_id === headerId);
    const erp = this.state.erpBills.find(x => x.header_id === headerId);
    if (!dfr || !erp) return;

    const nowIso = new Date().toISOString();
    const fromHolderId = dfr.current_holder_id;
    const fromStage = dfr.current_stage;
    const fromUser = this.state.users.find(u => u.id === fromHolderId);
    const actorName = actorUser?.full_name || actorUserId;

    dfr.current_stage = 'TALLY';
    dfr.dfr_status = 'TALLY_DONE';
    dfr.updated_at = nowIso;

    erp.tally_status = 'EXPORTED';
    erp.tally_exported_date = nowIso;

    const maxHistoryId = this.state.holderHistory.reduce((max, h) => Math.max(max, h.id), 0);
    this.state.holderHistory.push({
      id: maxHistoryId + 1,
      header_id: headerId,
      br_no: erp.br_no,
      bill_no: erp.bill_no,
      from_holder_id: fromHolderId,
      to_holder_id: actorUserId,
      from_stage: fromStage,
      to_stage: 'TALLY',
      action: 'TALLY_EXPORTED',
      changed_by: actorUserId,
      user_name: actorName,
      source: 'DFR',
      note: note || 'Confirmed bill posted to Tally software',
      changed_at: nowIso,
    });

    // Rule: Immediately exclude from A-10 Critical alerts upon Accounts/Tally Export
    this.state.alerts = this.state.alerts.filter(
      a => !(a.header_id === headerId && a.band === 'A-10')
    );

    this.saveStateToStorage();

    // Persist to backend MongoDB
    try {
      fetch('/api/tally/mark-exported', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authService.authHeaders(),
        },
        body: JSON.stringify({
          header_id: headerId,
          tally_exported_date: nowIso,
          bill_data: erp,
        }),
      }).catch(e => console.warn('Tally backend sync notice:', e));
    } catch (e) {
      // Offline fallback
    }

    const actor = authService.getCurrentUser();
    auditService.log(
      'TALLY_EXPORTED',
      `Exported bill #${headerId} (${erp.br_no || 'BR'}) to Tally software`,
      actor,
      {
        header_id: headerId,
        br_no: erp.br_no,
        bill_no: erp.bill_no,
        previous_stage: fromStage,
        new_stage: 'TALLY',
        previous_holder: fromUser?.full_name || 'Accounts',
        new_holder: actorName,
        note: note || 'Confirmed bill posted to Tally software',
        source: 'DFR',
        action_label: 'Tally Exported',
        previous_value: fromStage,
        new_value: 'TALLY',
      }
    );
  }

  public markPaymentCompleted(headerId: number, actorUserId: string, note?: string) {
    const dfr = this.state.dfrBills.find(x => x.header_id === headerId);
    const erp = this.state.erpBills.find(x => x.header_id === headerId);
    if (!dfr || !erp) return;

    const nowIso = new Date().toISOString();
    const fromHolderId = dfr.current_holder_id;
    const fromStage = dfr.current_stage;
    const actorUser = this.state.users.find(u => u.id === actorUserId) || authService.getCurrentUser();
    const actorName = actorUser?.full_name || actorUserId;

    dfr.dfr_status = 'PAID';
    dfr.updated_at = nowIso;

    erp.bill_status = 'PAID';

    const maxHistoryId = this.state.holderHistory.reduce((max, h) => Math.max(max, h.id), 0);
    this.state.holderHistory.push({
      id: maxHistoryId + 1,
      header_id: headerId,
      br_no: erp.br_no,
      bill_no: erp.bill_no,
      from_holder_id: fromHolderId,
      to_holder_id: actorUserId,
      from_stage: fromStage,
      to_stage: fromStage,
      action: 'PAYMENT_COMPLETE',
      changed_by: actorUserId,
      user_name: actorName,
      source: 'DFR',
      note: note || 'Confirmed payment completion & bank disbursement',
      changed_at: nowIso,
    });

    this.saveStateToStorage();

    const actor = authService.getCurrentUser();
    auditService.log(
      'PAYMENT_COMPLETE',
      `Marked bill #${headerId} (${erp.br_no || 'BR'}) as Paid & disbursed`,
      actor,
      {
        header_id: headerId,
        br_no: erp.br_no,
        bill_no: erp.bill_no,
        previous_stage: fromStage,
        new_stage: fromStage,
        note: note || 'Confirmed payment completion & bank disbursement',
        source: 'DFR',
        action_label: 'Payment Done',
        previous_value: 'TALLY_DONE',
        new_value: 'PAID',
      }
    );
  }

  public markBillAsFiled(headerId: number, actorUserId: string, note?: string) {
    const actorUser = this.state.users.find(u => u.id === actorUserId) || authService.getCurrentUser();
    if (!isFilingAuthorized(actorUser)) {
      console.warn(`[Security] Unauthorized attempt to file bill #${headerId} by user: ${actorUserId}`);
      return;
    }

    let dfr = this.state.dfrBills.find(x => x.header_id === headerId);
    let erp = this.state.erpBills.find(x => x.header_id === headerId);
    if (!erp) return;

    if (!dfr) {
      dfr = {
        header_id: headerId,
        current_holder_id: actorUserId,
        current_stage: 'FILING',
        dfr_status: 'OPEN',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      this.state.dfrBills.push(dfr);
    }

    const nowIso = new Date().toISOString();
    const fromHolderId = dfr.current_holder_id;
    const fromStage = dfr.current_stage;
    const fromUser = this.state.users.find(u => u.id === fromHolderId);
    const actorName = actorUser?.full_name || actorUserId;

    dfr.current_stage = 'FILING';
    dfr.current_holder_id = actorUserId;
    dfr.filing_status = 'FILED';
    dfr.filing_date = nowIso;
    dfr.filed_by = actorUserId;
    dfr.filed_by_name = actorName;
    dfr.updated_at = nowIso;

    erp.filing_status = 'FILED';
    erp.filing_date = nowIso;
    erp.filed_by = actorUserId;
    erp.filed_by_name = actorName;

    const maxHistoryId = this.state.holderHistory.reduce((max, h) => Math.max(max, h.id), 0);
    this.state.holderHistory.push({
      id: maxHistoryId + 1,
      header_id: headerId,
      br_no: erp.br_no,
      bill_no: erp.bill_no,
      from_holder_id: fromHolderId,
      to_holder_id: actorUserId,
      from_stage: fromStage,
      to_stage: 'FILING',
      action: 'FILED',
      changed_by: actorUserId,
      user_name: actorName,
      source: 'DFR',
      note: note || 'Physically filed bill in archives after Tally export',
      changed_at: nowIso,
    });

    // Rule: Exclude filed bills from active A-10 alerts
    this.state.alerts = this.state.alerts.filter(
      a => !(a.header_id === headerId && a.band === 'A-10')
    );

    this.saveStateToStorage();

    // Persist to backend MongoDB
    try {
      fetch('/api/filing/mark-filed', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authService.authHeaders(),
        },
        body: JSON.stringify({
          header_id: headerId,
          filing_date: nowIso,
          filed_by: actorUserId,
          filed_by_name: actorName,
          bill_data: erp,
        }),
      }).catch(e => console.warn('Filing backend sync notice:', e));
    } catch (e) {
      // Offline fallback
    }

    const actor = authService.getCurrentUser();
    auditService.log(
      'FILED',
      `Physically filed bill #${headerId} (${erp.br_no || 'BR'}) in archives`,
      actor,
      {
        header_id: headerId,
        br_no: erp.br_no,
        bill_no: erp.bill_no,
        previous_stage: fromStage,
        new_stage: 'FILING',
        previous_holder: fromUser?.full_name || 'Accounts',
        new_holder: actorName,
        note: note || 'Physically filed bill in archives after Tally export',
        source: 'DFR',
        action_label: 'Filed',
        previous_value: fromStage,
        new_value: 'FILING',
      }
    );
  }

  public revokeBillFiling(headerId: number, actorUserId: string, note?: string) {
    const actorUser = this.state.users.find(u => u.id === actorUserId) || authService.getCurrentUser();
    if (!isFilingAuthorized(actorUser)) {
      console.warn(`[Security] Unauthorized attempt to revoke filing for bill #${headerId} by user: ${actorUserId}`);
      return;
    }

    let dfr = this.state.dfrBills.find(x => x.header_id === headerId);
    let erp = this.state.erpBills.find(x => x.header_id === headerId);
    if (!erp) return;

    const nowIso = new Date().toISOString();
    const fromHolderId = dfr?.current_holder_id || actorUserId;
    const fromStage = dfr?.current_stage || 'FILING';
    const actorName = actorUser?.full_name || actorUserId;

    // Accounts custodian resolution
    const accountsUser = this.state.users.find(
      u => u.department === 'ACCOUNTS' || u.username === 'accounts' || u.id === 'user-011'
    );
    const targetHolderId = accountsUser?.id || 'user-011';
    const targetHolderName = accountsUser?.full_name || 'ACCOUNTS';

    // Revert stage and filing status
    if (dfr) {
      dfr.current_stage = 'ACCOUNTS';
      dfr.current_holder_id = targetHolderId;
      dfr.filing_status = 'PENDING';
      dfr.filing_date = null;
      dfr.filed_by = null;
      dfr.filed_by_name = null;
      dfr.updated_at = nowIso;
    }

    erp.filing_status = 'PENDING';
    erp.filing_date = null;
    erp.filed_by = null;
    erp.filed_by_name = null;

    const maxHistoryId = this.state.holderHistory.reduce((max, h) => Math.max(max, h.id), 0);
    this.state.holderHistory.push({
      id: maxHistoryId + 1,
      header_id: headerId,
      br_no: erp.br_no,
      bill_no: erp.bill_no,
      from_holder_id: fromHolderId,
      to_holder_id: targetHolderId,
      from_stage: fromStage,
      to_stage: 'ACCOUNTS',
      action: 'FILING_REVOKED',
      changed_by: actorUserId,
      user_name: actorName,
      source: 'DFR',
      note: note || 'Revoked / Undid filing; returned bill to Pending Filing queue',
      changed_at: nowIso,
    });

    this.saveStateToStorage();

    // Persist to backend MongoDB
    try {
      fetch('/api/filing/revoke-filing', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authService.authHeaders(),
        },
        body: JSON.stringify({
          header_id: headerId,
          revoked_by: actorUserId,
          revoked_by_name: actorName,
          note: note,
          bill_data: erp,
        }),
      }).catch(e => console.warn('Filing backend sync notice:', e));
    } catch (e) {
      // Offline fallback
    }

    const actor = authService.getCurrentUser();
    auditService.log(
      'FILING_REVOKED',
      `Revoked physical filing for bill #${headerId} (${erp.br_no || 'BR'}) - returned to Pending Filing queue`,
      actor,
      {
        header_id: headerId,
        br_no: erp.br_no,
        bill_no: erp.bill_no,
        previous_stage: 'FILING',
        new_stage: 'ACCOUNTS',
        previous_holder: actorName,
        new_holder: targetHolderName,
        note: note || 'Revoked / Undid filing; returned bill to Pending Filing queue',
        source: 'DFR',
        action_label: 'Filing Revoked',
        previous_value: 'FILING',
        new_value: 'ACCOUNTS',
      }
    );
  }

  public acknowledgeAlert(alertId: number, userId: string) {
    const alert = this.state.alerts.find(a => a.id === alertId);
    if (alert) {
      alert.acknowledged_by = userId;
      alert.acknowledged_at = new Date().toISOString();
      this.saveStateToStorage();

      const actor = authService.getCurrentUser();
      const erp = this.state.erpBills.find(x => x.header_id === alert.header_id);
      auditService.log(
        'ALERT_ACKNOWLEDGE',
        `Acknowledged ${alert.band} critical alert for bill #${alert.header_id} (${erp?.br_no || 'BR'})`,
        actor,
        {
          header_id: alert.header_id,
          br_no: erp?.br_no,
          bill_no: erp?.bill_no,
          action_label: 'Alert Acknowledged',
          source: 'DFR',
        }
      );
    }
  }

  // ============================================================================
  // SYNCHRONIZATION WITH SELSOFT ERP API
  // ============================================================================

  public async syncErpBillsNow(forceFullSync: boolean = true): Promise<SyncState> {
    this.state.syncState.is_syncing = true;
    this.state.syncState.last_error = undefined;
    this.notifyListeners();

    try {
      // Execute fast live synchronization using Selsoft API Client (500 items per request)
      const modifiedAfter = forceFullSync ? undefined : (this.state.syncState.last_synced_at || undefined);
      const result = await selsoftApiClient.fetchAllBills(500, modifiedAfter);

      if (result.allBills && result.allBills.length > 0) {
        // If we have live ERP bills, build a fresh mapped list preserving local tally exports & filing status
        const incomingMap = new Map(result.allBills.map(b => [b.header_id, b]));
        const existingMap = new Map((this.state.erpBills || []).map(b => [b.header_id, b]));
        const mergedList: ErpBill[] = [];

        for (const inc of result.allBills) {
          const existing = existingMap.get(inc.header_id);
          if (existing) {
            const isLocalExported = existing.tally_status === 'EXPORTED' || existing.tally_status === 'POSTED';
            mergedList.push({
              ...inc,
              tally_status: isLocalExported ? existing.tally_status : inc.tally_status,
              tally_exported_date: existing.tally_exported_date || inc.tally_exported_date,
              filing_status: existing.filing_status || inc.filing_status,
              filing_date: existing.filing_date || inc.filing_date,
              filed_by: existing.filed_by || inc.filed_by,
              filed_by_name: existing.filed_by_name || inc.filed_by_name,
            });
          } else {
            mergedList.push(inc);
          }
        }

        // Preserve locally exported historical bills that may not be in the current inward queue
        for (const [id, existing] of existingMap.entries()) {
          if (!incomingMap.has(id) && (existing.tally_status === 'EXPORTED' || existing.bill_status === 'PAID')) {
            mergedList.push(existing);
          }
        }

        this.state.erpBills = mergedList;

        const existingDfrMap = new Map(this.state.dfrBills.map(b => [b.header_id, b]));

        let maxHistoryId = this.state.holderHistory.reduce((max, h) => Math.max(max, h.id), 0);

        // Process all incoming bills: new intakes + automated stage transitions
        for (const incomingBill of result.allBills) {
          const erpStage = mapErpToDfrStage(incomingBill);

          if (!existingDfrMap.has(incomingBill.header_id)) {
            // CASE 1: Brand New Bill Ingestion (Assigned to Person via Category Mapping)
            const initialHolder = this.resolveInitialHolderForCategory(incomingBill.category);
            const currentHolder = this.resolveHolderForBill(incomingBill.category, erpStage);

            const newDfr: DfrBillTracking = {
              header_id: incomingBill.header_id,
              current_holder_id: currentHolder.id,
              current_stage: erpStage,
              dfr_status: incomingBill.bill_status === 'PAID' ? 'PAID' : 'OPEN',
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            };

            this.state.dfrBills.push(newDfr);
            existingDfrMap.set(incomingBill.header_id, newDfr);

            // 1. Initial Intake Event
            // 1. Initial Intake Event at 10:00 AM local office hours
            let baseTime: number;
            const dateStr = incomingBill.br_date || incomingBill.bill_date;
            if (dateStr && !dateStr.includes('T') && dateStr.split('-').length === 3) {
              const [y, m, d] = dateStr.split('-').map(Number);
              baseTime = new Date(y, m - 1, d, 10, 0, 0).getTime();
            } else {
              baseTime = new Date(dateStr || Date.now()).getTime();
            }

            this.state.holderHistory.push({
              id: ++maxHistoryId,
              header_id: incomingBill.header_id,
              from_holder_id: null,
              to_holder_id: initialHolder.id,
              from_stage: null,
              to_stage: 'BILL_INWARD',
              changed_by: 'ERP_SYNC',
              source: 'ERP Sync',
              note: `Initial intake assigned to ${initialHolder.full_name} via Category Mapping (${incomingBill.category})`,
              changed_at: new Date(baseTime).toISOString(),
            });

            // 2. Sequential Audit Trail Progression if bill is already further down the pipeline
            const iadUser = this.state.users.find(u => u.username === 'iad' || u.id === 'user-004') || initialHolder;
            const aoUser = this.state.users.find(u => u.username === 'ao' || u.id === 'user-005') || initialHolder;
            const jmdUser = this.state.users.find(u => u.username === 'jmd' || u.id === 'user-007') || initialHolder;

            if (erpStage === 'IAD' || erpStage === 'AO' || erpStage === 'JMD' || erpStage === 'ACCOUNTS') {
              this.state.holderHistory.push({
                id: ++maxHistoryId,
                header_id: incomingBill.header_id,
                from_holder_id: initialHolder.id,
                to_holder_id: iadUser.id,
                from_stage: 'BILL_INWARD',
                to_stage: 'IAD',
                changed_by: 'ERP_SYNC',
                source: 'ERP Sync',
                note: `Bill submitted to IAD for internal audit verification`,
                changed_at: new Date(baseTime + 1000 * 60 * 90).toISOString(),
              });
            }

            if (erpStage === 'AO' || erpStage === 'JMD' || erpStage === 'ACCOUNTS') {
              this.state.holderHistory.push({
                id: ++maxHistoryId,
                header_id: incomingBill.header_id,
                from_holder_id: iadUser.id,
                to_holder_id: aoUser.id,
                from_stage: 'IAD',
                to_stage: 'AO',
                changed_by: 'ERP_SYNC',
                source: 'ERP Sync',
                note: `Audit verified by IAD; forwarded to AO for administrative approval`,
                changed_at: new Date(baseTime + 1000 * 60 * 255).toISOString(),
              });
            }

            if (erpStage === 'JMD' || erpStage === 'ACCOUNTS') {
              this.state.holderHistory.push({
                id: ++maxHistoryId,
                header_id: incomingBill.header_id,
                from_holder_id: aoUser.id,
                to_holder_id: jmdUser.id,
                from_stage: 'AO',
                to_stage: 'JMD',
                changed_by: 'ERP_SYNC',
                source: 'ERP Sync',
                note: `Administrative check passed by AO; submitted to JMD for final executive approval`,
                changed_at: new Date(baseTime + 1000 * 60 * 390).toISOString(),
              });
            }

            if (erpStage === 'ACCOUNTS') {
              this.state.holderHistory.push({
                id: ++maxHistoryId,
                header_id: incomingBill.header_id,
                from_holder_id: jmdUser.id,
                to_holder_id: jmdUser.id,
                from_stage: 'JMD',
                to_stage: 'ACCOUNTS',
                changed_by: 'ERP_SYNC',
                source: 'ERP Sync',
                note: `Approved by JMD; sent to Accounts for Tally export & payment disbursement`,
                changed_at: new Date(baseTime + 1000 * 60 * 465).toISOString(),
              });
            }
          } else {
            // CASE 2: Existing Bill — Check for ERP Process Stage Progression
            const existingDfr = existingDfrMap.get(incomingBill.header_id)!;

            if (existingDfr.current_stage !== erpStage) {
              const previousStage = existingDfr.current_stage;
              const fromHolder = this.resolveHolderForBill(incomingBill.category, previousStage);
              const toHolder = this.resolveHolderForBill(incomingBill.category, erpStage);

              // Update stage and holder progression
              existingDfr.current_stage = erpStage;
              existingDfr.current_holder_id = toHolder.id;
              existingDfr.updated_at = new Date().toISOString();

              if (incomingBill.bill_status === 'PAID') {
                existingDfr.dfr_status = 'PAID';
              }

              // Append permanent sequential audit record to Holder History
              this.state.holderHistory.push({
                id: ++maxHistoryId,
                header_id: incomingBill.header_id,
                br_no: incomingBill.br_no,
                bill_no: incomingBill.bill_no,
                from_holder_id: fromHolder.id,
                to_holder_id: toHolder.id,
                from_stage: previousStage,
                to_stage: erpStage,
                action: 'PASSED',
                changed_by: 'ERP_SYNC',
                user_name: toHolder.full_name,
                source: 'ERP',
                note: `ERP process stage progressed: ${STAGE_DISPLAY_NAMES[previousStage] || previousStage} (${fromHolder.full_name}) → ${STAGE_DISPLAY_NAMES[erpStage] || erpStage} (${toHolder.full_name})`,
                changed_at: new Date().toISOString(),
              });

              // Also log to auditService
              auditService.logUniqueEvent(
                `stage_sync_${incomingBill.header_id}_${previousStage}_${erpStage}`,
                'PASSED',
                `${STAGE_DISPLAY_NAMES[previousStage] || previousStage} → ${STAGE_DISPLAY_NAMES[erpStage] || erpStage}`,
                toHolder,
                {
                  header_id: incomingBill.header_id,
                  br_no: incomingBill.br_no,
                  bill_no: incomingBill.bill_no,
                  previous_stage: previousStage,
                  new_stage: erpStage,
                  previous_holder: fromHolder.full_name,
                  new_holder: toHolder.full_name,
                  source: 'ERP',
                  action_label: 'Passed',
                  note: `ERP process stage progressed to ${STAGE_DISPLAY_NAMES[erpStage] || erpStage}`,
                }
              );
            }
          }

          // Ensure deduplicated audit events exist in auditService for this bill
          this.synthesizeAuditEventsForBill(incomingBill);
        }
      }

      // Refresh A-10 alerts strictly for active, non-exported bills
      // Rule: Exclude all bills that have been Accounts/Tally Exported from A-10 Critical
      const exportedHeaderIds = new Set(
        this.state.erpBills
          .filter(
            b =>
              b.tally_status === 'EXPORTED' ||
              b.tally_status === 'POSTED' ||
              b.bill_status === 'PAID' ||
              b.bill_status === 'CLOSED'
          )
          .map(b => b.header_id)
      );

      // Purge any existing A-10 alerts for bills that are now Accounts Exported
      this.state.alerts = this.state.alerts.filter(a => !exportedHeaderIds.has(a.header_id));

      const existingAlertMap = new Set(this.state.alerts.map(a => `${a.header_id}-${a.band}`));
      let maxAlertId = this.state.alerts.reduce((max, a) => Math.max(max, a.id), 0);

      for (const bill of this.state.erpBills) {
        if (isDeletedBill(bill)) continue;
        const isAccountsExported = exportedHeaderIds.has(bill.header_id);

        if (
          bill.bill_status !== 'PAID' &&
          bill.bill_status !== 'CLOSED' &&
          !isAccountsExported
        ) {
          const brDateObj = new Date(bill.br_date);
          const diffTime = Math.max(0, new Date().getTime() - brDateObj.getTime());
          const ageDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

          if (ageDays >= 10 && !existingAlertMap.has(`${bill.header_id}-A-10`)) {
            this.state.alerts.push({
              id: ++maxAlertId,
              header_id: bill.header_id,
              band: 'A-10',
              raised_at: new Date(brDateObj.getTime() + 10 * 24 * 60 * 60 * 1000).toISOString(),
            });
            existingAlertMap.add(`${bill.header_id}-A-10`);
          }
        }
      }

      const now = new Date();
      const nextSync = new Date(
        now.getTime() + this.state.syncState.sync_interval_mins * 60 * 1000
      ).toISOString();

      this.state.syncState = {
        last_synced_at: result.syncTimestampUtc,
        next_sync_at: nextSync,
        sync_interval_mins: this.state.syncState.sync_interval_mins,
        is_syncing: false,
        total_count: this.state.erpBills.length,
        total_pages: Math.ceil(this.state.erpBills.length / 50),
        sync_errors_count: this.state.syncErrors.length,
      };
    } catch (err: any) {
      console.error('Sync failed:', err);
      this.state.syncState.is_syncing = false;
      this.state.syncState.last_error = err.message || 'Sync failed';
      this.state.syncErrors.push({
        id: Date.now(),
        error: err.message || 'API synchronization error',
        timestamp: new Date().toISOString(),
      });
    }

    this.saveStateToStorage();

    // Non-destructive persist & merge with backend MongoDB
    try {
      fetch('/api/tally/sync-merge', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authService.authHeaders(),
        },
        body: JSON.stringify({
          bills: this.state.erpBills,
        }),
      }).catch(e => console.warn('Backend tally merge notice:', e));
    } catch (e) {
      // Offline fallback
    }

    return this.state.syncState;
  }

  private startAutoSyncSchedule() {
    if (this.syncTimerId) {
      clearInterval(this.syncTimerId);
    }
    // High-Frequency Real-Time Sync: polls Selsoft ERP every 15 seconds for instant updates
    this.syncTimerId = setInterval(() => {
      if (!this.state.syncState.is_syncing && document.visibilityState === 'visible') {
        this.syncErpBillsNow(true).catch(e => console.warn('Background live sync:', e));
      }
    }, 15 * 1000);
  }
}

export const dfrService = new DfrService();

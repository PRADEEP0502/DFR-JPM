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
  DfrStatus,
  FilingStatus,
  isDeletedBill,
  AuditLogEntry,
} from '../types/dfr';
import { INITIAL_LABELS, INITIAL_CATEGORY_MAPPINGS } from './mockData';
import { authService, isTallyTrackerAuthorized } from './authService';
import { auditService, AuditLogMeta } from './auditService';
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
  /** Manual handovers from the server, by header_id */
  overrides?: Record<number, { holder_id: string; stage: ProcessStage; erp_stage: ProcessStage; updated_at: string }>;
  paidIds?: number[];
  /** Set once data that older versions kept only in this browser has been sent to the server */
  migrated?: boolean;
}

interface ServerBillState {
  header_id: number;
  holder_id: string | null;
  stage: ProcessStage | null;
  erp_stage: ProcessStage | null;
  label_ids: string[];
  paid: boolean;
  alert_ack_by: string | null;
  alert_ack_at: string | null;
  updated_at: string;
}

interface ServerTally {
  header_id: number;
  tally_exported_date?: string;
  filing_status?: FilingStatus;
  filing_date?: string | null;
  filed_by?: string | null;
  filed_by_name?: string | null;
}

class DfrService {
  private state: AppStorage;
  private listeners: Array<() => void> = [];
  private syncTimerId: any = null;
  private syncInFlight: Promise<SyncState> | null = null;
  private tally = new Map<number, ServerTally>();
  private acks = new Map<number, ServerBillState>();
  /** Signature of each bill as last sent to the server, so a sync only sends changes */
  private sentToTally = new Map<number, string>();
  private archiveLoadedAt = 0;
  private errorHandler: (msg: string) => void = msg => console.warn(msg);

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
  }

  public onError(handler: (msg: string) => void) {
    this.errorHandler = handler;
  }

  // ============================================================================
  // SHARED STATE (server / MongoDB)
  // ============================================================================

  private async request(path: string, method = 'GET', body?: unknown): Promise<any> {
    const res = await authService.apiFetch(path, {
      method,
      ...(body !== undefined
        ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) throw new Error(data.error || `Server error (${res.status})`);
    return data;
  }

  /**
   * Saves a change on the server. The change is already visible on screen; if the
   * server rejects it, the real server state is loaded again and the user is told.
   */
  private async commit(path: string, method: string, body?: unknown): Promise<boolean> {
    try {
      await this.request(path, method, body);
      return true;
    } catch (e: any) {
      this.errorHandler(`Not saved: ${e.message || 'server not reachable'}`);
      return false;
    } finally {
      await this.loadShared();
    }
  }

  /** Loads what all users changed in DFR and applies it on top of the ERP data. */
  public async loadShared(): Promise<void> {
    if (!authService.isAuthenticated()) return;
    try {
      const data = await this.request('/api/state');
      if (!Array.isArray(data.billStates) || !Array.isArray(data.tally)) return;
      if (!this.state.migrated) {
        const moved = await this.migrateLocalData(data);
        this.state.migrated = true;
        if (moved) return this.loadShared();
      }

      const states: ServerBillState[] = data.billStates;
      this.state.labels = data.labels;
      this.state.categoryMappings = data.mappings;
      this.state.billLabelsMap = {};
      this.state.overrides = {};
      this.state.paidIds = [];
      this.acks.clear();
      for (const s of states) {
        if (s.label_ids?.length) this.state.billLabelsMap[s.header_id] = s.label_ids;
        if (s.holder_id && s.stage && s.erp_stage) {
          this.state.overrides[s.header_id] = {
            holder_id: s.holder_id,
            stage: s.stage,
            erp_stage: s.erp_stage,
            updated_at: s.updated_at,
          };
        }
        if (s.paid) this.state.paidIds.push(s.header_id);
        if (s.alert_ack_at) this.acks.set(s.header_id, s);
      }
      this.tally = new Map((data.tally as ServerTally[]).map(t => [t.header_id, t]));
      await this.loadArchive();
      this.applyShared();
      this.saveStateToStorage();
    } catch (e) {
      console.warn('Shared data not loaded, showing last known data:', e);
    }
  }

  /** Exported bills that the ERP no longer returns (Accounts / executives only) */
  private async loadArchive() {
    if (!isTallyTrackerAuthorized(authService.getCurrentUser())) return;
    if (Date.now() - this.archiveLoadedAt < 10 * 60 * 1000) return;
    const { bills } = await this.request('/api/tally/bills');
    this.archiveLoadedAt = Date.now();
    const known = new Set(this.state.erpBills.map(b => b.header_id));
    for (const b of bills as ErpBill[]) {
      if (!known.has(b.header_id)) this.state.erpBills.push(b);
    }
  }

  private applyShared() {
    for (const erp of this.state.erpBills) {
      const t = this.tally.get(erp.header_id);
      if (t) {
        erp.tally_status = 'EXPORTED';
        erp.tally_exported_date = t.tally_exported_date || erp.tally_exported_date;
      }
      const filed = t?.filing_status === 'FILED';
      erp.filing_status = filed ? 'FILED' : undefined;
      erp.filing_date = filed ? t!.filing_date : null;
      erp.filed_by = filed ? t!.filed_by : null;
      erp.filed_by_name = filed ? t!.filed_by_name : null;
    }
    for (const a of this.state.alerts) {
      const ack = this.acks.get(a.header_id);
      a.acknowledged_by = ack?.alert_ack_by || undefined;
      a.acknowledged_at = ack?.alert_ack_at || undefined;
    }
  }

  /** One time per browser: sends labels, payments and filing undos that older versions never sent. */
  private async migrateLocalData(server: { billStates: ServerBillState[]; labels: DfrLabel[]; tally: ServerTally[] }) {
    let moved = false;
    const send = async (path: string, body: unknown) => {
      try {
        await this.request(path, 'POST', body);
        moved = true;
      } catch (e) {
        console.warn('Old local data not moved:', path, e);
      }
    };
    const byId = new Map(server.billStates.map(s => [s.header_id, s]));
    const serverLabels = new Set(server.labels.map(l => l.id));
    for (const l of this.state.labels) if (!serverLabels.has(l.id)) await send('/api/labels', l);
    for (const [id, labelIds] of Object.entries(this.state.billLabelsMap)) {
      for (const labelId of labelIds) {
        if (!byId.get(Number(id))?.label_ids.includes(labelId)) {
          await send(`/api/bills/${id}/labels`, { label_id: labelId, attached: true });
        }
      }
    }
    if (isTallyTrackerAuthorized(authService.getCurrentUser())) {
      for (const h of this.state.holderHistory) {
        if (h.action === 'PAYMENT_COMPLETE' && !byId.get(h.header_id)?.paid) {
          await send(`/api/bills/${h.header_id}/payment`, {});
        }
      }
      const undone = new Map<number, string>();
      for (const h of this.state.holderHistory) {
        if (h.action === 'FILING_REVOKED') undone.set(h.header_id, h.changed_at);
      }
      for (const t of server.tally) {
        const at = undone.get(t.header_id);
        if (at && t.filing_status === 'FILED' && (t.filing_date || '') < at) {
          await send('/api/filing/revoke-filing', { header_id: t.header_id });
        }
      }
    }
    return moved;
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
    const paidIds = new Set(this.state.paidIds || []);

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
      // A manual handover counts until the ERP moves the bill to another stage
      const saved = this.state.overrides?.[erp.header_id];
      const override = saved && saved.erp_stage === stage ? saved : undefined;
      const overrideHolder = override && this.state.users.find(u => u.id === override.holder_id);
      const effectiveStage: ProcessStage =
        erp.filing_status === 'FILED' ? 'FILING' : override?.stage || stage;
      const isPaid = isClosed || paidIds.has(erp.header_id);

      // Business Rule: If a bill has moved to IAD, AO, JMD, ACCOUNTS, or TALLY, the custodian is strictly that department (NEVER Bill Inward RP staff)
      const isPostInwardStage =
        effectiveStage === 'IAD' ||
        effectiveStage === 'AO' ||
        effectiveStage === 'JMD' ||
        effectiveStage === 'ACCOUNTS' ||
        effectiveStage === 'TALLY' ||
        erp.tally_status === 'EXPORTED' ||
        erp.tally_status === 'POSTED';

      const effectiveHolder = overrideHolder
        ? overrideHolder
        : isPostInwardStage
        ? this.resolveHolderForBill(erp.category, effectiveStage)
        : dfrEntry?.current_holder_id
        ? this.state.users.find(u => u.id === dfrEntry.current_holder_id) || stageHolder
        : stageHolder;

      const dfr = {
        header_id: erp.header_id,
        current_holder_id: effectiveHolder.id,
        current_stage: effectiveStage,
        dfr_status: (isPaid ? 'PAID' : erp.tally_status === 'EXPORTED' ? 'TALLY_DONE' : 'OPEN') as DfrStatus,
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
      const rawFilingStatus = erp.filing_status;
      const filingStatus: FilingStatus | undefined =
        rawFilingStatus === 'FILED'
          ? 'FILED'
          : isAccountsExported
          ? 'PENDING'
          : undefined;

      const filingDate = erp.filing_date || null;
      const filedBy = erp.filed_by || null;
      const filedByName = erp.filed_by_name || (filedBy ? userMap.get(filedBy) : null);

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
    const erp = this.state.erpBills.find(b => b.header_id === headerId);
    if (erp) this.synthesizeAuditEventsForBill(erp); // deduplicated
    return auditService.getLogsForBill(headerId).sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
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
        precision: 'date',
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
          precision: 'none',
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
          precision: 'none',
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
          precision: 'none',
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
          precision: 'none',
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
          precision: 'none',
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
      const exportedAt = bill.tally_exported_date || '';
      const hasTime = exportedAt.includes('T');
      const tTally = hasTime
        ? exportedAt
        : exportedAt
        ? new Date(`${exportedAt}T20:00:00`).toISOString()
        : new Date(baseTime + 1000 * 60 * 420).toISOString();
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
          precision: hasTime ? undefined : exportedAt ? 'date' : 'none',
          action_label: 'Tally Exported',
          note: 'Confirmed bill posted to Tally software',
        }
      );
    }

    // Filing is a DFR action: its log entry comes from the server
  }

  // ============================================================================
  // MUTATIONS (Category Mappings & Human Checkpoints)
  // ============================================================================

  private audit(action: string, details: string, meta?: AuditLogMeta) {
    auditService.log(action, details, authService.getCurrentUser(), meta);
  }

  private async saveMapping(m: CategoryHolderMapping, isNew: boolean) {
    this.saveStateToStorage();
    if (await this.commit('/api/category-mappings', 'POST', m)) {
      this.audit(
        isNew ? 'CATEGORY_MAP_CREATE' : 'CATEGORY_MAP_UPDATE',
        `${isNew ? 'Added' : 'Updated'} category mapping: ${m.category} → ${m.holder_name} (${m.is_active ? 'Active' : 'Inactive'})`
      );
    }
  }

  public addCategoryMapping(category: string, holderId: string) {
    const m: CategoryHolderMapping = {
      id: `map-${Date.now()}`,
      category: category.trim().toUpperCase(),
      holder_id: holderId,
      holder_name: this.state.users.find(u => u.id === holderId)?.full_name || 'Staff',
      is_active: true,
      updated_at: new Date().toISOString(),
    };
    this.state.categoryMappings.push(m);
    return this.saveMapping(m, true);
  }

  public async updateCategoryMapping(id: string, category: string, holderId: string, isActive: boolean = true) {
    const m = this.state.categoryMappings.find(x => x.id === id);
    if (!m) return;
    m.category = category.trim().toUpperCase();
    m.holder_id = holderId;
    m.holder_name = this.state.users.find(u => u.id === holderId)?.full_name || m.holder_name;
    m.is_active = isActive;
    m.updated_at = new Date().toISOString();
    return this.saveMapping(m, false);
  }

  public async deleteCategoryMapping(id: string) {
    const m = this.state.categoryMappings.find(x => x.id === id);
    this.state.categoryMappings = this.state.categoryMappings.filter(x => x.id !== id);
    this.saveStateToStorage();
    if (await this.commit(`/api/category-mappings/${id}`, 'DELETE')) {
      this.audit('CATEGORY_MAP_DELETE', `Deleted category mapping for ${m?.category || id}`);
    }
  }

  private async saveLabel(label: DfrLabel, verb: string) {
    this.saveStateToStorage();
    if (await this.commit('/api/labels', 'POST', label)) {
      this.audit('LABEL_CHANGE', `${verb} label "${label.name}"`);
    }
  }

  public createLabel(name: string, color: string, description?: string) {
    const label: DfrLabel = { id: `lbl-${Date.now()}`, name, color, description };
    this.state.labels.push(label);
    return this.saveLabel(label, 'Created');
  }

  public async updateLabel(id: string, name: string, color: string, description?: string) {
    const label = this.state.labels.find(l => l.id === id);
    if (!label) return;
    Object.assign(label, { name, color, description });
    return this.saveLabel(label, 'Updated');
  }

  public async deleteLabel(id: string) {
    const label = this.state.labels.find(l => l.id === id);
    this.state.labels = this.state.labels.filter(l => l.id !== id);
    this.saveStateToStorage();
    if (await this.commit(`/api/labels/${id}`, 'DELETE')) {
      this.audit('LABEL_CHANGE', `Deleted label "${label?.name || id}"`);
    }
  }

  public async toggleBillLabel(headerId: number, labelId: string) {
    const list = this.state.billLabelsMap[headerId] || [];
    const attached = !list.includes(labelId);
    this.state.billLabelsMap[headerId] = attached ? [...list, labelId] : list.filter(id => id !== labelId);
    this.saveStateToStorage();
    await this.commit(`/api/bills/${headerId}/labels`, 'POST', { label_id: labelId, attached });
  }

  public async confirmHandover(headerId: number, toHolderId: string, toStage: ProcessStage, note?: string): Promise<boolean> {
    const erp = this.state.erpBills.find(x => x.header_id === headerId);
    const before = this.getBillByHeaderId(headerId);
    if (!erp || !before) return false;
    const erpStage = mapErpToDfrStage(erp);
    this.state.overrides = {
      ...this.state.overrides,
      [headerId]: { holder_id: toHolderId, stage: toStage, erp_stage: erpStage, updated_at: new Date().toISOString() },
    };
    this.saveStateToStorage();

    const ok = await this.commit(`/api/bills/${headerId}/handover`, 'POST', {
      to_holder_id: toHolderId,
      to_stage: toStage,
      erp_stage: erpStage,
      from_holder_id: before.current_holder_id,
      from_stage: before.current_stage,
      note,
    });
    if (ok) {
      const to = this.state.users.find(u => u.id === toHolderId)?.full_name || toHolderId;
      this.audit('MOVED', `Moved ${erp.br_no}: ${before.current_holder_name} → ${to} (${STAGE_DISPLAY_NAMES[toStage]})`, {
        header_id: headerId,
        br_no: erp.br_no,
        bill_no: erp.bill_no,
        previous_stage: before.current_stage,
        new_stage: toStage,
        previous_holder: before.current_holder_name,
        new_holder: to,
        note: note || null,
      });
    }
    return ok;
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

  /** Common path for tally / payment / filing actions on one bill */
  private async billAction(
    headerId: number,
    path: string,
    body: Record<string, unknown>,
    applyLocal: (erp: ErpBill) => void,
    log: { action: string; text: string; newStage: ProcessStage; note?: string }
  ): Promise<boolean> {
    if (!isTallyTrackerAuthorized(authService.getCurrentUser())) {
      this.errorHandler('Only Accounts and management can do this.');
      return false;
    }
    const erp = this.state.erpBills.find(x => x.header_id === headerId);
    const before = this.getBillByHeaderId(headerId);
    if (!erp || !before) return false;
    applyLocal(erp);
    this.saveStateToStorage();
    const ok = await this.commit(path, 'POST', { header_id: headerId, ...body });
    if (ok) {
      this.audit(log.action, `${log.text}: ${erp.br_no}`, {
        header_id: headerId,
        br_no: erp.br_no,
        bill_no: erp.bill_no,
        previous_stage: before.current_stage,
        new_stage: log.newStage,
        previous_holder: before.current_holder_name,
        note: log.note || null,
      });
    }
    return ok;
  }

  public markMovedToTally(headerId: number, note?: string) {
    const now = new Date().toISOString();
    const bill = this.state.erpBills.find(x => x.header_id === headerId);
    return this.billAction(
      headerId,
      '/api/tally/mark-exported',
      { tally_exported_date: now, bill_data: bill && { ...bill } },
      erp => {
        erp.tally_status = 'EXPORTED';
        erp.tally_exported_date = now;
        this.state.alerts = this.state.alerts.filter(a => a.header_id !== headerId);
      },
      { action: 'TALLY_EXPORTED', text: 'Exported to Tally', newStage: 'TALLY', note }
    );
  }

  public markPaymentCompleted(headerId: number, note?: string) {
    return this.billAction(
      headerId,
      `/api/bills/${headerId}/payment`,
      {},
      () => {
        this.state.paidIds = [...(this.state.paidIds || []), headerId];
      },
      { action: 'PAYMENT_COMPLETE', text: 'Payment completed', newStage: 'ACCOUNTS', note }
    );
  }

  public markBillAsFiled(headerId: number, note?: string) {
    const now = new Date().toISOString();
    const user = authService.getCurrentUser();
    const bill = this.state.erpBills.find(x => x.header_id === headerId);
    return this.billAction(
      headerId,
      '/api/filing/mark-filed',
      { filing_date: now, bill_data: bill && { ...bill } },
      erp => {
        erp.filing_status = 'FILED';
        erp.filing_date = now;
        erp.filed_by = user?.id;
        erp.filed_by_name = user?.full_name;
      },
      { action: 'FILED', text: 'Physically filed', newStage: 'FILING', note }
    );
  }

  public revokeBillFiling(headerId: number, note?: string) {
    return this.billAction(
      headerId,
      '/api/filing/revoke-filing',
      {},
      erp => {
        erp.filing_status = undefined;
        erp.filing_date = null;
        erp.filed_by = null;
        erp.filed_by_name = null;
      },
      { action: 'FILING_REVOKED', text: 'Filing undone, back to Pending Filing', newStage: 'ACCOUNTS', note }
    );
  }

  public async acknowledgeAlert(alertId: number) {
    const alert = this.state.alerts.find(a => a.id === alertId);
    if (!alert) return;
    if (await this.commit(`/api/bills/${alert.header_id}/ack`, 'POST', {})) {
      this.audit('ALERT_ACKNOWLEDGE', `Acknowledged ${alert.band} alert`, { header_id: alert.header_id });
    }
  }

  // ============================================================================
  // SYNCHRONIZATION WITH SELSOFT ERP API
  // ============================================================================

  /** Fetches ERP bills and shared DFR data. Calls made while a sync is running share its result. */
  public syncErpBillsNow(forceFullSync: boolean = true): Promise<SyncState> {
    if (!authService.isAuthenticated()) return Promise.resolve(this.state.syncState);
    if (!this.syncInFlight) {
      this.syncInFlight = this.runSync(forceFullSync).finally(() => {
        this.syncInFlight = null;
      });
    }
    return this.syncInFlight;
  }

  private async runSync(forceFullSync: boolean): Promise<SyncState> {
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

        // Process all incoming bills: new intakes + automated stage transitions
        for (const incomingBill of result.allBills) {
          const erpStage = mapErpToDfrStage(incomingBill);

          if (!existingDfrMap.has(incomingBill.header_id)) {
            // CASE 1: Brand New Bill Ingestion (Assigned to Person via Category Mapping)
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

    await this.loadShared();
    this.saveStateToStorage();
    await this.sendTallyChanges();
    return this.state.syncState;
  }

  /** Sends exported bills to the permanent archive; only bills that changed since the last send. */
  private async sendTallyChanges() {
    if (!isTallyTrackerAuthorized(authService.getCurrentUser())) return;
    const sigs = new Map<number, string>();
    const changed = this.state.erpBills.filter(b => {
      if (b.tally_status !== 'EXPORTED') return false;
      const sig = [b.br_no, b.br_date, b.category, b.supplier, b.bill_no, b.bill_date, b.amount, b.bill_status].join('|');
      sigs.set(b.header_id, sig);
      return this.sentToTally.get(b.header_id) !== sig;
    });
    if (changed.length === 0) return;
    try {
      await this.request('/api/tally/sync-merge', 'POST', { bills: changed });
      changed.forEach(b => this.sentToTally.set(b.header_id, sigs.get(b.header_id)!));
    } catch (e) {
      console.warn('Tally archive not updated, will retry on next sync:', e);
    }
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

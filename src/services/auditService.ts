import { AuditAction, AuditLogEntry, AuditSource, DfrUser, ProcessStage } from '../types/dfr';

const AUDIT_STORAGE_KEY = 'DFR_AUDIT_LOGS_V2';
const EVENT_SIGNATURES_KEY = 'DFR_AUDIT_EVENT_SIGNATURES_V2';

export const formatAuditActionLabel = (action: AuditAction | string): string => {
  const norm = (action || '').toUpperCase().trim();
  switch (norm) {
    case 'BILL_RECEIVED':
    case 'BILL_INWARD_INTAKE':
    case 'INTAKE':
      return 'Bill Received';
    case 'CHECKED':
    case 'IAD_CHECK':
      return 'Checked';
    case 'PASSED':
    case 'STAGE_PASS':
    case 'APPROVAL_PASS':
      return 'Passed';
    case 'REJECTED':
      return 'Rejected';
    case 'MOVED':
    case 'HANDOVER':
      return 'Moved';
    case 'TALLY_EXPORTED':
    case 'MOVE_TO_TALLY':
      return 'Tally Exported';
    case 'FILED':
    case 'FILING_COMPLETED':
      return 'Filed';
    case 'FILING_REVOKED':
      return 'Filing Revoked';
    case 'LOGIN':
      return 'Login';
    case 'LOGOUT':
      return 'Logout';
    case 'PAYMENT_COMPLETE':
      return 'Payment Done';
    case 'ERP_SYNC':
    case 'MANUAL_SYNC':
      return 'Sync';
    case 'CATEGORY_MAP_CREATE':
    case 'CATEGORY_MAP_UPDATE':
    case 'CATEGORY_MAP_DELETE':
    case 'USER_CREATE':
    case 'USER_UPDATE':
    case 'USER_DISABLE':
    case 'PASSWORD_RESET':
    case 'LABEL_CHANGE':
    case 'SETTINGS_UPDATE':
      return 'Settings Changed';
    case 'ALERT_ACKNOWLEDGE':
      return 'Alert Acknowledged';
    default:
      return action.replace(/_/g, ' ');
  }
};

export const formatAuditTimeOnly = (isoString?: string | null): string => {
  if (!isoString) return '—';
  try {
    const trimmed = isoString.trim();
    // If it's already in format like '09:10:30 AM' or '9:10:30 PM', return it
    if (/^\d{1,2}:\d{2}:\d{2}\s?(AM|PM)$/i.test(trimmed)) {
      return trimmed;
    }
    const d = new Date(trimmed);
    if (isNaN(d.getTime())) {
      // Check if it's like '09:10 AM' (missing seconds)
      if (/^\d{1,2}:\d{2}\s?(AM|PM)$/i.test(trimmed)) {
        const parts = trimmed.split(' ');
        const timePart = parts[0];
        const ampm = parts[1] || '';
        return `${timePart}:00 ${ampm}`.trim();
      }
      return trimmed;
    }
    return d.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });
  } catch {
    return '—';
  }
};

export const formatAuditDateOnly = (isoString?: string | null): string => {
  if (!isoString) return '—';
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '—';
  }
};

export const formatAuditDateTimeDisplay = (isoString?: string | null): string => {
  if (!isoString) return '—';
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return isoString;
    const dateStr = d.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    const timeStr = d.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });
    return `${dateStr}, ${timeStr}`;
  } catch {
    return '—';
  }
};

export interface AuditLogMeta {
  header_id?: number;
  br_no?: string;
  bill_no?: string;
  user_id?: string;
  user_name?: string;
  user_role?: string;
  previous_stage?: ProcessStage | string | null;
  new_stage?: ProcessStage | string | null;
  previous_holder?: string | null;
  new_holder?: string | null;
  status_before?: string | null;
  status_after?: string | null;
  rejection_reason?: string | null;
  note?: string | null;
  source?: AuditSource;
  timestamp?: string;
  previous_value?: string;
  new_value?: string;
  action_label?: string;
  precision?: 'date' | 'none';
}

/** Time to show for an entry. Never shows a time that was not actually recorded. */
export const auditEntryTime = (e: AuditLogEntry): string =>
  e.precision ? '' : formatAuditTimeOnly(e.timestamp || e.time);

export const auditEntryDate = (e: AuditLogEntry): string =>
  e.precision === 'none' ? 'Date not in ERP' : formatAuditDateOnly(e.timestamp || e.date);

type Fetcher = (path: string, init?: RequestInit) => Promise<Response>;

class AuditService {
  private logs: AuditLogEntry[] = [];
  /** User actions stored on the server, shared by all devices */
  private serverLogs = new Map<number, AuditLogEntry>();
  private fetcher: Fetcher | null = null;
  private eventSignatures: Set<string> = new Set();
  private listeners: Array<() => void> = [];

  constructor() {
    this.loadState();
  }

  /** Set by authService (avoids a circular import) */
  public setFetcher(f: Fetcher) {
    this.fetcher = f;
  }

  private addServerLogs(rows: any[]) {
    for (const r of rows) {
      const m = r.meta || {};
      this.serverLogs.set(r.id, {
        ...m,
        id: r.id,
        header_id: r.header_id ?? undefined,
        user_id: r.user_id,
        user_name: r.user_name,
        user_role: r.user_role,
        action: r.action,
        action_label: m.action_label || formatAuditActionLabel(r.action),
        details: r.details,
        source: 'DFR',
        timestamp: r.timestamp,
        date: formatAuditDateOnly(r.timestamp),
        time: formatAuditTimeOnly(r.timestamp),
      });
    }
    this.notify();
  }

  private async fetchServerLogs(path: string) {
    if (!this.fetcher) return;
    try {
      const res = await this.fetcher(path);
      const data = await res.json();
      if (res.ok && Array.isArray(data.logs)) this.addServerLogs(data.logs);
    } catch {
      // offline: keep what is already loaded
    }
  }

  /** Recent activity of all users (executives only) */
  public loadRecent() {
    return this.fetchServerLogs('/api/audit-logs');
  }

  /** Actions taken on one bill by anyone */
  public loadBill(headerId: number) {
    return this.fetchServerLogs(`/api/bills/${headerId}/logs`);
  }

  private async push(entry: AuditLogEntry) {
    if (!this.fetcher) return;
    const { id, header_id, action, details, user_id, user_name, user_role, timestamp, date, time, ...meta } = entry;
    try {
      const res = await this.fetcher('/api/audit-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, details, header_id, meta }),
      });
      const data = await res.json();
      if (res.ok && data.log) {
        // The server copy replaces the local one
        this.logs = this.logs.filter(l => l !== entry);
        this.saveLogs();
        this.addServerLogs([data.log]);
      }
    } catch {
      // stays in the local log
    }
  }

  private loadState() {
    const saved = localStorage.getItem(AUDIT_STORAGE_KEY);
    if (saved) {
      try {
        const parsed: AuditLogEntry[] = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          this.logs = parsed
            .filter(
              l => l.action !== 'ERP_SYNC' && l.action !== 'MANUAL_SYNC' && l.action !== 'SYNC'
            )
            .map(l => ({
              ...l,
              // Older versions saved calculated times for ERP steps as if they were real
              precision:
                l.precision ||
                (l.source === 'ERP' && !(l.note || '').startsWith('ERP process stage progressed')
                  ? l.action === 'BILL_RECEIVED'
                    ? ('date' as const)
                    : ('none' as const)
                  : undefined),
              time: formatAuditTimeOnly(l.timestamp || l.time),
              date: formatAuditDateOnly(l.timestamp || l.date),
            }));
        }
      } catch (e) {
        console.error('Failed to parse audit logs:', e);
        this.logs = [];
      }
    }

    const savedSigs = localStorage.getItem(EVENT_SIGNATURES_KEY);
    if (savedSigs) {
      try {
        const arr = JSON.parse(savedSigs);
        if (Array.isArray(arr)) {
          this.eventSignatures = new Set(arr);
        }
      } catch (e) {
        this.eventSignatures = new Set();
      }
    }
  }

  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Persists logs. Writes are coalesced: a bulk operation (e.g. the first ERP sync
   * creating thousands of entries) triggers ONE write instead of one per entry, which
   * previously re-serialised the whole log thousands of times and froze the page.
   */
  private saveLogs() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushLogs();
    }, 400);
  }

  private flushLogs() {
    // Keep up to 3000 logs, shrinking if the browser storage quota is hit
    for (const keep of [3000, 1500, 500]) {
      try {
        localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(this.logs.slice(0, keep)));
        localStorage.setItem(
          EVENT_SIGNATURES_KEY,
          JSON.stringify(Array.from(this.eventSignatures).slice(-keep))
        );
        break;
      } catch (e) {
        if (keep === 500) console.warn('Failed to save audit logs to localStorage:', e);
      }
    }
    this.notify();
  }

  public subscribe(listener: () => void) {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  private notify() {
    this.listeners.forEach(l => l());
  }

  public log(
    action: AuditAction | string,
    details: string,
    user?: DfrUser | { id?: string; username?: string; full_name?: string; role?: string } | null,
    meta?: AuditLogMeta
  ): AuditLogEntry | null {
    // Exclude raw automatic background sync heartbeats from cluttering the table
    if (action === 'ERP_SYNC' || action === 'MANUAL_SYNC' || action === 'SYNC') {
      return null;
    }

    const timestamp = meta?.timestamp || new Date().toISOString();
    const nextId = this.logs.reduce((max, l) => Math.max(max, l.id), 0) + 1;

    const entry: AuditLogEntry = {
      id: nextId,
      header_id: meta?.header_id,
      br_no: meta?.br_no,
      bill_no: meta?.bill_no,
      user_id: meta?.user_id || user?.id || 'SYSTEM',
      user_name: meta?.user_name || user?.full_name || (user as any)?.username || 'SYSTEM',
      user_role: meta?.user_role || user?.role || 'STAFF',
      action,
      action_label: meta?.action_label || formatAuditActionLabel(action),
      previous_stage: meta?.previous_stage || null,
      new_stage: meta?.new_stage || null,
      previous_holder: meta?.previous_holder || null,
      new_holder: meta?.new_holder || null,
      status_before: meta?.status_before || null,
      status_after: meta?.status_after || null,
      rejection_reason: meta?.rejection_reason || null,
      note: meta?.note || null,
      details,
      source: meta?.source || 'DFR',
      timestamp,
      date: meta?.timestamp ? formatAuditDateOnly(meta.timestamp) : formatAuditDateOnly(timestamp),
      time: meta?.timestamp ? formatAuditTimeOnly(meta.timestamp) : formatAuditTimeOnly(timestamp),
      previous_value: meta?.previous_value,
      new_value: meta?.new_value,
      precision: meta?.precision,
    };

    this.logs.unshift(entry);
    this.saveLogs();
    // Real user actions go to the server; events derived from ERP data are rebuilt on each device
    if (entry.source === 'DFR' && !meta?.timestamp && user) this.push(entry);
    return entry;
  }

  /**
   * Logs a deduplicated event. If the signature has already been recorded, skips logging.
   */
  public logUniqueEvent(
    signature: string,
    action: AuditAction | string,
    details: string,
    user?: DfrUser | { id?: string; username?: string; full_name?: string; role?: string } | null,
    meta?: AuditLogMeta
  ): AuditLogEntry | null {
    if (this.eventSignatures.has(signature)) {
      return null;
    }
    this.eventSignatures.add(signature);
    return this.log(action, details, user, meta);
  }

  public getLogs(): AuditLogEntry[] {
    return [...this.serverLogs.values(), ...this.logs].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }

  public getLogsForBill(headerId: number): AuditLogEntry[] {
    const server = [...this.serverLogs.values()].filter(l => l.header_id === headerId);
    // An export done in DFR has its own log entry; skip the one derived from the bill data
    const exportedInDfr = server.some(l => l.action === 'TALLY_EXPORTED');
    return [...server, ...this.logs.filter(l => l.header_id === headerId && !(exportedInDfr && l.action === 'TALLY_EXPORTED'))]
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  }

  public clearLogs() {
    this.logs = [];
    this.eventSignatures.clear();
    this.saveLogs();
  }

  public exportCsv(filteredLogs?: AuditLogEntry[]): string {
    const list = filteredLogs || this.getLogs();
    const headers = [
      'ID',
      'Timestamp',
      'Date',
      'Time',
      'Header ID',
      'BR No',
      'Bill No',
      'User Name',
      'User Role',
      'Action',
      'Action Label',
      'Previous Stage',
      'New Stage',
      'Previous Holder',
      'New Holder',
      'Status Before',
      'Status After',
      'Rejection Reason',
      'Details',
      'Note',
      'Source',
    ];

    const rows = list.map(l => [
      l.id,
      `"${l.precision ? '' : l.timestamp}"`,
      `"${auditEntryDate(l)}"`,
      `"${auditEntryTime(l)}"`,
      l.header_id || '',
      `"${(l.br_no || '').replace(/"/g, '""')}"`,
      `"${(l.bill_no || '').replace(/"/g, '""')}"`,
      `"${(l.user_name || '').replace(/"/g, '""')}"`,
      `"${(l.user_role || '').replace(/"/g, '""')}"`,
      `"${l.action}"`,
      `"${(l.action_label || formatAuditActionLabel(l.action)).replace(/"/g, '""')}"`,
      `"${(l.previous_stage || '').replace(/"/g, '""')}"`,
      `"${(l.new_stage || '').replace(/"/g, '""')}"`,
      `"${(l.previous_holder || '').replace(/"/g, '""')}"`,
      `"${(l.new_holder || '').replace(/"/g, '""')}"`,
      `"${(l.status_before || '').replace(/"/g, '""')}"`,
      `"${(l.status_after || '').replace(/"/g, '""')}"`,
      `"${(l.rejection_reason || '').replace(/"/g, '""')}"`,
      `"${(l.details || '').replace(/"/g, '""')}"`,
      `"${(l.note || '').replace(/"/g, '""')}"`,
      `"${l.source || 'DFR'}"`,
    ]);

    return [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
  }
}

export const auditService = new AuditService();

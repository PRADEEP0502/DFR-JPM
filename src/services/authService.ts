import { AuthSession, DfrUser, UserDepartment, UserRole, AccessLevel } from '../types/dfr';
import { auditService } from './auditService';

const USERS_STORAGE_KEY = 'DFR_ENTERPRISE_USERS_V2';
const SESSION_STORAGE_KEY = 'DFR_AUTH_SESSION_TOKEN_V2';

// Non-sensitive seed profiles used for display until the server directory loads
export const DEFAULT_USERS: DfrUser[] = [
  {
    id: 'user-001',
    username: 'vanitha',
    full_name: 'VANITHA',
    department: 'PURCHASE',
    role: 'STAFF',
    access_level: 'DEPARTMENT_ACCESS',
    active: true,
    created_at: '2026-08-27T00:00:00Z',
  },
  {
    id: 'user-002',
    username: 'jayasuriya',
    full_name: 'JAYASURIYA',
    department: 'PURCHASE',
    role: 'STAFF',
    access_level: 'DEPARTMENT_ACCESS',
    active: true,
    created_at: '2026-08-27T00:00:00Z',
  },
  {
    id: 'user-003',
    username: 'krithika',
    full_name: 'KRITHIKA',
    department: 'PURCHASE',
    role: 'STAFF',
    access_level: 'DEPARTMENT_ACCESS',
    active: true,
    created_at: '2026-08-27T00:00:00Z',
  },
  {
    id: 'user-004',
    username: 'iad',
    full_name: 'IAD',
    department: 'IAD',
    role: 'STAFF',
    access_level: 'DEPARTMENT_ACCESS',
    active: true,
    created_at: '2026-08-27T00:00:00Z',
  },
  {
    id: 'user-005',
    username: 'ao',
    full_name: 'AO',
    department: 'AO',
    role: 'MANAGER',
    access_level: 'DEPARTMENT_ACCESS',
    active: true,
    created_at: '2026-08-27T00:00:00Z',
  },
  {
    id: 'user-006',
    username: 'gm',
    full_name: 'GM',
    department: 'GM',
    role: 'MANAGER',
    access_level: 'DEPARTMENT_ACCESS',
    active: true,
    created_at: '2026-08-27T00:00:00Z',
  },
  {
    id: 'user-007',
    username: 'jmd',
    full_name: 'JMD',
    department: 'JMD',
    role: 'MD',
    access_level: 'FULL_EDIT',
    active: true,
    created_at: '2026-08-27T00:00:00Z',
  },
  {
    id: 'user-008',
    username: 'md_mam',
    full_name: 'MD_MAM',
    department: 'MD',
    role: 'MD',
    access_level: 'FULL_EDIT',
    active: true,
    created_at: '2026-08-27T00:00:00Z',
  },
  {
    id: 'user-009',
    username: 'md',
    full_name: 'MD',
    department: 'MD',
    role: 'MD',
    access_level: 'FULL_EDIT',
    active: true,
    created_at: '2026-08-27T00:00:00Z',
  },
  {
    id: 'user-010',
    username: 'dfr_admin',
    full_name: 'DFR_ADMIN',
    department: 'SYSTEM ADMIN',
    role: 'ADMIN',
    access_level: 'FULL_ACCESS',
    active: true,
    created_at: '2026-08-27T00:00:00Z',
  },
  {
    id: 'user-011',
    username: 'accounts',
    full_name: 'ACCOUNTS',
    department: 'ACCOUNTS',
    role: 'STAFF',
    access_level: 'DEPARTMENT_ACCESS',
    active: true,
    created_at: '2026-08-27T00:00:00Z',
  },
];

/**
 * Authentication is performed by the server (/api/auth/*). Passwords and hashes
 * never exist in the browser; the client only holds a signed, expiring session
 * token plus a non-sensitive cache of user profiles for display purposes.
 * All authorization is enforced again on the server.
 */
class AuthService {
  private users: DfrUser[] = [];
  private currentSession: AuthSession | null = null;
  private listeners: Array<() => void> = [];

  constructor() {
    auditService.setFetcher((path, init) => this.apiFetch(path, init));
    this.loadUsers();
    this.restoreSession();
  }

  private loadUsers() {
    try {
      const saved = localStorage.getItem(USERS_STORAGE_KEY);
      const parsed = saved ? JSON.parse(saved) : null;
      if (Array.isArray(parsed) && parsed.length > 0) {
        this.users = parsed;
        return;
      }
    } catch (e) {
      console.error('Failed to parse cached users:', e);
    }
    this.users = [...DEFAULT_USERS];
  }

  private cacheUsers() {
    try {
      localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(this.users));
    } catch (e) {
      console.warn('Failed to cache users:', e);
    }
    this.notify();
  }

  /** Persists the session; falls back to sessionStorage, then memory only, if storage is full. */
  private persistSession(session: AuthSession) {
    const value = JSON.stringify(session);
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, value);
      return;
    } catch {
      // Free space used by the large, rebuildable users cache and retry once
      try {
        localStorage.removeItem(USERS_STORAGE_KEY);
        localStorage.setItem(SESSION_STORAGE_KEY, value);
        return;
      } catch {
        // fall through
      }
    }
    try {
      sessionStorage.setItem(SESSION_STORAGE_KEY, value);
    } catch {
      // memory-only session: user stays logged in until the page is closed
    }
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

  public getUsers(): DfrUser[] {
    return [...this.users];
  }

  public getCurrentSession(): AuthSession | null {
    return this.currentSession;
  }

  public getCurrentUser(): DfrUser | null {
    return this.currentSession ? this.currentSession.user : null;
  }

  public isAuthenticated(): boolean {
    if (!this.currentSession) return false;
    return Date.now() < new Date(this.currentSession.expires_at).getTime();
  }

  /** Bearer token for API calls ('' when signed out). */
  public getToken(): string {
    return this.currentSession?.token || '';
  }

  /** Headers for authenticated API requests. */
  public authHeaders(extra: Record<string, string> = {}): Record<string, string> {
    const token = this.getToken();
    return token ? { ...extra, Authorization: `Bearer ${token}` } : { ...extra };
  }

  /** fetch() wrapper that attaches the session token and signs out on 401. */
  public async apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
    const res = await fetch(input, {
      ...init,
      headers: this.authHeaders((init.headers as Record<string, string>) || {}),
    });
    if (res.status === 401 && this.currentSession) {
      this.clearSession();
    }
    return res;
  }

  private clearSession() {
    this.currentSession = null;
    localStorage.removeItem(SESSION_STORAGE_KEY);
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
    this.notify();
  }

  /**
   * Restores a stored session (expiry checked locally) and confirms it with the
   * server in the background; an invalid token signs the user out.
   */
  public restoreSession(): AuthSession | null {
    const saved = localStorage.getItem(SESSION_STORAGE_KEY) || sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!saved) {
      this.currentSession = null;
      return null;
    }

    try {
      const session: AuthSession = JSON.parse(saved);
      if (!session.token || Date.now() >= new Date(session.expires_at).getTime()) {
        localStorage.removeItem(SESSION_STORAGE_KEY);
        this.currentSession = null;
        return null;
      }
      const firstRestore = !this.currentSession;
      this.currentSession = session;
      if (firstRestore) {
        this.verifyWithServer();
      }
      return this.currentSession;
    } catch (e) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      this.currentSession = null;
      return null;
    }
  }

  private async verifyWithServer() {
    try {
      const res = await this.apiFetch('/api/auth/session');
      if (res.ok) {
        const data = await res.json();
        if (data.valid && data.user && this.currentSession) {
          this.currentSession = { ...this.currentSession, user: data.user };
          this.persistSession(this.currentSession);
          this.notify();
          this.refreshUsers();
        }
      }
    } catch {
      // Server unreachable: keep the session; API calls will still be rejected server-side if invalid.
    }
  }

  /** Reloads the user directory from the server. */
  public async refreshUsers(): Promise<void> {
    try {
      const res = await this.apiFetch('/api/users');
      if (!res.ok) return;
      const data = await res.json();
      if (data.success && Array.isArray(data.users) && data.users.length > 0) {
        this.users = data.users;
        this.cacheUsers();
      }
    } catch {
      // keep cache
    }
  }

  /** Authenticates against the server. */
  public async login(
    identifier: string,
    password: string
  ): Promise<{ success: boolean; error?: string; user?: DfrUser }> {
    const cleanId = identifier.trim();
    const cleanPass = password.trim();

    if (!cleanId || !cleanPass) {
      return { success: false, error: 'Please provide both User ID and password.' };
    }

    let data: any;
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: cleanId, password: cleanPass }),
      });
      data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        auditService.log('LOGIN', `Failed login attempt for ${cleanId}`, null);
        return { success: false, error: data.error || 'Login failed. Please try again.' };
      }
    } catch {
      return { success: false, error: 'Unable to reach the server. Please try again.' };
    }

    const user: DfrUser = data.user;
    const session: AuthSession = {
      token: data.token,
      user,
      created_at: new Date().toISOString(),
      expires_at: data.expiresAt,
    };
    this.currentSession = session;
    this.persistSession(session);

    auditService.log(
      'LOGIN',
      `User ${user.full_name} (${user.role} - ${user.department}) authenticated successfully`,
      user
    );
    await this.refreshUsers();
    this.notify();

    return { success: true, user };
  }

  public logout() {
    const user = this.getCurrentUser();
    if (user) {
      auditService.log('LOGOUT', `User ${user.full_name} logged out explicitly`, user);
      fetch('/api/auth/logout', { method: 'POST', headers: this.authHeaders() }).catch(() => {});
    }
    this.clearSession();
  }

  public hasPermission(requiredLevel: AccessLevel): boolean {
    const user = this.getCurrentUser();
    if (!user) return false;

    const isAdmin = user.role === 'ADMIN' || user.access_level === 'FULL_ACCESS';
    if (isAdmin) return true;

    if (requiredLevel === 'FULL_ACCESS') {
      return isAdmin;
    }

    if (requiredLevel === 'FULL_EDIT') {
      return user.role === 'MD' || user.access_level === 'FULL_EDIT';
    }

    return true; // DEPARTMENT_ACCESS
  }

  private async adminRequest(path: string, method: string, body: unknown): Promise<any> {
    const res = await this.apiFetch(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  public async createUser(
    userData: Omit<DfrUser, 'id' | 'created_at'>,
    initialPassword: string
  ): Promise<DfrUser> {
    const data = await this.adminRequest('/api/users', 'POST', { ...userData, password: initialPassword });
    await this.refreshUsers();
    auditService.log(
      'USER_CREATE',
      `Created new user ${data.user.full_name} (${data.user.role} - ${data.user.department})`,
      this.getCurrentUser()
    );
    return data.user;
  }

  public async updateUser(id: string, updates: Partial<DfrUser>) {
    const prev = this.users.find(u => u.id === id);
    const data = await this.adminRequest(`/api/users/${encodeURIComponent(id)}`, 'PATCH', updates);
    await this.refreshUsers();
    auditService.log(
      'USER_UPDATE',
      `Updated user profile for ${data.user.full_name}`,
      this.getCurrentUser(),
      {
        previous_value: `Role: ${prev?.role}`,
        new_value: `Role: ${data.user.role}`,
      }
    );
  }

  public async resetPassword(id: string, newPass: string) {
    await this.adminRequest(`/api/users/${encodeURIComponent(id)}/password`, 'POST', { password: newPass });
    const user = this.users.find(u => u.id === id);
    auditService.log(
      'PASSWORD_RESET',
      `Reset password for user ${user?.full_name ?? id}`,
      this.getCurrentUser()
    );
  }

  public async toggleUserActive(id: string) {
    const user = this.users.find(u => u.id === id);
    if (!user || user.role === 'ADMIN') return; // Primary admin cannot be deactivated

    const active = !user.active;
    await this.adminRequest(`/api/users/${encodeURIComponent(id)}`, 'PATCH', { active });
    await this.refreshUsers();
    auditService.log(
      active ? 'USER_UPDATE' : 'USER_DISABLE',
      `Changed user ${user.full_name} status to ${active ? 'Active' : 'Inactive'}`,
      this.getCurrentUser()
    );
  }
}

export const authService = new AuthService();

/**
 * Tally Tracker Authorization Guard:
 * Accessible ONLY for specified User IDs:
 * 1. ACCOUNTS (user-011 / accounts / ACCOUNTS)
 * 2. JMD (user-007 / jmd / JMD)
 * 3. MD (user-009 / md / MD)
 * 4. MD_MAM (user-008 / md_mam / MD_MAM)
 * 5. DFR_ADMIN (user-010 / dfr_admin / DFR_ADMIN / admin)
 */
export const isTallyTrackerAuthorized = (user?: DfrUser | null): boolean => {
  if (!user) return false;

  const uname = (user.username || '').toLowerCase().trim();
  const fname = (user.full_name || '').toUpperCase().trim();
  const uid = (user.id || '').toLowerCase().trim();

  const allowedUsernames = new Set([
    'accounts',
    'jmd',
    'md',
    'md_mam',
    'mdmam',
    'dfr_admin',
    'dfradmin',
    'admin',
  ]);

  const allowedFullNames = new Set([
    'ACCOUNTS',
    'JMD',
    'MD',
    'MD_MAM',
    'MD MAM',
    'DFR_ADMIN',
    'DFR ADMIN',
    'SUPER ADMIN',
    'ADMIN',
  ]);

  const allowedIds = new Set([
    'user-007', // JMD
    'user-008', // MD_MAM
    'user-009', // MD
    'user-010', // DFR_ADMIN
    'user-011', // ACCOUNTS
    'user-000', // DFR ADMIN / SUPER ADMIN
    'accounts',
    'jmd',
    'md',
    'md_mam',
    'dfr_admin',
  ]);

  return (
    allowedUsernames.has(uname) ||
    allowedFullNames.has(fname) ||
    allowedIds.has(uid) ||
    (user.department === 'ACCOUNTS' && uname === 'accounts')
  );
};

/**
 * Audit Log & Admin Settings Authorization Guard:
 * Accessible ONLY for specified User IDs / Personas:
 * 1. MD (user-009 / md / MD)
 * 2. JMD (user-007 / jmd / JMD)
 * 3. MD_MAM (user-008 / md_mam / MD_MAM)
 * 4. DFR_ADMIN (user-010 / dfr_admin / DFR_ADMIN / admin)
 */
export const isAuditLogAuthorized = (user?: DfrUser | null): boolean => {
  if (!user) return false;

  const uname = (user.username || '').toLowerCase().trim();
  const fname = (user.full_name || '').toUpperCase().trim();
  const uid = (user.id || '').toLowerCase().trim();

  const allowedUsernames = new Set([
    'md',
    'jmd',
    'md_mam',
    'mdmam',
    'dfr_admin',
    'dfradmin',
    'admin',
  ]);

  const allowedFullNames = new Set([
    'MD',
    'JMD',
    'MD_MAM',
    'MD MAM',
    'DFR_ADMIN',
    'DFR ADMIN',
    'SUPER ADMIN',
    'ADMIN',
  ]);

  const allowedIds = new Set([
    'user-007', // JMD
    'user-008', // MD_MAM
    'user-009', // MD
    'user-010', // DFR_ADMIN
    'user-000', // SUPER ADMIN
    'md',
    'jmd',
    'md_mam',
    'dfr_admin',
  ]);

  return (
    allowedUsernames.has(uname) ||
    allowedFullNames.has(fname) ||
    allowedIds.has(uid)
  );
};

export const isAdminSettingsAuthorized = isAuditLogAuthorized;

/**
 * Filing Authorization Guard:
 * Filing action (Mark as Filed) is primarily executable by ACCOUNTS staff,
 * as well as senior executive roles (JMD, MD, MD_MAM, DFR_ADMIN).
 */
export const isFilingAuthorized = (user?: DfrUser | null): boolean => {
  return isTallyTrackerAuthorized(user);
};


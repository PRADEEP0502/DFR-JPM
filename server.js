import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dns from 'dns';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import crypto from 'crypto';

// Resolve DNS SRV query issues on local Windows networks/ISPs
try {
  dns.setServers(['8.8.8.8', '8.8.4.4', '1.1.1.1']);
} catch (e) {
  // Ignore if custom DNS cannot be set
}

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 3000;
const DIST_DIR = path.join(__dirname, 'dist');
const ERP_BASE_URL = 'http://103.168.241.16/BillpassingApplication/api/approval';
const MONGODB_URI = process.env.MONGODB_URI;
if (!MONGODB_URI) {
  console.error('FATAL: MONGODB_URI environment variable is not set. Copy .env.example to .env and fill it in.');
  process.exit(1);
}

// Secret used to sign session tokens. Must be set in production.
let SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
  if (process.env.NODE_ENV === 'production') {
    console.error('FATAL: SESSION_SECRET (min 32 chars) must be set in production.');
    process.exit(1);
  }
  SESSION_SECRET = crypto.randomBytes(48).toString('hex');
  console.warn('WARNING: SESSION_SECRET not set; using an ephemeral secret (sessions reset on restart).');
}
const SESSION_TTL_MS = (Number(process.env.SESSION_TTL_HOURS) || 12) * 60 * 60 * 1000;
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean);
const MAX_BODY_BYTES = 10 * 1024 * 1024;
const MIN_PASSWORD_LENGTH = 8;

const MIME_TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

// ============================================================================
// MONGOOSE SCHEMAS & MODELS
// ============================================================================

const UserSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  username: { type: String, required: true, unique: true, lowercase: true, trim: true },
  full_name: { type: String, required: true, trim: true },
  department: { type: String, required: true },
  role: { type: String, required: true },
  access_level: { type: String, required: true },
  active: { type: Boolean, default: true },
  password_hash: { type: String, required: true },
  last_login_at: { type: String, default: null },
  created_at: { type: String, default: () => new Date().toISOString() },
});

const CategoryMappingSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  category: { type: String, required: true, uppercase: true, trim: true },
  holder_id: { type: String, required: true },
  holder_name: { type: String, required: true },
  is_active: { type: Boolean, default: true },
  updated_at: { type: String, default: () => new Date().toISOString() },
});

const HolderHistorySchema = new mongoose.Schema({
  id: { type: Number, required: true, unique: true },
  header_id: { type: Number, required: true, index: true },
  from_holder_id: { type: String, default: null },
  to_holder_id: { type: String, required: true },
  from_stage: { type: String, default: null },
  to_stage: { type: String, required: true },
  changed_by: { type: String, required: true },
  source: { type: String, default: 'Manual Handover' },
  note: { type: String, default: '' },
  changed_at: { type: String, default: () => new Date().toISOString() },
});

const AuditLogSchema = new mongoose.Schema({
  id: { type: Number, required: true, unique: true },
  user_id: { type: String, default: 'SYSTEM' },
  user_name: { type: String, default: 'System' },
  user_role: { type: String, default: 'SYSTEM' },
  action: { type: String, required: true },
  details: { type: String, required: true },
  header_id: { type: Number, default: null },
  timestamp: { type: String, default: () => new Date().toISOString() },
});

const HistoricalBillSchema = new mongoose.Schema({
  header_id: { type: Number, required: true, unique: true, index: true },
  br_no: { type: String, required: true },
  br_date: { type: String, required: true },
  category: { type: String, default: 'GENERAL' },
  supplier: { type: String, default: '' },
  bill_no: { type: String, default: '—' },
  bill_date: { type: String, default: '' },
  amount: { type: Number, default: 0 },
  approval_status: { type: String, default: 'Approved' },
  next_approver: { type: String, default: '' },
  rejected_by: { type: String, default: '' },
  rejection_reason: { type: String, default: '' },
  tally_status: { type: String, default: 'Exported' },
  bill_status: { type: String, default: 'OPEN' },
  tally_exported_date: { type: String, index: true },
  filing_status: { type: String, default: 'PENDING' },
  filing_date: { type: String, default: null },
  filed_by: { type: String, default: null },
  filed_by_name: { type: String, default: null },
  last_modified_datetime: { type: String, default: () => new Date().toISOString() },
  updated_at: { type: String, default: () => new Date().toISOString() },
});

const User = mongoose.model('User', UserSchema);
const CategoryMapping = mongoose.model('CategoryMapping', CategoryMappingSchema);
const HolderHistory = mongoose.model('HolderHistory', HolderHistorySchema);
const AuditLog = mongoose.model('AuditLog', AuditLogSchema);
const HistoricalBill = mongoose.model('HistoricalBill', HistoricalBillSchema);

// ============================================================================
// 10 DEFAULT SEED USERS & MAPPINGS
// ============================================================================

const DEFAULT_USERS = [
  { id: 'user-001', username: 'vanitha', full_name: 'VANITHA', department: 'PURCHASE', role: 'STAFF', access_level: 'DEPARTMENT_ACCESS', active: true },
  { id: 'user-002', username: 'jayasuriya', full_name: 'JAYASURIYA', department: 'PURCHASE', role: 'STAFF', access_level: 'DEPARTMENT_ACCESS', active: true },
  { id: 'user-003', username: 'krithika', full_name: 'KRITHIKA', department: 'PURCHASE', role: 'STAFF', access_level: 'DEPARTMENT_ACCESS', active: true },
  { id: 'user-004', username: 'iad', full_name: 'IAD', department: 'IAD', role: 'STAFF', access_level: 'DEPARTMENT_ACCESS', active: true },
  { id: 'user-005', username: 'ao', full_name: 'AO', department: 'AO', role: 'MANAGER', access_level: 'DEPARTMENT_ACCESS', active: true },
  { id: 'user-006', username: 'gm', full_name: 'GM', department: 'GM', role: 'MANAGER', access_level: 'DEPARTMENT_ACCESS', active: true },
  { id: 'user-007', username: 'jmd', full_name: 'JMD', department: 'JMD', role: 'MD', access_level: 'FULL_EDIT', active: true },
  { id: 'user-008', username: 'md_mam', full_name: 'MD_MAM', department: 'MD', role: 'MD', access_level: 'FULL_EDIT', active: true },
  { id: 'user-009', username: 'md', full_name: 'MD', department: 'MD', role: 'MD', access_level: 'FULL_EDIT', active: true },
  { id: 'user-010', username: 'dfr_admin', full_name: 'DFR_ADMIN', department: 'SYSTEM ADMIN', role: 'ADMIN', access_level: 'FULL_ACCESS', active: true },
  { id: 'user-011', username: 'accounts', full_name: 'ACCOUNTS', department: 'ACCOUNTS', role: 'STAFF', access_level: 'DEPARTMENT_ACCESS', active: true },
];

const DEFAULT_CATEGORY_MAPPINGS = [
  { id: 'map-1', category: 'CHEMICAL', holder_id: 'user-001', holder_name: 'VANITHA', is_active: true },
  { id: 'map-2', category: 'DYES', holder_id: 'user-001', holder_name: 'VANITHA', is_active: true },
  { id: 'map-3', category: 'POLYBAG', holder_id: 'user-001', holder_name: 'VANITHA', is_active: true },
  { id: 'map-4', category: 'MAINTENANCE', holder_id: 'user-002', holder_name: 'JAYASURIYA', is_active: true },
  { id: 'map-5', category: 'ELECTRICAL', holder_id: 'user-002', holder_name: 'JAYASURIYA', is_active: true },
  { id: 'map-6', category: 'STATIONARY', holder_id: 'user-003', holder_name: 'KRITHIKA', is_active: true },
  { id: 'map-7', category: 'CLEANING PURPOSE', holder_id: 'user-003', holder_name: 'KRITHIKA', is_active: true },
  { id: 'map-8', category: 'SERVICE', holder_id: 'user-002', holder_name: 'JAYASURIYA', is_active: true },
];

function generatePassword() {
  return crypto.randomBytes(12).toString('base64url');
}

// Connect (or reconnect) on demand. A failed attempt is never cached, so a
// serverless instance that hit a transient Atlas error recovers on the next request.
let connectPromise = null;
let seeded = false;
function ensureDb() {
  if (mongoose.connection.readyState === 1 && seeded) return Promise.resolve();
  if (!connectPromise) {
    connectPromise = initializeDatabase().finally(() => {
      connectPromise = null;
    });
  }
  return connectPromise;
}

async function initializeDatabase() {
  try {
    if (mongoose.connection.readyState !== 1) {
      console.log('Connecting to MongoDB Atlas...');
      await mongoose.connect(MONGODB_URI, {
        serverSelectionTimeoutMS: 8000,
        bufferCommands: false,
      });
      console.log('✅ Connected to MongoDB Atlas successfully!');
    }

    // Seed default users if collection is empty, each with a unique random password
    const userCount = await User.countDocuments();
    if (userCount === 0) {
      console.log('Seeding default user accounts with random one-time passwords...');
      const seedUsers = [];
      const issued = [];
      for (const u of DEFAULT_USERS) {
        const pw = process.env.INITIAL_ADMIN_PASSWORD && u.username === 'dfr_admin'
          ? process.env.INITIAL_ADMIN_PASSWORD
          : generatePassword();
        issued.push(`  ${u.username}: ${pw}`);
        seedUsers.push({ ...u, password_hash: bcrypt.hashSync(pw, 12), created_at: new Date().toISOString() });
      }
      await User.insertMany(seedUsers);
      console.log('✅ Default users seeded. Initial passwords (shown ONCE — store them, then reset via Admin Settings):\n' + issued.join('\n'));
    }

    // Rotate any account still using the legacy default password
    const legacy = [];
    for (const u of await User.find({})) {
      if (bcrypt.compareSync('dfr@123', u.password_hash)) {
        const pw = generatePassword();
        u.password_hash = bcrypt.hashSync(pw, 12);
        await u.save();
        legacy.push(`  ${u.username}: ${pw}`);
      }
    }
    if (legacy.length) {
      console.log('⚠️ Accounts using the legacy default password were rotated. New passwords (shown ONCE):\n' + legacy.join('\n'));
    }

    // Seed default category mappings if collection is empty
    const mapCount = await CategoryMapping.countDocuments();
    if (mapCount === 0) {
      console.log('Seeding default Category -> Holder routing mappings...');
      await CategoryMapping.insertMany(DEFAULT_CATEGORY_MAPPINGS);
      console.log('✅ Default Category mappings seeded successfully!');
    }
    seeded = true;
  } catch (err) {
    console.error('⚠️ MongoDB Atlas connection error:', err.message);
    throw err;
  }
}

// Warm up at startup; failures are retried by ensureDb() on the next API request
ensureDb().catch(() => {});

// ---- Signed stateless session tokens (HMAC-SHA256) ----
function signToken(userId) {
  const payload = Buffer.from(JSON.stringify({ uid: userId, exp: Date.now() + SESSION_TTL_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (!data.uid || typeof data.exp !== 'number' || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

function getBearerToken(req) {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : null;
}

// Resolves the authenticated, still-active user from the request, or null
async function getAuthUser(req) {
  const data = verifyToken(getBearerToken(req));
  if (!data) return null;
  const userDoc = await User.findOne({ id: data.uid });
  if (!userDoc || !userDoc.active) return null;
  return sanitizeUser(userDoc);
}

// Simple in-memory login throttling: 5 failures / 15 min per ip+username
const loginAttempts = new Map();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 5;
function loginKey(req, username) {
  return `${req.socket.remoteAddress}|${username}`;
}
function isLoginLocked(key) {
  const rec = loginAttempts.get(key);
  if (!rec) return false;
  if (Date.now() - rec.first > LOGIN_WINDOW_MS) {
    loginAttempts.delete(key);
    return false;
  }
  return rec.count >= LOGIN_MAX_FAILS;
}
function recordLoginFail(key) {
  const rec = loginAttempts.get(key);
  if (!rec || Date.now() - rec.first > LOGIN_WINDOW_MS) loginAttempts.set(key, { count: 1, first: Date.now() });
  else rec.count++;
}

// Authorization groups (mirror src/services/authService.ts)
const EXEC_USERNAMES = new Set(['jmd', 'md', 'md_mam', 'dfr_admin']);
const isExec = u => !!u && (u.role === 'ADMIN' || EXEC_USERNAMES.has((u.username || '').toLowerCase()));
const isTallyUser = u => isExec(u) || (u && (u.username || '').toLowerCase() === 'accounts');

function parseRequestBody(req) {
  return new Promise(resolve => {
    // Vercel pre-parses JSON bodies onto req.body (and consumes the stream)
    try {
      if (req.body !== undefined && req.body !== null) {
        if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return resolve(req.body);
        if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) {
          try {
            return resolve(JSON.parse(req.body.toString() || '{}'));
          } catch {
            return resolve({});
          }
        }
      }
    } catch (e) {
      // fall through to stream reading
    }
    let body = '';
    let size = 0;
    let aborted = false;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        aborted = true;
        req.destroy();
        resolve({});
        return;
      }
      body += chunk.toString();
    });
    req.on('end', () => {
      if (aborted) return;
      try {
        resolve(JSON.parse(body || '{}'));
      } catch (e) {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function sanitizeUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    full_name: u.full_name,
    department: u.department,
    role: u.role,
    access_level: u.access_level,
    active: u.active,
    last_login_at: u.last_login_at,
    created_at: u.created_at,
  };
}

// ============================================================================
// HTTP SERVER & API ROUTES
// ============================================================================

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

export async function handleRequest(req, res) {
  const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  // Security headers
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (reqUrl.pathname.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');

  // CORS: same-origin by default; only explicitly allowed origins get CORS headers
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const isApi = reqUrl.pathname.startsWith('/api/');
  const isPublicApi = reqUrl.pathname === '/api/auth/login';
  let authUser = null;

  if (isApi) {
    try {
      await ensureDb();
    } catch (err) {
      sendJson(res, 503, { success: false, error: 'Database unavailable. Please try again shortly.' });
      return;
    }
  }

  if (isApi && !isPublicApi) {
    try {
      authUser = await getAuthUser(req);
    } catch (err) {
      console.error('Auth lookup error:', err);
    }
    if (!authUser) {
      sendJson(res, 401, { success: false, valid: false, error: 'Authentication required' });
      return;
    }
  }

  // 1. Selsoft ERP Proxy: /api/selsoft/* (authenticated, GET only, strict path)
  if (reqUrl.pathname.startsWith('/api/selsoft/')) {
    const endpoint = reqUrl.pathname.replace(/^\/api\/selsoft\//, '');
    if (req.method !== 'GET' || !/^[A-Za-z0-9_\/-]+$/.test(endpoint) || endpoint.includes('..')) {
      sendJson(res, 400, { Success: false, ErrorMessage: 'Invalid ERP request' });
      return;
    }
    const targetUrl = new URL(`${ERP_BASE_URL}/${endpoint}`);
    reqUrl.searchParams.forEach((val, key) => targetUrl.searchParams.set(key, val));

    try {
      const upstreamRes = await fetch(targetUrl.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(25000),
      });
      res.writeHead(upstreamRes.status, { 'Content-Type': 'application/json' });
      res.end(Buffer.from(await upstreamRes.arrayBuffer()));
    } catch (err) {
      console.error('ERP Proxy Error:', err);
      sendJson(res, 502, { Success: false, ErrorMessage: 'ERP proxy connection failed' });
    }
    return;
  }

  // 2. Authentication: /api/auth/login
  if (reqUrl.pathname === '/api/auth/login' && req.method === 'POST') {
    const { username, password } = await parseRequestBody(req);
    const cleanUser = String(username || '').trim().toLowerCase();
    const cleanPass = String(password || '').trim();
    const key = loginKey(req, cleanUser);

    if (isLoginLocked(key)) {
      sendJson(res, 429, { success: false, error: 'Too many failed attempts. Try again later.' });
      return;
    }

    try {
      const userDoc = cleanUser
        ? await User.findOne({ $or: [{ username: cleanUser }, { full_name: cleanUser.toUpperCase() }] })
        : null;

      // Uniform error for unknown user / bad password / inactive to avoid account enumeration
      const valid = userDoc && userDoc.active && bcrypt.compareSync(cleanPass, userDoc.password_hash);
      if (!valid) {
        recordLoginFail(key);
        sendJson(res, 401, { success: false, error: 'Invalid User ID or password' });
        return;
      }

      loginAttempts.delete(key);
      userDoc.last_login_at = new Date().toISOString();
      await userDoc.save();

      sendJson(res, 200, {
        success: true,
        token: signToken(userDoc.id),
        user: sanitizeUser(userDoc),
        expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
      });
    } catch (err) {
      console.error('Login error:', err);
      sendJson(res, 500, { success: false, error: 'Server authentication error' });
    }
    return;
  }

  // 3. Session Validation: /api/auth/session
  if (reqUrl.pathname === '/api/auth/session') {
    sendJson(res, 200, { valid: true, user: authUser });
    return;
  }

  // 4. Logout: /api/auth/logout (tokens are stateless; client discards its copy)
  if (reqUrl.pathname === '/api/auth/logout' && req.method === 'POST') {
    sendJson(res, 200, { success: true });
    return;
  }

  // 5. Users: list (any authenticated user) and admin management (executives only)
  if (reqUrl.pathname === '/api/users' && req.method === 'GET') {
    try {
      const users = await User.find({}).sort({ id: 1 });
      sendJson(res, 200, { success: true, users: users.map(sanitizeUser) });
    } catch (err) {
      console.error(err);
      sendJson(res, 500, { success: false, error: 'Server error' });
    }
    return;
  }

  if (reqUrl.pathname.startsWith('/api/users')) {
    if (!isExec(authUser)) {
      sendJson(res, 403, { success: false, error: 'Access Denied' });
      return;
    }
    const ROLES = ['STAFF', 'MANAGER', 'MD', 'ADMIN'];
    const ACCESS = ['DEPARTMENT_ACCESS', 'FULL_EDIT', 'FULL_ACCESS'];
    const pickProfile = b => {
      const out = {};
      if (typeof b.full_name === 'string') out.full_name = b.full_name.trim().toUpperCase();
      if (typeof b.username === 'string') out.username = b.username.trim().toLowerCase();
      if (typeof b.department === 'string') out.department = b.department.trim();
      if (ROLES.includes(b.role)) out.role = b.role;
      if (ACCESS.includes(b.access_level)) out.access_level = b.access_level;
      return out;
    };
    // Only ADMIN accounts may grant ADMIN / FULL_ACCESS
    const mayGrant = p => authUser.role === 'ADMIN' || (p.role !== 'ADMIN' && p.access_level !== 'FULL_ACCESS');

    try {
      // POST /api/users - create
      if (reqUrl.pathname === '/api/users' && req.method === 'POST') {
        const body = await parseRequestBody(req);
        const p = pickProfile(body);
        const pw = String(body.password || '');
        if (!p.full_name || !p.username || !p.department || !p.role || !p.access_level) {
          return sendJson(res, 400, { success: false, error: 'Missing required fields' });
        }
        if (pw.length < MIN_PASSWORD_LENGTH) {
          return sendJson(res, 400, { success: false, error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` });
        }
        if (!mayGrant(p)) return sendJson(res, 403, { success: false, error: 'Access Denied' });
        if (await User.findOne({ username: p.username })) {
          return sendJson(res, 409, { success: false, error: 'Username already exists' });
        }
        const all = await User.find({}, 'id');
        const nextNum = all.reduce((m, u) => Math.max(m, parseInt(String(u.id).replace('user-', ''), 10) || 0), 0) + 1;
        const doc = await User.create({
          ...p,
          id: `user-${String(nextNum).padStart(3, '0')}`,
          active: true,
          password_hash: bcrypt.hashSync(pw, 12),
          created_at: new Date().toISOString(),
        });
        return sendJson(res, 201, { success: true, user: sanitizeUser(doc) });
      }

      // PATCH /api/users/:id | POST /api/users/:id/password
      const m = reqUrl.pathname.match(/^\/api\/users\/([A-Za-z0-9_-]+)(\/password)?$/);
      if (m) {
        const target = await User.findOne({ id: m[1] });
        if (!target) return sendJson(res, 404, { success: false, error: 'User not found' });
        const body = await parseRequestBody(req);

        if (m[2] && req.method === 'POST') {
          const pw = String(body.password || '');
          if (pw.length < MIN_PASSWORD_LENGTH) {
            return sendJson(res, 400, { success: false, error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` });
          }
          if (target.role === 'ADMIN' && authUser.role !== 'ADMIN') {
            return sendJson(res, 403, { success: false, error: 'Access Denied' });
          }
          target.password_hash = bcrypt.hashSync(pw, 12);
          await target.save();
          return sendJson(res, 200, { success: true });
        }

        if (!m[2] && req.method === 'PATCH') {
          const p = pickProfile(body);
          if (typeof body.active === 'boolean') {
            if (target.role === 'ADMIN' && body.active === false) {
              return sendJson(res, 400, { success: false, error: 'Primary admin cannot be deactivated' });
            }
            p.active = body.active;
          }
          if (!mayGrant(p) || (target.role === 'ADMIN' && authUser.role !== 'ADMIN')) {
            return sendJson(res, 403, { success: false, error: 'Access Denied' });
          }
          if (p.username && p.username !== target.username && (await User.findOne({ username: p.username }))) {
            return sendJson(res, 409, { success: false, error: 'Username already exists' });
          }
          Object.assign(target, p);
          await target.save();
          return sendJson(res, 200, { success: true, user: sanitizeUser(target) });
        }
      }
      return sendJson(res, 404, { success: false, error: 'Not found' });
    } catch (err) {
      console.error('User admin error:', err);
      return sendJson(res, 500, { success: false, error: 'Server error' });
    }
  }

  // 6. Category Mappings: /api/category-mappings
  if (reqUrl.pathname === '/api/category-mappings' && req.method === 'GET') {
    try {
      const mappings = await CategoryMapping.find({});
      sendJson(res, 200, { success: true, mappings });
    } catch (err) {
      console.error(err);
      sendJson(res, 500, { success: false, error: 'Server error' });
    }
    return;
  }

  // 7. Audit Logs: /api/audit-logs (read: executives only; write: attributed to the session user)
  if (reqUrl.pathname === '/api/audit-logs' && req.method === 'GET') {
    if (!isExec(authUser)) {
      sendJson(res, 403, { success: false, error: 'Access Denied' });
      return;
    }
    try {
      const logs = await AuditLog.find({}).sort({ id: -1 }).limit(200);
      sendJson(res, 200, { success: true, logs });
    } catch (err) {
      console.error(err);
      sendJson(res, 500, { success: false, error: 'Server error' });
    }
    return;
  }

  if (reqUrl.pathname === '/api/audit-logs' && req.method === 'POST') {
    try {
      const logData = await parseRequestBody(req);
      if (typeof logData.action !== 'string' || typeof logData.details !== 'string') {
        return sendJson(res, 400, { success: false, error: 'action and details are required' });
      }
      const last = await AuditLog.findOne({}).sort({ id: -1 });
      const newLog = new AuditLog({
        id: (last ? last.id : 0) + 1,
        user_id: authUser.id,
        user_name: authUser.full_name,
        user_role: authUser.role,
        action: logData.action.slice(0, 100),
        details: logData.details.slice(0, 2000),
        header_id: Number.isFinite(logData.header_id) ? logData.header_id : null,
        timestamp: new Date().toISOString(),
      });
      await newLog.save();
      sendJson(res, 200, { success: true, log: newLog });
    } catch (err) {
      console.error(err);
      sendJson(res, 500, { success: false, error: 'Server error' });
    }
    return;
  }

  // Tally/Filing access check (fails closed)
  function checkTallyAuth(req, res) {
    if (!isTallyUser(authUser)) {
      sendJson(res, 403, { success: false, error: 'Access Denied: Tally Tracker is restricted to authorized accounts only.' });
      return false;
    }
    return true;
  }

  // 8. Tally Historical Bills: GET /api/tally/bills
  if (reqUrl.pathname === '/api/tally/bills' && req.method === 'GET') {
    if (!checkTallyAuth(req, res)) return;

    try {
      const historicalBills = await HistoricalBill.find({}).sort({ header_id: -1 });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, count: historicalBills.length, bills: historicalBills }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'Server error' }));
    }
    return;
  }

  // 9. Tally Sync Merge (Non-destructive): POST /api/tally/sync-merge
  if (reqUrl.pathname === '/api/tally/sync-merge' && req.method === 'POST') {
    if (!checkTallyAuth(req, res)) return;

    try {
      const { bills: incomingBills } = await parseRequestBody(req);
      if (Array.isArray(incomingBills) && incomingBills.length > 0) {
        for (const inc of incomingBills) {
          if (!inc.header_id) continue;

          const isExported =
            (inc.tally_status || '').toUpperCase() === 'EXPORTED' ||
            (inc.tally_status || '').toUpperCase() === 'POSTED' ||
            Boolean(inc.tally_exported_date);

          const existing = await HistoricalBill.findOne({ header_id: inc.header_id });

          if (existing) {
            // Merge & preserve tally export date
            existing.br_no = inc.br_no || existing.br_no;
            existing.br_date = inc.br_date || existing.br_date;
            existing.category = inc.category || existing.category;
            existing.supplier = inc.supplier || existing.supplier;
            existing.bill_no = inc.bill_no || existing.bill_no;
            existing.bill_date = inc.bill_date || existing.bill_date;
            existing.amount = inc.amount !== undefined ? inc.amount : existing.amount;
            existing.bill_status = inc.bill_status || existing.bill_status;
            existing.last_modified_datetime = inc.last_modified_datetime || existing.last_modified_datetime;
            existing.updated_at = new Date().toISOString();

            if (isExported || existing.tally_status === 'EXPORTED') {
              existing.tally_status = 'EXPORTED';
              if (!existing.tally_exported_date && inc.tally_exported_date) {
                existing.tally_exported_date = inc.tally_exported_date;
              }
            }
            if (inc.filing_status === 'FILED') {
              existing.filing_status = 'FILED';
              existing.filing_date = inc.filing_date || existing.filing_date;
              existing.filed_by = inc.filed_by || existing.filed_by;
              existing.filed_by_name = inc.filed_by_name || existing.filed_by_name;
            }
            await existing.save();
          } else if (isExported) {
            // New exported bill to permanently store
            await HistoricalBill.create({
              header_id: inc.header_id,
              br_no: inc.br_no,
              br_date: inc.br_date,
              category: inc.category || 'GENERAL',
              supplier: inc.supplier || '',
              bill_no: inc.bill_no || '—',
              bill_date: inc.bill_date || '',
              amount: inc.amount || 0,
              approval_status: inc.approval_status || 'Approved',
              next_approver: inc.next_approver || 'Accounts',
              rejected_by: inc.rejected_by || '',
              rejection_reason: inc.rejection_reason || '',
              tally_status: 'EXPORTED',
              bill_status: inc.bill_status || 'OPEN',
              tally_exported_date: inc.tally_exported_date || new Date().toISOString(),
              filing_status: inc.filing_status || 'PENDING',
              filing_date: inc.filing_date || null,
              filed_by: inc.filed_by || null,
              filed_by_name: inc.filed_by_name || null,
              last_modified_datetime: inc.last_modified_datetime || new Date().toISOString(),
              updated_at: new Date().toISOString(),
            });
          }
        }
      }

      const allSaved = await HistoricalBill.find({}).sort({ header_id: -1 });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, count: allSaved.length, bills: allSaved }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'Server error' }));
    }
    return;
  }

  // 10. Tally Mark Exported: POST /api/tally/mark-exported
  if (reqUrl.pathname === '/api/tally/mark-exported' && req.method === 'POST') {
    if (!checkTallyAuth(req, res)) return;

    try {
      const { header_id, tally_exported_date, bill_data } = await parseRequestBody(req);
      const exportDate = tally_exported_date || new Date().toISOString();

      let doc = await HistoricalBill.findOne({ header_id });
      if (doc) {
        doc.tally_status = 'EXPORTED';
        doc.tally_exported_date = exportDate;
        doc.updated_at = new Date().toISOString();
        await doc.save();
      } else if (bill_data) {
        doc = await HistoricalBill.create({
          header_id,
          br_no: bill_data.br_no || `BR-${header_id}`,
          br_date: bill_data.br_date || exportDate,
          category: bill_data.category || 'GENERAL',
          supplier: bill_data.supplier || '',
          bill_no: bill_data.bill_no || '—',
          bill_date: bill_data.bill_date || '',
          amount: bill_data.amount || 0,
          approval_status: 'Approved',
          next_approver: 'Accounts',
          tally_status: 'EXPORTED',
          bill_status: bill_data.bill_status || 'OPEN',
          tally_exported_date: exportDate,
          filing_status: 'PENDING',
          updated_at: new Date().toISOString(),
        });
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, bill: doc }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'Server error' }));
    }
    return;
  }

  // 11. Filing Mark Filed: POST /api/filing/mark-filed
  if (reqUrl.pathname === '/api/filing/mark-filed' && req.method === 'POST') {
    if (!checkTallyAuth(req, res)) return;

    try {
      const { header_id, filing_date, bill_data } = await parseRequestBody(req);
      const nowIso = filing_date || new Date().toISOString();

      let doc = await HistoricalBill.findOne({ header_id });
      if (doc) {
        doc.filing_status = 'FILED';
        doc.filing_date = nowIso;
        doc.filed_by = authUser.id;
        doc.filed_by_name = authUser.full_name;
        doc.updated_at = new Date().toISOString();
        await doc.save();
      } else if (bill_data) {
        doc = await HistoricalBill.create({
          header_id,
          br_no: bill_data.br_no || `BR-${header_id}`,
          br_date: bill_data.br_date || nowIso,
          category: bill_data.category || 'GENERAL',
          supplier: bill_data.supplier || '',
          bill_no: bill_data.bill_no || '—',
          bill_date: bill_data.bill_date || '',
          amount: bill_data.amount || 0,
          approval_status: 'Approved',
          next_approver: 'Accounts',
          tally_status: 'EXPORTED',
          bill_status: bill_data.bill_status || 'OPEN',
          tally_exported_date: bill_data.tally_exported_date || nowIso,
          filing_status: 'FILED',
          filing_date: nowIso,
          filed_by: authUser.id,
          filed_by_name: authUser.full_name,
          updated_at: new Date().toISOString(),
        });
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, bill: doc }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'Server error' }));
    }
    return;
  }

  // 11. Static File Serving from dist/
  let filePath;
  try {
    filePath = path.join(DIST_DIR, decodeURIComponent(reqUrl.pathname));
  } catch {
    filePath = DIST_DIR;
  }
  if (!path.resolve(filePath).startsWith(DIST_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  // If path is root or directory, check for index.html
  if (reqUrl.pathname === '/' || !path.extname(filePath)) {
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, 'index.html');
    } else if (!fs.existsSync(filePath)) {
      // SPA Fallback: serve dist/index.html
      filePath = path.join(DIST_DIR, 'index.html');
    }
  }

  // Check file existence
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    res.writeHead(200, { 'Content-Type': contentType });
    fs.createReadStream(filePath).pipe(res);
  } else {
    // Final SPA Fallback
    const indexPath = path.join(DIST_DIR, 'index.html');
    if (fs.existsSync(indexPath)) {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      fs.createReadStream(indexPath).pipe(res);
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found. Please run `npm run build` first.');
    }
  }
}


// Start the standalone HTTP server only when run directly (not when imported by the Vercel function)
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const server = http.createServer(handleRequest);
  server.listen(PORT, () => {
    console.log(`DFR Enterprise Production Server running at http://localhost:${PORT}`);
    console.log(`MongoDB Atlas Database & Selsoft ERP Proxy active on /api/*`);
  });
}

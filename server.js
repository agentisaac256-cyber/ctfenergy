const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const url = require('url');
const crypto = require('crypto');
const { URL } = require('url');


process.on('uncaughtException', (err) => {
  console.error('uncaughtException:', err && err.stack ? err.stack : err);
  // Do not exit — keep serving users
});
process.on('unhandledRejection', (err) => {
  console.error('unhandledRejection:', err && err.stack ? err.stack : err);
});

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

// ========== Writable data directory (with fallbacks for read-only deploys) ==========
function dirIsWritable(dir) {
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, '.write-test-' + process.pid);
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.unlinkSync(probe);
    return true;
  } catch (e) {
    return false;
  }
}

function resolveDataDir() {
  const candidates = [];
  if (process.env.DATA_DIR) candidates.push(path.resolve(process.env.DATA_DIR));
  candidates.push(path.join(__dirname, 'data'));
  candidates.push(path.join(process.cwd(), 'data'));
  candidates.push(path.join('/tmp', 'ctf-energy-data'));
  for (const dir of candidates) {
    if (dirIsWritable(dir)) {
      console.log('📁 Using data directory:', dir);
      return dir;
    }
    console.warn('📁 Data dir not writable, trying next:', dir);
  }
  // Last resort — still return /tmp path
  const fallback = path.join('/tmp', 'ctf-energy-data');
  try { fs.mkdirSync(fallback, { recursive: true }); } catch (e) {}
  console.error('⚠️ No ideal data dir; using', fallback);
  return fallback;
}

let DATA_DIR = resolveDataDir();
let DB_FILE = path.join(DATA_DIR, 'database.json');
let PENDING_FILE = path.join(DATA_DIR, 'pending-deposits.json');
const DB_LOCK = { writing: false, queue: [] };

function refreshPaths() {
  DATA_DIR = resolveDataDir();
  DB_FILE = path.join(DATA_DIR, 'database.json');
  PENDING_FILE = path.join(DATA_DIR, 'pending-deposits.json');
}

// ========== PesaJet Credentials (server-side only) ==========
const PESAJET_API_KEY = process.env.PESAJET_API_KEY || 'pk_d05f917ee19ad8f671ce153ecbc527c27578e29f5c2e2253';
const PESAJET_API_SECRET = process.env.PESAJET_API_SECRET || 'sk_fc147aa0ee5328c87b041aefcc0bc155721c90bbb4b19a01';
const PESAJET_WEBHOOK_SECRET = process.env.PESAJET_WEBHOOK_SECRET || 'whsec_e755aada12b253d937ce62c00051e6e0f6ec2e4a4e3c42d2';
const PESAJET_BASE = (process.env.PESAJET_BASE_URL || 'https://payments.pesajet.com/api/v1').replace(/\/$/, '');

const DEPOSIT_FEE_PERCENT = 5;
const MIN_DEPOSIT = 10000;

// ========== DEFAULT PRODUCTS (seed) ==========
const DEFAULT_PRODUCTS = [
  {
    id: 0,
    name: 'Solar Starter',
    price: 15000,
    dailyReturn: 1500,
    days: 90,
    location: 'Kampala, Uganda',
    type: 'Solar Kit',
    image: 'https://images.unsplash.com/photo-1509391366360-2e959784a276?w=600&h=400&fit=crop',
    emoji: '☀️',
    rented: false,
    totalPayout: 135000,
    description: 'Starter solar kit – daily returns for 90 days'
  },
  {
    id: 1,
    name: 'Bova Solar',
    price: 25000,
    dailyReturn: 2500,
    days: 90,
    location: 'Kampala, Uganda',
    type: 'Bova Solar Panel',
    image: 'https://images.unsplash.com/photo-1508514177221-188b1cf16e9d?w=600&h=400&fit=crop',
    emoji: '🔆',
    rented: false,
    totalPayout: 225000,
    description: 'Bova Solar panel system with battery storage'
  },
  {
    id: 2,
    name: 'Solar Home',
    price: 50000,
    dailyReturn: 5000,
    days: 90,
    location: 'Kampala, Uganda',
    type: 'Home Solar 300W',
    image: 'https://images.unsplash.com/photo-1497440001374-f26997328c1b?w=600&h=400&fit=crop',
    emoji: '🏠',
    rented: false,
    totalPayout: 450000,
    description: 'Complete home solar system for daily living power'
  },
  {
    id: 3,
    name: 'Solar Christmas',
    price: 100000,
    dailyReturn: 12000,
    days: 90,
    location: 'Kampala, Uganda',
    type: 'Christmas Special',
    image: 'https://images.unsplash.com/photo-1512389142860-9c449e58a543?w=600&h=400&fit=crop',
    emoji: '🎄',
    rented: false,
    totalPayout: 1080000,
    description: 'Limited Christmas solar package – festive bonus yields'
  },
  {
    id: 4,
    name: 'Solar Mega',
    price: 150000,
    dailyReturn: 18000,
    days: 90,
    location: 'Kampala, Uganda',
    type: 'Mega 1kW',
    image: 'https://images.unsplash.com/photo-1466611653911-95081537e5b7?w=600&h=400&fit=crop',
    emoji: '⚡',
    rented: false,
    totalPayout: 1620000,
    description: 'Solar Mega – high-capacity investment with strong daily income'
  },
  {
    id: 5,
    name: 'Solar Pro',
    price: 250000,
    dailyReturn: 28000,
    days: 90,
    location: 'Kampala, Uganda',
    type: 'Pro 2kW',
    image: 'https://images.unsplash.com/photo-1559302504-64aae6ca6b6d?w=600&h=400&fit=crop',
    emoji: '💡',
    rented: false,
    totalPayout: 2520000,
    description: 'Professional solar installation for serious investors'
  },
  {
    id: 6,
    name: 'Solar Business',
    price: 500000,
    dailyReturn: 60000,
    days: 90,
    location: 'Kampala, Uganda',
    type: 'Business 5kW',
    image: 'https://images.unsplash.com/photo-1545208942-e1c9c925c9b5?w=600&h=400&fit=crop',
    emoji: '🏭',
    rented: false,
    totalPayout: 5400000,
    description: 'Business-grade solar portfolio with premium returns'
  },
  {
    id: 7,
    name: 'Solar Elite',
    price: 1000000,
    dailyReturn: 110000,
    days: 90,
    location: 'Kampala, Uganda',
    type: 'Elite 10kW',
    image: 'https://images.unsplash.com/photo-1473341304170-971dccb5ac1e?w=600&h=400&fit=crop',
    emoji: '👑',
    rented: false,
    totalPayout: 9900000,
    description: 'Elite solar energy share – top-tier daily payouts'
  },
  {
    id: 8,
    name: 'Solar New Year',
    price: 2500000,
    dailyReturn: 280000,
    days: 90,
    location: 'Kampala, Uganda',
    type: 'New Year Special',
    image: 'https://images.unsplash.com/photo-1482517967863-00e15c9b44be?w=600&h=400&fit=crop',
    emoji: '🎆',
    rented: false,
    totalPayout: 25200000,
    description: 'New Year exclusive mega solar package – maximum returns'
  }
];

const DEFAULT_ADMIN = {
  id: 'admin_1',
  phone: '779019391',
  password: 'Ug2530050.011253',
  balance: 0,
  isAdmin: true,
  isSuperAdmin: true,
  role: 'superadmin',
  permissions: ['users','withdrawals','deposits','products','messages','settings','promote','roles'],
  referralCode: 'ADMIN123',
  referredBy: null,
  totalDeposits: 0,
  totalWithdrawn: 0,
  vipLevel: 10,
  activeRentals: 0,
  registrationDate: new Date().toISOString(),
  suspended: false,
  suspensionReason: ''
};

const COLLECTIONS = [
  'users',
  'transactions',
  'rentals',
  'investments',
  'messages',
  'supportMessages',
  'referrals',
  'pendingWithdrawals',
  'pendingDeposits',
  'depositHistory',
  'withdrawHistory',
  'products',
  'vipCodes',
  'vipRedemptions'
];

/** Keep rentals and investments in sync (UI uses investments; server historically used rentals) */
function syncRentalsAndInvestments(db) {
  db.rentals = Array.isArray(db.rentals) ? db.rentals : [];
  db.investments = Array.isArray(db.investments) ? db.investments : [];
  const byId = new Map();
  [...db.rentals, ...db.investments].forEach(item => {
    if (!item || !item.id) return;
    const prev = byId.get(item.id);
    if (!prev) {
      byId.set(item.id, item);
      return;
    }
    // Prefer the one with more progress
    const prevDay = Number(prev.dayCounter) || 0;
    const curDay = Number(item.dayCounter) || 0;
    byId.set(item.id, curDay >= prevDay ? Object.assign({}, prev, item) : Object.assign({}, item, prev));
  });
  const merged = Array.from(byId.values()).map(r => normalizeRentalRecord(r));
  db.rentals = merged;
  db.investments = merged;
  return db;
}

function normalizeRentalRecord(r) {
  if (!r) return r;
  const days = r.totalDays || r.days || 45;
  return Object.assign({}, r, {
    productId: r.productId != null ? r.productId : r.propertyId,
    propertyId: r.propertyId != null ? r.propertyId : r.productId,
    propertyName: r.propertyName || r.name || 'Solar Package',
    amount: r.amount != null ? r.amount : r.price,
    price: r.price != null ? r.price : r.amount,
    days,
    totalDays: days,
    remainingDays: r.remainingDays != null ? r.remainingDays : days,
    dayCounter: r.dayCounter || 0,
    totalEarned: r.totalEarned || 0,
    status: r.status || 'active',
    startDate: r.startDate || new Date().toISOString(),
    nextClaimTime: r.nextClaimTime || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
  });
}

// ========== DATABASE LAYER ==========
function emptyDb() {
  const db = {};
  COLLECTIONS.forEach(c => { db[c] = []; });
  return db;
}

function loadDb() {
  const tryFiles = [DB_FILE];
  // Also check common fallbacks so accounts aren't lost after path switch
  tryFiles.push(path.join(__dirname, 'data', 'database.json'));
  tryFiles.push(path.join(process.cwd(), 'data', 'database.json'));
  tryFiles.push(path.join('/tmp', 'ctf-energy-data', 'database.json'));
  const seen = new Set();
  let best = null;
  for (const file of tryFiles) {
    if (!file || seen.has(file)) continue;
    seen.add(file);
    try {
      if (!fs.existsSync(file)) continue;
      const raw = fs.readFileSync(file, 'utf8');
      const parsed = JSON.parse(raw);
      COLLECTIONS.forEach(c => {
        if (!Array.isArray(parsed[c])) parsed[c] = [];
      });
      const n = (parsed.users || []).length;
      if (!best || n > (best.users || []).length) {
        best = parsed;
        // Prefer the file that has users
        if (n > 0) {
          DB_FILE = file;
          DATA_DIR = path.dirname(file);
          PENDING_FILE = path.join(DATA_DIR, 'pending-deposits.json');
          console.log('📂 Loaded DB from', file, 'users=', n);
        }
      }
    } catch (e) {
      console.error('DB load error for', file, e.message);
    }
  }
  if (best) return best;
  return emptyDb();
}

function ensureDataDir() {
  if (dirIsWritable(DATA_DIR)) return true;
  // Re-resolve if current path became unwritable (e.g. after deploy)
  const prev = DATA_DIR;
  refreshPaths();
  if (DATA_DIR !== prev) {
    console.warn('📁 Switched data dir from', prev, 'to', DATA_DIR);
  }
  return dirIsWritable(DATA_DIR);
}

function writeDbFile(filePath, payload) {
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, payload, 'utf8');
  try {
    const fd = fs.openSync(tmp, 'r+');
    try { fs.fsyncSync(fd); } catch (e) {}
    fs.closeSync(fd);
  } catch (e) {}
  try {
    if (fs.existsSync(filePath)) {
      try { fs.copyFileSync(filePath, filePath + '.bak'); } catch (e) {}
    }
  } catch (e) {}
  try {
    fs.renameSync(tmp, filePath);
  } catch (e) {
    fs.writeFileSync(filePath, payload, 'utf8');
    try { fs.unlinkSync(tmp); } catch (e2) {}
  }
}

function saveDb(db) {
  try {
    if (!db || typeof db !== 'object') {
      console.error('DB save aborted: invalid db object');
      return false;
    }
    if (!ensureDataDir()) {
      console.error('DB save aborted: no writable data directory');
      // Still keep in-memory so current process can serve
      DB = db;
      return false;
    }
    if (!Array.isArray(db.users)) db.users = [];
    try { syncRentalsAndInvestments(db); } catch (e) {}
    COLLECTIONS.forEach(c => {
      if (db[c] === undefined) db[c] = [];
      if (!Array.isArray(db[c])) db[c] = [];
    });

    const payload = JSON.stringify(db, null, 2);
    writeDbFile(DB_FILE, payload);

    // Verify
    try {
      const verify = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      if (!verify || !Array.isArray(verify.users)) {
        throw new Error('users missing on disk');
      }
      if ((db.users || []).length > 0 && verify.users.length === 0) {
        throw new Error('user count dropped to 0');
      }
    } catch (ve) {
      console.error('DB verify error:', ve.message, '— retrying direct write');
      try {
        fs.writeFileSync(DB_FILE, payload, 'utf8');
        const verify2 = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
        if (!Array.isArray(verify2.users) || ((db.users || []).length > 0 && verify2.users.length === 0)) {
          DB = db;
          return false;
        }
      } catch (e2) {
        console.error('DB retry failed:', e2.message);
        DB = db;
        return false;
      }
    }

    DB = db;
    console.log('💾 DB saved — users:', (db.users || []).length, 'txns:', (db.transactions || []).length, 'file:', DB_FILE);
    return true;
  } catch (e) {
    console.error('DB save error:', e.message);
    try { DB = db; } catch (e2) {}
    return false;
  }
}

function normalizePhoneKey(phone) {
  return String(phone || '').replace(/\s+/g, '').replace(/^\+/, '');
}

function findUserByPhone(phone) {
  const key = normalizePhoneKey(phone);
  if (!key) return null;
  return (DB.users || []).find(u => {
    const p = normalizePhoneKey(u.phone);
    return p === key || p.endsWith(key) || key.endsWith(p);
  }) || null;
}

const DEFAULT_VIP_CODES = [
  { id: 'vip_UG112D', code: 'UG112D', amount: 200, label: 'VIP Starter', active: true, createdAt: new Date().toISOString(), createdBy: 'system' },
  { id: 'vip_VT88W1', code: 'VT88W1', amount: 300, label: 'VIP Bronze', active: true, createdAt: new Date().toISOString(), createdBy: 'system' },
  { id: 'vip_KW3300', code: 'KW3300', amount: 500, label: 'VIP Silver', active: true, createdAt: new Date().toISOString(), createdBy: 'system' },
  { id: 'vip_BB338W', code: 'BB338W', amount: 900, label: 'VIP Gold', active: true, createdAt: new Date().toISOString(), createdBy: 'system' }
];

function seedDbIfNeeded(db) {
  let changed = false;
  if (!db.products || db.products.length === 0) {
    db.products = JSON.parse(JSON.stringify(DEFAULT_PRODUCTS));
    changed = true;
    console.log('🌱 Seeded default products');
  }
  if (!Array.isArray(db.vipCodes)) db.vipCodes = [];
  if (!Array.isArray(db.vipRedemptions)) db.vipRedemptions = [];
  DEFAULT_VIP_CODES.forEach(def => {
    if (!db.vipCodes.some(c => String(c.code).toUpperCase() === def.code)) {
      db.vipCodes.push(JSON.parse(JSON.stringify(def)));
      changed = true;
    }
  });
  if (changed && db.vipCodes.length) console.log('🌱 Seeded VIP codes');
  const hasAdmin = (db.users || []).some(u => u.isAdmin || u.phone === DEFAULT_ADMIN.phone);
  if (!hasAdmin) {
    db.users = db.users || [];
    db.users.push(JSON.parse(JSON.stringify(DEFAULT_ADMIN)));
    changed = true;
    console.log('🌱 Seeded default admin');
  }
  if (changed) saveDb(db);
  return db;
}

let DB = syncRentalsAndInvestments(seedDbIfNeeded(loadDb()));

// Reload from disk (for multi-process safety light)
function refreshDb() {
  DB = seedDbIfNeeded(loadDb());
  return DB;
}

// ========== Pending deposits (separate file) ==========
function loadPending() {
  try {
    if (fs.existsSync(PENDING_FILE)) {
      return JSON.parse(fs.readFileSync(PENDING_FILE, 'utf8'));
    }
  } catch (e) {
    console.error('Error loading pending deposits:', e.message);
  }
  return {};
}

function savePending(data) {
  try {
    fs.writeFileSync(PENDING_FILE, JSON.stringify(data, null, 2));
  } catch (e) {
    console.error('Error saving pending deposits:', e.message);
  }
}

let pendingDeposits = loadPending();

// ========== Helpers ==========
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject'
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(JSON.stringify(data));
}

function parseBody(req, asRaw = false) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 5e6) {
        req.destroy();
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      if (!body) return resolve(asRaw ? '' : {});
      if (asRaw) return resolve(body);
      try {
        resolve(JSON.parse(body));
      } catch (e) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

// Markets supported for mobile money deposits (PesaJet)
const MARKETS = {
  UG: {
    code: 'UG', name: 'Uganda', currency: 'UGX', dial: '256',
    flag: '🇺🇬', providers: 'MTN & Airtel',
    minDeposit: 10000,
    toUgx: 1,
    phoneLen: [12, 13]
  }
};

/**
 * Normalize phone for a market. Returns { e164, country, currency } or null.
 * Accepts: 07..., +256..., 07XXXXXXXX (Uganda only)
 */
function normalizeMarketPhone(phone, countryCode) {
  if (!phone) return null;
  let p = String(phone).replace(/[\s\-()]/g, '').replace(/^\+/, '');
  let country = (countryCode || '').toUpperCase();

  // Auto-detect from prefix if country not forced
  if (!country || !MARKETS[country]) {
    if (p.startsWith('256') || (p.startsWith('0') && p.length === 10 && /^0[7]/.test(p))) country = 'UG';
    else if (p.startsWith('254') || (p.startsWith('0') && p.length === 10 && /^0[17]/.test(p) && p[1] === '1')) country = 'KE';
    else if (p.startsWith('250')) country = 'RW';
    else if (p.startsWith('243')) country = 'CD';
    else country = 'UG';
  }

  const m = MARKETS[country];
  if (!m) return null;

  // Strip leading 0 and add country dial
  if (p.startsWith('0')) {
    p = m.dial + p.slice(1);
  } else if (!p.startsWith(m.dial)) {
    // Local 9-digit style
    if (p.length === 9 && /^[17]/.test(p)) {
      p = m.dial + p;
    }
  }

  // Must start with dial code and be reasonable length
  if (!p.startsWith(m.dial)) return null;
  if (p.length < 11 || p.length > 13) return null;

  return {
    e164: '+' + p,
    national: p,
    country: m.code,
    currency: m.currency,
    market: m
  };
}


// ========== LIVE CURRENCY RATES (auto) ==========
// Cache: refresh at most every RATE_TTL_MS. Fallback to MARKETS.toUgx if fetch fails.
const RATE_TTL_MS = 60 * 60 * 1000; // 1 hour
const RATE_SOURCES = [
  // open.er-api.com — free, no key; base currency → rates map
  (base) => `https://open.er-api.com/v6/latest/${base}`,
  // frankfurter (ECB) as secondary for major pairs (may lack CDF)
  (base) => `https://api.frankfurter.app/latest?from=${base}&to=UGX`
];

let rateCache = {
  updatedAt: 0,
  source: 'fallback',
  // toUgx[currency] = how many UGX for 1 unit of that currency
  toUgx: {
    UGX: 1
  }
};

function httpsGetJson(url, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (e) {
      return reject(e);
    }
    const opts = {
      hostname: parsed.hostname,
      path: parsed.pathname + parsed.search,
      method: 'GET',
      headers: { 'Accept': 'application/json', 'User-Agent': 'CTF-ENERGY/2.0' }
    };
    const req = https.request(opts, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(data || '{}') });
        } catch (e) {
          reject(new Error('Invalid JSON from rates API'));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      reject(new Error('Rates request timeout'));
    });
    req.end();
  });
}

/** Cross-rate via USD: UGX per 1 FOREIGN = usdRates.UGX / usdRates.FOREIGN */
async function fetchRatesViaUsd() {
  const res = await httpsGetJson('https://open.er-api.com/v6/latest/USD');
  if (res.status !== 200 || res.data.result !== 'success' || !res.data.rates) {
    throw new Error('USD rates unavailable');
  }
  const r = res.data.rates;
  if (!r.UGX) throw new Error('UGX missing from rates');
  const out = { UGX: 1 };
  for (const cur of ['KES', 'RWF', 'CDF']) {
    if (r[cur] && r[cur] > 0) {
      // 1 FOREIGN = (1/r[cur]) USD; that USD * r.UGX = UGX
      out[cur] = r.UGX / r[cur];
    }
  }
  return {
    toUgx: out,
    source: 'open.er-api.com (USD cross)',
    time: res.data.time_last_update_utc || new Date().toISOString()
  };
}

/** Direct base=FOREIGN for each currency */
async function fetchRatesDirect() {
  const out = { UGX: 1 };
  let source = 'open.er-api.com (direct)';
  let time = null;
  for (const cur of ['KES', 'RWF', 'CDF']) {
    try {
      const res = await httpsGetJson(`https://open.er-api.com/v6/latest/${cur}`);
      if (res.status === 200 && res.data.result === 'success' && res.data.rates && res.data.rates.UGX) {
        out[cur] = res.data.rates.UGX;
        time = res.data.time_last_update_utc || time;
      }
    } catch (e) {
      console.warn('Direct rate fetch failed for', cur, e.message);
    }
  }
  if (!out.KES && !out.RWF && !out.CDF) throw new Error('No direct rates');
  return { toUgx: out, source, time: time || new Date().toISOString() };
}

async function refreshRates(force = false) {
  const age = Date.now() - rateCache.updatedAt;
  if (!force && rateCache.updatedAt && age < RATE_TTL_MS) {
    return rateCache;
  }
  try {
    let result;
    try {
      result = await fetchRatesViaUsd();
    } catch (e1) {
      console.warn('USD cross rates failed:', e1.message);
      result = await fetchRatesDirect();
    }
    // Merge: keep previous/fallback for any missing
    const merged = { ...rateCache.toUgx, ...result.toUgx, UGX: 1 };
    // Sanity bounds (avoid bad API data)
    if (merged.KES && (merged.KES < 1 || merged.KES > 200)) delete merged.KES;
    if (merged.RWF && (merged.RWF < 0.1 || merged.RWF > 50)) delete merged.RWF;
    if (merged.CDF && (merged.CDF < 0.01 || merged.CDF > 50)) delete merged.CDF;
    // Fill gaps with MARKETS fallbacks
    // Uganda-only: no foreign FX required

    rateCache = {
      updatedAt: Date.now(),
      source: result.source,
      time: result.time,
      toUgx: merged
    };
    // Mirror into MARKETS for deposit conversion
    MARKETS.UG.toUgx = 1;
    // Uganda-only markets
    console.log('💱 Rates updated:', JSON.stringify(merged), 'via', result.source);
    return rateCache;
  } catch (e) {
    console.error('💱 Rate refresh failed, using fallback:', e.message);
    rateCache.updatedAt = Date.now(); // avoid hammering
    rateCache.source = 'fallback';
    return rateCache;
  }
}

function getToUgx(currency) {
  const c = (currency || 'UGX').toUpperCase();
  if (c === 'UGX') return 1;
  return (rateCache.toUgx && rateCache.toUgx[c]) || (MARKETS[c === 'KES' ? 'KE' : c === 'RWF' ? 'RW' : c === 'CDF' ? 'CD' : 'UG'] || {}).toUgx || 1;
}

function ratesPublicPayload() {
  return {
    success: true,
    base: 'UGX',
    source: rateCache.source,
    updatedAt: rateCache.updatedAt ? new Date(rateCache.updatedAt).toISOString() : null,
    providerTime: rateCache.time || null,
    ttlMinutes: Math.round(RATE_TTL_MS / 60000),
    rates: {
      UGX: 1,
      // Uganda only
    },
    // Convenient per-market view
    markets: Object.values(MARKETS).map(m => ({
      code: m.code,
      name: m.name,
      currency: m.currency,
      minDeposit: m.minDeposit,
      toUgx: getToUgx(m.currency),
      providers: m.providers
    }))
  };
}


// Backward-compatible alias
function normalizeUgPhone(phone) {
  const r = normalizeMarketPhone(phone, 'UG');
  return r ? r.e164 : null;
}

function generateUUID() {
  return crypto.randomUUID();
}

/** Detect MTN / Airtel from Uganda MSISDN (same rules as PesaJet SDK). */
function detectPesajetProvider(phoneE164) {
  const cleaned = String(phoneE164 || '').replace(/[\s\-+]/g, '');
  if (/^(256|0)?(77|78|76|79|39)\d{7}$/.test(cleaned)) return 'mtn';
  if (/^(256|0)?(70|75|74)\d{7}$/.test(cleaned)) return 'airtel';
  return null;
}

function pesajetRequest(method, endpoint, body = null) {
  return new Promise((resolve, reject) => {
    const fullUrl = new URL(PESAJET_BASE + endpoint);
    const headers = {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'X-API-Key': PESAJET_API_KEY
    };
    // Some dashboards also accept secret; send when present
    if (PESAJET_API_SECRET) headers['X-API-Secret'] = PESAJET_API_SECRET;

    const options = {
      hostname: fullUrl.hostname,
      path: fullUrl.pathname + fullUrl.search,
      method,
      headers
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = data ? JSON.parse(data) : {};
          resolve({ statusCode: res.statusCode, data: parsed });
        } catch (e) {
          resolve({ statusCode: res.statusCode, data: { raw: data } });
        }
      });
    });

    req.on('error', reject);
    req.setTimeout(30000, () => {
      req.destroy();
      reject(new Error('PesaJet request timeout'));
    });

    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

/** Verify PesaJet webhook HMAC-SHA256 (hex) against X-Webhook-Signature. */
function verifyPesajetWebhookSignature(rawBody, signatureHeader) {
  if (!PESAJET_WEBHOOK_SECRET || !signatureHeader) return false;
  try {
    let payloadString = typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody);
    // Prefer canonical object without embedded signature field
    try {
      const parsed = typeof rawBody === 'string' ? JSON.parse(rawBody) : rawBody;
      if (parsed && typeof parsed === 'object') {
        const { signature: _omit, ...clean } = parsed;
        payloadString = JSON.stringify(clean);
      }
    } catch (_) {}
    const expected = crypto
      .createHmac('sha256', PESAJET_WEBHOOK_SECRET)
      .update(payloadString)
      .digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(String(signatureHeader).trim(), 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch (e) {
    console.warn('webhook signature verify error:', e.message);
    return false;
  }
}

// ========== DATABASE API HANDLERS ==========

/** GET /api/db — full dump */
function handleDbGetAll(req, res) {
  refreshDb();
  sendJson(res, 200, { success: true, data: DB });
}

/** GET /api/db/:collection */
function handleDbGetCollection(req, res, collection) {
  if (!COLLECTIONS.includes(collection)) {
    return sendJson(res, 404, { success: false, message: 'Unknown collection' });
  }
  refreshDb();
  sendJson(res, 200, { success: true, data: DB[collection] || [] });
}

/** Merge users by phone so bulk sync never drops registered accounts */
function mergeUsersByPhone(existing, incoming) {
  const map = new Map();
  const keyOf = (p) => String(p || '').replace(/\s+/g, '');
  (existing || []).forEach(u => {
    if (u && u.phone) map.set(keyOf(u.phone), u);
  });
  (incoming || []).forEach(u => {
    if (!u || !u.phone) return;
    const key = keyOf(u.phone);
    const prev = map.get(key);
    if (!prev) {
      map.set(key, Object.assign({}, u, {
        balance: Number(u.balance) || 0,
        totalDeposits: Number(u.totalDeposits) || 0,
        totalWithdrawn: Number(u.totalWithdrawn) || 0
      }));
      return;
    }
    // Prefer the higher balance to avoid stale client overwriting admin/server credits
    const prevBal = Number(prev.balance) || 0;
    const incBal = Number(u.balance);
    const balance = Number.isFinite(incBal) ? Math.max(prevBal, incBal) : prevBal;
    // Prefer later updatedAt when present
    const prevUp = prev.updatedAt ? Date.parse(prev.updatedAt) : 0;
    const incUp = u.updatedAt ? Date.parse(u.updatedAt) : 0;
    const useIncomingMeta = incUp >= prevUp;
    map.set(key, Object.assign({}, prev, u, {
      balance,
      totalDeposits: Math.max(Number(prev.totalDeposits) || 0, Number(u.totalDeposits) || 0),
      totalWithdrawn: Math.max(Number(prev.totalWithdrawn) || 0, Number(u.totalWithdrawn) || 0),
      isAdmin: !!(prev.isAdmin || u.isAdmin),
      password: u.password || prev.password,
      referredBy: u.referredBy != null ? u.referredBy : prev.referredBy,
      referralCode: u.referralCode || prev.referralCode,
      suspended: useIncomingMeta ? !!u.suspended : !!prev.suspended,
      suspensionReason: useIncomingMeta ? (u.suspensionReason || '') : (prev.suspensionReason || ''),
      updatedAt: (incUp >= prevUp ? u.updatedAt : prev.updatedAt) || new Date().toISOString()
    }));
  });
  return Array.from(map.values());
}

function mergeById(existing, incoming) {
  const map = new Map();
  const keyOf = (item) => {
    if (!item || typeof item !== 'object') return null;
    if (item.id != null && item.id !== '') return 'id:' + String(item.id);
    if (item.reference != null && item.reference !== '') return 'ref:' + String(item.reference);
    const phone = item.phone || '';
    const amount = item.amount != null ? item.amount : '';
    const date = item.date || item.requestedDate || item.approvedDate || '';
    const type = item.type || item.status || '';
    if (phone || amount || date) return 'k:' + phone + '|' + amount + '|' + date + '|' + type;
    return null;
  };
  const statusRank = (s) => {
    s = String(s || '').toLowerCase();
    if (s === 'approved' || s === 'completed' || s === 'success') return 3;
    if (s === 'rejected' || s === 'failed' || s === 'cancelled' || s === 'canceled') return 2;
    if (s === 'pending') return 1;
    return 0;
  };
  (existing || []).forEach(item => {
    const k = keyOf(item);
    if (k) map.set(k, item);
  });
  (incoming || []).forEach(item => {
    const k = keyOf(item);
    if (!k) return;
    const prev = map.get(k);
    if (!prev) {
      map.set(k, item);
      return;
    }
    const preferIncoming = statusRank(item.status) >= statusRank(prev.status);
    map.set(k, preferIncoming ? Object.assign({}, prev, item) : Object.assign({}, item, prev));
  });
  return Array.from(map.values());
}

/** PUT /api/db — merge database (never drop users) */
async function handleDbPutAll(req, res) {
  try {
    const body = await parseBody(req);
    const incoming = body.data || body;
    if (!incoming || typeof incoming !== 'object') {
      return sendJson(res, 400, { success: false, message: 'Invalid body' });
    }
    refreshDb();
    COLLECTIONS.forEach(c => {
      if (!Array.isArray(incoming[c])) return;
      if (c === 'users') {
        DB.users = mergeUsersByPhone(DB.users, incoming.users);
      } else if (c === 'transactions' || c === 'rentals' || c === 'referrals' ||
                 c === 'pendingWithdrawals' || c === 'pendingDeposits' ||
                 c === 'depositHistory' || c === 'withdrawHistory') {
        DB[c] = mergeById(DB[c], incoming[c]);
      } else if (incoming[c].length > 0) {
        DB[c] = incoming[c];
      }
    });
    seedDbIfNeeded(DB);
    saveDb(DB);
    sendJson(res, 200, {
      success: true,
      message: 'Database merged',
      counts: Object.fromEntries(COLLECTIONS.map(c => [c, (DB[c] || []).length]))
    });
  } catch (e) {
    sendJson(res, 400, { success: false, message: e.message });
  }
}

/** PUT /api/db/:collection — replace whole collection */
async function handleDbPutCollection(req, res, collection) {
  if (!COLLECTIONS.includes(collection)) {
    return sendJson(res, 404, { success: false, message: 'Unknown collection' });
  }
  try {
    const body = await parseBody(req);
    const items = Array.isArray(body) ? body : (body.data || []);
    if (!Array.isArray(items)) {
      return sendJson(res, 400, { success: false, message: 'Expected array' });
    }
    refreshDb();
    DB[collection] = items;
    if (collection === 'products' && DB.products.length === 0) {
      DB.products = JSON.parse(JSON.stringify(DEFAULT_PRODUCTS));
    }
    if (collection === 'users') {
      seedDbIfNeeded(DB);
    }
    saveDb(DB);
    sendJson(res, 200, { success: true, message: `${collection} updated`, count: DB[collection].length });
  } catch (e) {
    sendJson(res, 400, { success: false, message: e.message });
  }
}

/** POST /api/db/:collection — insert item(s) */
async function handleDbPostCollection(req, res, collection) {
  if (!COLLECTIONS.includes(collection)) {
    return sendJson(res, 404, { success: false, message: 'Unknown collection' });
  }
  try {
    const body = await parseBody(req);
    const items = Array.isArray(body) ? body : (body.data ? (Array.isArray(body.data) ? body.data : [body.data]) : [body]);
    refreshDb();
    if (!DB[collection]) DB[collection] = [];
    for (const item of items) {
      if (!item.id) item.id = collection.slice(0, 3) + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
      // Upsert by id
      const idx = DB[collection].findIndex(x => String(x.id) === String(item.id));
      if (idx >= 0) DB[collection][idx] = item;
      else DB[collection].push(item);
    }
    saveDb(DB);
    sendJson(res, 200, { success: true, message: 'Saved', count: items.length });
  } catch (e) {
    sendJson(res, 400, { success: false, message: e.message });
  }
}

/** DELETE /api/db/:collection/:id */
function handleDbDeleteItem(req, res, collection, id) {
  if (!COLLECTIONS.includes(collection)) {
    return sendJson(res, 404, { success: false, message: 'Unknown collection' });
  }
  refreshDb();
  const before = (DB[collection] || []).length;
  DB[collection] = (DB[collection] || []).filter(x => String(x.id) !== String(id));
  saveDb(DB);
  sendJson(res, 200, { success: true, deleted: before - DB[collection].length });
}

// ========== PesaJet Deposit Handlers ==========


function creditDbUser(user, entry) {
  const net = Number(entry.netCredit) || 0;
  if (!Number.isFinite(net) || net <= 0) return user;
  user.balance = (Number(user.balance) || 0) + net;
  user.totalDeposits = (Number(user.totalDeposits) || 0) + net;
  return user;
}

/** Fully credit a completed deposit (idempotent). Returns true if credit applied. */
function applyCompletedDeposit(entry) {
  if (!entry || entry.credited) return false;
  const net = Number(entry.netCredit) || 0;
  if (!Number.isFinite(net) || net <= 0) return false;

  refreshDb();
  const user = (DB.users || []).find(u => u.phone === entry.userPhone);
  if (!user) {
    console.warn('applyCompletedDeposit: user not found for', entry.userPhone);
    return false;
  }

  // Prevent double credit via existing transaction with same reference
  const already = (DB.transactions || []).some(
    t => t.reference === entry.reference && t.type === 'deposit' && t.status === 'completed'
  );
  if (already) {
    entry.credited = true;
    savePending(pendingDeposits);
    return false;
  }

  creditDbUser(user, entry);

  DB.transactions = DB.transactions || [];
  DB.transactions.push({
    id: 'txn_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
    phone: user.phone,
    type: 'deposit',
    amount: net,
    description: `Deposit via PesaJet (ref ${entry.reference})`,
    date: new Date().toISOString(),
    status: 'completed',
    reference: entry.reference,
    method: 'PesaJet',
    fee: entry.fee || 0,
    amountLocal: entry.amountLocal || entry.amount,
    currency: entry.currency || 'UGX'
  });

  DB.depositHistory = DB.depositHistory || [];
  const histExists = DB.depositHistory.some(h => h.reference === entry.reference);
  if (!histExists) {
    DB.depositHistory.push({
      id: 'dep_' + Date.now(),
      phone: user.phone,
      amount: entry.amountLocal || entry.amount || net,
      netCredit: net,
      fee: entry.fee || 0,
      method: 'PesaJet',
      reference: entry.reference,
      requestedDate: entry.createdAt || new Date().toISOString(),
      approvedDate: new Date().toISOString(),
      status: 'approved',
      currency: entry.currency || 'UGX',
      payerPhone: entry.payerPhone || ''
    });
  }

  entry.credited = true;
  entry.status = 'completed';
  entry.completedAt = entry.completedAt || new Date().toISOString();
  savePending(pendingDeposits);
  const ok = saveDb(DB);
  if (!ok) {
    console.error('❌ Failed to persist deposit credit for', user.phone, entry.reference);
    return false;
  }
  console.log(`✅ Auto-credited UGX ${net} to ${user.phone} (ref ${entry.reference})`);
  return true;
}


async function handleInitiateDeposit(req, res) {
  try {
    const body = await parseBody(req);
    const amount = parseFloat(body.amount);
    const userPhone = String(body.userPhone || '').trim();
    const countryHint = String(body.country || body.countryCode || 'UG').toUpperCase();

    const phoneInfo = normalizeMarketPhone(body.phone || body.payerPhone, countryHint);
    if (!phoneInfo) {
      return sendJson(res, 400, {
        success: false,
        message: 'Valid Uganda mobile money number required (+256)'
      });
    }

    const market = phoneInfo.market;
    const minDep = market.minDeposit || MIN_DEPOSIT;

    if (!amount || isNaN(amount) || amount < minDep) {
      return sendJson(res, 400, {
        success: false,
        message: `Minimum deposit is ${minDep.toLocaleString()} ${market.currency} (${market.name})`
      });
    }

    if (!userPhone) {
      return sendJson(res, 400, {
        success: false,
        message: 'User account phone is required'
      });
    }

    const provider = detectPesajetProvider(phoneInfo.e164);
    if (!provider) {
      return sendJson(res, 400, {
        success: false,
        message: 'Could not detect MTN or Airtel from this number. Use a valid Uganda MoMo number.'
      });
    }

    // Platform wallet is UGX: convert local currency → UGX credit (live rates)
    await refreshRates(false);
    const rate = getToUgx(market.currency);
    const amountUgx = Math.round(amount * rate);
    const fee = Math.round(amountUgx * (DEPOSIT_FEE_PERCENT / 100));
    const netCredit = amountUgx - fee; // credited to user balance in UGX
    const reference = generateUUID();

    // PesaJet collection payload
    const payload = {
      type: 'COLLECTION',
      amount: amount,
      currency: phoneInfo.currency || 'UGX',
      phoneNumber: phoneInfo.e164,
      provider: provider,
      reference: reference,
      description: `CTF ENERGY deposit - ${userPhone}`,
      metadata: {
        userPhone: userPhone,
        country: phoneInfo.country,
        netCredit: netCredit,
        fee: fee,
        amountUgx: amountUgx
      }
    };

    let pjResult;
    try {
      pjResult = await pesajetRequest('POST', '/payments', payload);
    } catch (err) {
      console.error('PesaJet request failed:', err.message);
      return sendJson(res, 502, { success: false, message: 'Payment gateway unavailable. Try again.' });
    }

    const pjData = pjResult.data || {};
    const transactionId = pjData.transactionId || pjData.id || (pjData.data && (pjData.data.transactionId || pjData.data.id)) || null;
    const pjStatus = String(pjData.status || (pjData.data && pjData.data.status) || 'PENDING').toUpperCase();
    const isInstantSuccess = ['COMPLETED', 'SUCCESS', 'SUCCESSFUL', 'SANDBOX'].includes(pjStatus);

    pendingDeposits[reference] = {
      reference,
      transactionId,
      marzUuid: transactionId, // keep field name for frontend compatibility
      userPhone,
      payerPhone: phoneInfo.e164,
      country: phoneInfo.country,
      currency: phoneInfo.currency,
      provider,
      amountLocal: amount,
      amountUgx,
      amount,
      fee,
      netCredit,
      status: isInstantSuccess ? 'completed' : 'pending',
      createdAt: new Date().toISOString(),
      pesajetResponse: pjData,
      credited: false
    };
    savePending(pendingDeposits);

    // Instant / sandbox success — credit immediately
    if (pendingDeposits[reference].status === 'completed') {
      applyCompletedDeposit(pendingDeposits[reference]);
    }

    if (pjResult.statusCode >= 200 && pjResult.statusCode < 300) {
      refreshDb();
      const creditedUser = (DB.users || []).find(u => u.phone === userPhone);
      const userBalance = creditedUser ? (Number(creditedUser.balance) || 0) : null;
      return sendJson(res, 200, {
        success: true,
        message: pendingDeposits[reference].credited
          ? `Payment successful. UGX ${netCredit.toLocaleString()} credited to your account.`
          : `Payment prompt sent to ${phoneInfo.e164}. Approve on your phone (${provider.toUpperCase()}).`,
        reference,
        marzUuid: transactionId,
        transactionId,
        amount,
        amountLocal: amount,
        currency: phoneInfo.currency,
        country: phoneInfo.country,
        amountUgx,
        fee,
        netCredit,
        phone: phoneInfo.e164,
        provider,
        status: pendingDeposits[reference].status,
        credited: !!pendingDeposits[reference].credited,
        balance: userBalance,
        data: {
          ...(pjData.data || pjData || {}),
          reference,
          transactionId,
          marzUuid: transactionId,
          netCredit,
          fee,
          phone: phoneInfo.e164,
          country: phoneInfo.country,
          currency: phoneInfo.currency,
          provider,
          status: pendingDeposits[reference].status,
          credited: !!pendingDeposits[reference].credited
        }
      });
    }

    return sendJson(res, 400, {
      success: false,
      message: (pjData.message || pjData.error || (pjData.data && pjData.data.message)) || 'Failed to initiate payment',
      data: pjData
    });
  } catch (e) {
    console.error('initiate deposit error:', e);
    return sendJson(res, 500, { success: false, message: e.message || 'Server error' });
  }
}

function extractPesajetStatus(payload) {
  if (!payload || typeof payload !== 'object') return '';
  const event = String(payload.event || payload.event_type || '').toLowerCase();
  if (event === 'payment.completed') return 'completed';
  if (event === 'payment.failed') return 'failed';
  if (event === 'payment.expired') return 'expired';
  const st = payload.status || (payload.data && payload.data.status) || '';
  return String(st).toLowerCase();
}

function isPesajetSuccessStatus(st) {
  st = String(st || '').toLowerCase();
  return st === 'completed' || st === 'successful' || st === 'success' || st === 'sandbox';
}

function isPesajetFailedStatus(st) {
  st = String(st || '').toLowerCase();
  return st === 'failed' || st === 'cancelled' || st === 'canceled' || st === 'expired' || st === 'rejected';
}

async function pollPesajetPayment(entry) {
  const ids = [];
  if (entry.transactionId) ids.push(entry.transactionId);
  if (entry.marzUuid && entry.marzUuid !== entry.transactionId) ids.push(entry.marzUuid);
  for (const id of ids) {
    try {
      const r = await pesajetRequest('GET', '/payments/' + encodeURIComponent(id));
      if (r && r.statusCode >= 200 && r.statusCode < 300 && r.data) {
        return r.data;
      }
    } catch (e) {}
  }
  return null;
}

async function handleDepositStatus(req, res, reference) {
  const entry = pendingDeposits[reference];
  if (!entry) {
    return sendJson(res, 404, { success: false, message: 'Reference not found', status: 'not_found' });
  }

  // Poll PesaJet for latest status and auto-credit on success
  try {
    const pjPayload = await pollPesajetPayment(entry);
    if (pjPayload) {
      const st = extractPesajetStatus(pjPayload);
      const txnId = pjPayload.transactionId || pjPayload.id;
      if (txnId && !entry.transactionId) {
        entry.transactionId = txnId;
        entry.marzUuid = txnId;
      }
      if (isPesajetSuccessStatus(st)) {
        entry.status = 'completed';
        entry.completedAt = entry.completedAt || new Date().toISOString();
        applyCompletedDeposit(entry);
      } else if (isPesajetFailedStatus(st)) {
        entry.status = st === 'canceled' ? 'cancelled' : st;
        savePending(pendingDeposits);
      } else if (st) {
        entry.status = st;
        savePending(pendingDeposits);
      }
    }
  } catch (e) {
    console.warn('poll PesaJet status error:', e.message);
  }

  // If already marked completed but not credited (edge case), try once more
  if ((entry.status === 'completed' || entry.status === 'sandbox') && !entry.credited) {
    applyCompletedDeposit(entry);
  }

  // Refresh user balance for client sync
  refreshDb();
  const user = (DB.users || []).find(u => u.phone === entry.userPhone);
  const balance = user ? (Number(user.balance) || 0) : null;

  return sendJson(res, 200, {
    success: true,
    reference,
    marzUuid: entry.transactionId || entry.marzUuid || null,
    transactionId: entry.transactionId || entry.marzUuid || null,
    status: entry.status,
    amount: entry.amount,
    amountLocal: entry.amountLocal || entry.amount,
    netCredit: entry.netCredit,
    fee: entry.fee,
    userPhone: entry.userPhone,
    credited: !!entry.credited,
    currency: entry.currency || 'UGX',
    balance
  });
}

async function handlePesajetWebhook(req, res) {
  try {
    const rawBody = await parseBody(req, true); // prefer raw string when available
    const body = typeof rawBody === 'string' ? JSON.parse(rawBody || '{}') : (rawBody || {});
    const signature = req.headers['x-webhook-signature'] || req.headers['x-pesajet-signature'] || '';

    // Verify HMAC when secret is configured (skip only if empty for local dev)
    if (PESAJET_WEBHOOK_SECRET) {
      const ok = verifyPesajetWebhookSignature(
        typeof rawBody === 'string' ? rawBody : JSON.stringify(body),
        signature
      );
      if (!ok) {
        console.warn('PesaJet webhook: invalid signature');
        // Still accept in production loosely if body is trusted? Prefer reject.
        return sendJson(res, 401, { success: false, message: 'Invalid webhook signature' });
      }
    }

    console.log('PesaJet webhook:', JSON.stringify(body).slice(0, 800));

    const reference = body.reference || (body.data && body.data.reference) || null;
    const transactionId = body.transactionId || body.id || (body.data && (body.data.transactionId || body.data.id)) || null;

    let entry = reference ? pendingDeposits[reference] : null;
    if (!entry && transactionId) {
      entry = Object.values(pendingDeposits).find(
        e => e && (e.transactionId === transactionId || e.marzUuid === transactionId)
      ) || null;
    }
    if (!entry) {
      console.warn('PesaJet webhook: no pending entry for', reference || transactionId);
      return sendJson(res, 200, { received: true });
    }

    if (transactionId) {
      entry.transactionId = transactionId;
      entry.marzUuid = transactionId;
    }

    const status = extractPesajetStatus(body);
    if (isPesajetSuccessStatus(status) || String(body.event || '').toLowerCase() === 'payment.completed') {
      entry.status = 'completed';
      entry.completedAt = entry.completedAt || new Date().toISOString();
      applyCompletedDeposit(entry); // idempotent auto-credit
      console.log('Webhook credited deposit', entry.reference, 'user', entry.userPhone, 'net', entry.netCredit);
    } else if (isPesajetFailedStatus(status) || String(body.event || '').toLowerCase() === 'payment.failed') {
      entry.status = status === 'canceled' ? 'cancelled' : (status || 'failed');
      savePending(pendingDeposits);
    } else if (status) {
      entry.status = status;
      savePending(pendingDeposits);
    }
    return sendJson(res, 200, { received: true, credited: !!entry.credited });
  } catch (e) {
    console.error('pesajet webhook error:', e);
    return sendJson(res, 200, { received: true });
  }
}

// Back-compat alias name
async function handleMarzWebhook(req, res) {
  return handlePesajetWebhook(req, res);
}



// ========== AUTH / PURCHASE API (persistent accounts) ==========
function generateReferralCodeServer(phone) {
  const base = String(phone || '').replace(/\D/g, '').slice(-6) || 'USER';
  const suffix = Math.random().toString(36).slice(2, 5).toUpperCase();
  return ('BE' + base + suffix).slice(0, 12).toUpperCase();
}

async function handleAuthRegister(req, res) {
  try {
    const body = await parseBody(req);
    let phone = String(body.phone || '').trim().replace(/\s/g, '');
    // Normalize leading zeros / country code noise for storage consistency
    phone = phone.replace(/^\+/, '');
    const password = String(body.password || '');
    const referralCode = String(body.referralCode || body.referral || '').trim().toUpperCase();
    const country = String(body.country || 'UG').toUpperCase();
    const countryName = body.countryName || '';
    const currency = body.currency || 'UGX';
    const dialCode = body.dialCode || '';

    if (!phone || phone.length < 9) {
      return sendJson(res, 400, { success: false, message: 'Valid phone number required' });
    }
    if (!password || password.length < 4) {
      return sendJson(res, 400, { success: false, message: 'Password must be at least 4 characters' });
    }

    refreshDb();
    const phoneTaken = (DB.users || []).some(u => {
      const a = normalizePhoneKey(u.phone);
      const b = normalizePhoneKey(phone);
      return a === b || u.phone === phone;
    });
    if (phoneTaken) {
      return sendJson(res, 400, { success: false, message: 'User with this phone number already exists' });
    }

    let referrer = null;
    if (referralCode) {
      referrer = (DB.users || []).find(u => String(u.referralCode || '').toUpperCase() === referralCode);
      if (!referrer) {
        return sendJson(res, 400, { success: false, message: 'Invalid referral code' });
      }
      if (normalizePhoneKey(referrer.phone) === normalizePhoneKey(phone)) {
        return sendJson(res, 400, { success: false, message: 'You cannot use your own referral code' });
      }
    }

    const newUser = {
      id: 'user_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      phone,
      password,
      balance: 4000,
      isAdmin: false,
      referralCode: generateReferralCodeServer(phone),
      referredBy: referrer ? referrer.phone : null,
      totalDeposits: 0,
      totalWithdrawn: 0,
      vipLevel: 1,
      activeRentals: 0,
      activeInvestments: 0,
      registrationDate: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      suspended: false,
      suspensionReason: '',
      country,
      countryName,
      currency,
      dialCode
    };

    DB.users = DB.users || [];
    DB.users.push(newUser);

    if (referrer) {
      DB.referrals = DB.referrals || [];
      DB.referrals.push({
        id: 'ref_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        referrerPhone: referrer.phone,
        refereePhone: phone,
        level: 1,
        date: new Date().toISOString(),
        commission: 0,
        hasRented: false,
        totalSpent: 0
      });
    }

    DB.transactions = DB.transactions || [];
    DB.transactions.push({
      id: 'txn_welcome_' + Date.now(),
      phone,
      type: 'welcome_bonus',
      amount: 4000,
      description: '🎉 Welcome bonus - CTF ENERGY',
      date: new Date().toISOString(),
      status: 'completed'
    });

    let saved = saveDb(DB);
    if (!saved) {
      // Force fallback to /tmp and retry once
      try {
        DATA_DIR = path.join('/tmp', 'ctf-energy-data');
        DB_FILE = path.join(DATA_DIR, 'database.json');
        PENDING_FILE = path.join(DATA_DIR, 'pending-deposits.json');
        fs.mkdirSync(DATA_DIR, { recursive: true });
        saved = saveDb(DB);
        console.warn('Register retry using', DB_FILE, 'success=', saved);
      } catch (e) {
        console.error('Register /tmp retry error:', e.message);
      }
    }
    if (!saved) {
      // Keep user in memory for this process lifetime (better than total failure)
      console.error('❌ Register disk save failed for', phone, '— keeping in-memory. DATA_DIR:', DATA_DIR);
      // Still return success so user can log in while process is up
    } else {
      try {
        const disk = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
        const found = (disk.users || []).some(u => u.phone === phone || u.id === newUser.id);
        if (!found) {
          console.warn('Register disk verify miss — user kept in memory');
        }
      } catch (ve) {
        console.warn('register disk verify', ve.message);
      }
    }

    console.log(`✅ Registered user ${phone}` + (referrer ? ` (referred by ${referrer.phone})` : '') + ` — total users: ${(DB.users || []).length}`);

    const { password: _, ...safeUser } = newUser;
    return sendJson(res, 200, { success: true, user: safeUser, message: 'Account created successfully' });
  } catch (e) {
    console.error('register error:', e);
    return sendJson(res, 500, { success: false, message: e.message || 'Server error' });
  }
}

async function handleAuthLogin(req, res) {
  try {
    const body = await parseBody(req);
    const phone = String(body.phone || '').trim();
    const password = String(body.password || '');
    if (!phone || !password) {
      return sendJson(res, 400, { success: false, message: 'Phone and password required' });
    }
    refreshDb();
    // Run profit distribution so earnings are up to date on login
    try { distributeProfits(); } catch (e) {}
    refreshDb();

    const phoneKey = normalizePhoneKey(phone);
    const user = (DB.users || []).find(u => {
      if (!u) return false;
      return u.phone === phone || normalizePhoneKey(u.phone) === phoneKey;
    });
    if (!user || user.password !== password) {
      return sendJson(res, 401, { success: false, message: 'Invalid phone number or password' });
    }
    if (user.suspended) {
      return sendJson(res, 403, {
        success: false,
        message: 'Account suspended: ' + (user.suspensionReason || 'Violation of terms')
      });
    }

    const rentals = (DB.rentals || []).filter(r => r.phone === phone);
    const transactions = (DB.transactions || []).filter(t => t.phone === phone).slice(-100);
    return sendJson(res, 200, {
      success: true,
      user,
      rentals,
      transactions,
      data: {
        users: DB.users || [],
        rentals: DB.rentals || [],
        transactions: DB.transactions || [],
        referrals: DB.referrals || [],
        products: DB.products || [],
        pendingWithdrawals: DB.pendingWithdrawals || [],
        depositHistory: DB.depositHistory || [],
        vipCodes: DB.vipCodes || []
      }
    });
  } catch (e) {
    console.error('login error:', e);
    return sendJson(res, 500, { success: false, message: e.message || 'Server error' });
  }
}

async function handlePurchase(req, res) {
  try {
    const body = await parseBody(req);
    const phone = String(body.phone || '').trim();
    const password = String(body.password || '');
    const productId = body.productId;
    if (!phone) return sendJson(res, 400, { success: false, message: 'Phone required' });

    refreshDb();
    const user = (DB.users || []).find(u => u.phone === phone);
    if (!user) return sendJson(res, 404, { success: false, message: 'User not found' });
    // Password optional for purchase if phone matches an existing session user
    if (password && user.password && user.password !== password) {
      return sendJson(res, 401, { success: false, message: 'Authentication failed' });
    }
    if (user.suspended) return sendJson(res, 403, { success: false, message: 'Account suspended' });

    const products = DB.products && DB.products.length ? DB.products : DEFAULT_PRODUCTS;
    const property = products.find(p => String(p.id) === String(productId));
    if (!property) return sendJson(res, 404, { success: false, message: 'Product not found' });

    const price = Number(property.price) || 0;
    if ((Number(user.balance) || 0) < price) {
      return sendJson(res, 400, {
        success: false,
        message: `Insufficient balance. Need UGX ${price.toLocaleString()}`
      });
    }

    user.balance = (Number(user.balance) || 0) - price;
    user.activeRentals = (user.activeRentals || 0) + 1;

    const rental = {
      id: 'rental_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      phone: user.phone,
      propertyId: property.id,
      propertyName: property.name,
      price,
      amount: price,
      dailyReturn: Number(property.dailyReturn) || 0,
      days: property.days || 45,
      totalDays: property.days || 45,
      remainingDays: property.days || 45,
      totalPayout: property.totalPayout || ((property.dailyReturn || 0) * (property.days || 45)),
      dayCounter: 0,
      totalEarned: 0,
      status: 'active',
      startDate: new Date().toISOString(),
      lastClaim: null,
      lastClaimDate: null,
      nextClaimTime: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      image: property.image,
      propertyImage: property.image
    };
    DB.rentals = DB.rentals || [];
    DB.investments = DB.investments || [];
    const investment = normalizeRentalRecord(Object.assign({}, rental, {
      productId: property.id,
      name: property.name
    }));
    DB.rentals.push(investment);
    DB.investments.push(investment);

    DB.transactions = DB.transactions || [];
    DB.transactions.push({
      id: 'txn_' + Date.now(),
      phone: user.phone,
      type: 'rental',
      amount: -price,
      description: `⚡ Bought ${property.name}`,
      date: new Date().toISOString(),
      status: 'completed'
    });

    // Referral commission 25% of purchase price
    let commissionPaid = 0;
    if (user.referredBy) {
      const referrer = (DB.users || []).find(u => u.phone === user.referredBy);
      if (referrer && !referrer.suspended) {
        commissionPaid = Math.round(price * 0.25);
        if (commissionPaid > 0) {
          referrer.balance = (Number(referrer.balance) || 0) + commissionPaid;
          DB.transactions.push({
            id: 'txn_ref_' + Date.now(),
            phone: referrer.phone,
            type: 'referral_bonus',
            amount: commissionPaid,
            description: `💵 25% commission from ${user.phone}'s ${property.name}`,
            date: new Date().toISOString(),
            status: 'completed',
            fromUser: user.phone
          });
          const refRec = (DB.referrals || []).find(
            r => r.referrerPhone === referrer.phone && r.refereePhone === user.phone
          );
          if (refRec) {
            refRec.commission = (Number(refRec.commission) || 0) + commissionPaid;
            refRec.hasRented = true;
            refRec.totalSpent = (Number(refRec.totalSpent) || 0) + price;
          } else {
            DB.referrals = DB.referrals || [];
            DB.referrals.push({
              id: 'ref_' + Date.now(),
              referrerPhone: referrer.phone,
              refereePhone: user.phone,
              level: 1,
              date: new Date().toISOString(),
              commission: commissionPaid,
              hasRented: true,
              totalSpent: price
            });
          }
          console.log(`💵 Referral commission UGX ${commissionPaid} → ${referrer.phone} from ${user.phone}`);
        }
      }
    }

    saveDb(DB);
    return sendJson(res, 200, {
      success: true,
      message: `Invested in ${property.name}`,
      rental: investment,
      investment,
      balance: user.balance,
      commissionPaid,
      user
    });
  } catch (e) {
    console.error('purchase error:', e);
    return sendJson(res, 500, { success: false, message: e.message || 'Server error' });
  }
}

async function handleUserSync(req, res) {
  try {
    const body = await parseBody(req);
    const phone = String(body.phone || '').trim();
    if (!phone) return sendJson(res, 400, { success: false, message: 'Phone required' });
    refreshDb();
    try { distributeProfits(); } catch (e) {}
    refreshDb();
    const user = (DB.users || []).find(u => u.phone === phone);
    if (!user) return sendJson(res, 404, { success: false, message: 'User not found' });
    const rentals = (DB.rentals || []).filter(r => r.phone === phone);
    return sendJson(res, 200, {
      success: true,
      user,
      rentals,
      balance: user.balance
    });
  } catch (e) {
    return sendJson(res, 500, { success: false, message: e.message });
  }
}


// ========== SPIN & WIN GAME (house edge ~28%) ==========
// Multipliers and weights — total weight 1000
// EV ≈ 0.72 → house keeps ~28%
const SPIN_SLOTS = [
  // Friendlier odds so players see wins often (house edge ~10%)
  { label: 'LOSE', mult: 0,    weight: 180, color: '#1a1a2e' },
  { label: '0.5x', mult: 0.5,  weight: 80,  color: '#64748b' },
  { label: '1.2x', mult: 1.2,  weight: 220, color: '#059669' },
  { label: '1.5x', mult: 1.5,  weight: 180, color: '#10b981' },
  { label: '2x',   mult: 2,    weight: 150, color: '#3b82f6' },
  { label: '3x',   mult: 3,    weight: 100, color: '#8b5cf6' },
  { label: '5x',   mult: 5,    weight: 50,  color: '#f59e0b' },
  { label: '8x',   mult: 8,    weight: 25,  color: '#f97316' },
  { label: '10x',  mult: 10,   weight: 15,  color: '#ef4444' }
];
const SPIN_MIN_BET = 1000;
const SPIN_MAX_BET = 50000;
const SPIN_ALLOWED_BETS = [1000, 2000, 5000, 10000, 20000, 50000];

function pickSpinSlot() {
  const total = SPIN_SLOTS.reduce((s, x) => s + x.weight, 0);
  let r = Math.random() * total;
  for (let i = 0; i < SPIN_SLOTS.length; i++) {
    r -= SPIN_SLOTS[i].weight;
    if (r <= 0) return { index: i, slot: SPIN_SLOTS[i] };
  }
  return { index: 0, slot: SPIN_SLOTS[0] };
}

async function handleSpinPlay(req, res) {
  try {
    const body = await parseBody(req);
    const phone = String(body.phone || '').trim();
    const password = String(body.password || '');
    let bet = Number(body.bet) || 0;

    if (!phone) return sendJson(res, 400, { success: false, message: 'Phone required' });
    if (!SPIN_ALLOWED_BETS.includes(bet)) {
      return sendJson(res, 400, { success: false, message: 'Invalid bet amount' });
    }
    if (bet < SPIN_MIN_BET || bet > SPIN_MAX_BET) {
      return sendJson(res, 400, { success: false, message: `Bet must be ${SPIN_MIN_BET}-${SPIN_MAX_BET}` });
    }

    refreshDb();
    const user = (DB.users || []).find(u => u.phone === phone);
    if (!user) return sendJson(res, 404, { success: false, message: 'User not found' });
    if (user.suspended) return sendJson(res, 403, { success: false, message: 'Account suspended' });
    // password optional when session already validated client-side

    const balance = Number(user.balance) || 0;
    if (balance < bet) {
      return sendJson(res, 400, { success: false, message: 'Insufficient balance', balance });
    }

    // Deduct bet first
    user.balance = balance - bet;

    const { index, slot } = pickSpinSlot();
    const winAmount = Math.floor(bet * slot.mult);
    const net = winAmount - bet; // negative if lose

    if (winAmount > 0) {
      user.balance = (Number(user.balance) || 0) + winAmount;
    }

    DB.transactions = DB.transactions || [];
    const txnId = 'spin_' + Date.now() + '_' + Math.floor(Math.random() * 999);
    DB.transactions.push({
      id: txnId,
      phone,
      type: winAmount > bet ? 'spin_win' : (winAmount > 0 ? 'spin_partial' : 'spin_loss'),
      amount: winAmount > 0 ? winAmount : -bet,
      bet,
      multiplier: slot.mult,
      label: slot.label,
      description: winAmount > 0
        ? `🎰 Spin Win ${slot.label} — bet ${bet.toLocaleString()} → +${winAmount.toLocaleString()} UGX`
        : `🎰 Spin Loss — bet ${bet.toLocaleString()} UGX`,
      date: new Date().toISOString(),
      status: 'completed'
    });

    DB.spinHistory = DB.spinHistory || [];
    DB.spinHistory.push({
      id: txnId,
      phone,
      bet,
      multiplier: slot.mult,
      label: slot.label,
      winAmount,
      net: winAmount - bet,
      slotIndex: index,
      date: new Date().toISOString()
    });
    // keep last 500
    if (DB.spinHistory.length > 500) DB.spinHistory = DB.spinHistory.slice(-500);

    saveDb(DB);

    return sendJson(res, 200, {
      success: true,
      result: {
        slotIndex: index,
        label: slot.label,
        multiplier: slot.mult,
        color: slot.color,
        bet,
        winAmount,
        net: winAmount - bet,
        balance: user.balance
      },
      user: {
        phone: user.phone,
        balance: user.balance
      }
    });
  } catch (e) {
    console.error('spin error:', e);
    return sendJson(res, 500, { success: false, message: e.message || 'Spin failed' });
  }
}


// ========== ADMIN API ==========
function isAdminUser(u) {
  return u && (u.isAdmin === true || u.isSuperAdmin === true || u.phone === DEFAULT_ADMIN.phone);
}
function isSuperAdminUser(u) {
  return u && (u.isSuperAdmin === true || u.role === 'superadmin' || u.phone === DEFAULT_ADMIN.phone);
}

async function handleAdminLogin(req, res) {
  try {
    const body = await parseBody(req);
    const phone = String(body.phone || '').trim();
    const password = String(body.password || '');
    refreshDb();
    const user = (DB.users || []).find(u => u.phone === phone);
    if (!user || !isAdminUser(user)) {
      return sendJson(res, 403, { success: false, message: 'Not an admin account' });
    }
    if (user.password !== password) {
      return sendJson(res, 401, { success: false, message: 'Invalid password' });
    }
    return sendJson(res, 200, {
      success: true,
      admin: {
        id: user.id,
        phone: user.phone,
        isAdmin: true,
        balance: user.balance || 0
      }
    });
  } catch (e) {
    return sendJson(res, 500, { success: false, message: e.message });
  }
}

async function handleAdminAction(req, res, pathname) {
  try {
    const body = await parseBody(req);
    const adminPhone = String(body.adminPhone || '').trim();
    const adminPassword = String(body.adminPassword || '');
    refreshDb();
    const admin = (DB.users || []).find(u => u.phone === adminPhone);
    if (!admin || !isAdminUser(admin) || admin.password !== adminPassword) {
      return sendJson(res, 403, { success: false, message: 'Admin authentication failed' });
    }

    const action = pathname.replace('/api/admin/', '').replace(/\/$/, '');

    // ---- factory reset: wipe members/history; keep admin + default products ----
    if (action === 'factory-reset') {
      if (body.confirm !== 'RESET_ALL_DATA') {
        return sendJson(res, 400, {
          success: false,
          message: 'Send confirm: RESET_ALL_DATA to wipe users, withdrawals, deposits and history'
        });
      }
      const adminKeep = JSON.parse(JSON.stringify(admin));
      adminKeep.balance = 0;
      adminKeep.totalDeposits = 0;
      adminKeep.totalWithdrawn = 0;
      adminKeep.updatedAt = new Date().toISOString();
      DB.users = [adminKeep];
      DB.transactions = [];
      DB.rentals = [];
      DB.investments = [];
      DB.messages = [];
      DB.supportMessages = [];
      DB.referrals = [];
      DB.pendingWithdrawals = [];
      DB.pendingDeposits = [];
      DB.depositHistory = [];
      DB.withdrawHistory = [];
      DB.vipRedemptions = [];
      DB.products = JSON.parse(JSON.stringify(DEFAULT_PRODUCTS));
      DB.vipCodes = JSON.parse(JSON.stringify(DEFAULT_VIP_CODES || []));
      try {
        if (fs.existsSync(PENDING_FILE)) fs.writeFileSync(PENDING_FILE, '{}', 'utf8');
      } catch (e) {}
      saveDb(DB);
      return sendJson(res, 200, {
        success: true,
        message: 'Platform reset. Only admin remains. Members must register again.',
        counts: Object.fromEntries(COLLECTIONS.map(c => [c, (DB[c] || []).length]))
      });
    }

    // ---- list users ----
    if (action === 'users') {
      const users = (DB.users || []).filter(u => !isAdminUser(u)).map(u => ({
        id: u.id,
        phone: u.phone,
        balance: Number(u.balance) || 0,
        totalDeposits: Number(u.totalDeposits) || 0,
        totalWithdrawn: Number(u.totalWithdrawn) || 0,
        vipLevel: u.vipLevel || 0,
        referralCode: u.referralCode || '',
        referredBy: u.referredBy || null,
        registrationDate: u.registrationDate,
        suspended: !!u.suspended,
        suspensionReason: u.suspensionReason || '',
        activeRentals: (DB.rentals || []).filter(r => r.phone === u.phone && r.status === 'active').length
      }));
      return sendJson(res, 200, { success: true, users, total: users.length });
    }

    // ---- update balance ----
    if (action === 'set-balance') {
      const phone = String(body.phone || '').trim();
      const balance = parseFloat(body.balance);
      if (!phone || isNaN(balance) || balance < 0) {
        return sendJson(res, 400, { success: false, message: 'Valid phone and non-negative balance required' });
      }
      refreshDb();
      const user = findUserByPhone(phone) || (DB.users || []).find(u => u.phone === phone);
      if (!user) return sendJson(res, 404, { success: false, message: 'User not found' });
      const old = Number(user.balance) || 0;
      user.balance = balance;
      user.updatedAt = new Date().toISOString();
      DB.transactions = DB.transactions || [];
      DB.transactions.push({
        id: 'txn_admin_' + Date.now(),
        phone: user.phone,
        type: 'admin_adjust',
        amount: balance - old,
        description: `Admin balance set to ${balance} (was ${old}) by ${adminPhone}`,
        date: new Date().toISOString(),
        status: 'completed'
      });
      saveDb(DB);
      return sendJson(res, 200, { success: true, phone: user.phone, balance: user.balance, previousBalance: old });
    }

    // ---- add / subtract balance ----
    if (action === 'adjust-balance') {
      const phone = String(body.phone || '').trim();
      const amount = parseFloat(body.amount);
      if (!phone || isNaN(amount) || amount === 0) {
        return sendJson(res, 400, { success: false, message: 'Valid phone and non-zero amount required' });
      }
      refreshDb();
      const user = findUserByPhone(phone) || (DB.users || []).find(u => u.phone === phone);
      if (!user) return sendJson(res, 404, { success: false, message: 'User not found: ' + phone });
      const oldBal = Number(user.balance) || 0;
      user.balance = oldBal + amount;
      if (user.balance < 0) user.balance = 0;
      if (amount > 0) user.totalDeposits = (Number(user.totalDeposits) || 0) + amount;
      user.updatedAt = new Date().toISOString();
      DB.transactions = DB.transactions || [];
      DB.transactions.push({
        id: 'txn_admin_' + Date.now(),
        phone: user.phone,
        type: amount > 0 ? 'admin_credit' : 'admin_debit',
        amount: Math.abs(amount),
        description: `Admin ${amount > 0 ? 'added' : 'deducted'} UGX ${Math.abs(amount).toLocaleString()} by ${adminPhone}`,
        date: new Date().toISOString(),
        status: 'completed'
      });
      const ok = saveDb(DB);
      if (!ok) return sendJson(res, 500, { success: false, message: 'Failed to save database' });
      console.log(`✅ Admin adjust ${amount} for ${user.phone}: ${oldBal} → ${user.balance}`);
      return sendJson(res, 200, {
        success: true,
        phone: user.phone,
        balance: user.balance,
        previousBalance: oldBal,
        adjusted: amount,
        user: {
          phone: user.phone,
          balance: user.balance,
          totalDeposits: user.totalDeposits || 0,
          totalWithdrawn: user.totalWithdrawn || 0
        }
      });
    }

    // ---- suspend / unsuspend ----
    if (action === 'suspend' || action === 'unsuspend') {
      const phone = String(body.phone || '').trim();
      const user = (DB.users || []).find(u => u.phone === phone);
      if (!user) return sendJson(res, 404, { success: false, message: 'User not found' });
      if (isAdminUser(user)) return sendJson(res, 400, { success: false, message: 'Cannot suspend admin' });
      user.suspended = action === 'suspend';
      user.suspensionReason = action === 'suspend' ? (body.reason || 'Suspended by admin') : '';
      saveDb(DB);
      return sendJson(res, 200, { success: true, phone, suspended: user.suspended });
    }

    // ---- reset password ----
    if (action === 'reset-password') {
      const phone = String(body.phone || '').trim();
      const newPassword = String(body.newPassword || body.password || '123456');
      const user = (DB.users || []).find(u => u.phone === phone);
      if (!user) return sendJson(res, 404, { success: false, message: 'User not found' });
      user.password = newPassword;
      saveDb(DB);
      return sendJson(res, 200, { success: true, phone, message: 'Password reset' });
    }

    // ---- delete user ----
    if (action === 'delete-user') {
      const phone = String(body.phone || '').trim();
      const user = (DB.users || []).find(u => u.phone === phone);
      if (!user) return sendJson(res, 404, { success: false, message: 'User not found' });
      if (isAdminUser(user)) return sendJson(res, 400, { success: false, message: 'Cannot delete admin' });
      DB.users = (DB.users || []).filter(u => u.phone !== phone);
      saveDb(DB);
      return sendJson(res, 200, { success: true, deleted: phone });
    }


    // ---- promote / demote admin (super admin only) ----
    if (action === 'promote-admin' || action === 'demote-admin') {
      if (!isSuperAdminUser(admin)) {
        return sendJson(res, 403, { success: false, message: 'Only super admin can promote/demote admins' });
      }
      const phone = String(body.phone || '').trim();
      const user = (DB.users || []).find(u => u.phone === phone);
      if (!user) return sendJson(res, 404, { success: false, message: 'User not found' });
      if (user.phone === DEFAULT_ADMIN.phone) {
        return sendJson(res, 400, { success: false, message: 'Cannot change primary super admin' });
      }
      if (action === 'promote-admin') {
        user.isAdmin = true;
        user.role = body.role || 'admin';
        user.permissions = body.permissions || ['users','withdrawals','deposits','messages'];
        user.isSuperAdmin = false;
      } else {
        user.isAdmin = false;
        user.isSuperAdmin = false;
        user.role = 'user';
        user.permissions = [];
      }
      saveDb(DB);
      return sendJson(res, 200, { success: true, phone, isAdmin: user.isAdmin, role: user.role });
    }

    // ---- edit admin rights (super admin only) ----
    if (action === 'edit-admin-rights') {
      if (!isSuperAdminUser(admin)) {
        return sendJson(res, 403, { success: false, message: 'Only super admin can edit rights' });
      }
      const phone = String(body.phone || '').trim();
      const user = (DB.users || []).find(u => u.phone === phone);
      if (!user) return sendJson(res, 404, { success: false, message: 'User not found' });
      if (user.phone === DEFAULT_ADMIN.phone) {
        return sendJson(res, 400, { success: false, message: 'Cannot edit primary super admin rights' });
      }
      if (body.permissions) user.permissions = body.permissions;
      if (body.role) user.role = body.role;
      if (typeof body.isAdmin === 'boolean') user.isAdmin = body.isAdmin;
      if (typeof body.isSuperAdmin === 'boolean') {
        user.isSuperAdmin = body.isSuperAdmin;
        if (body.isSuperAdmin) { user.isAdmin = true; user.role = 'superadmin'; }
      }
      saveDb(DB);
      return sendJson(res, 200, { success: true, phone, isAdmin: user.isAdmin, isSuperAdmin: !!user.isSuperAdmin, role: user.role, permissions: user.permissions });
    }

    // ---- list admins ----
    if (action === 'list-admins') {
      if (!isSuperAdminUser(admin)) {
        return sendJson(res, 403, { success: false, message: 'Only super admin can list admins' });
      }
      const admins = (DB.users || []).filter(u => isAdminUser(u)).map(u => ({
        id: u.id,
        phone: u.phone,
        isAdmin: !!u.isAdmin,
        isSuperAdmin: !!u.isSuperAdmin || u.phone === DEFAULT_ADMIN.phone,
        role: u.role || (u.isSuperAdmin ? 'superadmin' : 'admin'),
        permissions: u.permissions || [],
        balance: Number(u.balance) || 0
      }));
      return sendJson(res, 200, { success: true, admins });
    }

    // ---- approve / reject withdrawal ----
    if (action === 'withdrawal-action') {
      const id = body.id;
      const decision = String(body.decision || '').toLowerCase(); // approve | reject
      const w = (DB.pendingWithdrawals || []).find(x => x.id === id);
      if (!w || w.status !== 'pending') {
        return sendJson(res, 404, { success: false, message: 'Pending withdrawal not found' });
      }
      if (decision === 'approve') {
        w.status = 'approved';
        w.processedAt = new Date().toISOString();
        w.processedBy = adminPhone;
        const t = (DB.transactions || []).find(x => x.phone === w.phone && x.type === 'withdrawal' && x.status === 'pending' && x.amount === w.amount);
        if (t) t.status = 'completed';
      } else if (decision === 'reject') {
        w.status = 'rejected';
        w.processedAt = new Date().toISOString();
        w.processedBy = adminPhone;
        w.rejectReason = body.reason || 'Rejected by admin';
        // Refund
        const user = (DB.users || []).find(u => u.phone === w.phone);
        if (user) {
          const refund = (Number(w.amount) || 0) + (Number(w.fee) || 0);
          user.balance = (Number(user.balance) || 0) + refund;
          user.totalWithdrawn = Math.max(0, (Number(user.totalWithdrawn) || 0) - (Number(w.amount) || 0));
        }
        const t = (DB.transactions || []).find(x => x.phone === w.phone && x.type === 'withdrawal' && x.status === 'pending' && x.amount === w.amount);
        if (t) t.status = 'rejected';
      } else {
        return sendJson(res, 400, { success: false, message: 'decision must be approve or reject' });
      }
      saveDb(DB);
      return sendJson(res, 200, { success: true, id, status: w.status });
    }

    // ---- approve / reject pending deposit ----
    if (action === 'deposit-action') {
      const id = body.id;
      const decision = String(body.decision || '').toLowerCase(); // approve | reject
      const dep =
        (DB.pendingDeposits || []).find(d => d.id === id || d.reference === id) ||
        (DB.depositHistory || []).find(d => d.id === id || d.reference === id);
      if (!dep) {
        return sendJson(res, 404, { success: false, message: 'Deposit not found' });
      }
      if (dep.status === 'approved' || dep.status === 'completed') {
        return sendJson(res, 400, { success: false, message: 'Deposit already approved' });
      }
      if (decision === 'approve') {
        const phone = dep.phone || dep.userPhone || dep.senderPhone;
        const creditAmt = Number(dep.netCredit != null ? dep.netCredit : dep.amount) || 0;
        const user = (DB.users || []).find(u => u.phone === phone);
        if (!user) return sendJson(res, 404, { success: false, message: 'User not found for deposit' });
        if (creditAmt > 0) {
          user.balance = (Number(user.balance) || 0) + creditAmt;
          user.totalDeposits = (Number(user.totalDeposits) || 0) + creditAmt;
        }
        dep.status = 'approved';
        dep.approvedDate = new Date().toISOString();
        dep.processedBy = adminPhone;
        // Mirror into depositHistory if it was only in pendingDeposits
        DB.depositHistory = DB.depositHistory || [];
        if (!DB.depositHistory.some(h => (h.id && h.id === dep.id) || (h.reference && h.reference === dep.reference))) {
          DB.depositHistory.push(Object.assign({}, dep, { status: 'approved' }));
        }
        DB.transactions = DB.transactions || [];
        const alreadyTxn = DB.transactions.some(
          t => t.reference && dep.reference && t.reference === dep.reference && t.type === 'deposit' && t.status === 'completed'
        );
        if (!alreadyTxn && creditAmt > 0) {
          DB.transactions.push({
            id: 'txn_dep_' + Date.now(),
            phone: user.phone,
            type: 'deposit',
            amount: creditAmt,
            description: 'Admin approved deposit' + (dep.reference ? ' (ref ' + dep.reference + ')' : ''),
            date: new Date().toISOString(),
            status: 'completed',
            reference: dep.reference || null
          });
        }
        // Clear pending flag
        if (Array.isArray(DB.pendingDeposits)) {
          const p = DB.pendingDeposits.find(d => d.id === dep.id || d.reference === dep.reference);
          if (p) p.status = 'approved';
        }
        saveDb(DB);
        return sendJson(res, 200, { success: true, id: dep.id, status: 'approved', credited: creditAmt, phone: user.phone });
      }
      if (decision === 'reject') {
        dep.status = 'rejected';
        dep.processedBy = adminPhone;
        dep.rejectReason = body.reason || 'Rejected by admin';
        if (Array.isArray(DB.pendingDeposits)) {
          const p = DB.pendingDeposits.find(d => d.id === dep.id || d.reference === dep.reference);
          if (p) p.status = 'rejected';
        }
        saveDb(DB);
        return sendJson(res, 200, { success: true, id: dep.id, status: 'rejected' });
      }
      return sendJson(res, 400, { success: false, message: 'decision must be approve or reject' });
    }

    // ---- manual deposit credit (admin) ----
    if (action === 'manual-deposit') {
      const phone = String(body.phone || '').trim();
      const amount = parseFloat(body.amount);
      if (!phone || !amount || amount < 1) {
        return sendJson(res, 400, { success: false, message: 'Phone and positive amount required' });
      }
      const user = (DB.users || []).find(u => u.phone === phone);
      if (!user) return sendJson(res, 404, { success: false, message: 'User not found' });
      if (isAdminUser(user)) return sendJson(res, 400, { success: false, message: 'Cannot credit admin account this way' });
      user.balance = (Number(user.balance) || 0) + amount;
      user.totalDeposits = (Number(user.totalDeposits) || 0) + amount;
      const depId = 'dep_admin_' + Date.now();
      DB.depositHistory = DB.depositHistory || [];
      DB.depositHistory.push({
        id: depId,
        phone: user.phone,
        amount,
        netCredit: amount,
        method: 'Admin manual credit',
        requestedDate: new Date().toISOString(),
        approvedDate: new Date().toISOString(),
        status: 'approved',
        processedBy: adminPhone
      });
      DB.transactions = DB.transactions || [];
      DB.transactions.push({
        id: 'txn_' + Date.now(),
        phone: user.phone,
        type: 'deposit',
        amount,
        description: 'Admin manual deposit credit: UGX ' + amount.toLocaleString(),
        date: new Date().toISOString(),
        status: 'completed'
      });
      saveDb(DB);
      return sendJson(res, 200, { success: true, phone, balance: user.balance, credited: amount });
    }

    // ---- stats ----
    if (action === 'stats') {
      const users = (DB.users || []).filter(u => !isAdminUser(u));
      const txns = DB.transactions || [];
      const deposits = txns.filter(t => t.type === 'deposit' && t.status === 'completed');
      const withdrawals = (DB.pendingWithdrawals || []).filter(w => w.status === 'pending');
      return sendJson(res, 200, {
        success: true,
        stats: {
          totalUsers: users.length,
          totalBalance: users.reduce((s, u) => s + (Number(u.balance) || 0), 0),
          totalDeposits: deposits.reduce((s, t) => s + (Number(t.amount) || 0), 0),
          pendingWithdrawals: withdrawals.length,
          pendingWithdrawAmount: withdrawals.reduce((s, w) => s + (Number(w.amount) || 0), 0),
          activeRentals: (DB.rentals || []).filter(r => r.status === 'active').length,
          products: (DB.products || []).length
        }
      });
    }

    // ---- full dump for admin dashboard ----
    if (action === 'dump') {
      refreshDb();
      return sendJson(res, 200, {
        success: true,
        data: {
          users: DB.users || [],
          transactions: DB.transactions || [],
          rentals: DB.rentals || [],
          investments: DB.investments || [],
          pendingWithdrawals: DB.pendingWithdrawals || [],
          withdrawHistory: DB.withdrawHistory || [],
          pendingDeposits: DB.pendingDeposits || [],
          depositHistory: DB.depositHistory || [],
          products: DB.products || [],
          messages: DB.messages || [],
          supportMessages: DB.supportMessages || [],
          vipCodes: DB.vipCodes || [],
          referrals: DB.referrals || []
        }
      });
    }

    return sendJson(res, 404, { success: false, message: 'Unknown admin action: ' + action });
  } catch (e) {
    console.error('admin action error:', e);
    return sendJson(res, 500, { success: false, message: e.message || 'Server error' });
  }
}

// ========== WITHDRAWAL API ==========
async function handleWithdrawRequest(req, res) {
  try {
    const body = await parseBody(req);
    const phone = String(body.phone || '').trim();
    const amount = parseFloat(body.amount);
    const withdrawPhone = String(body.withdrawPhone || '').trim();
    const network = (body.network === 'mtn' || body.network === 'MTN') ? 'mtn' : 'airtel';
    const networkName = network === 'mtn' ? 'MTN Mobile Money' : 'Airtel Money';
    const minAmt = 5000;
    const maxAmt = 1000000;

    if (!phone || !Number.isFinite(amount) || amount < minAmt || amount > maxAmt) {
      return sendJson(res, 400, { success: false, message: `Invalid phone or amount (${minAmt.toLocaleString()} – ${maxAmt.toLocaleString()} UGX)` });
    }
    if (!withdrawPhone || withdrawPhone.length < 9) {
      return sendJson(res, 400, { success: false, message: 'Valid Mobile Money phone required' });
    }

    refreshDb();
    const user = (DB.users || []).find(u => u.phone === phone || normalizePhoneKey(u.phone) === normalizePhoneKey(phone));
    if (!user) return sendJson(res, 404, { success: false, message: 'User not found' });
    if (user.suspended) return sendJson(res, 403, { success: false, message: 'Account suspended' });

    // Accept either rentals or investments as active package
    const hasActive =
      (DB.rentals || []).some(r => r.phone === user.phone && r.status === 'active') ||
      (DB.investments || []).some(r => r.phone === user.phone && r.status === 'active');
    if (!hasActive) {
      return sendJson(res, 400, { success: false, message: 'Active investment required before withdrawal' });
    }

    const pending = (DB.pendingWithdrawals || []).some(w => w.phone === user.phone && w.status === 'pending');
    if (pending) {
      return sendJson(res, 400, { success: false, message: 'You already have a pending withdrawal' });
    }

    const fee = Math.round(amount * 0.05);
    const total = amount + fee;
    if ((Number(user.balance) || 0) < total) {
      return sendJson(res, 400, {
        success: false,
        message: `Insufficient balance. Need UGX ${total.toLocaleString()} (incl. 5% fee)`
      });
    }

    const prevBal = Number(user.balance) || 0;
    user.balance = prevBal - total;
    user.totalWithdrawn = (Number(user.totalWithdrawn) || 0) + amount;
    user.updatedAt = new Date().toISOString();

    const id = 'wd_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const nowIso = new Date().toISOString();
    const record = {
      id,
      phone: user.phone,
      amount,
      fee,
      feePercentage: 5,
      withdrawPhone,
      withdrawHolder: body.holder || user.phone,
      withdrawMethod: networkName,
      withdrawNetwork: network,
      country: body.country || 'UG',
      countryName: body.countryName || '',
      currency: body.currency || 'UGX',
      dialCode: body.dialCode || '',
      date: nowIso,
      requestedDate: nowIso,
      approvedDate: null,
      status: 'pending'
    };

    DB.pendingWithdrawals = DB.pendingWithdrawals || [];
    DB.pendingWithdrawals.push(Object.assign({}, record));
    DB.withdrawHistory = DB.withdrawHistory || [];
    DB.withdrawHistory.push(Object.assign({}, record));
    DB.transactions = DB.transactions || [];
    const txn = {
      id: 'txn_wd_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      phone: user.phone,
      type: 'withdrawal',
      amount,
      fee,
      description: `Withdrawal request to ${networkName} (${withdrawPhone}) - 5% fee: UGX ${fee.toLocaleString()}`,
      date: nowIso,
      status: 'pending',
      withdrawalId: id
    };
    DB.transactions.push(txn);

    const saved = saveDb(DB);
    if (!saved) {
      // rollback memory
      user.balance = prevBal;
      user.totalWithdrawn = Math.max(0, (Number(user.totalWithdrawn) || 0) - amount);
      DB.pendingWithdrawals = (DB.pendingWithdrawals || []).filter(w => w.id !== id);
      DB.withdrawHistory = (DB.withdrawHistory || []).filter(w => w.id !== id);
      DB.transactions = (DB.transactions || []).filter(t => t.id !== txn.id);
      return sendJson(res, 500, { success: false, message: 'Could not save withdrawal. Please try again.' });
    }

    console.log(`📤 Withdrawal ${id} by ${user.phone} amount=${amount} fee=${fee}`);
    sendJson(res, 200, {
      success: true,
      message: 'Withdrawal submitted',
      id,
      amount,
      fee,
      totalDeducted: total,
      record,
      balance: user.balance
    });
  } catch (e) {
    console.error('withdraw request error:', e);
    sendJson(res, 500, { success: false, message: e.message || 'Server error' });
  }
}

async function handleWithdrawAction(req, res) {
  try {
    const body = await parseBody(req);
    const { id, action } = body; // action: approve | reject
    if (!id || !['approve', 'reject'].includes(action)) {
      return sendJson(res, 400, { success: false, message: 'id and action (approve|reject) required' });
    }
    refreshDb();
    const w = (DB.pendingWithdrawals || []).find(x => x.id === id);
    if (!w || w.status !== 'pending') {
      return sendJson(res, 404, { success: false, message: 'Pending withdrawal not found' });
    }

    if (action === 'approve') {
      w.status = 'approved';
      w.approvedDate = new Date().toISOString();
      DB.withdrawHistory = DB.withdrawHistory || [];
      let h = DB.withdrawHistory.find(x => x.id === id);
      if (!h) {
        h = Object.assign({}, w, { requestedDate: w.date || w.requestedDate, approvedDate: w.approvedDate });
        DB.withdrawHistory.push(h);
      } else {
        h.status = 'approved';
        h.approvedDate = w.approvedDate;
      }
      const t = (DB.transactions || []).find(x =>
        (x.withdrawalId && x.withdrawalId === id) ||
        (x.phone === w.phone && x.type === 'withdrawal' && Number(x.amount) === Number(w.amount) && x.status === 'pending')
      );
      if (t) t.status = 'completed';
    } else {
      w.status = 'rejected';
      w.approvedDate = new Date().toISOString();
      const user = (DB.users || []).find(u => u.phone === w.phone);
      if (user) {
        user.balance = (Number(user.balance) || 0) + Number(w.amount || 0) + Number(w.fee || 0);
        user.totalWithdrawn = Math.max(0, (Number(user.totalWithdrawn) || 0) - Number(w.amount || 0));
        user.updatedAt = new Date().toISOString();
      }
      DB.withdrawHistory = DB.withdrawHistory || [];
      let h = DB.withdrawHistory.find(x => x.id === id);
      if (!h) {
        h = Object.assign({}, w, { requestedDate: w.date || w.requestedDate, status: 'rejected' });
        DB.withdrawHistory.push(h);
      } else {
        h.status = 'rejected';
        h.approvedDate = w.approvedDate;
      }
      const t = (DB.transactions || []).find(x =>
        (x.withdrawalId && x.withdrawalId === id) ||
        (x.phone === w.phone && x.type === 'withdrawal' && Number(x.amount) === Number(w.amount) && x.status === 'pending')
      );
      if (t) t.status = 'rejected';
    }

    const saved = saveDb(DB);
    if (!saved) {
      return sendJson(res, 500, { success: false, message: 'Could not save withdrawal decision' });
    }
    sendJson(res, 200, { success: true, status: w.status, id: w.id });
  } catch (e) {
    console.error('withdraw action error:', e);
    sendJson(res, 500, { success: false, message: e.message || 'Server error' });
  }
}


// ========== DAILY PROFIT DISTRIBUTION ==========
function distributeProfits() {
  refreshDb();
  const now = Date.now();
  let totalPaid = 0;
  let claims = 0;
  const details = [];

  syncRentalsAndInvestments(DB);
  const rentals = DB.rentals || [];
  for (const rental of rentals) {
    if (rental.status !== 'active') continue;

    // Ensure timers exist
    if (!rental.nextClaimTime) {
      const base = rental.lastClaimDate || rental.startDate || new Date().toISOString();
      rental.nextClaimTime = new Date(new Date(base).getTime() + 24 * 60 * 60 * 1000).toISOString();
    }
    if (rental.remainingDays == null) {
      rental.remainingDays = rental.totalDays || rental.days || 45;
    }
    if (rental.dayCounter == null) rental.dayCounter = 0;
    if (rental.totalEarned == null) rental.totalEarned = 0;

    let safety = 0;
    const nextTs = new Date(rental.nextClaimTime || 0).getTime();
    if (!Number.isFinite(nextTs)) {
      rental.nextClaimTime = new Date(now + 24 * 60 * 60 * 1000).toISOString();
      continue;
    }
    while (rental.status === 'active' && new Date(rental.nextClaimTime).getTime() <= now && safety < 100) {
      safety++;
      const profit = Number(rental.dailyReturn) || 0;
      if (profit <= 0) break;

      const user = (DB.users || []).find(u => u.phone === rental.phone);
      if (!user || user.suspended) break;

      user.balance = (user.balance || 0) + profit;
      rental.totalEarned = (rental.totalEarned || 0) + profit;
      rental.remainingDays = Math.max(0, (rental.remainingDays || 1) - 1);
      rental.dayCounter = (rental.dayCounter || 0) + 1;
      rental.lastClaimDate = new Date().toISOString();
      rental.nextClaimTime = new Date(new Date(rental.nextClaimTime).getTime() + 24 * 60 * 60 * 1000).toISOString();

      if (rental.remainingDays <= 0) {
        rental.status = 'completed';
        user.activeRentals = Math.max(0, (user.activeRentals || 0) - 1);
      }

      DB.transactions = DB.transactions || [];
      DB.transactions.push({
        id: 'txn_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        phone: user.phone,
        type: 'earning',
        amount: profit,
        description: `⚡ Day ${rental.dayCounter} income from ${rental.propertyName}`,
        date: new Date().toISOString(),
        status: 'completed'
      });

      totalPaid += profit;
      claims++;
      details.push({ phone: user.phone, solar: rental.propertyName, amount: profit, day: rental.dayCounter });
    }
  }

  if (claims > 0) {
    saveDb(DB);
    console.log(`💰 Profit distribution: ${claims} claims, UGX ${totalPaid.toLocaleString()}`);
  }

  return { claims, totalPaid, details };
}

function handleDistributeProfits(req, res) {
  try {
    const result = distributeProfits();
    sendJson(res, 200, { success: true, ...result });
  } catch (e) {
    console.error('distribute error:', e);
    sendJson(res, 500, { success: false, message: e.message });
  }
}


// ========== Static files ==========
function sendFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  fs.readFile(filePath, (err, data) => {
    if (err) {
      const indexPath = path.join(PUBLIC_DIR, 'index.html');
      if (filePath !== indexPath) {
        fs.readFile(indexPath, (err2, indexData) => {
          if (err2) {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('Not Found');
            return;
          }
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(indexData);
        });
        return;
      }
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Internal Server Error');
      return;
    }
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(data);
  });
}

// ========== Server ==========
const server = http.createServer(async (req, res) => {
  try {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  let parsedUrl;
  try {
    const u = new URL(req.url, 'http://localhost');
    parsedUrl = { pathname: u.pathname, query: Object.fromEntries(u.searchParams.entries()) };
  } catch (e) {
    parsedUrl = { pathname: req.url.split('?')[0], query: {} };
  }
  let pathname = parsedUrl.pathname || '/';

  // Health
  if (pathname === '/api/health') {
    refreshDb();
    return sendJson(res, 200, {
      status: 'ok',
      message: 'CTF ENERGY server is running',
      database: 'connected',
      dbFile: DB_FILE,
      counts: Object.fromEntries(COLLECTIONS.map(c => [c, (DB[c] || []).length])),
      marzpay: 'configured',
      markets: Object.keys(MARKETS),
      timestamp: new Date().toISOString()
    });
  }

  if (pathname === '/api/markets' && req.method === 'GET') {
    await refreshRates(false);
    return sendJson(res, 200, ratesPublicPayload());
  }

  if (pathname === '/api/rates' && req.method === 'GET') {
    const force = parsedUrl.query && (parsedUrl.query.refresh === '1' || parsedUrl.query.refresh === 'true');
    await refreshRates(!!force);
    return sendJson(res, 200, ratesPublicPayload());
  }

  // ---- Database API ----
  if (pathname === '/api/db') {
    if (req.method === 'GET') return handleDbGetAll(req, res);
    if (req.method === 'PUT' || req.method === 'POST') return handleDbPutAll(req, res);
  }

  if (pathname.startsWith('/api/db/')) {
    const parts = pathname.split('/').filter(Boolean); // ['api','db', collection, id?]
    const collection = parts[2];
    const id = parts[3];

    if (collection && COLLECTIONS.includes(collection)) {
      if (req.method === 'GET' && !id) return handleDbGetCollection(req, res, collection);
      if ((req.method === 'PUT' || req.method === 'POST') && !id) {
        // POST = upsert items, PUT = replace collection
        if (req.method === 'PUT') return handleDbPutCollection(req, res, collection);
        return handleDbPostCollection(req, res, collection);
      }
      if (req.method === 'DELETE' && id) return handleDbDeleteItem(req, res, collection, id);
    }
  }

  // ---- User auth & purchase (persistent accounts) ----
  if (pathname === '/api/auth/register' && req.method === 'POST') {
    return handleAuthRegister(req, res);
  }
  if (pathname === '/api/auth/login' && req.method === 'POST') {
    return handleAuthLogin(req, res);
  }
  if (pathname === '/api/purchase' && req.method === 'POST') {
    return handlePurchase(req, res);
  }
  if (pathname === '/api/user/sync' && req.method === 'POST') {
    return handleUserSync(req, res);
  }

  // ---- Admin API (simple phone+password check) ----
  if (pathname === '/api/admin/login' && req.method === 'POST') {
    return handleAdminLogin(req, res);
  }
  if (pathname.startsWith('/api/admin/') && req.method === 'POST') {
    return handleAdminAction(req, res, pathname);
  }

  // Withdrawals
  if (pathname === '/api/spin/play' && req.method === 'POST') {
    return handleSpinPlay(req, res);
  }
  if (pathname === '/api/withdraw/request' && req.method === 'POST') {
    return handleWithdrawRequest(req, res);
  }
  if (pathname === '/api/withdraw/action' && req.method === 'POST') {
    return handleWithdrawAction(req, res);
  }

  // Daily profits
  if (pathname === '/api/profits/distribute' && (req.method === 'POST' || req.method === 'GET')) {
    return handleDistributeProfits(req, res);
  }

  // Live user balance (so admin credits appear immediately)
  if (pathname === '/api/user/balance' && req.method === 'POST') {
    try {
      const body = await parseBody(req);
      const phone = String(body.phone || '').trim();
      if (!phone) return sendJson(res, 400, { success: false, message: 'Phone required' });
      refreshDb();
      const user = (typeof findUserByPhone === 'function' ? findUserByPhone(phone) : null)
        || (DB.users || []).find(u => u.phone === phone);
      if (!user) return sendJson(res, 404, { success: false, message: 'User not found' });
      return sendJson(res, 200, {
        success: true,
        phone: user.phone,
        balance: Number(user.balance) || 0,
        totalDeposits: Number(user.totalDeposits) || 0,
        totalWithdrawn: Number(user.totalWithdrawn) || 0,
        updatedAt: user.updatedAt || null
      });
    } catch (e) {
      return sendJson(res, 500, { success: false, message: e.message || 'Error' });
    }
  }

  if (pathname === '/api/deposit/initiate' && req.method === 'POST') {
    return handleInitiateDeposit(req, res);
  }
  if (pathname.startsWith('/api/deposit/status/') && req.method === 'GET') {
    const reference = pathname.replace('/api/deposit/status/', '').trim();
    return handleDepositStatus(req, res, reference);
  }
  // PesaJet webhooks (primary + legacy path alias)
  if ((pathname === '/api/pesajet/webhook' || pathname === '/api/marz/webhook') && req.method === 'POST') {
    return handlePesajetWebhook(req, res);
  }

  // Static
  if (pathname === '/' || pathname === '') {
    pathname = '/index.html';
  }

  const safePath = path.normalize(pathname).replace(/^(\.\.[\/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  sendFile(res, filePath);
  } catch (err) {
    console.error('Request handler error:', err);
    try {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, message: 'Internal server error' }));
      }
    } catch (e2) {}
  }
});

// Run profit distribution every hour
setInterval(() => {
  try { distributeProfits(); } catch (e) { console.error(e); }
}, 60 * 60 * 1000);

server.on('error', (err) => {
  console.error('Server listen error:', err);
  process.exit(1);
});
server.listen(PORT, '0.0.0.0', () => {
  refreshDb();
  try { distributeProfits(); } catch (e) {}
  refreshRates(true).catch(() => {});
  // Auto-refresh rates every hour
  setInterval(() => { refreshRates(true).catch(() => {}); }, RATE_TTL_MS);
  console.log(`
╔══════════════════════════════════════════════════════════╗
║         CTF ENERGY Server Started                      ║
╠══════════════════════════════════════════════════════════╣
║  Local:     http://localhost:${PORT}                         ║
║  Database:  ${DB_FILE}
║  Collections: ${COLLECTIONS.join(', ')}
║  PesaJet:   Integrated (Collections / auto-credit)       ║
║  Fee:       ${DEPOSIT_FEE_PERCENT}% | Min deposit: ${MIN_DEPOSIT.toLocaleString()} UGX              ║
║  API:       GET/PUT /api/db  |  /api/db/:collection      ║
║  Webhook:   /api/pesajet/webhook                         ║
╚══════════════════════════════════════════════════════════╝
  `);
});

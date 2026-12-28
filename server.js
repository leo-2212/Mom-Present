/* ============================================================
   Daybloom — full-stack server
   Express API + Postgres (Render managed) + static frontend.
   Falls back to a JSON file store when DATABASE_URL is absent
   (local development only).
   ============================================================ */
'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const PORT = process.env.PORT || 3000;
const NODE_ENV = process.env.NODE_ENV || 'development';
const JWT_SECRET = process.env.JWT_SECRET || (NODE_ENV === 'production' ? null : 'dev-only-secret');
if (!JWT_SECRET) { console.error('FATAL: JWT_SECRET is required in production.'); process.exit(1); }
const JWT_DAYS = 30;

/* ---------------- storage layer ---------------- */
let store;
if (process.env.DATABASE_URL) {
  const { Pool } = require('pg');
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSL === 'require' ? { rejectUnauthorized: false } : undefined,
    max: 5,
  });
  const SCHEMA = `
    CREATE TABLE IF NOT EXISTS users (
      id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name          text NOT NULL,
      email         text NOT NULL UNIQUE,
      password_hash text NOT NULL,
      avatar        text NOT NULL DEFAULT '🌿',
      created_at    timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS user_data (
      user_id    uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
      data       jsonb NOT NULL DEFAULT '{}'::jsonb,
      prefs      jsonb NOT NULL DEFAULT '{}'::jsonb,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS ai_logs (
      id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id   uuid REFERENCES users (id) ON DELETE CASCADE,
      mode      text NOT NULL DEFAULT 'plan',
      created_at timestamptz NOT NULL DEFAULT now()
    );`;
  store = {
    kind: 'postgres',
    async init() { await pool.query(SCHEMA); },
    async ping() { await pool.query('SELECT 1'); },
    async createUser({ name, email, password_hash, avatar }) {
      const r = await pool.query(
        'INSERT INTO users (name, email, password_hash, avatar) VALUES ($1, $2, $3, $4) RETURNING id, name, email, avatar, created_at',
        [name, email, password_hash, avatar || '🌿']);
      await pool.query('INSERT INTO user_data (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [r.rows[0].id]);
      return r.rows[0];
    },
    async userByEmail(email) {
      const r = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
      return r.rows[0] || null;
    },
    async userById(id) {
      const r = await pool.query('SELECT id, name, email, avatar FROM users WHERE id = $1', [id]);
      return r.rows[0] || null;
    },
    async updateProfile(id, patch) {
      const r = await pool.query(
        `UPDATE users SET
           name = COALESCE($2, name),
           avatar = COALESCE($3, avatar)
         WHERE id = $1 RETURNING id, name, email, avatar`,
        [id, patch.name || null, patch.avatar || null]);
      return r.rows[0] || null;
    },
    async getData(userId) {
      const r = await pool.query('SELECT data, prefs, updated_at FROM user_data WHERE user_id = $1', [userId]);
      return r.rows[0] || null;
    },
    async saveData(userId, data, prefs) {
      await pool.query(
        `INSERT INTO user_data (user_id, data, prefs, updated_at) VALUES ($1, $2, $3, now())
         ON CONFLICT (user_id) DO UPDATE SET data = $2, prefs = $3, updated_at = now()`,
        [userId, JSON.stringify(data || {}), JSON.stringify(prefs || {})]);
    },
    async logAi(userId, mode) {
      try { await pool.query('INSERT INTO ai_logs (user_id, mode) VALUES ($1, $2)', [userId, mode]); } catch (e) { }
    },
  };
} else {
  const VAR = path.join(__dirname, 'var');
  fs.mkdirSync(VAR, { recursive: true });
  const usersFile = path.join(VAR, 'users.json'), read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
  const write = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2));
  const dataFile = (id) => path.join(VAR, `data-${id}.json`);
  const users = () => read(usersFile, {});
  store = {
    kind: 'file',
    async init() { },
    async ping() { },
    async createUser({ name, email, password_hash, avatar }) {
      const all = users();
      const id = crypto.randomUUID();
      all[id] = { id, name, email, password_hash, avatar: avatar || '🌿', created_at: new Date().toISOString() };
      write(usersFile, all);
      return { id, name, email, avatar: all[id].avatar };
    },
    async userByEmail(email) { return Object.values(users()).find(u => u.email === email) || null; },
    async userById(id) { const u = users()[id]; return u ? { id: u.id, name: u.name, email: u.email, avatar: u.avatar } : null; },
    async updateProfile(id, patch) {
      const all = users(); const u = all[id]; if (!u) return null;
      if (patch.name) u.name = patch.name;
      if (patch.avatar) u.avatar = patch.avatar;
      write(usersFile, all);
      return { id: u.id, name: u.name, email: u.email, avatar: u.avatar };
    },
    async getData(userId) { return read(dataFile(userId), null); },
    async saveData(userId, data, prefs) { write(dataFile(userId), { data: data || {}, prefs: prefs || {}, updated_at: new Date().toISOString() }); },
    async logAi() { },
  };
}

/* ---------------- AI co-planner proxy (keys stay server-side) ---------------- */
const AI_KEY = process.env.AI_API_KEY || process.env.OPENAI_API_KEY || null;
const AI_URL = (process.env.AI_API_URL || 'https://api.openai.com/v1/chat/completions').replace(/\/$/, '');
const AI_MODEL = process.env.AI_MODEL || 'gpt-4o-mini';
const SCHEMA_RULES = `Reply with ONLY one JSON object, no prose, no markdown fences:
{"reply": string,
 "tasks": [{"title": string, "mins": number, "priority": "high"|"medium"|"low", "category": "personal"|"work"|"appointment"|"habit"|"task"}],
 "steps": [{"title": string, "mins": number}],
 "adjustments": [{"intent": "shift"|"shorten"|"drop", "matchTitle": string, "mins": number}],
 "notes": [string]}
Rules: never invent calendar events; respect the provided busy schedule, wake/sleep times and deadlines; include 5-10 minute transition breaks after blocks of 45+ minutes; keep totals within the available time; if something does not fit, say so gently in notes instead of overloading the day.`;
function clampMins(n, fallback) { const v = Math.round(Number(n)); return Number.isFinite(v) ? Math.min(240, Math.max(5, v)) : fallback; }
function validateAiOutput(raw) {
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('no JSON object found');
  const p = JSON.parse(m[0]);
  if (typeof p.reply !== 'string' || !p.reply) throw new Error('missing reply');
  const arr = (v, fn) => Array.isArray(v) ? v.filter(fn) : [];
  return {
    reply: p.reply,
    tasks: arr(p.tasks, t => t && typeof t.title === 'string' && t.title.trim().length > 1)
      .map(t => ({ title: String(t.title).trim().slice(0, 120), mins: clampMins(t.mins, 30), priority: ['high', 'medium', 'low'].includes(t.priority) ? t.priority : 'medium', category: ['personal', 'work', 'appointment', 'habit', 'task'].includes(t.category) ? t.category : 'task' })),
    steps: arr(p.steps, s => s && typeof s.title === 'string').map(s => ({ title: String(s.title).trim().slice(0, 120), mins: clampMins(s.mins, 15) })),
    adjustments: arr(p.adjustments, a => a && typeof a.matchTitle === 'string'),
    notes: arr(p.notes, n => typeof n === 'string').slice(0, 5),
  };
}

/* ---------------- rate limiting (in-memory) ---------------- */
const rlMap = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const arr = (rlMap.get(key) || []).filter(t => now - t < windowMs);
  if (arr.length >= max) { rlMap.set(key, arr); return false; }
  arr.push(now); rlMap.set(key, arr);
  return true;
}

/* ---------------- app ---------------- */
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '6mb' }));

let lastPing = 0, pingOk = true;
async function dbHealthy() {
  if (store.kind !== 'postgres') return true;
  if (Date.now() - lastPing > 10000) {
    try { await store.ping(); pingOk = true; } catch (e) { pingOk = false; }
    lastPing = Date.now();
  }
  return pingOk;
}

app.get('/api/health', async (_req, res) => {
  const ok = await dbHealthy();
  res.status(ok ? 200 : 503).json({ ok, storage: store.kind, uptime: Math.round(process.uptime()) });
});
app.get('/api/config', (_req, res) => res.json({ server: true, ai: !!AI_KEY, db: store.kind }));

function sign(user) { return jwt.sign({ sub: user.id }, JWT_SECRET, { expiresIn: JWT_DAYS + 'd' }); }
function authRequired(req, res, next) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) return res.status(401).json({ error: 'Missing token.' });
  try { req.userId = jwt.verify(h.slice(7), JWT_SECRET).sub; return next(); }
  catch (e) { return res.status(401).json({ error: 'Session expired — sign in again.' }); }
}
const validEmail = (e) => typeof e === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length < 200;
const validPass = (p) => typeof p === 'string' && p.length >= 4 && p.length < 200;

app.post('/api/auth/register', async (req, res) => {
  if (!rateLimit('reg:' + req.ip, 10, 5 * 60000)) return res.status(429).json({ error: 'Too many attempts — try again shortly.' });
  try {
    const name = String(req.body.name || '').trim().slice(0, 80) || 'Friend';
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!validEmail(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
    if (!validPass(password)) return res.status(400).json({ error: 'Password needs at least 4 characters.' });
    if (await store.userByEmail(email)) return res.status(409).json({ error: 'An account with this email already exists. Try signing in.' });
    const user = await store.createUser({ name, email, password_hash: await bcrypt.hash(password, 10) });
    res.json({ token: sign(user), user: { id: user.id, name: user.name, email: user.email, avatar: user.avatar } });
  } catch (e) { console.error('register', e.message); res.status(500).json({ error: 'Registration failed on the server.' }); }
});

app.post('/api/auth/login', async (req, res) => {
  if (!rateLimit('login:' + req.ip, 15, 5 * 60000)) return res.status(429).json({ error: 'Too many attempts — try again shortly.' });
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const user = await store.userByEmail(email);
    if (!user || !(await bcrypt.compare(String(req.body.password || ''), user.password_hash))) {
      return res.status(401).json({ error: 'Email or password doesn\'t match.' });
    }
    res.json({ token: sign(user), user: { id: user.id, name: user.name, email: user.email, avatar: user.avatar } });
  } catch (e) { console.error('login', e.message); res.status(500).json({ error: 'Sign-in failed on the server.' }); }
});

app.get('/api/me', authRequired, async (req, res) => {
  const u = await store.userById(req.userId);
  if (!u) return res.status(401).json({ error: 'Unknown user.' });
  res.json(u);
});

app.post('/api/profile', authRequired, async (req, res) => {
  const u = await store.updateProfile(req.userId, { name: String(req.body.name || '').trim().slice(0, 80) || null, avatar: String(req.body.avatar || '').slice(0, 8) || null });
  if (!u) return res.status(404).json({ error: 'Unknown user.' });
  res.json(u);
});

app.get('/api/data', authRequired, async (req, res) => {
  const row = await store.getData(req.userId);
  res.json({ data: row ? row.data : null, prefs: row ? row.prefs : null, updatedAt: row ? row.updated_at : null });
});

app.put('/api/data', authRequired, async (req, res) => {
  const { data, prefs } = req.body || {};
  if (typeof data !== 'object' || data === null || typeof prefs !== 'object' || prefs === null) {
    return res.status(400).json({ error: 'data and prefs objects are required.' });
  }
  await store.saveData(req.userId, data, prefs);
  res.json({ ok: true, updatedAt: new Date().toISOString() });
});

app.post('/api/ai/co-planner', authRequired, async (req, res) => {
  if (!AI_KEY) return res.status(501).json({ ai: false, error: 'Server AI not configured — the built-in offline planner stays active.' });
  if (!rateLimit('ai:' + req.userId, 12, 60000)) return res.status(429).json({ error: 'Taking a breath — try again in a minute. 🌱' });
  const mode = ['plan', 'breakdown', 'organize', 'reflect'].includes(req.body.mode) ? req.body.mode : 'plan';
  const text = typeof req.body.text === 'string' ? req.body.text.slice(0, 4000) : '';
  if (!text) return res.status(400).json({ error: 'text is required.' });
  const context = typeof req.body.context === 'object' && req.body.context ? req.body.context : {};
  try {
    const r = await fetch(AI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${AI_KEY}` },
      body: JSON.stringify({
        model: AI_MODEL,
        messages: [
          { role: 'system', content: `You are Daybloom's AI co-planner: supportive, friendly, practical and encouraging. You are NOT a medical service. Mode: ${mode}. ${SCHEMA_RULES}\nUser context (authoritative): ${JSON.stringify(context)}` },
          { role: 'user', content: text },
        ],
        temperature: 0.6,
        max_tokens: 900,
      }),
    });
    if (!r.ok) return res.status(502).json({ error: `AI provider error ${r.status}` });
    const j = await r.json();
    const content = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
    const out = validateAiOutput(content);
    await store.logAi(req.userId, mode);
    res.json({ ok: true, mode, ...out });
  } catch (e) {
    console.error('ai', e.message);
    res.status(422).json({ ok: false, error: 'Model output failed validation — nothing was saved.' });
  }
});

/* ---------------- static frontend ---------------- */
app.use(express.static(path.join(__dirname, 'public')));
app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

/* ---------------- boot ---------------- */
(async () => {
  await store.init();
  await dbHealthy();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Daybloom server listening on 0.0.0.0:${PORT} (storage: ${store.kind}, AI: ${AI_KEY ? 'on' : 'off'})`);
  });
})().catch(e => { console.error('FATAL boot:', e); process.exit(1); });

process.on('SIGTERM', () => { console.log('SIGTERM — shutting down'); process.exit(0); });
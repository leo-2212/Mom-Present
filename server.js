/**
 * Mom-Present - a little full-stack gift site for Mom.
 * Backend: Node.js + Express.
 * Serves the frontend from /public and a small JSON API:
 *   GET  /healthz               -> health check for Render
 *   GET  /api/messages          -> guestbook wishes (newest first)
 *   POST /api/messages          -> add a wish  { name, message }
 *   GET  /api/gifts             -> gift ideas list
 *   POST /api/gifts/:id/reserve -> toggle "reserved" on a gift { name }
 *
 * Data is stored in data/db.json (best effort - Render free-tier disks
 * are ephemeral, so the app falls back to memory if writes fail).
 */
'use strict';

const path = require('path');
const fs = require('fs');
const express = require('express');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

const SEED = {
  messages: [
    {
      id: 'm-seed',
      name: 'Your family',
      message: 'Happy New Year, Mom! This little site is our present for you.',
      createdAt: new Date().toISOString()
    }
  ],
  gifts: [
    { id: 'g-1', title: 'A handwritten letter', note: 'The kind you keep forever.', reserved: false, reservedBy: null },
    { id: 'g-2', title: 'Family photo album', note: 'This year, printed and bound.', reserved: false, reservedBy: null },
    { id: 'g-3', title: 'Spa / massage day', note: 'You have earned the rest.', reserved: false, reservedBy: null },
    { id: 'g-4', title: 'Favourite tea + treats box', note: 'For cosy winter evenings.', reserved: false, reservedBy: null },
    { id: 'g-5', title: 'A weekend trip together', note: 'Mom just picks the date.', reserved: false, reservedBy: null },
    { id: 'g-6', title: 'Fresh flowers every month', note: 'A subscription that lasts all year.', reserved: false, reservedBy: null }
  ]
};

function loadDb() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (!Array.isArray(parsed.messages) || !Array.isArray(parsed.gifts)) throw new Error('bad shape');
    return parsed;
  } catch (err) {
    return JSON.parse(JSON.stringify(SEED));
  }
}

function saveDb(db) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_FILE);
  } catch (err) {
    // Read-only or missing disk: keep serving from memory instead of crashing.
  }
}

const db = loadDb();

app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/healthz', (req, res) => {
  res.status(200).json({ ok: true, uptime: Math.round(process.uptime()) });
});

app.get('/api/messages', (req, res) => {
  res.json({ messages: db.messages.slice(-200).reverse() });
});

app.post('/api/messages', (req, res) => {
  const body = req.body || {};
  const name = String(body.name || '').trim().slice(0, 40) || 'Anonymous';
  const message = String(body.message || '').trim().slice(0, 500);
  if (!message) {
    return res.status(400).json({ error: 'Please write a short wish first.' });
  }
  const entry = {
    id: 'm-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name,
    message,
    createdAt: new Date().toISOString()
  };
  db.messages.push(entry);
  if (db.messages.length > 500) db.messages = db.messages.slice(-500);
  saveDb(db);
  res.status(201).json({ message: entry });
});

app.get('/api/gifts', (req, res) => {
  res.json({ gifts: db.gifts });
});

app.post('/api/gifts/:id/reserve', (req, res) => {
  const gift = db.gifts.find((g) => g.id === req.params.id);
  if (!gift) return res.status(404).json({ error: 'Gift not found.' });
  const by = String((req.body || {}).name || '').trim().slice(0, 40) || 'Someone';
  gift.reserved = !gift.reserved; // simple toggle so mistakes can be undone
  gift.reservedBy = gift.reserved ? by : null;
  saveDb(db);
  res.json({ gift });
});

// Unknown API routes -> JSON 404 (instead of the HTML page)
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Body-parse errors -> 400, anything else -> 500
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body.' });
  }
  console.error(err);
  res.status(500).json({ error: 'Something went wrong.' });
});

app.listen(PORT, HOST, () => {
  console.log('Mom-Present is running on http://' + HOST + ':' + PORT);
});

// Render sends SIGTERM on shutdown - exit promptly so deploys stay snappy.
process.on('SIGTERM', () => process.exit(0));

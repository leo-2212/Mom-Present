# Daybloom — full-stack on Render

The visual life planner, now a real full-stack application:

```
Browser (public/index.html — the Daybloom app + cloud-sync adapter)
        │  same-origin fetch, Bearer JWT
        ▼
Node/Express API (server.js — auth, data sync, AI proxy, static hosting)
        │  DATABASE_URL (injected by Render)
        ▼
Render PostgreSQL (users, user_data jsonb, ai_logs)
```

- **Everything is free**: every theme, the AI co-planner, mood insights, routines, focus timer — all features are included for every account. There is no premium tier and no upgrade prompts.
- **Accounts**: email + password, bcrypt-hashed, JWT sessions (30 days). Created on the API — no more device-only accounts when you pick ☁️ Cloud sync.
- **Data sync**: the app pushes its whole planner document (activities, tasks, lists, routines, mood entries, reflections, focus sessions, preferences) on every change (debounced), and pulls it on sign-in. One row per user — only your rows, enforced by user-scoped queries.
- **AI**: `POST /api/ai/co-planner` proxies a model provider **server-side** (key never reaches the browser), validates the structured JSON output, rate-limits per user. If no key is configured the frontend transparently uses its built-in offline planner.

## Sign in & sign out (all account kinds)

- **Cloud sync account** (recommended on the hosted deploy): email + password, stored in PostgreSQL with a bcrypt hash; the JWT keeps you signed in for 30 days.
- **This-device account**: created in the browser when ☁️ Cloud sync is off; data lives in localStorage.
- **Guest mode**: full app, nothing leaves the device.
- **Sign out** (Settings → bottom button) works for all three kinds: it clears the session and JWT and always returns you to the sign-in screen. Your saved data stays and reappears when you sign back in.

## Where the frontend lives

The single-file frontend (`public/index.html`, ~300 KB of HTML/CSS/JS inlined) is hosted
as a compressed build artifact on a companion Render static site, **daybloom-static**
(<https://daybloom-static.onrender.com/>). At build time this repo's web service fetches
it, verifies it (size + marker checks), and serves it from `public/`. The editable
sources (shell, CSS, view modules) live in the app workspace.

## Run locally

```bash
npm install
mkdir -p public && curl -fsSL https://daybloom-static.onrender.com/ -o public/index.html
npm start          # http://localhost:3000 — uses a JSON file store (./var) without DATABASE_URL
```

Optional local Postgres: set `DATABASE_URL=postgres://…` and the server applies `schema.sql` on boot.

## Environment variables

| Key | Source | Purpose |
|---|---|---|
| `DATABASE_URL` | Render-injected (`fromDatabase`) | Postgres connection string |
| `JWT_SECRET` | `generateValue: true` | Session token signing |
| `AI_API_KEY` | `sync: false` prompt (optional) | Enables the server-side AI proxy |
| `AI_API_URL`, `AI_MODEL` | optional literals | Any OpenAI-compatible endpoint/model |
| `NODE_ENV` | `production` in Blueprint | Fail-fast on missing secrets |

## Free-tier notes (honest limits)

- Free web services **spin down after ~15 minutes idle**; first request takes ~30–60 s to wake.
- Free PostgreSQL **expires after 30 days** — upgrade the database plan for anything real, or point `DATABASE_URL` at any managed Postgres.
- HTTP-only JWT in `localStorage` is fine for a personal planner; for production hardening consider httpOnly cookies + CSRF and OAuth providers (the auth screen already explains the Google/Apple path).

## API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/health` | – | Readiness (cached DB ping) |
| GET | `/api/config` | – | Backend/AI capability flags |
| POST | `/api/auth/register` | – | Create account → JWT |
| POST | `/api/auth/login` | – | Sign in → JWT |
| GET | `/api/me` | JWT | Current user |
| POST | `/api/profile` | JWT | Update name/avatar |
| GET/PUT | `/api/data` | JWT | Pull / push the synced planner document |
| POST | `/api/ai/co-planner` | JWT | Server-side AI (plan/breakdown/organize/reflect) |

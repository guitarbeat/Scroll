# Scroll (Scriptorium)

A collaborative, medieval-themed writing and sketching canvas built on
[tldraw](https://tldraw.dev). Everyone with the shared passcode draws on the
same scroll: changes stream live over [Ably](https://ably.com) and persist in
Redis.

## How it fits together

| Piece | Where | What it does |
| --- | --- | --- |
| Frontend | `src/` | React + tldraw canvas, passcode screen, Ably client |
| `/api/session` | `api/session.ts` | Checks the shared passcode and sets a signed, HttpOnly session cookie |
| `/api/ably-token` | `api/ably-token.ts` | Mints short-lived Ably tokens for signed-in sessions (server-assigned clientId) |
| `/api/sync-state` | `api/sync-state.ts` | Loads and saves canvas records in Redis (validated, rate-limited) |
| Shared server code | `lib/` | Auth, rate limiting, validation, Redis storage |
| Local server | `server.ts` | Express server that mounts the same handlers plus Vite in development |

On Vercel, files in `api/` deploy as serverless functions and the Vite build
serves the frontend.

## Environment variables

| Variable | Required | Notes |
| --- | --- | --- |
| `SCROLL_PASSCODE` | Yes | The shared passcode. A passphrase is much stronger than a 4-digit PIN. |
| `SCROLL_SESSION_SECRET` | Yes | 32+ random characters for signing session cookies (`openssl rand -base64 48`). Changing it signs everyone out. |
| `ABLY_API_KEY` | Yes | Ably key with publish/subscribe/presence/history. Server-side only. |
| `REDIS_URL` or `KV_URL` | Yes in production | Durable storage. Without it, data lives in memory on one instance. |
| `VITE_TLDRAW_LICENSE_KEY` | Yes in production | tldraw license key, read at build time. There is no fallback key in the code. |

If `SCROLL_PASSCODE` or `SCROLL_SESSION_SECRET` is missing, the API refuses all
canvas requests (fails closed) and the app shows a "not configured" message.

## Run locally

Prerequisites: Node.js 20+ and npm.

```bash
npm ci
cp .env.example .env   # fill in the values
npm run dev            # http://localhost:3000
```

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Express + Vite dev server |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Unit tests (Vitest) |
| `npm run build` | Production frontend build plus bundled `dist/server.cjs` |
| `npm start` | Run the bundled server |

CI (`.github/workflows/ci.yml`) runs type-check, tests, and build on every push and pull request.

## Security notes

- Every API route except `GET /api/session` requires the session cookie
  (`HttpOnly`, `SameSite=Lax`, `Secure` outside localhost). Write requests must be JSON.
- Passcode attempts are limited to 10 per IP per 15 minutes (shared through Redis when available).
  Other routes have per-instance limits.
- Sync payloads are validated: record ids, types, at most 500 records and 1,000 deletions per request,
  400 KB per record, and 1 MB per request.
- Deleted records are kept in `canvas:trash:<id>` for 14 days. Deletion tombstones expire after 30 days and are capped at 5,000.
- Images are downscaled and re-encoded in the browser to under about 48 KB before they're shared.

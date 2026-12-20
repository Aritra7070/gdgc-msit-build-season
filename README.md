# GDGC MSIT — Build Season

A complete chapter site for **Google Developer Groups on Campus, Meghnad Saha Institute of Technology, Kolkata**: a full landing page, database-backed member registration and login, a member card portal, and a restricted organizer console with the full roster and CSV export.

**Live:** https://gdgc-msit-build-season.vercel.app

Built with vanilla HTML/CSS/JS and a lightweight Node.js backend, deployed on **Vercel** with **Firebase Cloud Firestore** for persistent storage. Local development also supports SQLite via Node's built-in `node:sqlite`.

---

## Run it

**Requirements:** Node.js **22.5 or newer** (for `node:sqlite` in local mode). Tested on Node 24.

```bash
npm install
npm start
```

Open **http://localhost:3000**.

- If Firebase credentials are set in the environment, the app connects to **Cloud Firestore**.
- Otherwise, it automatically uses a local SQLite database at `data/gdgc.db` (created on first boot with no migrations required).

### Organizer console

- URL: **`/admin`** (or `/admin.html`)
- Organizer accounts are seeded automatically on first boot from your environment variables (`ADMIN_EMAIL` or comma-separated `ADMIN_EMAILS`, plus `ADMIN_PASSWORD`).
- Never commit real credentials or service account JSON files to git.

> The organizer accounts are seeded only if they do not already exist — changing `ADMIN_PASSWORD` after first boot will **not** overwrite an existing password.

### Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port (local/Docker only) |
| `HOST` | `127.0.0.1` | Bind address. Use `0.0.0.0` on a LAN, in Docker and on PaaS hosts |
| `ADMIN_EMAILS` | — | Comma-separated organizer email(s) to seed on first boot (also supports `ADMIN_EMAIL`) |
| `ADMIN_PASSWORD` | required in prod | Organizer password used at first seed. Refused if unset when `NODE_ENV=production` or `VERCEL=1` |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | — | Single-line Firebase Admin service account JSON (required for Firestore / Vercel) |
| `FIREBASE_PROJECT_ID` | — | Alternative to `FIREBASE_SERVICE_ACCOUNT_JSON` (with email + private key below) |
| `FIREBASE_CLIENT_EMAIL` | — | Firebase Admin service account client email |
| `FIREBASE_PRIVATE_KEY` | — | Firebase Admin private key (keep `\n` newlines) |
| `DB_PATH` | `data/gdgc.db` | Local SQLite file location when Firebase env vars are not set |
| `DB_DRIVER` | auto | Optionally force `firestore` or `sqlite` |
| `TRUST_PROXY` | off (auto on Vercel) | Set `1` behind a reverse proxy so rate limits use `X-Forwarded-For` and origin checks accept `X-Forwarded-Host` |
| `COOKIE_SECURE` | auto | Set `1` to force the `Secure` cookie flag (also auto-enabled on `X-Forwarded-Proto: https`) |
| `NODE_ENV` | — | `production` enables strict production checks |

A ready-made `.env.example` is included. Node 22.5+ can load it directly with `node --env-file=.env server.js`.

### Deploy it (Vercel + Firebase Firestore)

This repo is configured to deploy on **Vercel** with **Firebase Cloud Firestore** as the persistent database (while still supporting local SQLite when running `npm start` without Firebase env vars).

1. **Create a Firebase project (Spark plan):**
   - Enable **Cloud Firestore** in production mode.
   - Deploy `firestore.rules` (locks down all direct client reads/writes — database access goes strictly through the server-side Firebase Admin SDK).
   - Generate a service account private key under **Project Settings → Service accounts**. *(Do not commit this file.)*
2. **Import the repo into Vercel (Hobby plan):**
   - Vercel automatically detects `server.js` as the root Node entrypoint and applies the rewrites and security headers from `vercel.json`.
   - Use Node.js **22.x** or **24.x**.
3. **Add Environment Variables in Vercel:**
   - `ADMIN_EMAILS` (or `ADMIN_EMAIL`) — organizer email(s)
   - `ADMIN_PASSWORD` — strong unique password (**required** in production)
   - `FIREBASE_SERVICE_ACCOUNT_JSON` — **or** `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY`
   - `COOKIE_SECURE=1` (recommended)
4. **Deploy** and verify `GET /api/health` returns `{ "ok": true, ... }`, then sign in at `/admin`.

#### Alternative: Docker / VM with persistent disk (SQLite)

If you prefer self-hosting with SQLite instead of Firebase, run the included `Dockerfile`:

```bash
docker build -t gdgc-msit .
docker run -p 3000:3000 -v gdgc-data:/data \
  -e ADMIN_EMAIL=lead@example.com -e ADMIN_PASSWORD=your-long-unique-password1 \
  gdgc-msit
```

The image binds to `0.0.0.0:3000`, stores SQLite at `/data/gdgc.db` and trusts the platform proxy.

---

## What's included

### Landing page (`/`)

- Editorial “Build Season” identity: warm paper and ink, cobalt, Google-colour micro-accents, oversized display type, ticket stubs and a yearbook roster.
- Hero, community overview, six tracks, event archive and 2026 season record, achievements, team highlights, FAQ, and social/contact links.
- Real chapter photography, event posters and member portraits, all served locally.
- Light (warm paper) and dark (ink) editions, with an explicit **Light / Dark** switch in the header of every page — landing, member portal, organizer console and 404. Light is the default edition; the choice is saved in `localStorage` and restored before first paint. On narrow screens the switch collapses to sun/moon icons, and `color-scheme` keeps native controls in step.
- Adaptive header: in the light theme the paper header inverts to ink while it floats over the dark sections (field note, join band, footer) and returns to paper over light sections. The dark theme skips the swap, and the change is applied live when the theme is toggled.
- Scroll-linked storytelling: a fixed reading-progress bar, a parallax hero, a pinned horizontal tracks rail with per-card stages, live counter/progress bar and a closing orange “Pick one. Start building.” call-to-action tile, plus a pinned scroll-lit field note with a line meter. Below 981 px and with `prefers-reduced-motion`, all of it falls back to a static grid / plain readable section.
- Scroll reveals, animated counters, marquee with pause control, FAQ accordion, mobile menu, and a member-aware header.
- Compact two-column registration drawer with inline validation, password strength, honeypot, success card, and direct entry to the member portal; single column on phones with its own scroll.
- Login drawer with inline validation and clear error states.
- Custom 404 page.

### Members

- Register with name, email, password, branch, year, track, optional GitHub/portfolio and optional motivation.
- Passwords are hashed with scrypt; sessions use random tokens stored only as SHA-256 hashes.
- Each member receives an ID such as `GDGC-26-4KR7`.
- `/portal.html` shows a member card, registration details, chapter links and logout. Organizers are redirected to the console.
- Sessions last seven days; the cookie is `HttpOnly`, `SameSite=Lax`, and gains `Secure` behind HTTPS.

### Organizer console (`/admin`)

- Separate organizer login; member sessions cannot access admin APIs or dashboard data.
- Roster statistics, track/year distribution, search, track/year filters, pagination, member detail dialog, copy-field actions, and CSV export.
- Responsive from 320 px to desktop, with light/dark support.

---

## API

All responses are JSON (success: `{ "ok": true, ... }`; errors: `{ "ok": false, "error": { "code", "message", "fields?" } }`).

| Method | Route | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | public | Health check |
| `POST` | `/api/auth/register` | public | Create a member and start a session |
| `POST` | `/api/auth/login` | public | Member login |
| `POST` | `/api/auth/logout` | session | End the current session |
| `GET` | `/api/auth/me` | session | Current member/admin session |
| `POST` | `/api/admin/login` | public | Organizer login |
| `GET` | `/api/admin/me` | admin | Current organizer |
| `GET` | `/api/admin/overview` | admin | Counts and distributions |
| `GET` | `/api/admin/members` | admin | Paginated roster; `q`, `track`, `year`, `page`, `limit` |
| `GET` | `/api/admin/export.csv` | admin | Full roster as CSV (UTF-8 BOM, formula-injection guard) |

Validation is enforced on both client and server:

- Branches: CSE, IT, ECE, EE, ME, CE, BCA, MCA, BBA, MBA, Other
- Years: 1st–4th Year
- Tracks: Web Development, AI & Machine Learning, Android Development, Cloud & DevOps, UI/UX Design, Open Source
- Password: at least 8 characters, with a letter and a number
- Email: unique, normalised to lowercase
- Motivation: up to 400 characters; GitHub must be an `http(s)` URL

---

## Security notes

- Scrypt password hashes with per-user salts; timing-safe comparison.
- Session tokens are random 32-byte values; only their SHA-256 hashes are stored server-side.
- Strict Content-Security-Policy (`default-src 'self'`), no inline scripts or styles, `nosniff`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, restrictive Permissions Policy.
- Same-origin checks and JSON content-type enforcement on mutations.
- Rate limits: registration 12 / 15 min per IP; member login 8 / 15 min per IP+email; organizer login 6 / 15 min per IP+email. Persisted in Firestore in production (in-memory in local SQLite mode).
- Firestore security rules (`firestore.rules`) deny all direct client reads/writes — database access runs exclusively through the server-side Admin SDK.
- Honeypot field on registration; generic error messages do not reveal whether an email exists.
- Admin routes require an admin session server-side, not just a hidden UI.
- CSV cells beginning with formula characters are prefixed to prevent spreadsheet injection.

This is a college project, not a hardened enterprise system. Keep secrets in environment variables (never in git), run behind HTTPS, and review access logs periodically.

---

## Project structure

```
server.js              HTTP server entrypoint (used by local dev, Docker and Vercel)
vercel.json            Vercel rewrites and security headers
firebase.json          Firebase CLI config for Firestore rules
firestore.rules        Locked-down Firestore rules (Admin SDK server-only access)
Dockerfile             Production image (Node 24, /data volume, SQLite mode)
.env.example           Documented environment variables
api/index.js           Standalone serverless API wrapper
lib/app.js             Shared API router, validation, auth, rate limits and headers
lib/store.js           Store selector (Cloud Firestore vs local SQLite)
lib/store-firestore.js Firestore data store and persistent rate limiter
lib/firebase.js        Lazy Firebase Admin SDK singleton
lib/db.js              Local SQLite schema, queries and organizer seeding
lib/security.js        scrypt hashing, session tokens, member IDs, CSV escaping
public/
  index.html           Landing page
  portal.html          Member card portal
  admin.html           Organizer console
  404.html             Custom error page
  assets/css/          base, landing, portal, admin, error styles
  assets/js/           landing auth/UI, portal, admin, theme init, 404
  assets/fonts/        Self-hosted Archivo, Instrument Sans/Serif, JetBrains Mono
  assets/img/          Chapter lockups, portraits, event posters, OG card
  assets/icons/        Track icons
data/                  Local SQLite database (created on first run, git-ignored)
```

---

## Credits

- Chapter identity, event names, dates and public links follow GDGC MSIT's public chapter page and social profiles:
  - https://gdg.community.dev/gdg-on-campus-meghnad-saha-institute-of-technology-kolkata-india/
  - https://www.instagram.com/gdgc_msit/
  - https://www.linkedin.com/company/google-developer-group-on-campus-msit/
  - https://x.com/gdgc_msit
- Portraits, event posters and team details are from the chapter's public social posts, used here for a non-commercial student project. Replace them with your own media before reusing the site publicly.
- Google Developer Groups lockups are Google trademarks, used to represent the chapter.
- Typefaces: Archivo, Instrument Sans, Instrument Serif and JetBrains Mono, self-hosted via Fontsource.
- The 2026 season quote in the record section is editorial copy for this project, not a quotation from a named person.

## Limitations

- Email verification, password reset and profile editing are intentionally out of scope.
- One SQLite file and one Node process; suitable for a chapter-sized roster, not horizontal scaling.
- Rate limits are per process and reset on restart.
- Images are optimised for the page but not served through an image CDN.

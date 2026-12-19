# GDGC MSIT — Build Season

A complete chapter site for **Google Developer Groups on Campus, Meghnad Saha Institute of Technology, Kolkata**: a full landing page, database-backed member registration and login, a member card portal, and a restricted organizer console with the full roster and CSV export.

No frameworks, no build step, no npm dependencies. The server is plain Node.js, the front end is vanilla HTML/CSS/JS, and data lives in SQLite through Node's built-in `node:sqlite`.

---

## Run it

**Requirements:** Node.js **22.5 or newer** (for `node:sqlite`). Tested on Node 24.

```bash
node server.js
```

or:

```bash
npm start
```

Open **http://localhost:3000**.

On first boot the server creates `data/gdgc.db`, the schema, and one organizer account. No seed data or migrations are required.

### Organizer console

- URL: **http://localhost:3000/admin** (or `/admin.html`)
- Default email: `admin@gdgcmsit.in`
- Default password: `GdgcAdmin!2026`

> Change these before running for the first time. The admin is seeded only when the account does not exist yet — editing `ADMIN_PASSWORD` after the first boot will **not** change an existing password. For a clean reset, stop the server, delete `data/gdgc.db`, set the env vars, and start again.

### Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address. Use `0.0.0.0` on a LAN, in Docker and on PaaS hosts |
| `DB_PATH` | `data/gdgc.db` | SQLite file location. Point this at a persistent disk in production |
| `ADMIN_EMAIL` | `admin@gdgcmsit.in` | Organizer email used at first seed |
| `ADMIN_PASSWORD` | `GdgcAdmin!2026` | Organizer password used at first seed |
| `TRUST_PROXY` | off | Set `1` behind a reverse proxy: rate limits use `X-Forwarded-For` and origin checks accept `X-Forwarded-Host` |
| `COOKIE_SECURE` | auto | Set `1` to force the `Secure` cookie flag. It is also set automatically when the request carries `X-Forwarded-Proto: https` |
| `NODE_ENV` | — | `production` silences per-request logs |

PowerShell example:

```powershell
$env:PORT = "8080"
$env:ADMIN_EMAIL = "lead@example.com"
$env:ADMIN_PASSWORD = "a-long-unique-password1"
$env:HOST = "0.0.0.0"
node server.js
```

A ready-made `.env.example` is included. Node 22.5+ can load it directly with `node --env-file=.env server.js`.

### Deploy it (Vercel + Firebase Firestore — Free)

This repo is pre-configured to deploy for free on **Vercel** with **Firebase Firestore** as the persistent database (`vercel.json` + `api/index.js` + `lib/store-firestore.js`), while still supporting local SQLite when running `npm start` without Firebase env vars.

1. **Create a Firebase project (free Spark plan):**
   - In the Firebase Console, create a project and enable **Cloud Firestore** (production mode).
   - Paste the rules from `firestore.rules` into **Firestore → Rules** and publish them (locks down direct client access — all DB calls go through the server).
   - Go to **Project Settings → Service accounts → Generate new private key** and download the JSON file. *(Do not commit this file.)*
2. **Import the repo into Vercel (free Hobby plan):**
   - Vercel automatically uses `vercel.json` (static files from `public/`, `/api/*` routed to `api/index.js`).
   - Make sure Node.js version is **22.x** or **24.x** in **Settings → General → Node.js Version**.
3. **Add Environment Variables in Vercel (Settings → Environment Variables):**
   - `ADMIN_EMAIL` — your organizer login email
   - `ADMIN_PASSWORD` — a strong unique password (**required** in production; the app refuses to use the default password when `NODE_ENV=production` or `VERCEL=1`)
   - Either:
     - `FIREBASE_SERVICE_ACCOUNT_JSON` — the contents of the downloaded service account JSON file, **or**
     - `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` (keep `\n` newlines)
   - `COOKIE_SECURE=1` (optional — also auto-detected via `X-Forwarded-Proto: https`)
4. **Deploy** and verify `GET /api/health` returns `{ "ok": true, ... }`, then visit `/admin` to sign in.

The organizer account is seeded only if it does not exist yet. Changing `ADMIN_PASSWORD` after the first boot does not rewrite an existing account.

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
- Light/dark theme toggle with `localStorage` persistence and a `theme-color` update.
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
- In-memory rate limits: registration 12 / 15 min per IP; member login 8 / 15 min per IP+email; organizer login 6 / 15 min per IP+email. They reset when the process restarts.
- Honeypot field on registration; generic error messages do not reveal whether an email exists.
- Admin routes require an admin session server-side, not just a hidden UI.
- CSV cells beginning with formula characters are prefixed to prevent spreadsheet injection.

This is a college project, not a hardened production system. Before public deployment: use a unique admin password, run behind HTTPS, back up the SQLite file, add email verification/password reset if needed, and put a reverse proxy with request logging in front of the app.

---

## Project structure

```
server.js              HTTP server, routing, validation, security headers
Dockerfile             Production image (Node 24, /data volume, zero deps)
.env.example           Documented environment variables
lib/db.js              SQLite schema, queries, organizer seeding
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
data/                  SQLite database (created on first run, git-ignored)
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

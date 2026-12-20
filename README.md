# GDGC MSIT — Build Season

A complete chapter site for **Google Developer Groups on Campus, Meghnad Saha Institute of Technology, Kolkata**: a full landing page, database-backed member registration and login, a member card portal, and a restricted organizer console with the full roster, CSV export, and an **events desk** that pulls Google Form registrations from a linked Google Sheet or an imported CSV.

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
| `GOOGLE_SERVICE_ACCOUNT_JSON` | — | Optional service account JSON for Google Sheets sync. Leave unset to reuse the Firebase service account; set it when running SQLite locally but still wanting Sheet sync |
| `GOOGLE_CLIENT_EMAIL` | — | Alternative to `GOOGLE_SERVICE_ACCOUNT_JSON` (with `GOOGLE_PRIVATE_KEY`) |
| `GOOGLE_PRIVATE_KEY` | — | Service account private key for Google Sheets sync (keep `\n` newlines) |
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

## Event registrations from Google Forms

The **Events** tab in the organizer console (`/admin#events`) lets an organizer create events, open an event desk, and pull in everyone who registered through its Google Form. Registration itself stays on Google Forms; the console only reads the responses. There are two ways to bring them in, and both can be used on the same event:

### 1. Sync from a Google Sheet (live)

1. In Google Forms, open **Responses → Link to Sheets** to create the response spreadsheet.
2. Share that spreadsheet with the service account email as **Viewer** (the email is shown in the event's Sheet panel, e.g. `firebase-adminsdk-…@…iam.gserviceaccount.com`).
3. In Google Cloud Console (the project behind the Firebase/Firestore setup), enable **Google Sheets API** under *APIs & Services → Library*.
4. Paste the spreadsheet link into the event (either in the event editor or the Sheet panel) and press **Sync now**.

- On Vercel, the existing `FIREBASE_SERVICE_ACCOUNT_JSON` (or the three split `FIREBASE_*` variables) is reused — no new secret is needed once the Sheets API is enabled and the sheet is shared.
- Locally with SQLite, set `GOOGLE_SERVICE_ACCOUNT_JSON` to the service account JSON so the store stays on SQLite while Sheet sync gets credentials. (Alternatively set `FIREBASE_SERVICE_ACCOUNT_JSON` together with `DB_DRIVER=sqlite`.)
- The read-only `spreadsheets.readonly` scope is requested. A `#gid=…` in the Sheet link selects that tab; otherwise the first tab is read.
- Re-syncing is safe: existing responses are skipped and only new rows are added.

### 2. Import a CSV from Google Forms (no setup)

In Google Sheets: **File → Download → Comma-separated values (.csv)**, then upload that file in the event's CSV panel. This works everywhere — Vercel, local SQLite, or a server with no Google Cloud credentials — and is the fallback if the Sheet cannot be shared.

### What gets captured

- The first row is treated as the form's question headers; every column is kept as an answer and shown in each registrant's profile dialog.
- Name, email and timestamp are inferred from headers such as `Full Name`, `Email Address` and `Timestamp`; all other questions (branch, year, track, phone, T-shirt size, “why do you want to join”, etc.) are stored verbatim.
- Duplicate suppression uses timestamp + email when both exist, otherwise a hash of the row's answers. Re-importing the same CSV or re-syncing the Sheet skips rows that already exist.
- Each event desk supports search across names, emails and answers, pagination, a profile dialog for every answer, and **Export CSV** with a formula-injection guard.
- Limits: up to 5,000 response rows per import/sync, CSV uploads up to 1.5 MB.

The Events desk is organizer-only; organizer-created events are not yet rendered on the public landing page.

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
- **Roster tab:** statistics, track/year distribution, search, track/year filters, pagination, member detail dialog, copy-field actions, and CSV export.
- **Events tab:** create, edit and delete events (title, date, time, venue, status, description, Google Form link, Google Sheet link); an event desk with Sheet sync, CSV import, search, pagination, registration profile dialog with every Google Form answer, and per-event CSV export.
- Responsive from 320 px to desktop, with light/dark support. `/admin#events` deep-links straight to the Events tab.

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
| `GET` | `/api/admin/events` | admin | Events list with registration counts + Sheet-sync config info |
| `POST` | `/api/admin/events` | admin | Create an event |
| `GET` | `/api/admin/events/:id` | admin | Event detail |
| `PATCH` | `/api/admin/events/:id` | admin | Update an event (also clear fields with `""`) |
| `DELETE` | `/api/admin/events/:id` | admin | Delete an event and its imported registrations |
| `GET` | `/api/admin/events/:id/registrations` | admin | Paginated/searchable registrations; `q`, `page`, `limit` |
| `GET` | `/api/admin/events/:id/export.csv` | admin | Event registrations as CSV (all answers, BOM, formula guard) |
| `POST` | `/api/admin/events/:id/sync-sheet` | admin | Pull responses from the event's linked Google Sheet |
| `POST` | `/api/admin/events/:id/import-csv` | admin | Import responses from a Google Forms CSV (`{ "csv": "…" }`) |

Validation is enforced on both client and server:

- Branches: CSE, IT, ECE, EE, ME, CE, BCA, MCA, BBA, MBA, Other
- Years: 1st–4th Year
- Tracks: Web Development, AI & Machine Learning, Android Development, Cloud & DevOps, UI/UX Design, Open Source
- Password: at least 8 characters, with a letter and a number
- Email: unique, normalised to lowercase
- Motivation: up to 400 characters; GitHub must be an `http(s)` URL
- Events: title 2–100 characters; optional date `YYYY-MM-DD`, time `HH:MM`, venue ≤ 120 characters, description ≤ 1,000 characters, status `open | closed | draft`; Google Form link must be `http(s)`; Sheet link must be a Google Sheets URL (or spreadsheet id)

---

## Security notes

- Scrypt password hashes with per-user salts; timing-safe comparison.
- Session tokens are random 32-byte values; only their SHA-256 hashes are stored server-side.
- Strict Content-Security-Policy (`default-src 'self'`), no inline scripts or styles, `nosniff`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, restrictive Permissions Policy.
- Same-origin checks and JSON content-type enforcement on mutations.
- Rate limits: registration 12 / 15 min per IP; member login 8 / 15 min per IP+email; organizer login 6 / 15 min per IP+email. Persisted in Firestore in production (in-memory in local SQLite mode).
- Firestore security rules (`firestore.rules`) deny all direct client reads/writes — database access runs exclusively through the server-side Admin SDK.
- Honeypot field on registration; generic error messages do not reveal whether an email exists.
- Admin routes require an admin session server-side, not just a hidden UI. This includes every Events and registration API route.
- Event CSV / Sheet import data is untrusted: imported answers are stored as plain text, rendered with `textContent` (never HTML), length-capped, and every event CSV export cell is passed through the spreadsheet formula-injection guard.
- Google Sheets access is read-only (`spreadsheets.readonly`), uses a server-side service-account JWT signed with `node:crypto` (never exposed to the browser), and only reads sheets that were explicitly shared with that service account. Sheet links are validated before saving; sync/import/delete mutations enforce same-origin checks.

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
lib/db.js              Local SQLite schema, queries, events and organizer seeding
lib/csv.js             Dependency-free CSV reader for Google Forms exports
lib/registrants.js     Normalises Sheet/CSV rows: name, email, timestamp, answers, dedupe key
lib/google-sheets.js   Service-account JWT + read-only Google Sheets API client
lib/security.js        scrypt hashing, session tokens, member/event IDs, CSV escaping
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
- Event registrations are collected on Google Forms. The Events desk lives in the organizer console; organizer-created events are not yet rendered on the public landing page.
- A single import or Sheet sync handles up to 5,000 response rows (CSV uploads must be under 1.5 MB). Duplicate suppression uses timestamp + email, or a content hash when no timestamp is present; editing a response in place may therefore appear as a new registration if its timestamp changes.
- Imported registrations can be searched, inspected and exported; editing or deleting individual imported rows is not exposed yet.
- Local SQLite mode is single-process and resets in-memory rate limits on restart; production uses Firestore for persistent rate limits and does not run on ephemeral serverless storage without Firestore.
- Images are optimised for the page but not served through an image CDN.

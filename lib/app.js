import {
  hashPassword,
  verifyPassword,
  newSessionToken,
  hashToken,
  csvCell,
} from "./security.js";
import { getStore } from "./store.js";
import { parseCsv } from "./csv.js";
import { buildRegistrants } from "./registrants.js";
import {
  fetchGoogleSheetValues,
  parseSpreadsheetLink,
  sheetsConfigInfo,
  SheetError,
} from "./google-sheets.js";

const COOKIE_NAME = "gdgc_session";
const SESSION_MAX_AGE = 7 * 24 * 60 * 60; // seconds

const BRANCHES = ["CSE", "IT", "ECE", "EE", "ME", "CE", "BCA", "MCA", "BBA", "MBA", "Other"];
const YEARS = ["1st Year", "2nd Year", "3rd Year", "4th Year"];
const TRACKS = [
  "Web Development",
  "AI & Machine Learning",
  "Android Development",
  "Cloud & DevOps",
  "UI/UX Design",
  "Open Source",
];

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

export class HttpError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const SECURITY_HEADERS = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "img-src 'self' data:",
    "style-src 'self'",
    "script-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; "),
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Opener-Policy": "same-origin",
};

export function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...SECURITY_HEADERS,
    ...extraHeaders,
  });
  res.end(body);
}

export function fail(res, error) {
  const fields = error.fields || undefined;
  sendJson(res, error.status, {
    ok: false,
    error: { code: error.code, message: error.message, ...(fields ? { fields } : {}) },
  });
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

function isSecureRequest(req) {
  if (String(process.env.COOKIE_SECURE || "").toLowerCase() === "true" || process.env.COOKIE_SECURE === "1") {
    return true;
  }
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  return proto === "https";
}

function sessionCookie(req, token, maxAge = SESSION_MAX_AGE) {
  const bits = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (isSecureRequest(req)) bits.push("Secure");
  return bits.join("; ");
}

function trustProxy() {
  return (
    process.env.VERCEL === "1" ||
    process.env.TRUST_PROXY === "1" ||
    String(process.env.TRUST_PROXY || "").toLowerCase() === "true"
  );
}

function clientIp(req) {
  if (trustProxy()) {
    const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    if (forwarded) return forwarded.replace(/^::ffff:/, "").slice(0, 64);
  }
  return (req.socket?.remoteAddress || "unknown").replace(/^::ffff:/, "");
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const host = new URL(origin).host;
    if (host === req.headers.host) return true;
    if (trustProxy()) {
      const forwardedHost = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim();
      if (forwardedHost && host === forwardedHost) return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function readJson(req, limit = 32 * 1024) {
  const type = req.headers["content-type"] || "";
  if (!type.toLowerCase().startsWith("application/json")) {
    throw new HttpError(415, "unsupported_media_type", "Send JSON with Content-Type: application/json.");
  }

  /* Handle platforms (e.g. Vercel Node helpers) that pre-parse req.body. */
  if (req.body !== undefined) {
    if (typeof req.body === "string") {
      if (Buffer.byteLength(req.body) > limit) {
        throw new HttpError(413, "payload_too_large", "Request body is too large.");
      }
      if (!req.body) return {};
      try {
        const data = JSON.parse(req.body);
        if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("not an object");
        return data;
      } catch {
        throw new HttpError(400, "invalid_json", "Request body must be valid JSON.");
      }
    }
    if (Buffer.isBuffer(req.body)) {
      if (req.body.length > limit) {
        throw new HttpError(413, "payload_too_large", "Request body is too large.");
      }
      if (!req.body.length) return {};
      try {
        const data = JSON.parse(req.body.toString("utf8"));
        if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("not an object");
        return data;
      } catch {
        throw new HttpError(400, "invalid_json", "Request body must be valid JSON.");
      }
    }
    if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
      return req.body;
    }
    throw new HttpError(400, "invalid_json", "Request body must be valid JSON.");
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "payload_too_large", "Request body is too large.");
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("not an object");
    }
    return data;
  } catch {
    throw new HttpError(400, "invalid_json", "Request body must be valid JSON.");
  }
}

/* ------------------------------------------------------------------ */
/* rate limiting (Firestore when available, in-memory locally)         */
/* ------------------------------------------------------------------ */

const attempts = new Map();

async function hitLimit(store, key, max, windowMs) {
  if (typeof store.hitRateLimit === "function") {
    return store.hitRateLimit(key, max, windowMs);
  }
  const now = Date.now();
  let entry = attempts.get(key);
  if (!entry || now - entry.start > windowMs) {
    entry = { start: now, count: 0 };
    attempts.set(key, entry);
  }
  entry.count += 1;
  if (attempts.size > 2000) {
    for (const [k, v] of attempts) if (now - v.start > windowMs) attempts.delete(k);
  }
  return { allowed: entry.count <= max, retryAfter: Math.ceil((entry.start + windowMs - now) / 1000) };
}

async function clearLimit(store, key) {
  if (typeof store.clearRateLimit === "function") {
    return store.clearRateLimit(key);
  }
  attempts.delete(key);
}

/* ------------------------------------------------------------------ */
/* validation                                                          */
/* ------------------------------------------------------------------ */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function validateRegistration(body) {
  const fields = {};
  const name = typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const branch = typeof body.branch === "string" ? body.branch : "";
  const year = typeof body.year === "string" ? body.year : "";
  const track = typeof body.track === "string" ? body.track : "";
  const githubRaw = typeof body.github === "string" ? body.github.trim() : "";
  const motivation = typeof body.motivation === "string" ? body.motivation.trim() : "";

  if (name.length < 2 || name.length > 60) fields.name = "Enter your full name (2–60 characters).";
  else if (!/^[\p{L}\p{M}][\p{L}\p{M} .'\-]*$/u.test(name)) fields.name = "Use letters, spaces, hyphens or apostrophes only.";

  if (!EMAIL_RE.test(email) || email.length > 254) fields.email = "Enter a valid email address.";

  if (password.length < 8 || password.length > 128) fields.password = "Use at least 8 characters.";
  else if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) fields.password = "Include at least one letter and one number.";

  if (!BRANCHES.includes(branch)) fields.branch = "Choose your branch.";
  if (!YEARS.includes(year)) fields.year = "Choose your year of study.";
  if (!TRACKS.includes(track)) fields.track = "Choose a track that interests you.";

  let github = "";
  if (githubRaw) {
    if (githubRaw.length > 200) fields.github = "That link is too long.";
    else {
      try {
        const u = new URL(githubRaw);
        if (!/^https?:$/.test(u.protocol)) throw new Error("protocol");
        github = u.href;
      } catch {
        fields.github = "Enter a full link starting with https://";
      }
    }
  }

  if (motivation.length > 400) fields.motivation = "Keep it under 400 characters.";

  return { fields, values: { name, email, password, branch, year, track, github, motivation } };
}

/* ------------------------------------------------------------------ */
/* auth                                                                */
/* ------------------------------------------------------------------ */

async function currentUser(store, req) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (!token) return null;
  return store.sessionUser(hashToken(token));
}

async function requireUser(store, req) {
  const user = await currentUser(store, req);
  if (!user) throw new HttpError(401, "unauthenticated", "Please log in to continue.");
  return user;
}

async function requireAdmin(store, req) {
  const user = await currentUser(store, req);
  if (!user || user.role !== "admin") {
    throw new HttpError(401, "admin_required", "Organizer access only.");
  }
  return user;
}

async function startSession(store, req, user) {
  const token = newSessionToken();
  await store.createSession(user.id, hashToken(token), clientIp(req), req.headers["user-agent"] || "");
  return { token, header: sessionCookie(req, token) };
}

/* ------------------------------------------------------------------ */
/* API handlers                                                        */
/* ------------------------------------------------------------------ */

async function handleRegister(store, req, res) {
  if (!sameOrigin(req)) throw new HttpError(403, "bad_origin", "Request blocked.");
  const ip = clientIp(req);
  const limit = await hitLimit(store, `register|${ip}`, 12, 15 * 60 * 1000);
  if (!limit.allowed) {
    throw new HttpError(429, "rate_limited", "Too many sign-up attempts. Please try again in a few minutes.");
  }
  const body = await readJson(req);
  if (body.website) {
    /* honeypot filled: pretend success without creating anything */
    return sendJson(res, 201, { ok: true, user: null });
  }
  const { fields, values } = validateRegistration(body);
  if (Object.keys(fields).length) {
    throw new HttpError(422, "validation_failed", "Please fix the highlighted fields.", fields);
  }
  if (await store.findByEmail(values.email)) {
    throw new HttpError(409, "email_taken", "An account with this email already exists. Try logging in.", {
      email: "This email is already registered.",
    });
  }
  const passwordHash = await hashPassword(values.password);
  let user;
  try {
    user = await store.createMember({ ...values, passwordHash });
  } catch (error) {
    if (String(error.message).includes("UNIQUE") && String(error.message).includes("email")) {
      throw new HttpError(409, "email_taken", "An account with this email already exists. Try logging in.", {
        email: "This email is already registered.",
      });
    }
    throw error;
  }
  const session = await startSession(store, req, user);
  sendJson(res, 201, { ok: true, user }, { "Set-Cookie": session.header });
}

async function handleLogin(store, req, res) {
  if (!sameOrigin(req)) throw new HttpError(403, "bad_origin", "Request blocked.");
  const body = await readJson(req);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password) {
    throw new HttpError(422, "validation_failed", "Enter your email and password.", {
      ...(email ? {} : { email: "Email is required." }),
      ...(password ? {} : { password: "Password is required." }),
    });
  }
  const key = `login|${clientIp(req)}|${email}`;
  const limit = await hitLimit(store, key, 8, 15 * 60 * 1000);
  if (!limit.allowed) {
    throw new HttpError(429, "rate_limited", `Too many attempts. Try again in ${Math.ceil(limit.retryAfter / 60)} minutes.`);
  }
  const row = await store.findByEmail(email);
  const ok = row ? await verifyPassword(password, row.password_hash) : false;
  if (!ok || row.role !== "member") {
    throw new HttpError(401, "invalid_credentials", "Email or password is incorrect.");
  }
  await clearLimit(store, key);
  const user = store.publicUser(row);
  const session = await startSession(store, req, user);
  sendJson(res, 200, { ok: true, user }, { "Set-Cookie": session.header });
}

async function handleAdminLogin(store, req, res) {
  if (!sameOrigin(req)) throw new HttpError(403, "bad_origin", "Request blocked.");
  const body = await readJson(req);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password) {
    throw new HttpError(422, "validation_failed", "Enter the organizer email and password.");
  }
  const key = `admin|${clientIp(req)}|${email}`;
  const limit = await hitLimit(store, key, 6, 15 * 60 * 1000);
  if (!limit.allowed) {
    throw new HttpError(429, "rate_limited", `Too many attempts. Try again in ${Math.ceil(limit.retryAfter / 60)} minutes.`);
  }
  const row = await store.findByEmail(email);
  const ok = row ? await verifyPassword(password, row.password_hash) : false;
  if (!ok || row.role !== "admin") {
    throw new HttpError(401, "invalid_credentials", "Those organizer credentials are not valid.");
  }
  await clearLimit(store, key);
  const user = store.publicUser(row);
  const session = await startSession(store, req, user);
  sendJson(res, 200, { ok: true, user }, { "Set-Cookie": session.header });
}

async function handleLogout(store, req, res) {
  if (!sameOrigin(req)) throw new HttpError(403, "bad_origin", "Request blocked.");
  const token = parseCookies(req)[COOKIE_NAME];
  if (token) await store.deleteSession(hashToken(token));
  sendJson(res, 200, { ok: true }, { "Set-Cookie": sessionCookie(req, "", 0) });
}

async function handleMembers(store, req, res, url) {
  await requireAdmin(store, req);
  const params = url.searchParams;
  const limit = Math.min(100, Math.max(1, Number.parseInt(params.get("limit") || "25", 10) || 25));
  const page = Math.max(1, Number.parseInt(params.get("page") || "1", 10) || 1);
  const filters = {
    q: (params.get("q") || "").trim().slice(0, 80),
    track: TRACKS.includes(params.get("track") || "") ? params.get("track") : "",
    year: YEARS.includes(params.get("year") || "") ? params.get("year") : "",
    limit,
    offset: (page - 1) * limit,
  };
  const { rows, total } = await store.listMembers(filters);
  sendJson(res, 200, {
    ok: true,
    members: rows,
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    limit,
  });
}

async function handleExport(store, req, res) {
  await requireAdmin(store, req);
  const rows = await store.allMembersForExport();
  const header = ["Member ID", "Name", "Email", "Branch", "Year", "Track", "GitHub / Portfolio", "Why they joined", "Joined at"];
  const lines = [header.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [r.member_id, r.name, r.email, r.branch, r.year, r.track, r.github || "", r.motivation || "", r.created_at]
        .map(csvCell)
        .join(","),
    );
  }
  const body = "\uFEFF" + lines.join("\r\n") + "\r\n";
  const stamp = new Date().toISOString().slice(0, 10);
  res.writeHead(200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="gdgc-msit-members-${stamp}.csv"`,
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...SECURITY_HEADERS,
  });
  res.end(body);
}

/* ------------------------------------------------------------------ */
/* events: validation + registration imports                           */
/* ------------------------------------------------------------------ */

const EVENT_STATUSES = ["open", "closed", "draft"];

function validateEventInput(body, existing) {
  const fields = {};
  const base = existing || {};
  const pick = (key, fallback) => (body && Object.prototype.hasOwnProperty.call(body, key) ? body[key] : fallback);

  const titleRaw = pick("title", base.title ?? "");
  const title = typeof titleRaw === "string" ? titleRaw.trim().replace(/\s+/g, " ") : "";
  if (title.length < 2 || title.length > 100) fields.title = "Give the event a title (2–100 characters).";

  const dateRaw = pick("date", base.date ?? "");
  const date = typeof dateRaw === "string" ? dateRaw.trim() : "";
  if (date) {
    const okFormat = /^\d{4}-\d{2}-\d{2}$/.test(date);
    const d = okFormat ? new Date(`${date}T00:00:00Z`) : null;
    if (!okFormat || isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date) {
      fields.date = "Use a valid date.";
    }
  }

  const timeRaw = pick("time", base.time ?? "");
  const time = typeof timeRaw === "string" ? timeRaw.trim() : "";
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fields.time = "Use a 24-hour time like 15:30.";

  const venueRaw = pick("venue", base.venue ?? "");
  const venue = typeof venueRaw === "string" ? venueRaw.trim().replace(/\s+/g, " ") : "";
  if (venue.length > 120) fields.venue = "Keep the venue under 120 characters.";

  const descRaw = pick("description", base.description ?? "");
  const description = typeof descRaw === "string" ? descRaw.trim() : "";
  if (description.length > 1000) fields.description = "Keep the description under 1,000 characters.";

  const statusRaw = pick("status", base.status || "open");
  const status = typeof statusRaw === "string" && EVENT_STATUSES.includes(statusRaw) ? statusRaw : "";
  if (!status) fields.status = "Choose a valid status.";
  if (statusRaw !== undefined && typeof statusRaw !== "string") fields.status = "Choose a valid status.";

  let formUrl = "";
  const formRaw = pick("formUrl", base.formUrl ?? "");
  if (typeof formRaw === "string" && formRaw.trim()) {
    const value = formRaw.trim();
    if (value.length > 600) fields.formUrl = "That link is too long.";
    else {
      try {
        const u = new URL(value);
        if (!/^https?:$/.test(u.protocol)) throw new Error("protocol");
        formUrl = u.href;
      } catch {
        fields.formUrl = "Enter a full Google Form link starting with https://";
      }
    }
  } else if (formRaw != null && typeof formRaw !== "string") {
    fields.formUrl = "Enter a full Google Form link starting with https://";
  }

  let sheetUrl = "";
  const sheetRaw = pick("sheetUrl", base.sheetUrl ?? "");
  if (typeof sheetRaw === "string" && sheetRaw.trim()) {
    const value = sheetRaw.trim();
    if (value.length > 800) fields.sheetUrl = "That link is too long.";
    else if (!parseSpreadsheetLink(value)) {
      fields.sheetUrl = "Paste the full Google Sheets link (docs.google.com/spreadsheets/d/…).";
    } else {
      sheetUrl = value;
    }
  } else if (sheetRaw != null && typeof sheetRaw !== "string") {
    fields.sheetUrl = "Paste the full Google Sheets link (docs.google.com/spreadsheets/d/…).";
  }

  return {
    fields,
    values: { title, date, time, venue, description, status: status || "open", formUrl, sheetUrl },
  };
}

function prepareRegistrants(registrants) {
  const now = Date.now();
  const total = registrants.length;
  return registrants.map((r, idx) => ({
    ...r,
    sortTs: r.sortAt || new Date(now - (total - 1 - idx) * 1000).toISOString().slice(0, 19),
  }));
}

function slugify(value) {
  const s = String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return s || "event";
}

async function handleEventsList(store, req, res) {
  await requireAdmin(store, req);
  const events = await store.listEvents();
  sendJson(res, 200, { ok: true, events, google: sheetsConfigInfo() });
}

async function handleEventCreate(store, req, res) {
  await requireAdmin(store, req);
  if (!sameOrigin(req)) throw new HttpError(403, "bad_origin", "Request blocked.");
  const body = await readJson(req);
  const { fields, values } = validateEventInput(body, null);
  if (Object.keys(fields).length) {
    throw new HttpError(422, "validation_failed", "Check the highlighted event fields.", fields);
  }
  const event = await store.createEvent(values);
  sendJson(res, 201, { ok: true, event });
}

async function handleEventGet(store, req, res, id) {
  await requireAdmin(store, req);
  const event = await store.getEvent(id);
  if (!event) throw new HttpError(404, "not_found", "That event no longer exists.");
  sendJson(res, 200, { ok: true, event, google: sheetsConfigInfo() });
}

async function handleEventUpdate(store, req, res, id) {
  await requireAdmin(store, req);
  if (!sameOrigin(req)) throw new HttpError(403, "bad_origin", "Request blocked.");
  const existing = await store.getEvent(id);
  if (!existing) throw new HttpError(404, "not_found", "That event no longer exists.");
  const body = await readJson(req);
  const { fields, values } = validateEventInput(body, existing);
  if (Object.keys(fields).length) {
    throw new HttpError(422, "validation_failed", "Check the highlighted event fields.", fields);
  }
  const event = await store.updateEvent(id, values);
  sendJson(res, 200, { ok: true, event });
}

async function handleEventDelete(store, req, res, id) {
  await requireAdmin(store, req);
  if (!sameOrigin(req)) throw new HttpError(403, "bad_origin", "Request blocked.");
  const ok = await store.deleteEvent(id);
  if (!ok) throw new HttpError(404, "not_found", "That event no longer exists.");
  sendJson(res, 200, { ok: true });
}

async function handleEventRegistrations(store, req, res, url, id) {
  await requireAdmin(store, req);
  const event = await store.getEvent(id);
  if (!event) throw new HttpError(404, "not_found", "That event no longer exists.");
  const params = url.searchParams;
  const limit = Math.min(100, Math.max(1, Number.parseInt(params.get("limit") || "25", 10) || 25));
  const page = Math.max(1, Number.parseInt(params.get("page") || "1", 10) || 1);
  const q = (params.get("q") || "").trim().slice(0, 80);
  const { rows, total } = await store.listEventRegistrations(id, { q, limit, offset: (page - 1) * limit });
  sendJson(res, 200, {
    ok: true,
    event,
    registrations: rows,
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    limit,
  });
}

async function handleEventExportCsv(store, req, res, id) {
  await requireAdmin(store, req);
  const event = await store.getEvent(id);
  if (!event) throw new HttpError(404, "not_found", "That event no longer exists.");
  const rows = await store.allEventRegistrationsForExport(id);

  const labels = [];
  const seen = new Set();
  for (const r of rows) {
    for (const a of r.answers || []) {
      const label = String(a && a.label != null ? a.label : "").slice(0, 120);
      if (!label || seen.has(label)) continue;
      seen.add(label);
      labels.push(label);
    }
  }

  const header = ["Name", "Email", "Registered at", "Source", ...labels];
  const lines = [header.map(csvCell).join(",")];
  for (const r of rows) {
    const map = new Map();
    for (const a of r.answers || []) {
      const label = String(a && a.label != null ? a.label : "");
      if (label && !map.has(label)) map.set(label, a.value == null ? "" : String(a.value));
    }
    lines.push(
      [r.name, r.email, r.registeredAt, r.source, ...labels.map((l) => map.get(l) || "")]
        .map(csvCell)
        .join(","),
    );
  }
  const body = "\uFEFF" + lines.join("\r\n") + "\r\n";
  const stamp = new Date().toISOString().slice(0, 10);
  res.writeHead(200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="gdgc-msit-${slugify(event.title)}-registrations-${stamp}.csv"`,
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...SECURITY_HEADERS,
  });
  res.end(body);
}

async function handleEventSync(store, req, res, id) {
  await requireAdmin(store, req);
  if (!sameOrigin(req)) throw new HttpError(403, "bad_origin", "Request blocked.");
  const event = await store.getEvent(id);
  if (!event) throw new HttpError(404, "not_found", "That event no longer exists.");
  if (!event.sheetUrl) {
    throw new HttpError(422, "sheet_missing", "Add the Google Sheet link to this event first.", {
      sheetUrl: "Paste the response Sheet link.",
    });
  }

  let grid;
  try {
    grid = await fetchGoogleSheetValues(event.sheetUrl);
  } catch (error) {
    if (error instanceof SheetError) throw new HttpError(error.status || 422, error.code || "sheet_error", error.message);
    throw error;
  }

  const built = buildRegistrants(grid.values);
  const prepared = prepareRegistrants(built.registrants);
  const note = `Google Sheet · ${grid.sheetTitle || "responses"}${built.skipped ? ` · ${built.skipped} rows skipped` : ""}`.slice(0, 160);
  const result = await store.importEventRegistrations(id, prepared, { source: "sheet", note });
  const updated = await store.getEvent(id);
  sendJson(res, 200, {
    ok: true,
    added: result.added,
    skipped: result.skipped,
    total: result.total,
    registrationCount: result.registrationCount,
    droppedRows: built.skipped,
    sheetTitle: grid.sheetTitle,
    event: updated,
  });
}

async function handleEventImportCsv(store, req, res, id) {
  await requireAdmin(store, req);
  if (!sameOrigin(req)) throw new HttpError(403, "bad_origin", "Request blocked.");
  const event = await store.getEvent(id);
  if (!event) throw new HttpError(404, "not_found", "That event no longer exists.");
  const body = await readJson(req, 1600 * 1024);
  const csv = typeof body.csv === "string" ? body.csv : "";
  if (!csv.trim()) {
    throw new HttpError(422, "empty_csv", "Choose a CSV file that contains form responses.", {
      csv: "The CSV is empty.",
    });
  }
  if (csv.length > 1500 * 1000) {
    throw new HttpError(413, "csv_too_large", "That CSV is too large. Keep it under 1.5 MB.", {
      csv: "Keep the CSV under 1.5 MB.",
    });
  }

  const grid = parseCsv(csv);
  const built = buildRegistrants(grid);
  if (built.empty || built.noRows || !built.registrants.length) {
    const message =
      built.noRows || (grid.length > 0 && !built.empty)
        ? "The CSV has a header row but no registrant rows."
        : "That file doesn’t look like a CSV with a header row and responses.";
    throw new HttpError(422, "empty_csv", message, {
      csv: "Import a CSV exported from Google Forms / Sheets with a header row and at least one response.",
    });
  }

  const prepared = prepareRegistrants(built.registrants);
  const note = `CSV import${built.skipped ? ` · ${built.skipped} rows skipped` : ""}`.slice(0, 160);
  const result = await store.importEventRegistrations(id, prepared, { source: "csv", note });
  const updated = await store.getEvent(id);
  sendJson(res, 200, {
    ok: true,
    added: result.added,
    skipped: result.skipped,
    total: result.total,
    registrationCount: result.registrationCount,
    droppedRows: built.skipped,
    event: updated,
  });
}

function parseEventPath(pathname) {
  const prefix = "/api/admin/events";
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length);
  if (rest === "" || rest === "/") return { id: null, action: null };
  const parts = rest.split("/").filter(Boolean);
  if (!parts.length) return { id: null, action: null };
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(parts[0])) return null;
  if (parts.length === 1) return { id: parts[0], action: null };
  if (parts.length === 2 && ["registrations", "export.csv", "sync-sheet", "import-csv"].includes(parts[1])) {
    return { id: parts[0], action: parts[1] };
  }
  return null;
}

async function handleEvents(store, req, res, url, route) {
  const method = req.method || "GET";
  const notAllowed = () => {
    throw new HttpError(405, "method_not_allowed", "That method is not supported on this route.");
  };

  if (!route.id) {
    if (method === "GET") return handleEventsList(store, req, res);
    if (method === "POST") return handleEventCreate(store, req, res);
    return notAllowed();
  }

  if (!route.action) {
    if (method === "GET") return handleEventGet(store, req, res, route.id);
    if (method === "PATCH" || method === "PUT") return handleEventUpdate(store, req, res, route.id);
    if (method === "DELETE") return handleEventDelete(store, req, res, route.id);
    return notAllowed();
  }

  if (route.action === "registrations") {
    if (method === "GET") return handleEventRegistrations(store, req, res, url, route.id);
    return notAllowed();
  }
  if (route.action === "export.csv") {
    if (method === "GET") return handleEventExportCsv(store, req, res, route.id);
    return notAllowed();
  }
  if (route.action === "sync-sheet") {
    if (method === "POST") return handleEventSync(store, req, res, route.id);
    return notAllowed();
  }
  if (route.action === "import-csv") {
    if (method === "POST") return handleEventImportCsv(store, req, res, route.id);
    return notAllowed();
  }
  throw new HttpError(404, "not_found", "That API route does not exist.");
}

/** Main API router used by both server.js (local/Docker) and api/index.js (Vercel). */
export async function handleApi(req, res, url) {
  const { pathname } = url;
  const method = req.method || "GET";

  if (method === "GET" && pathname === "/api/health") {
    return sendJson(res, 200, { ok: true, service: "gdgc-msit", time: new Date().toISOString() });
  }

  const store = await getStore();

  if (method === "POST" && pathname === "/api/auth/register") return handleRegister(store, req, res);
  if (method === "POST" && pathname === "/api/auth/login") return handleLogin(store, req, res);
  if (method === "POST" && pathname === "/api/auth/logout") return handleLogout(store, req, res);
  if (method === "GET" && pathname === "/api/auth/me") {
    const user = await requireUser(store, req);
    return sendJson(res, 200, { ok: true, user });
  }

  if (method === "POST" && pathname === "/api/admin/login") return handleAdminLogin(store, req, res);
  if (method === "POST" && pathname === "/api/admin/logout") return handleLogout(store, req, res);
  if (method === "GET" && pathname === "/api/admin/me") {
    const user = await requireAdmin(store, req);
    return sendJson(res, 200, { ok: true, user });
  }
  if (method === "GET" && pathname === "/api/admin/overview") {
    await requireAdmin(store, req);
    return sendJson(res, 200, { ok: true, stats: await store.stats() });
  }
  if (method === "GET" && pathname === "/api/admin/members") return handleMembers(store, req, res, url);
  if (method === "GET" && pathname === "/api/admin/export.csv") return handleExport(store, req, res);

  const eventRoute = parseEventPath(pathname);
  if (eventRoute) return handleEvents(store, req, res, url, eventRoute);

  throw new HttpError(404, "not_found", "That API route does not exist.");
}

import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openStore } from "./lib/db.js";
import {
  hashPassword,
  verifyPassword,
  newSessionToken,
  hashToken,
  csvCell,
} from "./lib/security.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const DB_PATH = process.env.DB_PATH || path.join(__dirname, "data", "gdgc.db");
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";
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

const store = await openStore(DB_PATH);
store.pruneSessions();

/* ------------------------------------------------------------------ */
/* small helpers                                                       */
/* ------------------------------------------------------------------ */

class HttpError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

const SECURITY_HEADERS = {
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

function sendJson(res, status, payload, extraHeaders = {}) {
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

function fail(res, error) {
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
  if (String(process.env.COOKIE_SECURE || "").toLowerCase() === "true" || process.env.COOKIE_SECURE === "1") return true;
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
  return process.env.TRUST_PROXY === "1" || String(process.env.TRUST_PROXY || "").toLowerCase() === "true";
}

function clientIp(req) {
  /* Behind a reverse proxy every request arrives from the proxy. Enable
     TRUST_PROXY=1 only when the app really is behind a proxy you control so
     rate limits stay per visitor instead of shared by the whole site. */
  if (trustProxy()) {
    const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    if (forwarded) return forwarded.replace(/^::ffff:/, "").slice(0, 64);
  }
  return (req.socket.remoteAddress || "unknown").replace(/^::ffff:/, "");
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
/* rate limiting (in memory, per process)                              */
/* ------------------------------------------------------------------ */

const attempts = new Map();

function hitLimit(key, max, windowMs) {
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

function clearLimit(key) {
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

function currentUser(req) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (!token) return null;
  return store.sessionUser(hashToken(token));
}

function requireUser(req) {
  const user = currentUser(req);
  if (!user) throw new HttpError(401, "unauthenticated", "Please log in to continue.");
  return user;
}

function requireAdmin(req) {
  const user = currentUser(req);
  if (!user || user.role !== "admin") {
    throw new HttpError(401, "admin_required", "Organizer access only.");
  }
  return user;
}

function startSession(req, user) {
  const token = newSessionToken();
  store.createSession(user.id, hashToken(token), clientIp(req), req.headers["user-agent"] || "");
  return { token, header: sessionCookie(req, token) };
}

/* ------------------------------------------------------------------ */
/* API handlers                                                        */
/* ------------------------------------------------------------------ */

async function handleRegister(req, res) {
  if (!sameOrigin(req)) throw new HttpError(403, "bad_origin", "Request blocked.");
  const ip = clientIp(req);
  const limit = hitLimit(`register|${ip}`, 12, 15 * 60 * 1000);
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
  if (store.findByEmail(values.email)) {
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
  const session = startSession(req, user);
  sendJson(res, 201, { ok: true, user }, { "Set-Cookie": session.header });
}

async function handleLogin(req, res) {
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
  const limit = hitLimit(key, 8, 15 * 60 * 1000);
  if (!limit.allowed) {
    throw new HttpError(429, "rate_limited", `Too many attempts. Try again in ${Math.ceil(limit.retryAfter / 60)} minutes.`);
  }
  const row = store.findByEmail(email);
  const ok = row ? await verifyPassword(password, row.password_hash) : false;
  if (!ok || row.role !== "member") {
    throw new HttpError(401, "invalid_credentials", "Email or password is incorrect.");
  }
  clearLimit(key);
  const user = store.publicUser(row);
  const session = startSession(req, user);
  sendJson(res, 200, { ok: true, user }, { "Set-Cookie": session.header });
}

async function handleAdminLogin(req, res) {
  if (!sameOrigin(req)) throw new HttpError(403, "bad_origin", "Request blocked.");
  const body = await readJson(req);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password) {
    throw new HttpError(422, "validation_failed", "Enter the organizer email and password.");
  }
  const key = `admin|${clientIp(req)}|${email}`;
  const limit = hitLimit(key, 6, 15 * 60 * 1000);
  if (!limit.allowed) {
    throw new HttpError(429, "rate_limited", `Too many attempts. Try again in ${Math.ceil(limit.retryAfter / 60)} minutes.`);
  }
  const row = store.findByEmail(email);
  const ok = row ? await verifyPassword(password, row.password_hash) : false;
  if (!ok || row.role !== "admin") {
    throw new HttpError(401, "invalid_credentials", "Those organizer credentials are not valid.");
  }
  clearLimit(key);
  const user = store.publicUser(row);
  const session = startSession(req, user);
  sendJson(res, 200, { ok: true, user }, { "Set-Cookie": session.header });
}

function handleLogout(req, res) {
  if (!sameOrigin(req)) throw new HttpError(403, "bad_origin", "Request blocked.");
  const token = parseCookies(req)[COOKIE_NAME];
  if (token) store.deleteSession(hashToken(token));
  sendJson(res, 200, { ok: true }, { "Set-Cookie": sessionCookie(req, "", 0) });
}

function handleMembers(req, res, url) {
  requireAdmin(req);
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
  const { rows, total } = store.listMembers(filters);
  sendJson(res, 200, {
    ok: true,
    members: rows,
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    limit,
  });
}

function handleExport(req, res) {
  requireAdmin(req);
  const rows = store.allMembersForExport();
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

async function handleApi(req, res, url) {
  const { pathname } = url;
  const method = req.method || "GET";

  if (method === "GET" && pathname === "/api/health") {
    return sendJson(res, 200, { ok: true, service: "gdgc-msit", time: new Date().toISOString() });
  }

  if (method === "POST" && pathname === "/api/auth/register") return handleRegister(req, res);
  if (method === "POST" && pathname === "/api/auth/login") return handleLogin(req, res);
  if (method === "POST" && pathname === "/api/auth/logout") return handleLogout(req, res);
  if (method === "GET" && pathname === "/api/auth/me") {
    const user = requireUser(req);
    return sendJson(res, 200, { ok: true, user });
  }

  if (method === "POST" && pathname === "/api/admin/login") return handleAdminLogin(req, res);
  if (method === "POST" && pathname === "/api/admin/logout") return handleLogout(req, res);
  if (method === "GET" && pathname === "/api/admin/me") {
    const user = requireAdmin(req);
    return sendJson(res, 200, { ok: true, user });
  }
  if (method === "GET" && pathname === "/api/admin/overview") {
    requireAdmin(req);
    return sendJson(res, 200, { ok: true, stats: store.stats() });
  }
  if (method === "GET" && pathname === "/api/admin/members") return handleMembers(req, res, url);
  if (method === "GET" && pathname === "/api/admin/export.csv") return handleExport(req, res);

  throw new HttpError(404, "not_found", "That API route does not exist.");
}

/* ------------------------------------------------------------------ */
/* static files                                                        */
/* ------------------------------------------------------------------ */

const PRETTY = {
  "/": "/index.html",
  "/join": "/index.html",
  "/portal": "/portal.html",
  "/admin": "/admin.html",
  "/admin/": "/admin.html",
};

async function serveStatic(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD", ...SECURITY_HEADERS });
    return res.end("Method Not Allowed");
  }
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, SECURITY_HEADERS);
    return res.end("Bad Request");
  }
  if (pathname.includes("\0")) {
    res.writeHead(400, SECURITY_HEADERS);
    return res.end("Bad Request");
  }
  const mapped = PRETTY[pathname] || pathname;
  const full = path.normalize(path.join(PUBLIC_DIR, mapped));
  if (full !== PUBLIC_DIR && !full.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, SECURITY_HEADERS);
    return res.end("Forbidden");
  }
  let info;
  try {
    info = await stat(full);
    if (info.isDirectory()) throw new Error("dir");
  } catch {
    const body = await readFile(path.join(PUBLIC_DIR, "404.html")).catch(() => Buffer.from("Not found"));
    res.writeHead(404, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Length": body.length,
      "Cache-Control": "no-store",
      ...SECURITY_HEADERS,
    });
    return res.end(req.method === "HEAD" ? undefined : body);
  }
  const ext = path.extname(full).toLowerCase();
  const type = MIME[ext] || "application/octet-stream";
  const isAsset = pathname.startsWith("/assets/");
  const body = await readFile(full);
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": body.length,
    "Cache-Control": isAsset ? "public, max-age=86400" : "no-cache",
    "Last-Modified": info.mtime.toUTCString(),
    ...SECURITY_HEADERS,
  });
  res.end(req.method === "HEAD" ? undefined : body);
}

/* ------------------------------------------------------------------ */
/* server                                                              */
/* ------------------------------------------------------------------ */

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  let url;
  try {
    url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  } catch {
    res.writeHead(400, SECURITY_HEADERS);
    return res.end("Bad Request");
  }
  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
    } else {
      await serveStatic(req, res, url);
    }
  } catch (error) {
    if (res.headersSent) {
      res.end();
    } else if (error instanceof HttpError) {
      fail(res, error);
    } else {
      console.error("[error]", req.method, url.pathname, error);
      fail(res, new HttpError(500, "server_error", "Something went wrong on our side. Please try again."));
    }
  } finally {
    if (process.env.NODE_ENV !== "test") {
      console.log(`${req.method} ${url.pathname} ${res.statusCode} ${Date.now() - started}ms`);
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log("");
  console.log("  GDGC MSIT is running");
  console.log(`  → http://localhost:${PORT}`);
  console.log(`  → Organizer console: http://localhost:${PORT}/admin`);
  console.log(`  → Database: ${DB_PATH}`);
  if (store.seededAdmin) {
    console.log("");
    console.log("  Organizer account created:");
    console.log(`    email:    ${store.adminEmail}`);
    console.log(`    password: ${process.env.ADMIN_PASSWORD ? "(from ADMIN_PASSWORD)" : "GdgcAdmin!2026 (default — change before deploying)"}`);
  }
  console.log("");
});

function shutdown() {
  try {
    store.db.close();
  } catch {
    /* already closed */
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleApi, HttpError, fail, SECURITY_HEADERS } from "./lib/app.js";
import { getStore } from "./lib/store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";

const store = await getStore();
await store.pruneSessions();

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
  const isHtml = type.startsWith("text/html");
  const body = await readFile(full);
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": body.length,
    "Cache-Control": isAsset ? "public, max-age=86400" : isHtml ? "no-store, max-age=0, must-revalidate" : "no-cache",
    /* Assets can carry a validator; HTML must never go stale across deploys.
       The deployment filesystem gives HTML a fixed 2018 mtime, which made
       conditional requests (If-Modified-Since) answer 304 with old markup. */
    ...(isAsset ? { "Last-Modified": info.mtime.toUTCString() } : {}),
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
  console.log(`  → Store: ${store.driver === "firestore" ? "Firebase Firestore" : store.dbPath}`);
  if (store.seededAdmin) {
    console.log("");
    console.log("  Organizer account created:");
    console.log(`    email:    ${store.adminEmail}`);
    console.log(
      `    password: ${store.usedDefaultPassword ? "GdgcAdmin!2026 (default — change before deploying)" : "(from ADMIN_PASSWORD)"}`,
    );
  }
  console.log("");
});

function shutdown() {
  Promise.resolve(store.close?.()).finally(() => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

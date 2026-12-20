import { createSign } from "node:crypto";
import { hashToken } from "./security.js";

/**
 * Reads a Google Form's linked response Sheet through the Google Sheets API.
 *
 * Auth uses a Google service account (the same one used for Firebase/Firestore,
 * or a dedicated one via GOOGLE_SERVICE_ACCOUNT_JSON). The response sheet must
 * be shared with the service account email as Viewer and the Google Sheets API
 * must be enabled in that Google Cloud project.
 *
 * Zero npm dependencies: a service-account JWT is signed with node:crypto,
 * exchanged for an access token, and used for two read-only REST calls.
 */

const DEFAULT_TOKEN_URL = "https://oauth2.googleapis.com/token";
const DEFAULT_SHEETS_BASE = "https://sheets.googleapis.com/v4/spreadsheets";
const SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
const TIMEOUT_MS = 12000;

export class SheetError extends Error {
  constructor(message, { status = 422, code = "sheet_error" } = {}) {
    super(message);
    this.name = "SheetError";
    this.status = status;
    this.code = code;
  }
}

function tokenUrl() {
  return process.env.GOOGLE_TOKEN_URL || DEFAULT_TOKEN_URL;
}

function sheetsBase() {
  return (process.env.GOOGLE_SHEETS_API_BASE || DEFAULT_SHEETS_BASE).replace(/\/+$/, "");
}

function parseJsonCredential(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.private_key === "string") {
      parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
    }
    if (parsed && parsed.client_email && parsed.private_key) {
      return { client_email: String(parsed.client_email), private_key: String(parsed.private_key) };
    }
  } catch {
    throw new SheetError("Google service account JSON is not valid JSON. Check the FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_SERVICE_ACCOUNT_JSON value.", {
      status: 500,
      code: "sheets_config_invalid",
    });
  }
  return null;
}

/** Returns { client_email, private_key } from env, or null when not configured. */
export function readGoogleServiceAccount() {
  const single = process.env.GOOGLE_SERVICE_ACCOUNT_JSON || process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (single) return parseJsonCredential(single);
  const clientEmail = process.env.GOOGLE_CLIENT_EMAIL || process.env.FIREBASE_CLIENT_EMAIL;
  const privateKeyRaw = process.env.GOOGLE_PRIVATE_KEY || process.env.FIREBASE_PRIVATE_KEY;
  if (clientEmail && privateKeyRaw) {
    return { client_email: String(clientEmail), private_key: String(privateKeyRaw).replace(/\\n/g, "\n") };
  }
  return null;
}

/** Public info the organizer console shows next to the Sheet sync tool. */
export function sheetsConfigInfo() {
  try {
    const creds = readGoogleServiceAccount();
    return { sheetsConfigured: Boolean(creds), serviceAccountEmail: creds ? creds.client_email : null };
  } catch {
    return { sheetsConfigured: false, serviceAccountEmail: null };
  }
}

/** Extracts { id, gid } from a Google Sheets URL or a raw spreadsheet id. */
export function parseSpreadsheetLink(input) {
  const raw = String(input || "").trim();
  if (!raw) return null;
  let id = null;
  const m = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (m) id = m[1];
  else if (/^[a-zA-Z0-9-_]{20,}$/.test(raw)) id = raw;
  if (!id) return null;
  let gid = null;
  const gidMatch = raw.match(/[?#&]gid=(\d+)/);
  if (gidMatch) gid = Number(gidMatch[1]);
  return { id, gid };
}

let cachedToken = null;

async function getAccessToken(creds) {
  const cacheKey = hashToken(`${creds.client_email}|${tokenUrl()}|${creds.private_key.slice(-24)}`);
  if (cachedToken && cachedToken.key === cacheKey && cachedToken.expiresAt - 60000 > Date.now()) {
    return cachedToken.token;
  }

  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      iss: creds.client_email,
      scope: SCOPE,
      aud: tokenUrl(),
      iat: now,
      exp: now + 3600,
    }),
  ).toString("base64url");
  const unsigned = `${header}.${payload}`;

  let assertion;
  try {
    const signer = createSign("RSA-SHA256");
    signer.update(unsigned);
    signer.end();
    assertion = `${unsigned}.${signer.sign(creds.private_key).toString("base64url")}`;
  } catch {
    throw new SheetError("The Google service account private key could not be read. Check for line breaks or copy the JSON key again.", {
      status: 500,
      code: "sheets_config_invalid",
    });
  }

  let res;
  try {
    res = await fetch(tokenUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new SheetError("Could not reach Google to authorize Sheets access. Try again in a moment.", {
      status: 502,
      code: "sheets_unreachable",
    });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.access_token) {
    const detail = data && (data.error_description || data.error);
    throw new SheetError(
      `Google rejected the service account credentials${detail ? ` (${String(detail).slice(0, 120)})` : ""}. Check the service account key and try again.`,
      { status: 502, code: "sheets_auth_failed" },
    );
  }
  cachedToken = {
    key: cacheKey,
    token: data.access_token,
    expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
  };
  return cachedToken.token;
}

async function googleFailure(res, creds) {
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  const message = data && data.error && data.error.message ? String(data.error.message) : "";

  if (res.status === 404) {
    throw new SheetError(
      `Google Sheet not found. Check the link, and share the sheet with ${creds.client_email} (Viewer).`,
      { status: 422, code: "sheet_not_found" },
    );
  }
  if (res.status === 403) {
    if (/has not been used|disabled|SERVICE_DISABLED/i.test(message)) {
      throw new SheetError(
        "The Google Sheets API is disabled for this Google Cloud project. Enable “Google Sheets API” in Google Cloud Console (APIs & Services → Library), wait a minute, then try again.",
        { status: 422, code: "sheets_api_disabled" },
      );
    }
    throw new SheetError(
      `Google denied access to that sheet. Share it with ${creds.client_email} as Viewer, then try again.`,
      { status: 422, code: "sheet_forbidden" },
    );
  }
  if (res.status === 400) {
    throw new SheetError(
      "Google Sheets could not read that spreadsheet. Make sure the link points to a Google Sheet (not a PDF or Excel upload).",
      { status: 422, code: "sheet_bad_request" },
    );
  }
  throw new SheetError(`Google Sheets returned an error (${res.status}). Try again in a moment.`, {
    status: 502,
    code: "sheet_upstream_error",
  });
}

async function fetchGoogle(url, creds, token) {
  try {
    return await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new SheetError("Could not reach Google Sheets. Check the server’s connection and try again.", {
      status: 502,
      code: "sheets_unreachable",
    });
  }
}

/**
 * Fetches the response grid from a Google Sheet link.
 * @returns {Promise<{ spreadsheetId: string, spreadsheetTitle: string, sheetTitle: string, values: string[][] }>}
 */
export async function fetchGoogleSheetValues(sheetLink) {
  const parsed = parseSpreadsheetLink(sheetLink);
  if (!parsed) {
    throw new SheetError("Paste the full Google Sheets link (it looks like https://docs.google.com/spreadsheets/d/…).", {
      status: 422,
      code: "sheet_bad_link",
    });
  }
  const creds = readGoogleServiceAccount();
  if (!creds) {
    throw new SheetError(
      "Google Sheets sync is not configured on this server. Use Import CSV below, or set FIREBASE_SERVICE_ACCOUNT_JSON / GOOGLE_SERVICE_ACCOUNT_JSON and enable the Google Sheets API.",
      { status: 422, code: "sheets_not_configured" },
    );
  }

  const token = await getAccessToken(creds);
  const base = sheetsBase();

  const metaRes = await fetchGoogle(
    `${base}/${parsed.id}?fields=${encodeURIComponent("properties.title,sheets.properties(sheetId,title)")}`,
    creds,
    token,
  );
  if (!metaRes.ok) await googleFailure(metaRes, creds);
  const meta = await metaRes.json().catch(() => ({}));
  const sheetList = Array.isArray(meta.sheets) ? meta.sheets : [];
  let chosen = null;
  if (parsed.gid !== null) {
    chosen = sheetList.find((s) => s && s.properties && Number(s.properties.sheetId) === parsed.gid);
  }
  if (!chosen) chosen = sheetList[0];
  const sheetTitle = chosen && chosen.properties && chosen.properties.title ? String(chosen.properties.title) : "";
  if (!sheetTitle) {
    throw new SheetError("That spreadsheet has no readable tabs yet. Add a response tab and try again.", {
      status: 422,
      code: "sheet_empty",
    });
  }

  const range = `'${sheetTitle.replace(/'/g, "''")}'`;
  const valuesRes = await fetchGoogle(
    `${base}/${parsed.id}/values/${encodeURIComponent(range)}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`,
    creds,
    token,
  );
  if (!valuesRes.ok) await googleFailure(valuesRes, creds);
  const data = await valuesRes.json().catch(() => ({}));
  const values = Array.isArray(data.values) ? data.values : [];

  return {
    spreadsheetId: parsed.id,
    spreadsheetTitle: meta.properties && meta.properties.title ? String(meta.properties.title) : "",
    sheetTitle,
    values,
  };
}

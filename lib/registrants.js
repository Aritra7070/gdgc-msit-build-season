import { hashToken } from "./security.js";

/**
 * Turns raw Google Sheet / Google Forms CSV rows into normalized registrants.
 * The first non-empty row is treated as the header row. Every column becomes
 * an answer, while name / email / timestamp are inferred for list views.
 */

const MAX_ROWS = 5000;
const MAX_COLUMNS = 40;
const MAX_LABEL = 120;
const MAX_VALUE = 1500;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function cleanText(value, max) {
  let s = value == null ? "" : String(value);
  s = s.replace(/\r\n?/g, "\n").trim();
  if (s.length > max) s = s.slice(0, max);
  return s;
}

function pickColumn(columns, patterns, reject) {
  for (const re of patterns) {
    const hit = columns.find((c) => re.test(c.label) && !(reject && reject(c.label)));
    if (hit) return hit;
  }
  return null;
}

/**
 * Parses common Google Forms timestamp strings into a zero-padded, timezone-
 * neutral sort key (YYYY-MM-DDTHH:mm:ss). Display keeps the original string.
 */
export function parseRegistrantTimestamp(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  let y;
  let mo;
  let d;
  let h = 0;
  let mi = 0;
  let se = 0;
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AaPp][Mm]))?)?/);
  if (m) {
    y = Number(m[1]);
    mo = Number(m[2]);
    d = Number(m[3]);
    if (m[4] !== undefined) {
      h = Number(m[4]);
      mi = Number(m[5]);
      se = Number(m[6] || 0);
      if (m[7]) {
        const pm = /p/i.test(m[7]);
        h = (h % 12) + (pm ? 12 : 0);
      }
    }
  } else {
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AaPp][Mm]))?)?/);
    if (m) {
      const a = Number(m[1]);
      const b = Number(m[2]);
      /* Prefer day-first for ambiguous dates (Indian Google Forms locale). */
      if (a > 12 && b <= 12) {
        d = a;
        mo = b;
      } else if (b > 12 && a <= 12) {
        mo = a;
        d = b;
      } else {
        d = a;
        mo = b;
      }
      y = Number(m[3]);
      if (m[4] !== undefined) {
        h = Number(m[4]);
        mi = Number(m[5]);
        se = Number(m[6] || 0);
        if (m[7]) {
          const pm = /p/i.test(m[7]);
          h = (h % 12) + (pm ? 12 : 0);
        }
      }
    } else if (/[A-Za-z]{3}/.test(s)) {
      const t = Date.parse(s);
      if (isNaN(t)) return null;
      const dt = new Date(t);
      const pad = (n) => String(n).padStart(2, "0");
      return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}T${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}:${pad(dt.getUTCSeconds())}`;
    } else {
      return null;
    }
  }

  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  if (h > 23 || mi > 59 || se > 59) return null;
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  const pad = (n) => String(n).padStart(2, "0");
  return `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(se)}`;
}

/**
 * @param {string[][]} values Raw grid (from CSV or Google Sheets API).
 * @returns {{ headers: string[], registrants: Array<{name,email,registeredAt,sortAt,sourceKey,answers}>, skipped: number, empty: boolean, noRows: boolean }}
 */
export function buildRegistrants(values) {
  const grid = (Array.isArray(values) ? values : []).map((row) =>
    Array.isArray(row) ? row.map((cell) => (cell == null ? "" : String(cell))) : [],
  );
  const nonEmpty = grid.filter((row) => row.some((cell) => cell.trim() !== ""));
  if (!nonEmpty.length) {
    return { headers: [], registrants: [], skipped: 0, empty: true, noRows: false };
  }

  const headerRow = nonEmpty[0];
  const dataRows = nonEmpty.slice(1);
  if (!dataRows.length) {
    return { headers: [], registrants: [], skipped: 0, empty: false, noRows: true };
  }

  let width = headerRow.length;
  for (const row of dataRows.slice(0, 100)) if (row.length > width) width = row.length;
  if (width > MAX_COLUMNS) width = MAX_COLUMNS;

  const usedLabels = new Set();
  const columns = [];
  for (let c = 0; c < width; c += 1) {
    const rawLabel = cleanText(headerRow[c], MAX_LABEL).replace(/\s+/g, " ");
    const hasData = dataRows.some((row) => String(row[c] ?? "").trim() !== "");
    if (!rawLabel && !hasData) continue;
    const base = rawLabel || `Question ${c + 1}`;
    let label = base;
    let n = 2;
    while (usedLabels.has(label.toLowerCase())) {
      label = `${base} (${n})`;
      n += 1;
    }
    usedLabels.add(label.toLowerCase());
    columns.push({ index: c, label });
  }
  if (!columns.length) {
    return { headers: [], registrants: [], skipped: dataRows.length, empty: true, noRows: false };
  }

  const emailCol = pickColumn(columns, [/^e-?mail(\s+address)?$/i, /^e-?mail\b/i, /e-?mail/i]);
  const firstCol = pickColumn(columns, [/^first\s*name$/i, /first\s*name/i]);
  const lastCol = pickColumn(columns, [/^last\s*name$/i, /last\s*name/i]);
  const nameCol = pickColumn(
    columns,
    [/^(full\s+|your\s+|participant\s+|student\s+)?name$/i, /^(full\s+|your\s+|participant\s+|student\s+)name\b/i, /\bname\b/i],
    (label) => /e-?mail|team|college|institute|organi[sz]ation|company|branch|department|club|college/i.test(label),
  );
  const timeCol = pickColumn(columns, [/^timestamp$/i, /\btimestamp\b/i, /\bsubmitted\b/i, /\bregistered\s+at\b/i, /\bsubmission\s+time\b/i]);

  const headers = columns.map((c) => c.label);
  const registrants = [];
  let skipped = 0;

  for (let rowIndex = 0; rowIndex < dataRows.length; rowIndex += 1) {
    if (registrants.length >= MAX_ROWS) {
      skipped += 1;
      continue;
    }
    const row = dataRows[rowIndex];
    const valuesByLabel = new Map();
    const answers = columns.map((col) => {
      const value = cleanText(row[col.index], MAX_VALUE);
      valuesByLabel.set(col.label, value);
      return { label: col.label, value };
    });

    const rawEmail = emailCol ? cleanText(row[emailCol.index], 254).toLowerCase() : "";
    const email = EMAIL_RE.test(rawEmail) ? rawEmail : "";

    let name = "";
    if (nameCol) {
      name = cleanText(row[nameCol.index], 120).replace(/\s+/g, " ");
    } else if (firstCol && lastCol) {
      name = `${cleanText(row[firstCol.index], 60)} ${cleanText(row[lastCol.index], 60)}`.trim().replace(/\s+/g, " ");
    }
    if (!name) name = email ? email.split("@")[0] : `Registrant ${rowIndex + 1}`;
    if (name.length > 120) name = name.slice(0, 120);

    const registeredAt = timeCol ? cleanText(row[timeCol.index], 140) : "";
    const sortAt = registeredAt ? parseRegistrantTimestamp(registeredAt) : null;

    /* Stable identity: timestamp + email when available, otherwise content hash. */
    const fingerprint = JSON.stringify(columns.map((c) => [c.label, valuesByLabel.get(c.label) || ""]));
    let identity;
    if (registeredAt && email) identity = `t:${registeredAt}|e:${email}`;
    else if (registeredAt) identity = `t:${registeredAt}|h:${hashToken(fingerprint)}`;
    else identity = `h:${hashToken(fingerprint)}`;
    const sourceKey = hashToken(`gdgc-reg|${identity}`);

    registrants.push({ name, email, registeredAt, sortAt, sourceKey, answers });
  }

  return { headers, registrants, skipped, empty: false, noRows: false };
}

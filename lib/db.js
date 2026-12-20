import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { hashPassword, newMemberId, newEventId, registrationId } from "./security.js";

const DAY = 24 * 60 * 60 * 1000;

/**
 * Opens (and creates) the SQLite database, applies the schema and seeds the
 * single organizer account. All access goes through prepared statements.
 */
export async function openStore(dbPath) {
  mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      member_id     TEXT NOT NULL UNIQUE,
      name          TEXT NOT NULL,
      email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role          TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
      branch        TEXT,
      year          TEXT,
      track         TEXT,
      github        TEXT,
      motivation    TEXT,
      created_at    TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_users_created ON users (created_at DESC);

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      ip         TEXT,
      user_agent TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);

    CREATE TABLE IF NOT EXISTS events (
      id             TEXT PRIMARY KEY,
      title          TEXT NOT NULL,
      date           TEXT,
      time           TEXT,
      venue          TEXT,
      description    TEXT,
      status         TEXT NOT NULL DEFAULT 'open',
      form_url       TEXT,
      sheet_url      TEXT,
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL,
      last_synced_at TEXT,
      last_sync_note TEXT
    );

    CREATE TABLE IF NOT EXISTS event_registrations (
      id            TEXT PRIMARY KEY,
      event_id      TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      name          TEXT,
      email         TEXT,
      registered_at TEXT,
      sort_ts       TEXT NOT NULL,
      source        TEXT NOT NULL DEFAULT 'csv',
      answers       TEXT NOT NULL DEFAULT '[]',
      created_at    TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_event_regs_event ON event_registrations (event_id, sort_ts DESC);
  `);

  const q = {
    insertUser: db.prepare(`
      INSERT INTO users (member_id, name, email, password_hash, role, branch, year, track, github, motivation, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    findEmail: db.prepare(`SELECT * FROM users WHERE email = ? COLLATE NOCASE`),
    findId: db.prepare(`SELECT * FROM users WHERE id = ?`),
    insertSession: db.prepare(`
      INSERT INTO sessions (token_hash, user_id, created_at, expires_at, ip, user_agent)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
    findSession: db.prepare(`
      SELECT u.*, s.expires_at AS session_expires_at
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `),
    deleteSession: db.prepare(`DELETE FROM sessions WHERE token_hash = ?`),
    pruneSessions: db.prepare(`DELETE FROM sessions WHERE expires_at < ?`),
    countMembers: db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role = 'member'`),
  };

  /* ---------- organizer seed ---------- */
  const rawAdmins = process.env.ADMIN_EMAILS || process.env.ADMIN_EMAIL || "admin@gdgcmsit.in";
  const adminEmails = [...new Set(rawAdmins.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (!adminEmails.length) adminEmails.push("admin@gdgcmsit.in");
  const adminEmail = adminEmails[0];
  const envAdminPassword = process.env.ADMIN_PASSWORD;
  if (!envAdminPassword && (process.env.NODE_ENV === "production" || process.env.VERCEL === "1")) {
    throw new Error(
      "ADMIN_PASSWORD must be set in production. Refusing to seed organizer account with the default password.",
    );
  }
  const adminPassword = envAdminPassword || "GdgcAdmin!2026";
  const usedDefaultPassword = !envAdminPassword;
  let seededAdmin = false;
  let adminHash = null;
  for (let i = 0; i < adminEmails.length; i += 1) {
    const email = adminEmails[i];
    if (!q.findEmail.get(email)) {
      if (!adminHash) adminHash = await hashPassword(adminPassword);
      q.insertUser.run(
        i === 0 ? "GDGC-26-ADMIN" : `GDGC-26-ADMIN${i + 1}`,
        "Organizer Console",
        email,
        adminHash,
        "admin",
        null,
        null,
        null,
        null,
        null,
        new Date().toISOString(),
      );
      seededAdmin = true;
    }
  }

  function publicUser(row) {
    if (!row) return null;
    return {
      id: Number(row.id),
      memberId: row.member_id,
      name: row.name,
      email: row.email,
      role: row.role,
      branch: row.branch,
      year: row.year,
      track: row.track,
      github: row.github,
      motivation: row.motivation,
      createdAt: row.created_at,
    };
  }

  function publicEvent(row, count) {
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      date: row.date || "",
      time: row.time || "",
      venue: row.venue || "",
      description: row.description || "",
      status: row.status || "open",
      formUrl: row.form_url || "",
      sheetUrl: row.sheet_url || "",
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastSyncedAt: row.last_synced_at || null,
      lastSyncNote: row.last_sync_note || "",
      registrationCount: Number(count) || 0,
    };
  }

  function publicRegistration(row) {
    if (!row) return null;
    let answers = [];
    try {
      const parsed = JSON.parse(row.answers || "[]");
      if (Array.isArray(parsed)) answers = parsed;
    } catch {
      answers = [];
    }
    return {
      id: row.id,
      eventId: row.event_id,
      name: row.name || "",
      email: row.email || "",
      registeredAt: row.registered_at || "",
      sortTs: row.sort_ts || "",
      source: row.source || "csv",
      answers,
      createdAt: row.created_at,
    };
  }

  function eventCount(eventId) {
    return Number(db.prepare(`SELECT COUNT(*) AS c FROM event_registrations WHERE event_id = ?`).get(eventId).c);
  }

  return {
    db,
    seededAdmin,
    usedDefaultPassword,
    adminEmail,
    publicUser,

    async createMember({ name, email, passwordHash, branch, year, track, github, motivation }) {
      /* member ids are random; retry the (unlikely) collision */
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          const result = q.insertUser.run(
            newMemberId(),
            name,
            email,
            passwordHash,
            "member",
            branch,
            year,
            track,
            github || null,
            motivation || null,
            new Date().toISOString(),
          );
          return publicUser(q.findId.get(Number(result.lastInsertRowid)));
        } catch (error) {
          if (!String(error.message).includes("UNIQUE") || attempt === 4) throw error;
        }
      }
      throw new Error("Could not allocate a member id");
    },

    findByEmail(email) {
      return q.findEmail.get(email);
    },

    findById(id) {
      return q.findId.get(id);
    },

    createSession(userId, tokenHash, ip, userAgent) {
      const now = new Date();
      const expires = new Date(now.getTime() + 7 * DAY);
      q.insertSession.run(tokenHash, userId, now.toISOString(), expires.toISOString(), ip || null, (userAgent || "").slice(0, 300));
      return expires;
    },

    sessionUser(tokenHash) {
      const row = q.findSession.get(tokenHash);
      if (!row) return null;
      if (new Date(row.session_expires_at).getTime() < Date.now()) {
        q.deleteSession.run(tokenHash);
        return null;
      }
      return publicUser(row);
    },

    deleteSession(tokenHash) {
      q.deleteSession.run(tokenHash);
    },

    pruneSessions() {
      q.pruneSessions.run(new Date().toISOString());
    },

    memberCount() {
      return Number(q.countMembers.get().c);
    },

    /** Filtered, paginated member list for the organizer console. */
    listMembers({ q: search = "", track = "", year = "", branch = "", limit = 25, offset = 0 }) {
      const clauses = ["role = 'member'"];
      const params = [];
      if (search) {
        clauses.push("(name LIKE ? OR email LIKE ? OR member_id LIKE ?)");
        const like = `%${search}%`;
        params.push(like, like, like);
      }
      if (track) {
        clauses.push("track = ?");
        params.push(track);
      }
      if (year) {
        clauses.push("year = ?");
        params.push(year);
      }
      if (branch) {
        clauses.push("branch = ?");
        params.push(branch);
      }
      const where = clauses.join(" AND ");
      const rows = db
        .prepare(`
          SELECT id, member_id, name, email, branch, year, track, github, motivation, created_at
          FROM users WHERE ${where}
          ORDER BY created_at DESC
          LIMIT ? OFFSET ?
        `)
        .all(...params, limit, offset);
      const total = Number(
        db.prepare(`SELECT COUNT(*) AS c FROM users WHERE ${where}`).get(...params).c,
      );
      return { rows: rows.map(publicUser), total };
    },

    stats() {
      const weekAgo = new Date(Date.now() - 7 * DAY).toISOString();
      const total = Number(db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role = 'member'`).get().c);
      const week = Number(
        db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role = 'member' AND created_at >= ?`).get(weekAgo).c,
      );
      const group = (column) =>
        db
          .prepare(`SELECT COALESCE(NULLIF(${column}, ''), 'Not set') AS label, COUNT(*) AS count
                    FROM users WHERE role = 'member' GROUP BY label ORDER BY count DESC, label ASC`)
          .all()
          .map((r) => ({ label: r.label, count: Number(r.count) }));
      return {
        total,
        week,
        tracks: group("track"),
        years: group("year"),
        branches: group("branch"),
      };
    },

    allMembersForExport() {
      return db
        .prepare(`
          SELECT member_id, name, email, branch, year, track, github, motivation, created_at
          FROM users WHERE role = 'member' ORDER BY created_at DESC
        `)
        .all();
    },

    /* ---------------------------------------------------------- events */
    listEvents() {
      const rows = db
        .prepare(`
          SELECT e.*, (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id) AS registration_count
          FROM events e
          ORDER BY e.created_at DESC, e.id DESC
        `)
        .all();
      return rows.map((row) => publicEvent(row, row.registration_count));
    },

    getEvent(id) {
      const row = db.prepare(`SELECT * FROM events WHERE id = ?`).get(String(id));
      if (!row) return null;
      return publicEvent(row, eventCount(row.id));
    },

    createEvent(data) {
      const id = newEventId();
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO events (id, title, date, time, venue, description, status, form_url, sheet_url, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        data.title,
        data.date || "",
        data.time || "",
        data.venue || "",
        data.description || "",
        data.status || "open",
        data.formUrl || "",
        data.sheetUrl || "",
        now,
        now,
      );
      return this.getEvent(id);
    },

    updateEvent(id, patch) {
      const existing = db.prepare(`SELECT id FROM events WHERE id = ?`).get(String(id));
      if (!existing) return null;
      const map = {
        title: "title",
        date: "date",
        time: "time",
        venue: "venue",
        description: "description",
        status: "status",
        formUrl: "form_url",
        sheetUrl: "sheet_url",
      };
      const sets = [];
      const params = [];
      for (const [key, column] of Object.entries(map)) {
        if (Object.prototype.hasOwnProperty.call(patch, key)) {
          sets.push(`${column} = ?`);
          params.push(patch[key] == null ? "" : String(patch[key]));
        }
      }
      sets.push("updated_at = ?");
      params.push(new Date().toISOString());
      params.push(String(id));
      db.prepare(`UPDATE events SET ${sets.join(", ")} WHERE id = ?`).run(...params);
      return this.getEvent(id);
    },

    deleteEvent(id) {
      const existing = db.prepare(`SELECT id FROM events WHERE id = ?`).get(String(id));
      if (!existing) return false;
      db.exec("BEGIN");
      try {
        db.prepare(`DELETE FROM event_registrations WHERE event_id = ?`).run(String(id));
        db.prepare(`DELETE FROM events WHERE id = ?`).run(String(id));
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return true;
    },

    importEventRegistrations(eventId, registrants, { source = "csv", note = "" } = {}) {
      const event = db.prepare(`SELECT id FROM events WHERE id = ?`).get(String(eventId));
      if (!event) throw new Error("Event not found");
      const now = new Date().toISOString();
      const insert = db.prepare(`
        INSERT OR IGNORE INTO event_registrations (id, event_id, name, email, registered_at, sort_ts, source, answers, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      let added = 0;
      let skipped = 0;
      db.exec("BEGIN");
      try {
        for (const r of registrants) {
          const id = registrationId(String(eventId), r.sourceKey);
          const result = insert.run(
            id,
            String(eventId),
            r.name || "",
            r.email || "",
            r.registeredAt || "",
            r.sortTs || now,
            source,
            JSON.stringify(Array.isArray(r.answers) ? r.answers : []),
            now,
          );
          if (Number(result.changes) > 0) added += 1;
          else skipped += 1;
        }
        db.prepare(`UPDATE events SET last_synced_at = ?, last_sync_note = ?, updated_at = ? WHERE id = ?`).run(
          now,
          note,
          now,
          String(eventId),
        );
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return { added, skipped, total: registrants.length, registrationCount: eventCount(String(eventId)) };
    },

    listEventRegistrations(eventId, { q: search = "", limit = 25, offset = 0 } = {}) {
      const rows = db
        .prepare(`SELECT * FROM event_registrations WHERE event_id = ? ORDER BY sort_ts DESC, created_at DESC`)
        .all(String(eventId))
        .map(publicRegistration);
      const needle = String(search || "").trim().toLowerCase();
      const filtered = needle
        ? rows.filter((row) => {
            const hay = [row.name, row.email, ...row.answers.map((a) => `${a.label || ""} ${a.value || ""}`)]
              .join(" ")
              .toLowerCase();
            return hay.includes(needle);
          })
        : rows;
      return { rows: filtered.slice(offset, offset + limit), total: filtered.length };
    },

    allEventRegistrationsForExport(eventId) {
      return db
        .prepare(`SELECT * FROM event_registrations WHERE event_id = ? ORDER BY sort_ts DESC, created_at DESC`)
        .all(String(eventId))
        .map(publicRegistration);
    },
  };
}

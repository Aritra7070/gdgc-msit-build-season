import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { hashPassword, newMemberId } from "./security.js";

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
  };
}

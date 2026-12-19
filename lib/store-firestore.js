import { getFirestoreDb } from "./firebase.js";
import { hashPassword, hashToken, newMemberId } from "./security.js";

const DAY = 24 * 60 * 60 * 1000;
const USERS = "users";
const MEMBER_IDS = "memberIds";
const SESSIONS = "sessions";
const RATE_LIMITS = "rateLimits";

function emailKey(email) {
  return hashToken(String(email || "").trim().toLowerCase());
}

function isProduction() {
  return process.env.NODE_ENV === "production" || process.env.VERCEL === "1";
}

function resolveAdminConfig() {
  const raw = process.env.ADMIN_EMAILS || process.env.ADMIN_EMAIL || "admin@gdgcmsit.in";
  const emails = [...new Set(raw.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (!emails.length) emails.push("admin@gdgcmsit.in");
  const envPassword = process.env.ADMIN_PASSWORD;

  if (!envPassword && isProduction()) {
    throw new Error(
      "ADMIN_PASSWORD must be set in production. Refusing to seed organizer account with the default password.",
    );
  }

  return {
    emails,
    email: emails[0],
    password: envPassword || "GdgcAdmin!2026",
    usedDefaultPassword: !envPassword,
  };
}

function publicUser(docId, row) {
  if (!row) return null;
  return {
    id: docId,
    memberId: row.member_id,
    name: row.name,
    email: row.email,
    role: row.role,
    branch: row.branch ?? null,
    year: row.year ?? null,
    track: row.track ?? null,
    github: row.github ?? null,
    motivation: row.motivation ?? null,
    createdAt: row.created_at,
  };
}

/**
 * Firestore-backed store implementing the same contract as lib/db.js (SQLite),
 * safe for serverless deployments with an ephemeral filesystem (e.g. Vercel).
 */
export async function openFirestoreStore() {
  const db = getFirestoreDb();
  const { emails: adminEmails, email: adminEmail, password: adminPassword, usedDefaultPassword } = resolveAdminConfig();

  const usersCol = db.collection(USERS);
  const memberIdsCol = db.collection(MEMBER_IDS);
  const sessionsCol = db.collection(SESSIONS);
  const rateLimitsCol = db.collection(RATE_LIMITS);

  let seededAdmin = false;
  let cachedAdminHash = null;

  for (let i = 0; i < adminEmails.length; i += 1) {
    const email = adminEmails[i];
    const adminId = emailKey(email);
    const adminRef = usersCol.doc(adminId);
    const adminSnap = await adminRef.get();

    if (!adminSnap.exists) {
      if (!cachedAdminHash) cachedAdminHash = await hashPassword(adminPassword);
      try {
        await adminRef.create({
          member_id: i === 0 ? "GDGC-26-ADMIN" : `GDGC-26-ADMIN${i + 1}`,
          name: "Organizer Console",
          email,
          password_hash: cachedAdminHash,
          role: "admin",
          branch: null,
          year: null,
          track: null,
          github: null,
          motivation: null,
          created_at: new Date().toISOString(),
        });
        seededAdmin = true;
      } catch (error) {
        /* Another cold-start instance seeded the admin concurrently. */
        if (error?.code !== 6 && !String(error?.message || "").includes("ALREADY_EXISTS")) {
          throw error;
        }
      }
    }
  }

  return {
    driver: "firestore",
    seededAdmin,
    usedDefaultPassword,
    adminEmail,
    publicUser: (row) => (row ? publicUser(row.id, row) : null),

    async close() {
      /* Firestore Admin SDK manages connections automatically. */
    },

    async createMember({ name, email, passwordHash, branch, year, track, github, motivation }) {
      const normalizedEmail = String(email).trim().toLowerCase();
      const userId = emailKey(normalizedEmail);
      const userRef = usersCol.doc(userId);
      const createdAt = new Date().toISOString();

      for (let attempt = 0; attempt < 5; attempt += 1) {
        const memberId = newMemberId();
        const memberIdRef = memberIdsCol.doc(memberId);

        const result = await db.runTransaction(async (tx) => {
          const [existingUser, existingMemberId] = await Promise.all([
            tx.get(userRef),
            tx.get(memberIdRef),
          ]);

          if (existingUser.exists) {
            throw new Error("UNIQUE constraint failed: users.email");
          }
          if (existingMemberId.exists) {
            return null; // retry with a new random member ID
          }

          const record = {
            member_id: memberId,
            name,
            email: normalizedEmail,
            password_hash: passwordHash,
            role: "member",
            branch,
            year,
            track,
            github: github || null,
            motivation: motivation || null,
            created_at: createdAt,
          };

          tx.create(userRef, record);
          tx.create(memberIdRef, { user_id: userId, created_at: createdAt });
          return record;
        });

        if (result) {
          return publicUser(userId, result);
        }
      }

      throw new Error("Could not allocate a member id");
    },

    async findByEmail(email) {
      const id = emailKey(email);
      const snap = await usersCol.doc(id).get();
      if (!snap.exists) return null;
      return { id: snap.id, ...snap.data() };
    },

    async findById(id) {
      const snap = await usersCol.doc(String(id)).get();
      if (!snap.exists) return null;
      return { id: snap.id, ...snap.data() };
    },

    async createSession(userId, tokenHash, ip, userAgent) {
      const now = new Date();
      const expires = new Date(now.getTime() + 7 * DAY);
      await sessionsCol.doc(tokenHash).set({
        user_id: String(userId),
        created_at: now.toISOString(),
        expires_at: expires.toISOString(),
        ip: ip || null,
        user_agent: (userAgent || "").slice(0, 300),
      });
      return expires;
    },

    async sessionUser(tokenHash) {
      const snap = await sessionsCol.doc(tokenHash).get();
      if (!snap.exists) return null;
      const session = snap.data();
      if (new Date(session.expires_at).getTime() < Date.now()) {
        await sessionsCol.doc(tokenHash).delete().catch(() => {});
        return null;
      }
      const userSnap = await usersCol.doc(String(session.user_id)).get();
      if (!userSnap.exists) {
        await sessionsCol.doc(tokenHash).delete().catch(() => {});
        return null;
      }
      return publicUser(userSnap.id, userSnap.data());
    },

    async deleteSession(tokenHash) {
      await sessionsCol.doc(tokenHash).delete();
    },

    async pruneSessions() {
      const nowIso = new Date().toISOString();
      const snap = await sessionsCol.where("expires_at", "<", nowIso).limit(200).get();
      if (snap.empty) return;
      const batch = db.batch();
      for (const doc of snap.docs) batch.delete(doc.ref);
      await batch.commit();
    },

    async memberCount() {
      const snap = await usersCol.where("role", "==", "member").count().get();
      return Number(snap.data().count || 0);
    },

    async listMembers({ q: search = "", track = "", year = "", branch = "", limit = 25, offset = 0 }) {
      /* Query only by role (no composite index required) and filter/sort in memory. */
      const snap = await usersCol.where("role", "==", "member").get();
      const needle = search.toLowerCase();

      const filtered = [];
      for (const doc of snap.docs) {
        const d = doc.data();
        if (track && d.track !== track) continue;
        if (year && d.year !== year) continue;
        if (branch && d.branch !== branch) continue;
        if (needle) {
          const hay = `${d.name || ""} ${d.email || ""} ${d.member_id || ""}`.toLowerCase();
          if (!hay.includes(needle)) continue;
        }
        filtered.push(publicUser(doc.id, d));
      }

      filtered.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      return {
        rows: filtered.slice(offset, offset + limit),
        total: filtered.length,
      };
    },

    async stats() {
      const weekAgo = new Date(Date.now() - 7 * DAY).toISOString();
      const snap = await usersCol.where("role", "==", "member").get();

      let total = 0;
      let week = 0;
      const buckets = {
        track: new Map(),
        year: new Map(),
        branch: new Map(),
      };

      const bump = (map, raw) => {
        const label = raw && String(raw).trim() ? String(raw) : "Not set";
        map.set(label, (map.get(label) || 0) + 1);
      };

      for (const doc of snap.docs) {
        const d = doc.data();
        total += 1;
        if (d.created_at && d.created_at >= weekAgo) week += 1;
        bump(buckets.track, d.track);
        bump(buckets.year, d.year);
        bump(buckets.branch, d.branch);
      }

      const toSortedList = (map) =>
        Array.from(map.entries())
          .map(([label, count]) => ({ label, count }))
          .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

      return {
        total,
        week,
        tracks: toSortedList(buckets.track),
        years: toSortedList(buckets.year),
        branches: toSortedList(buckets.branch),
      };
    },

    async allMembersForExport() {
      const snap = await usersCol.where("role", "==", "member").get();
      const rows = snap.docs.map((doc) => doc.data());
      rows.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
      return rows;
    },

    /** Persistent, cross-instance rate limiter stored in Firestore. */
    async hitRateLimit(key, max, windowMs) {
      const ref = rateLimitsCol.doc(hashToken(key));
      const now = Date.now();
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        let start = now;
        let count = 1;
        if (snap.exists) {
          const data = snap.data();
          if (now - Number(data.start || 0) <= windowMs) {
            start = Number(data.start);
            count = Number(data.count || 0) + 1;
          }
        }
        tx.set(ref, { start, count, expires_at: start + windowMs });
        return {
          allowed: count <= max,
          retryAfter: Math.max(1, Math.ceil((start + windowMs - now) / 1000)),
        };
      });
    },

    async clearRateLimit(key) {
      await rateLimitsCol.doc(hashToken(key)).delete().catch(() => {});
    },
  };
}

import { getFirestoreDb } from "./firebase.js";
import { hashPassword, hashToken, newMemberId, newEventId, registrationId } from "./security.js";

const DAY = 24 * 60 * 60 * 1000;
const USERS = "users";
const MEMBER_IDS = "memberIds";
const SESSIONS = "sessions";
const RATE_LIMITS = "rateLimits";
const EVENTS = "events";
const EVENT_REGISTRATIONS = "eventRegistrations";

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

function publicEvent(id, d, count) {
  if (!d) return null;
  return {
    id,
    title: d.title || "",
    date: d.date || "",
    time: d.time || "",
    venue: d.venue || "",
    description: d.description || "",
    status: d.status || "open",
    formUrl: d.form_url || "",
    sheetUrl: d.sheet_url || "",
    createdAt: d.created_at || "",
    updatedAt: d.updated_at || "",
    lastSyncedAt: d.last_synced_at || null,
    lastSyncNote: d.last_sync_note || "",
    registrationCount: Number(count) || 0,
  };
}

function publicRegistration(id, d) {
  if (!d) return null;
  return {
    id,
    eventId: d.event_id || "",
    name: d.name || "",
    email: d.email || "",
    registeredAt: d.registered_at || "",
    sortTs: d.sort_ts || "",
    source: d.source || "csv",
    answers: Array.isArray(d.answers) ? d.answers : [],
    createdAt: d.created_at || "",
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
  const eventsCol = db.collection(EVENTS);
  const eventRegsCol = db.collection(EVENT_REGISTRATIONS);

  async function eventRegistrationCount(eventId) {
    const snap = await eventRegsCol.where("event_id", "==", String(eventId)).count().get();
    return Number(snap.data().count || 0);
  }

  async function fetchEvent(id) {
    const snap = await eventsCol.doc(String(id)).get();
    if (!snap.exists) return null;
    return publicEvent(snap.id, snap.data(), await eventRegistrationCount(snap.id));
  }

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

    /* ---------------------------------------------------------- events */
    async listEvents() {
      const snap = await eventsCol.orderBy("created_at", "desc").get();
      const events = [];
      for (const doc of snap.docs) {
        events.push(publicEvent(doc.id, doc.data(), await eventRegistrationCount(doc.id)));
      }
      return events;
    },

    async getEvent(id) {
      return fetchEvent(id);
    },

    async createEvent(data) {
      const id = newEventId();
      const now = new Date().toISOString();
      const record = {
        title: data.title,
        date: data.date || "",
        time: data.time || "",
        venue: data.venue || "",
        description: data.description || "",
        status: data.status || "open",
        form_url: data.formUrl || "",
        sheet_url: data.sheetUrl || "",
        created_at: now,
        updated_at: now,
        last_synced_at: null,
        last_sync_note: "",
      };
      await eventsCol.doc(id).create(record);
      return publicEvent(id, record, 0);
    },

    async updateEvent(id, patch) {
      const ref = eventsCol.doc(String(id));
      const snap = await ref.get();
      if (!snap.exists) return null;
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
      const updates = { updated_at: new Date().toISOString() };
      for (const [key, field] of Object.entries(map)) {
        if (Object.prototype.hasOwnProperty.call(patch, key)) {
          updates[field] = patch[key] == null ? "" : String(patch[key]);
        }
      }
      await ref.update(updates);
      return fetchEvent(id);
    },

    async deleteEvent(id) {
      const ref = eventsCol.doc(String(id));
      const snap = await ref.get();
      if (!snap.exists) return false;
      const regs = await eventRegsCol.where("event_id", "==", String(id)).get();
      for (let i = 0; i < regs.docs.length; i += 400) {
        const batch = db.batch();
        for (const doc of regs.docs.slice(i, i + 400)) batch.delete(doc.ref);
        await batch.commit();
      }
      await ref.delete();
      return true;
    },

    async importEventRegistrations(eventId, registrants, { source = "csv", note = "" } = {}) {
      const eventRef = eventsCol.doc(String(eventId));
      const eventSnap = await eventRef.get();
      if (!eventSnap.exists) throw new Error("Event not found");
      const now = new Date().toISOString();
      let added = 0;
      let skipped = 0;
      const seen = new Set();
      const CHUNK = 200;
      for (let i = 0; i < registrants.length; i += CHUNK) {
        const chunk = [];
        for (const r of registrants.slice(i, i + CHUNK)) {
          const refId = registrationId(String(eventId), r.sourceKey);
          if (seen.has(refId)) {
            skipped += 1;
            continue;
          }
          seen.add(refId);
          chunk.push({ r, refId });
        }
        if (!chunk.length) continue;
        const refs = chunk.map(({ refId }) => eventRegsCol.doc(refId));
        const snaps = await db.getAll(...refs);
        const batch = db.batch();
        let writes = 0;
        chunk.forEach(({ r }, idx) => {
          if (snaps[idx] && snaps[idx].exists) {
            skipped += 1;
            return;
          }
          batch.set(refs[idx], {
            event_id: String(eventId),
            name: r.name || "",
            email: r.email || "",
            registered_at: r.registeredAt || "",
            sort_ts: r.sortTs || now,
            source,
            answers: Array.isArray(r.answers) ? r.answers : [],
            created_at: now,
          });
          added += 1;
          writes += 1;
        });
        if (writes > 0) await batch.commit();
      }
      await eventRef.update({ last_synced_at: now, last_sync_note: note, updated_at: now });
      return { added, skipped, total: registrants.length, registrationCount: await eventRegistrationCount(String(eventId)) };
    },

    async listEventRegistrations(eventId, { q: search = "", limit = 25, offset = 0 } = {}) {
      const snap = await eventRegsCol.where("event_id", "==", String(eventId)).get();
      const needle = String(search || "").trim().toLowerCase();
      const rows = [];
      for (const doc of snap.docs) {
        const row = publicRegistration(doc.id, doc.data());
        if (needle) {
          const hay = [row.name, row.email, ...row.answers.map((a) => `${a.label || ""} ${a.value || ""}`)]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(needle)) continue;
        }
        rows.push(row);
      }
      rows.sort((a, b) => String(b.sortTs).localeCompare(String(a.sortTs)) || String(b.createdAt).localeCompare(String(a.createdAt)));
      return { rows: rows.slice(offset, offset + limit), total: rows.length };
    },

    async allEventRegistrationsForExport(eventId) {
      const snap = await eventRegsCol.where("event_id", "==", String(eventId)).get();
      const rows = snap.docs.map((doc) => publicRegistration(doc.id, doc.data()));
      rows.sort((a, b) => String(b.sortTs).localeCompare(String(a.sortTs)) || String(b.createdAt).localeCompare(String(a.createdAt)));
      return rows;
    },
  };
}

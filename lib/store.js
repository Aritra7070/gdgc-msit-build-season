import path from "node:path";
import { fileURLToPath } from "node:url";
import { hasFirebaseConfig } from "./firebase.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DB_PATH = path.join(__dirname, "..", "data", "gdgc.db");

let storePromise = null;

/**
 * Selects the data store based on environment:
 * - Firestore when Firebase credentials are configured (or DB_DRIVER=firestore)
 * - Local SQLite (node:sqlite) for local development / Docker
 *
 * On Vercel, Firebase credentials are mandatory so ephemeral SQLite is never used silently.
 */
export function getStore() {
  if (!storePromise) {
    storePromise = initStore().catch((error) => {
      storePromise = null;
      throw error;
    });
  }
  return storePromise;
}

async function initStore() {
  const forcedDriver = String(process.env.DB_DRIVER || "").toLowerCase();
  const useFirestore =
    forcedDriver === "firestore" ||
    (forcedDriver !== "sqlite" && hasFirebaseConfig());

  if (useFirestore) {
    const { openFirestoreStore } = await import("./store-firestore.js");
    return openFirestoreStore();
  }

  if (process.env.VERCEL === "1") {
    throw new Error(
      "Firebase credentials are required on Vercel. Set FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY.",
    );
  }

  const { openStore } = await import("./db.js");
  const dbPath = process.env.DB_PATH || DEFAULT_DB_PATH;
  const sqliteStore = await openStore(dbPath);
  return {
    ...sqliteStore,
    driver: "sqlite",
    dbPath,
    async close() {
      try {
        sqliteStore.db.close();
      } catch {
        /* already closed */
      }
    },
  };
}

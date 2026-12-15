import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { attachDatabasePool } from "@vercel/functions";
import { migrate } from "./migrations";

// Neon-Empfehlung für Vercel (Fluid Compute): node-postgres mit Pool und attachDatabasePool,
// damit inaktive Verbindungen vor dem Suspend der Funktion sauber geschlossen werden.

const globalForDb = globalThis as unknown as {
  __ideenboardPool?: Pool;
  __ideenboardMigrated?: Promise<void>;
};

function findConnectionString(): string {
  const env = process.env;
  const direct = env.DATABASE_URL || env.POSTGRES_URL;
  if (direct) return direct;
  // Die Neon-Integration kann die Variablen mit einem Präfix anlegen (z. B. STORAGE_DATABASE_URL).
  const prefixed = Object.keys(env)
    .filter((key) => /_DATABASE_URL$/.test(key) || /_POSTGRES_URL$/.test(key))
    .sort()
    .map((key) => env[key])
    .find(Boolean);
  if (prefixed) return prefixed;
  throw new Error(
    "DATABASE_URL ist nicht gesetzt. Auf Vercel: Neon-Integration mit dem Projekt verbinden. Lokal: `vercel env pull .env.local`.",
  );
}

function poolConfig() {
  const url = new URL(findConnectionString());
  const isLocal = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  const sslmode = url.searchParams.get("sslmode");
  // sslmode/channel_binding selbst setzen statt pg-connection-string interpretieren zu lassen
  // (vermeidet die SSL-Mode-Warnung von pg und erzwingt eine geprüfte TLS-Verbindung).
  for (const key of ["sslmode", "channel_binding", "uselibpqcompat", "sslrootcert"]) url.searchParams.delete(key);
  const ssl = sslmode === "disable" || (isLocal && !sslmode) ? false : { rejectUnauthorized: true };
  return {
    connectionString: url.toString(),
    ssl,
    max: 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
  };
}

function getPool(): Pool {
  if (!globalForDb.__ideenboardPool) {
    const pool = new Pool(poolConfig());
    pool.on("error", (err) => console.error("[db] Fehler einer inaktiven Verbindung", err));
    attachDatabasePool(pool);
    globalForDb.__ideenboardPool = pool;
  }
  return globalForDb.__ideenboardPool;
}

async function ready(): Promise<Pool> {
  const pool = getPool();
  if (!globalForDb.__ideenboardMigrated) {
    globalForDb.__ideenboardMigrated = migrate(pool).catch((err) => {
      globalForDb.__ideenboardMigrated = undefined;
      throw err;
    });
  }
  await globalForDb.__ideenboardMigrated;
  return pool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
  const pool = await ready();
  return pool.query<T>(text, params);
}

export async function transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const pool = await ready();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

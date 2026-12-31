// Falkirk Works Orders - Cloudflare Worker backend
// Serves the app from /public and handles POST /actions (the app's save/load API).
// Data is stored in Cloudflare D1 (binding name: DB). The table is created
// automatically on first use, so there is no separate database setup step.

const COLLECTIONS = new Set([
  "bulky_jobs",
  "fleet_vehicles",
  "route_settings",
  "email_drafts",
  "infraspeak_settings",
  "parser_rules",
]);

let schemaReady = null;
function ensureSchema(db) {
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.batch([
        db.prepare(
          `CREATE TABLE IF NOT EXISTS records (
             seq INTEGER PRIMARY KEY AUTOINCREMENT,
             id TEXT NOT NULL UNIQUE,
             collection TEXT NOT NULL,
             idempotency_key TEXT,
             value TEXT NOT NULL,
             created_at TEXT NOT NULL DEFAULT (datetime('now')),
             updated_at TEXT NOT NULL DEFAULT (datetime('now'))
           )`
        ),
        db.prepare(
          `CREATE UNIQUE INDEX IF NOT EXISTS idx_records_idem
             ON records(collection, idempotency_key)
             WHERE idempotency_key IS NOT NULL`
        ),
        db.prepare(
          `CREATE INDEX IF NOT EXISTS idx_records_collection
             ON records(collection, seq)`
        ),
      ]);
    })().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extraHeaders },
  });
}

// The app reads { data: ... } on success and { error: "..." } on failure,
// and shows the error text to the user. Action errors therefore return
// HTTP 200 with an error field, so the real message is displayed.
const ok = (data) => json({ data });
const fail = (message) => json({ error: String(message || "Something went wrong") });

function parseValue(row) {
  if (!row) return null;
  let value = {};
  try { value = JSON.parse(row.value); } catch { value = {}; }
  return { id: row.id, value };
}

function encodeCursor(row) { return String(row.seq); }
function decodeCursor(cursor) {
  const seq = parseInt(cursor, 10);
  return Number.isFinite(seq) ? seq : null;
}

async function handleAction(request, env) {
  if (!env.DB) {
    return fail("Database not connected yet. Add a D1 database binding named DB to this Worker (see README-DEPLOY.md).");
  }
  let payload;
  try { payload = await request.json(); } catch { return fail("Invalid request."); }
  const action = payload && payload.action;
  const args = (payload && payload.args) || {};

  // Infraspeak is not wired up on this backend yet. Returning this exact
  // wording makes the app show its built-in simulated preview instead of
  // an error. Manual paste keeps working as normal.
  if (action === "infraspeak_test" || action === "infraspeak_pull") {
    return fail("Infraspeak not implemented on this backend yet.");
  }

  const collection = args.collection;
  if (!COLLECTIONS.has(collection)) return fail("Unknown collection: " + collection);

  const db = env.DB;
  await ensureSchema(db);

  if (action === "records.list") {
    const limit = Math.min(Math.max(parseInt(args.limit, 10) || 100, 1), 100);
    const cursor = args.cursor ? decodeCursor(args.cursor) : null;
    let stmt;
    if (cursor) {
      stmt = db.prepare(
        `SELECT seq, id, value FROM records
          WHERE collection = ? AND seq > ?
          ORDER BY seq ASC LIMIT ?`
      ).bind(collection, cursor, limit + 1);
    } else {
      stmt = db.prepare(
        `SELECT seq, id, value FROM records
          WHERE collection = ? ORDER BY seq ASC LIMIT ?`
      ).bind(collection, limit + 1);
    }
    const { results } = await stmt.all();
    const rows = results || [];
    const page = rows.slice(0, limit);
    return ok({
      records: page.map(parseValue),
      next_cursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null,
    });
  }

  if (action === "records.create") {
    const value = args.value;
    if (!value || typeof value !== "object" || Array.isArray(value)) return fail("Missing record value.");
    const idem = args.idempotency_key ? String(args.idempotency_key).slice(0, 300) : null;
    if (idem) {
      const existing = await db.prepare(
        "SELECT id, value FROM records WHERE collection = ? AND idempotency_key = ?"
      ).bind(collection, idem).first();
      if (existing) return ok(parseValue(existing));
    }
    // Server-side duplicate guard for council work orders. The browser also
    // checks imports, but this protects against retries and repeated uploads.
    if (collection === "bulky_jobs") {
      const systemId = String(value.systemId || value.worksOrder || value.wo || "").trim();
      const ref = String(value.ref || value.jobId || "").trim();
      let duplicate = null;
      if (systemId) duplicate = await db.prepare(
        `SELECT id, value FROM records WHERE collection = ? AND json_extract(value, '$.systemId') = ? LIMIT 1`
      ).bind(collection, systemId).first();
      if (!duplicate && ref) duplicate = await db.prepare(
        `SELECT id, value FROM records WHERE collection = ? AND json_extract(value, '$.ref') = ? LIMIT 1`
      ).bind(collection, ref).first();
      if (duplicate) return ok({ ...parseValue(duplicate), duplicate: true, duplicateReason: systemId ? "Work order/system ID already exists" : "Council job reference already exists" });
    }
    const id = crypto.randomUUID();
    try {
      await db.prepare(
        "INSERT INTO records (id, collection, idempotency_key, value) VALUES (?, ?, ?, ?)"
      ).bind(id, collection, idem, JSON.stringify(value)).run();
    } catch (err) {
      if (idem) {
        const existing = await db.prepare(
          "SELECT id, value FROM records WHERE collection = ? AND idempotency_key = ?"
        ).bind(collection, idem).first();
        if (existing) return ok(parseValue(existing));
      }
      throw err;
    }
    return ok({ id, value });
  }

  if (action === "records.replace") {
    const id = args.id ? String(args.id) : "";
    const value = args.value;
    if (!id) return fail("Missing record id.");
    if (!value || typeof value !== "object" || Array.isArray(value)) return fail("Missing record value.");
    const result = await db.prepare(
      `INSERT INTO records (id, collection, idempotency_key, value)
       VALUES (?, ?, NULL, ?)
       ON CONFLICT(id) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
       WHERE records.collection = excluded.collection`
    ).bind(id, collection, JSON.stringify(value)).run();
    if (!result.meta || result.meta.changes < 1) {
      return fail("Record was not found in this collection; nothing was updated.");
    }
    return ok({ id, value });
  }

  if (action === "records.delete") {
    const id = args.id ? String(args.id) : "";
    if (!id) return fail("Missing record id.");
    const res = await db.prepare(
      "DELETE FROM records WHERE id = ? AND collection = ?"
    ).bind(id, collection).run();
    return ok({ ok: true, deleted: (res.meta && res.meta.changes) || 0 });
  }

  // Explicit bulk clear for the app's Clear All control. This only clears the
  // selected collection in this Falkirk D1 database.
  if (action === "records.clear") {
    const res = await db.prepare(
      "DELETE FROM records WHERE collection = ?"
    ).bind(collection).run();
    return ok({ ok: true, deleted: (res.meta && res.meta.changes) || 0, collection });
  }

  return fail("Unknown action: " + action);
}

async function handleBackup(request, env) {
  await ensureSchema(env.DB);
  if (request.method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT id, collection, idempotency_key, value, created_at, updated_at FROM records ORDER BY seq ASC"
    ).all();
    return json({ format: "falkirk-works-orders-backup", version: 1, exportedAt: new Date().toISOString(), records: results || [] }, 200, {
      "content-disposition": `attachment; filename="falkirk-works-orders-backup-${new Date().toISOString().slice(0,10)}.json"`
    });
  }
  if (request.method !== "POST") return json({ error: "Use GET to export or POST to restore." }, 405);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Backup file is not valid JSON." }, 400); }
  if (body?.format !== "falkirk-works-orders-backup" || !Array.isArray(body.records)) return json({ error: "This is not a recognised Falkirk Works Orders backup." }, 400);
  if (body.records.length > 50000) return json({ error: "Backup contains too many records." }, 400);
  const allowed = new Set([...COLLECTIONS, "parser_rules"]);
  let restored = 0, skipped = 0;
  for (let offset = 0; offset < body.records.length; offset += 50) {
    const batch = [];
    for (const row of body.records.slice(offset, offset + 50)) {
      if (!row || typeof row.id !== "string" || !allowed.has(row.collection) || typeof row.value !== "string") { skipped++; continue; }
      batch.push(env.DB.prepare(
        `INSERT INTO records (id, collection, idempotency_key, value, created_at, updated_at)
         VALUES (?, ?, ?, ?, COALESCE(?, datetime('now')), datetime('now'))
         ON CONFLICT(id) DO UPDATE SET collection=excluded.collection, value=excluded.value, updated_at=datetime('now')`
      ).bind(row.id, row.collection, null, row.value, row.created_at || null));
      restored++;
    }
    if (batch.length) await env.DB.batch(batch);
  }
  return json({ ok: true, restored, skipped, mode: "merge", message: "Backup merged. Existing records not present in the backup were left untouched." });
}

function isAuthorised(request, env) {
  // Password protection is mandatory: never expose council job data publicly.
  // Username can be anything; only the APP_PASSWORD secret is checked.
  if (!env.APP_PASSWORD) return false;
  const header = request.headers.get("authorization") || "";
  if (!header.startsWith("Basic ")) return false;
  let decoded = "";
  try { decoded = atob(header.slice(6)); } catch { return false; }
  const password = decoded.slice(decoded.indexOf(":") + 1);
  if (password.length !== env.APP_PASSWORD.length) return false;
  let diff = 0;
  for (let i = 0; i < password.length; i++) diff |= password.charCodeAt(i) ^ env.APP_PASSWORD.charCodeAt(i);
  return diff === 0;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      if (!env.DB) {
        return json({ ok: false, app: "falkirk-works-orders", database: "NOT CONNECTED - add D1 binding DB" }, 503);
      }
      try {
        // Verify D1 is actually reachable, not merely that a binding exists.
        await env.DB.prepare("SELECT 1 AS ok").first();
        return json({ ok: true, app: "falkirk-works-orders", database: "connected" });
      } catch {
        return json({ ok: false, app: "falkirk-works-orders", database: "ERROR - D1 query failed" }, 503);
      }
    }

    if (!env.APP_PASSWORD) {
      return json({ error: "APP_PASSWORD is not configured. Set it with: npx wrangler secret put APP_PASSWORD" }, 503);
    }

    if (!isAuthorised(request, env)) {
      return new Response("Password required", {
        status: 401,
        headers: { "WWW-Authenticate": 'Basic realm="Falkirk Works Orders", charset="UTF-8"' },
      });
    }

    if (url.pathname === "/api/backup") {
      if (!env.DB) return json({ error: "Database is not connected." }, 503);
      try { return await handleBackup(request, env); }
      catch (err) { return json({ error: "Backup operation failed: " + (err?.message || String(err)) }, 500); }
    }

    if (url.pathname === "/actions" || url.pathname === "/api/actions") {
      if (request.method !== "POST") return fail("Use POST.");
      try {
        return await handleAction(request, env);
      } catch (err) {
        return fail("Save failed: " + (err && err.message ? err.message : String(err)));
      }
    }

    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Not found", { status: 404 });
  },
};

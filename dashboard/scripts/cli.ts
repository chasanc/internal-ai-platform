// Usage:
//   node scripts/cli.ts init            admin DATABASE_URL + DASHBOARD_DB_PASSWORD: role, schema, table, admin/admin (must change)
//   node scripts/cli.ts reset-password  DASHBOARD_DATABASE_URL (the dashboard role): new random password, all sessions ended
//   node scripts/cli.ts gateway-key     LITELLM_MASTER_KEY (+ GATEWAY_URL): issues the route-limited key the dashboard reads with
import { randomBytes } from "node:crypto";
import pg from "pg";
import { DEFAULT_PASSWORD, USERNAME } from "../lib/auth.ts";
import { generatePassword, hashPassword } from "../lib/password.ts";
import { connect, pgStore } from "../lib/store.ts";

const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
};

const show = (password: string) =>
  console.log(`\nDashboard password (shown once, store it now):\n\n  ${password}\n`);

async function init() {
  const admin = new pg.Client({ connectionString: need("DATABASE_URL") });
  await admin.connect();
  try {
    const exists = (await admin.query("select 1 from pg_roles where rolname = 'dashboard'")).rowCount;
    const verb = exists ? "alter role dashboard with" : "create role dashboard";
    const { rows } = await admin.query(`select format('${verb} login password %L', $1::text) as q`, [
      need("DASHBOARD_DB_PASSWORD"),
    ]);
    await admin.query(rows[0].q);
    await admin.query(`
      create schema if not exists dashboard;
      create table if not exists dashboard.auth (
        id int primary key check (id = 1),
        password_hash text not null,
        session_secret text not null,
        session_version int not null default 1,
        must_change boolean not null default false,
        updated_at timestamptz not null default now()
      );
      revoke all on schema dashboard from public;
      grant usage on schema dashboard to dashboard;
      grant select, update on dashboard.auth to dashboard;
    `);
    const inserted = await admin.query(
      "insert into dashboard.auth (id, password_hash, session_secret, must_change) values (1, $1, $2, true) on conflict do nothing",
      [await hashPassword(DEFAULT_PASSWORD), randomBytes(32).toString("base64url")],
    );
    if (inserted.rowCount) {
      console.log(`Initialised. Sign in as ${USERNAME} / ${DEFAULT_PASSWORD}; you must choose a new password at first login.`);
      console.log("Do this before the dashboard is reachable by anyone else.");
    } else console.log("Already initialised, password unchanged. Use reset-password if it was lost.");
  } finally {
    await admin.end();
  }
}

async function resetPassword() {
  const pool = connect(need("DASHBOARD_DATABASE_URL"));
  try {
    const password = generatePassword();
    await pgStore(pool).setPassword(await hashPassword(password));
    show(password);
    console.log("Every open session was signed out.");
  } finally {
    await pool.end();
  }
}

/** Issues the dashboard's route-limited gateway key with the master key (used here once, never by the running app). */
async function gatewayKey() {
  const res = await fetch(`${process.env.GATEWAY_URL ?? "http://127.0.0.1:4000"}/key/generate`, {
    method: "POST",
    headers: { authorization: `Bearer ${need("LITELLM_MASTER_KEY")}`, "content-type": "application/json" },
    body: JSON.stringify({
      key_alias: "dashboard",
      allowed_routes: ["/health/readiness", "/model/info", "/get/config/callbacks", "/spend/logs/v2"],
    }),
  });
  if (!res.ok) throw new Error(`gateway answered ${res.status}; the alias "dashboard" may exist already (delete that key first)`);
  const { key } = (await res.json()) as { key: string };
  console.log(`\nDashboard gateway key (shown once). Put it in .env as DASHBOARD_GATEWAY_KEY, then restart the dashboard:\n\n  ${key}\n`);
}

const commands: Record<string, () => Promise<void>> = { init, "reset-password": resetPassword, "gateway-key": gatewayKey };
const run = commands[process.argv[2] ?? ""];
if (!run) {
  console.error("usage: cli.ts init | reset-password | gateway-key");
  process.exit(2);
}
run().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});

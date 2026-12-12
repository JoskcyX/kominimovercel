/**
 * Pre-flight check:  npm run check:env
 * Validates environment variables, then (if they look right) tests the database, the migration
 * state, the least-privilege role, Neon Auth's signing keys and object storage. Prints no secrets.
 */
import { existsSync } from "node:fs";
import pg from "pg";

for (const f of [".env.local", ".env"]) if (existsSync(f)) process.loadEnvFile(f);

const { serverEnv, storageConfigured } = await import("../src/server/env");
let failed = false;
const ok = (m: string) => console.log(`  ✓ ${m}`);
const bad = (m: string) => {
  failed = true;
  console.log(`  ✗ ${m}`);
};
const warn = (m: string) => console.log(`  ! ${m}`);

console.log("Environment");
let env: ReturnType<typeof serverEnv> | undefined;
try {
  env = serverEnv();
  ok("required variables are present and well-formed");
} catch (e) {
  bad((e as Error).message);
}

if (env) {
  for (const k of [
    "VITE_NEON_AUTH_URL",
    "VITE_SITE_URL",
    "VITE_CONTACT_EMAIL",
    "VITE_LEGAL_ENTITY",
  ]) {
    if (process.env[k]) ok(`${k} set`);
    else warn(`${k} is empty (legal pages and metadata look better with it set)`);
  }
  if (!env.CRON_SECRET) warn("CRON_SECRET not set — the idle-class job will refuse to run");
  if (!env.DAILY_API_KEY) warn("DAILY_API_KEY not set — live video is disabled");
  if (!env.PAYSTACK_SECRET_KEY) warn("PAYSTACK_SECRET_KEY not set — checkout is off (Pro and paid courses can't be bought)");
  else {
    ok(`Paystack ${env.PAYSTACK_SECRET_KEY.startsWith("sk_live_") ? "LIVE" : "TEST"} key present`);
    if (!env.PAYSTACK_PRO_PLAN_CODE) warn("PAYSTACK_PRO_PLAN_CODE not set — paid courses work, but Pro checkout is off");
    if (!env.PAYSTACK_WEBHOOK_SECRET) warn("PAYSTACK_WEBHOOK_SECRET not set — using Paystack's older X-Paystack-Signature (still secure; see docs/PAYMENTS.md)");
    if (!env.APP_URL) warn("APP_URL not set — Paystack will send buyers back to this server's own address; set it to your public https URL");
    else if (env.PAYSTACK_SECRET_KEY.startsWith("sk_live_") && !/^https:\/\//.test(env.APP_URL))
      bad("APP_URL must be https:// when using a live Paystack key");
  }
  if (storageConfigured()) ok("object storage credentials present");
  else warn("object storage not configured — file uploads are disabled");

  console.log("\nDatabase");
  const client = new pg.Client({
    connectionString: process.env["DATABASE_URL_MIGRATIONS"] ?? env.DATABASE_URL,
  });
  try {
    await client.connect();
    ok("connected");
    const mig = await client
      .query("SELECT count(*)::int AS n FROM public.schema_migrations")
      .catch(() => null);
    if (mig && mig.rows[0].n > 0) ok(`${mig.rows[0].n} migration(s) applied`);
    else bad("no migrations applied — run `npm run db:migrate`");
    const role = await client.query(
      "SELECT rolcanlogin, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'app_runtime'",
    );
    if (!role.rowCount) bad("role app_runtime missing — run migrations");
    else if (role.rows[0].rolbypassrls || role.rows[0].rolsuper)
      bad("app_runtime must NOT bypass RLS or be a superuser");
    else ok("app_runtime role exists with no RLS bypass");
    // A role created in the Neon Console can be made a member of neon_superuser, which would hand it
    // broad inherited privileges and defeat least-privilege. It must have NO powerful memberships.
    const member = await client.query(
      `SELECT r.rolname FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid JOIN pg_roles u ON u.oid = m.member WHERE u.rolname = 'app_runtime'`,
    );
    if (member.rowCount)
      bad(
        `app_runtime is a member of: ${member.rows.map((r) => r.rolname).join(", ")} — remove it (REVOKE … FROM app_runtime) and create the role with SQL, not the console`,
      );
    else ok("app_runtime has no inherited role memberships");
    const rls = await client.query(
      "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public' AND NOT rowsecurity AND tablename <> 'schema_migrations'",
    );
    if (rls.rows[0].n === 0) ok("row-level security enabled on every table");
    else bad(`${rls.rows[0].n} table(s) without RLS`);
  } catch (e) {
    bad(`database: ${(e as Error).message}`);
  } finally {
    await client.end().catch(() => undefined);
  }

  console.log("\nApp connection (the same path the running app uses)");
  const major = Number(process.versions.node.split(".")[0]);
  if (major < 22)
    warn(
      `Node ${process.versions.node}: Node 22+ is recommended (older versions fall back to the "ws" package)`,
    );
  else ok(`Node ${process.versions.node}`);
  if (/channel_binding=require/i.test(env.DATABASE_URL))
    warn(
      "DATABASE_URL contains channel_binding=require — remove it (Neon's serverless driver may fail with it)",
    );
  if (/ep-xxxx|:password@/.test(env.DATABASE_URL))
    bad("DATABASE_URL still looks like the .env.example placeholder");
  try {
    const { withDb, sql } = await import("../src/server/db");
    const row = await withDb({}, (tx) =>
      tx.one<{ who: string; tables: number }>(
        sql`SELECT current_user AS who, (SELECT count(*) FROM pg_tables WHERE schemaname = 'public')::int AS tables`,
      ),
    );
    if (row?.who === "app_runtime")
      ok(`connected; running as least-privilege role "${row.who}" (${row.tables} tables)`);
    else bad(`connected but running as "${row?.who}", not app_runtime`);
  } catch (e) {
    bad(
      `cannot connect the way the app does: ${(e as Error).message}  (the exact cause is printed above as "[server] …")`,
    );
  }

  console.log("\nNeon Auth");
  try {
    const jwksUrl = env.NEON_AUTH_JWKS_URL ?? `${env.NEON_AUTH_BASE_URL}/.well-known/jwks.json`;
    const res = await fetch(jwksUrl);
    const keys = res.ok ? (((await res.json()) as { keys?: unknown[] }).keys?.length ?? 0) : 0;
    if (keys > 0) ok(`signing keys reachable (${keys})`);
    else bad(`JWKS not reachable at ${jwksUrl} (HTTP ${res.status}) — check NEON_AUTH_BASE_URL`);
  } catch (e) {
    bad(`auth: ${(e as Error).message}`);
  }
}

console.log(failed ? "\nSome checks failed." : "\nAll good.");
process.exit(failed ? 1 : 0);

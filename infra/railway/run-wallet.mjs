import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const children = new Set();
const environment = { ...process.env, API_BIND: "127.0.0.1", PORT: process.env.PORT ?? "8080" };
if (!environment.WALLET_ORIGIN && environment.RAILWAY_PUBLIC_DOMAIN) {
  environment.WALLET_ORIGIN = `https://${environment.RAILWAY_PUBLIC_DOMAIN}`;
}
if (environment.SUPABASE_DB_CA_PEM) {
  const path = join(mkdtempSync(join(tmpdir(), "veilcard-ca-")), "supabase.pem");
  writeFileSync(path, environment.SUPABASE_DB_CA_PEM, { mode: 0o600 });
  const ca = new URL(environment.DATABASE_URL);
  ca.searchParams.set("sslmode", "require");
  ca.searchParams.set("sslaccept", "strict");
  ca.searchParams.set("sslcert", path);
  environment.DATABASE_URL = ca.toString();
}

function start(program, args, env = environment) {
  const child = spawn(program, args, { stdio: "inherit", env });
  children.add(child);
  child.once("exit", () => children.delete(child));
  return child;
}

let stopping = false;
function stop(status) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  process.exitCode = status;
}
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => stop(0));

const migration = start("node", ["node_modules/prisma/build/index.js", "migrate", "deploy"]);
const [migrationStatus] = await once(migration, "exit");
if (!stopping) {
  if (migrationStatus !== 0) throw new Error("Wallet database migration failed");
  const services = [
    start("node", ["dist/main.js"]),
    start("node", ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "3000"]),
    start("caddy", ["run", "--config", "infra/railway/Caddyfile", "--adapter", "caddyfile"]),
  ];
  await Promise.race(services.map(child => once(child, "exit").catch(() => [])));
  stop(1);
}

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";

const upstream = ".upstream/hyperswitch";
const tag = "v1.131.0";
const commit = "6eaaaa2f42831ffe57931a3ab175397a24afb413";
function git(args, capture = false) {
  const result = spawnSync("git", args, { encoding: "utf-8", stdio: capture ? "pipe" : "inherit" });
  if (result.status !== 0) throw new Error(`git ${args[0]} failed`);
  return result.stdout?.trim();
}
if (!existsSync(".env")) {
  const secret = () => randomBytes(32).toString("hex");
  const config = {
    WALLET_DB_PASSWORD: secret(), HYPER_DB_PASSWORD: secret(), HYPER_ADMIN_KEY: secret(),
    HYPER_MASTER_KEY: secret(), HYPER_JWT_SECRET: secret(), HYPER_HASH_KEY: secret(),
    WALLET_ENCRYPTION_KEY: secret(), WALLET_BOOTSTRAP_TOKEN: secret(),
    WALLET_ORIGIN: "https://localhost:8443",
  };
  writeFileSync(".env", Object.entries(config).map(([key, value]) => `${key}=${value}`).join("\n") + "\n", { flag: "wx", mode: 0o600 });
  console.log("Created .env with independent random secrets.");
}
if (!process.argv.includes("--env-only")) {
  if (!existsSync(`${upstream}/config/docker_compose.toml`)) {
    mkdirSync(".upstream", { recursive: true });
    git(["clone", "--depth", "1", "--branch", tag, "https://github.com/juspay/hyperswitch.git", upstream]);
  }
  if (git(["-C", upstream, "rev-parse", "HEAD"], true) !== commit) throw new Error("Unexpected Hyperswitch revision");
}

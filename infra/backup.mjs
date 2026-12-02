import { spawnSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";

const maxSize = 256 * 1024 * 1024;
const magic = Buffer.from("VEILCARDv1\0");
const [command, file, source = "wallet", target] = process.argv.slice(2);
const configured = process.env.VEILCARD_BACKUP_KEY ?? "";
const supported = { wallet: ["wallet-db", "veilcard", "veilcard"], engine: ["engine-db", "db_user", "hyperswitch_db"] };
if (!/^[a-fA-F0-9]{64}$/.test(configured)) throw new Error("Set VEILCARD_BACKUP_KEY to 32 random bytes encoded as hex");
if (!file || !Object.hasOwn(supported, source) || !["backup", "restore"].includes(command)) {
  throw new Error("Usage: backup.mjs backup|restore FILE wallet|engine [restore_database]");
}
const [service, user, database] = supported[source];
const key = Buffer.from(configured, "hex");
const metadata = Buffer.concat([magic, Buffer.from(source.padEnd(6, " "))]);
const compose = (...args) => ["compose", "exec", "-T", service, ...args];

function run(args, input) {
  const result = spawnSync("docker", args, { input, maxBuffer: maxSize, windowsHide: true });
  if (result.status !== 0) throw new Error(`${args[4] ?? "Docker operation"} failed: ${result.stderr?.toString().trim() ?? result.error?.message}`);
  return result.stdout;
}

if (command === "backup") {
  const snapshot = run(compose("pg_dump", "-U", user, "-Fc", "--no-owner", "--no-acl", database));
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(metadata);
  const encrypted = Buffer.concat([cipher.update(snapshot), cipher.final()]);
  writeFileSync(file, Buffer.concat([metadata, iv, cipher.getAuthTag(), encrypted]), { flag: "wx", mode: 0o600 });
  console.log(`Encrypted ${source} snapshot written.`);
} else {
  if (!/^restore_[a-z0-9_]{1,40}$/.test(target ?? "")) throw new Error("Target must be a new database named restore_<id>");
  if (statSync(file).size > maxSize + 128) throw new Error("Snapshot exceeds the recovery size limit");
  const encrypted = readFileSync(file);
  const offset = metadata.length;
  if (encrypted.length <= offset + 28 || !encrypted.subarray(0, offset).equals(metadata)) throw new Error("Invalid snapshot header");
  const decipher = createDecipheriv("aes-256-gcm", key, encrypted.subarray(offset, offset + 12));
  decipher.setAAD(metadata);
  decipher.setAuthTag(encrypted.subarray(offset + 12, offset + 28));
  const snapshot = Buffer.concat([decipher.update(encrypted.subarray(offset + 28)), decipher.final()]);
  run(compose("createdb", "-U", user, target));
  run(compose("pg_restore", "-U", user, "--no-owner", "--no-acl", "--exit-on-error", "--single-transaction", "-d", target), snapshot);
  console.log(`Restored ${source} into ${target}.`);
}

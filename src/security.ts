import { ForbiddenException, HttpException, UnauthorizedException } from "@nestjs/common";
import { hash, verify } from "@node-rs/argon2";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import type { PrismaClient } from "@prisma/client";
import type Redis from "ioredis";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const cookieName = "__Host-veilcard";
const duration = 8 * 60 * 60 * 1000;
const cookie = { httpOnly: true, secure: true, sameSite: "strict" as const, path: "/" };
// @node-rs/argon2 defaults to Argon2id.
const argon = { memoryCost: 65536, timeCost: 3, parallelism: 1 };
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export function totpSecret() {
  const bits = [...randomBytes(20)].map(value => value.toString(2).padStart(8, "0")).join("");
  return bits.match(/.{5}/g)!.map(value => alphabet[parseInt(value, 2)]).join("");
}

export function totp(secret: string, step: bigint) {
  const bits = [...secret].map(char => alphabet.indexOf(char).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map(value => parseInt(value, 2)));
  const timestamp = Buffer.alloc(8);
  timestamp.writeBigUInt64BE(step);
  const mac = createHmac("sha1", key).update(timestamp).digest();
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

function equal(a: string, b: string) {
  return timingSafeEqual(Buffer.from(digest(a), "hex"), Buffer.from(digest(b), "hex"));
}

function matchingStep(secret: string, code: string, last = -1n) {
  const current = BigInt(Math.floor(Date.now() / 30_000));
  return [current, current - 1n, current + 1n].find(step => step > last && equal(totp(secret, step), code));
}

export class SecretBox {
  private readonly key: Buffer;
  constructor(key: string) {
    if (!/^[a-f0-9]{64}$/i.test(key)) throw new Error("WALLET_ENCRYPTION_KEY must contain 32 hex-encoded bytes");
    this.key = Buffer.from(key, "hex");
  }
  seal(data: string, context: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(context));
    const ciphertext = Buffer.concat([cipher.update(data, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
  }
  open(data: string, context: string) {
    const bytes = Buffer.from(data, "base64url");
    const cipher = createDecipheriv("aes-256-gcm", this.key, bytes.subarray(0, 12));
    cipher.setAAD(Buffer.from(context));
    cipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8");
  }
}

export class Security {
  constructor(private db: PrismaClient, private redis: Redis, private box: SecretBox,
    private origin: string, private bootstrapToken: string) {
    if (!/^https:\/\//.test(origin) || new URL(origin).origin !== origin) throw new Error("WALLET_ORIGIN must be an HTTPS origin");
    if (bootstrapToken.length < 32) throw new Error("WALLET_BOOTSTRAP_TOKEN must be at least 32 characters");
  }

  checkOrigin(req: Request) {
    if (req.method !== "GET" && req.get("origin") !== this.origin) throw new ForbiddenException("Origin rejected");
  }

  async rateLimit(bucket: string, max: number, seconds: number) {
    const key = `veilcard:rate:${bucket}`;
    const count = await this.redis.eval(
      "local v=redis.call('INCR',KEYS[1]); if v==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return v",
      1, key, seconds,
    );
    if (Number(count) > max) throw new HttpException("Rate limit exceeded", 429);
  }

  private token(req: Request) {
    const entry = req.headers.cookie?.split(";").map(part => part.trim()).find(part => part.startsWith(`${cookieName}=`));
    const token = entry?.slice(cookieName.length + 1);
    return token && /^[a-f0-9]{64}$/.test(token) ? digest(token) : undefined;
  }

  async requireOwner(req: Request) {
    const id = this.token(req);
    const session = id && await this.db.session.findUnique({ where: { id } });
    if (!session || session.expiresAt <= new Date()) throw new UnauthorizedException("Sign in required");
    return session;
  }

  async begin(token: string, password: string) {
    await this.rateLimit("bootstrap", 12, 300);
    if (!equal(token, this.bootstrapToken) || await this.db.owner.count()) throw new ForbiddenException("Setup unavailable");
    const secret = totpSecret();
    const nonce = randomBytes(24).toString("hex");
    const sealed = this.box.seal(JSON.stringify({ secret, password: await hash(password, argon) }), `enrollment:${nonce}`);
    await this.redis.set(`veilcard:enrollment:${nonce}`, sealed, "EX", 600);
    return { nonce, secret, uri: `otpauth://totp/VeilCard:Owner?secret=${secret}&issuer=VeilCard` };
  }

  async finish(nonce: string, code: string, res: Response) {
    await this.rateLimit("bootstrap", 12, 300);
    const key = `veilcard:enrollment:${nonce}`;
    const sealed = await this.redis.get(key);
    if (!sealed || await this.db.owner.count()) throw new ForbiddenException("Setup unavailable");
    const pending = JSON.parse(this.box.open(sealed, `enrollment:${nonce}`)) as { secret: string; password: string };
    const step = matchingStep(pending.secret, code);
    if (step === undefined) throw new UnauthorizedException("Invalid authenticator code");
    const session = await this.db.$transaction(async tx => {
      await tx.owner.create({ data: { id: 1, password: pending.password, lastTotp: step,
        totpSecret: this.box.seal(pending.secret, "owner:totp") } });
      await tx.auditLog.create({ data: { event: "owner.enrolled" } });
      return this.newSession(tx);
    });
    await this.redis.del(key);
    this.setCookie(res, session);
  }

  async login(password: string, code: string, res: Response) {
    await this.rateLimit("login", 8, 300);
    const owner = await this.db.owner.findUnique({ where: { id: 1 } });
    const step = owner && matchingStep(this.box.open(owner.totpSecret, "owner:totp"), code, owner.lastTotp);
    if (!owner || !(await verify(owner.password, password)) || step === undefined || step === null) {
      await this.db.auditLog.create({ data: { event: "owner.login_failed" } });
      throw new UnauthorizedException("Invalid password or authenticator code");
    }
    const session = await this.db.$transaction(async tx => {
      const updated = await tx.owner.updateMany({ where: { id: 1, lastTotp: { lt: step } }, data: { lastTotp: step } });
      if (!updated.count) throw new UnauthorizedException("Authenticator code already used");
      await tx.auditLog.create({ data: { event: "owner.login" } });
      return this.newSession(tx);
    });
    this.setCookie(res, session);
  }

  private async newSession(db: Pick<PrismaClient, "session">) {
    const raw = randomBytes(32).toString("hex");
    await db.session.deleteMany({ where: { expiresAt: { lte: new Date() } } });
    await db.session.create({ data: { id: digest(raw), ownerId: 1, expiresAt: new Date(Date.now() + duration) } });
    return raw;
  }

  private setCookie(res: Response, token: string) {
    res.cookie(cookieName, token, { ...cookie, maxAge: duration });
  }

  async revoke(req: Request, res: Response, all: boolean) {
    const session = await this.requireOwner(req);
    await this.db.$transaction([
      this.db.session.deleteMany({ where: all ? { ownerId: session.ownerId } : { id: session.id } }),
      this.db.auditLog.create({ data: { event: all ? "session.revoke_all" : "session.logout" } }),
    ]);
    res.clearCookie(cookieName, cookie);
  }
}

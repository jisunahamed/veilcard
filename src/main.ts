import "reflect-metadata";
import { Body, Controller, Get, Headers, HttpCode, HttpException, Module, Param, Patch, Post, Query, Req, Res } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule, ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { PrismaClient } from "@prisma/client";
import Redis from "ioredis";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { Hyperswitch } from "./hyperswitch";
import { challengeLink, isChallenge } from "./challenge";
import { describeRequests } from "./openapi";
import { Payments } from "./payments";
import { SecretBox, Security } from "./security";
import { Wallet } from "./wallet";
import { amount, cardSchema, code, fundingSchema, key, parse, password, paymentId, policy, purchaseSchema,
  refundId, subscriptionSchema, uuid } from "./validators";

function env(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

const db = new PrismaClient();
const redis = new Redis(env("REDIS_URL"), { maxRetriesPerRequest: 1, lazyConnect: true });
const box = new SecretBox(env("WALLET_ENCRYPTION_KEY"));
const origin = env("WALLET_ORIGIN");
const engine = new Hyperswitch(new URL(env("HYPER_URL")), env("HYPER_ADMIN_KEY"), db, box, origin);
const security = new Security(db, redis, box, origin, env("WALLET_BOOTSTRAP_TOKEN"));
const wallet = new Wallet(db, box);
const payments = new Payments(db, engine, box, origin);
let spec: unknown;
let connectorIssue: string | null = null;

async function infrastructure() {
  const [database, cache, core, configured] = await Promise.allSettled([
    db.$queryRaw`SELECT 1`, redis.ping(), engine.health(),
    db.connectorConfiguration.findUnique({ where: { id: "fauxpay" }, select: { id: true } }),
  ]);
  return {
    walletApi: true,
    database: database.status === "fulfilled",
    redis: cache.status === "fulfilled",
    hyperswitch: core.status === "fulfilled" && core.value,
    fauxpay: configured.status === "fulfilled" && !!configured.value,
    connectorIssue,
  };
}

@ApiTags("Owner authentication")
@Controller("api")
class AuthenticationController {
  @Get("health")
  health() { return { walletApi: true }; }

  @Get("auth/status")
  async status(@Req() req: Request) {
    const setup = (await db.owner.count()) === 0;
    const signedIn = await security.requireOwner(req).then(() => true, () => false);
    return { setup, signedIn, mode: "local" };
  }

  @Post("auth/enroll")
  enroll(@Body() raw: unknown) {
    const body = parse(z.strictObject({ token: z.string().min(32).max(256), password }), raw);
    return security.begin(body.token, body.password);
  }

  @Post("auth/enroll/verify") @HttpCode(200)
  async verify(@Body() raw: unknown, @Res({ passthrough: true }) res: Response) {
    const body = parse(z.strictObject({ nonce: z.string().regex(/^[a-f0-9]{48}$/), code }), raw);
    await security.finish(body.nonce, body.code, res);
    return { signedIn: true };
  }

  @Post("auth/login") @HttpCode(200)
  async login(@Body() raw: unknown, @Res({ passthrough: true }) res: Response) {
    const body = parse(z.strictObject({ password, code }), raw);
    await security.login(body.password, body.code, res);
    return { signedIn: true };
  }

  @Post("auth/logout") @HttpCode(200) @ApiCookieAuth()
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await security.revoke(req, res, false);
    return { signedIn: false };
  }

  @Post("auth/revoke") @HttpCode(200) @ApiCookieAuth()
  async revoke(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await security.revoke(req, res, true);
    return { signedIn: false };
  }
}

@ApiTags("Wallet")
@ApiCookieAuth()
@Controller("api")
class WalletController {
  @Get("state")
  async state() {
    const [state, summary, health] = await Promise.all([wallet.state(), payments.summary(), infrastructure()]);
    return { ...state, summary, health };
  }

  @Get("system")
  system() { return infrastructure(); }

  @Get("openapi.json")
  openapi() { return spec; }

  @Get("security/audit")
  async audit() {
    const entries = await db.auditLog.findMany({ take: 100, orderBy: { id: "desc" } });
    return entries.map(entry => ({ ...entry, id: String(entry.id) }));
  }

  @Patch("notifications/:id")
  async readNotification(@Param("id") rawId: string) {
    const updated = await db.notification.updateMany({ where: { id: parse(uuid, rawId), readAt: null }, data: { readAt: new Date() } });
    return { read: !!updated.count };
  }

  @Get("funding")
  funding() { return wallet.funding(); }

  @Post("funding")
  addFunding(@Body() raw: unknown) { return wallet.addFunding(parse(fundingSchema, raw)); }

  @Patch("funding/:id")
  updateFunding(@Param("id") id: string, @Body() raw: unknown) {
    const { action } = parse(z.strictObject({ action: z.enum(["default", "enable", "disable"]) }), raw);
    return wallet.updateFunding(parse(uuid, id), action);
  }

  @Get("cards")
  cards() { return wallet.cards(); }

  @Post("cards")
  addCard(@Body() raw: unknown) { return wallet.addCard(parse(cardSchema, raw)); }

  @Patch("cards/:id")
  changeCard(@Param("id") id: string, @Body() raw: unknown) {
    const schema = z.union([z.strictObject({ status: z.enum(["ACTIVE", "FROZEN"]) }), z.strictObject({ policy })]);
    return wallet.updateCard(parse(uuid, id), parse(schema, raw));
  }

  @Get("subscriptions")
  subscriptions() { return wallet.subscriptions(); }

  @Post("subscriptions")
  subscribe(@Body() raw: unknown) { return wallet.addSubscription(parse(subscriptionSchema, raw)); }

  @Patch("subscriptions/:id")
  subscriptionState(@Param("id") id: string, @Body() raw: unknown) {
    return wallet.toggleSubscription(parse(uuid, id), parse(z.strictObject({ active: z.boolean() }), raw).active);
  }

  @Post("subscriptions/:id/bill")
  bill(@Param("id") id: string, @Headers("idempotency-key") requestKey: string) {
    return payments.bill(parse(uuid, id), parse(key, requestKey));
  }
}

@ApiTags("Merchant lab and ledger")
@ApiCookieAuth()
@Controller("api")
class PaymentController {
  @Get("lab/catalogue")
  async catalogue() {
    const cards = await db.virtualPaymentIdentity.findMany({
      select: { token: true, name: true, status: true }, orderBy: { createdAt: "desc" },
    });
    return { ...wallet.catalogue(), cards };
  }

  @Post("lab/orders")
  order(@Body() raw: unknown, @Headers("idempotency-key") requestKey: string) {
    return payments.order(parse(purchaseSchema, raw), parse(key, requestKey));
  }

  @Get("transactions")
  transactions(@Query("cursor") cursor?: string) { return payments.list(cursor === undefined ? undefined : parse(paymentId, cursor)); }

  @Get("transactions/:id")
  transaction(@Param("id") id: string) { return payments.get(parse(paymentId, id)); }

  @Post("transactions/:id/refunds")
  refund(@Param("id") id: string, @Body() raw: unknown, @Headers("idempotency-key") requestKey: string) {
    return payments.refund(parse(paymentId, id), parse(z.strictObject({ amount }), raw).amount, parse(key, requestKey));
  }

  @Post("transactions/:id/capture") @HttpCode(200)
  capture(@Param("id") id: string) { return payments.transition(parse(paymentId, id), "capture"); }

  @Post("transactions/:id/cancel") @HttpCode(200)
  cancel(@Param("id") id: string) { return payments.transition(parse(paymentId, id), "cancel"); }

  @Post("transactions/:id/reconcile") @HttpCode(200)
  reconcile(@Param("id") id: string) { return payments.transition(parse(paymentId, id), "reconcile"); }

  @Post("refunds/:id/reconcile") @HttpCode(200)
  reconcileRefund(@Param("id") id: string) { return payments.reconcileRefund(parse(refundId, id)); }
}

@Module({ controllers: [AuthenticationController, WalletController, PaymentController] })
class AppModule {}

const publicRoutes = new Set(["GET /api/health", "GET /api/auth/status", "POST /api/auth/enroll",
  "POST /api/auth/enroll/verify", "POST /api/auth/login"]);

let startup = "PostgreSQL connection";
async function main() {
  await db.$connect();
  startup = "Redis connection";
  await redis.connect();
  startup = "wallet initialization";
  await wallet.seed();
  startup = "NestJS initialization";
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false, logger: ["error", "warn"] });
  const server = app.getHttpAdapter().getInstance();
  server.disable("x-powered-by");
  app.useBodyParser("json", { limit: "24kb", strict: true });
  app.use(async (req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      security.checkOrigin(req);
      const route = `${req.method} ${req.path}`;
      if (!publicRoutes.has(route)) {
        await security.requireOwner(req);
        await security.rateLimit("owner", 180, 60);
      } else if (route !== "GET /api/health") {
        await security.rateLimit("public", 90, 60);
      }
      next();
    } catch (error) {
      const known = error instanceof HttpException;
      res.status(known ? error.getStatus() : 503).json({ message: known ? error.message : "Security service unavailable" });
    }
  });
  app.use(async (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== "GET" || !isChallenge(req.path)) return next();
    try {
      const response = await engine.challenge(req.path, new URL(req.originalUrl, origin).search);
      const location = response.headers.get("location");
      if (location && response.status >= 300 && response.status < 400) {
        const destination = new URL(location, origin);
        const allowed = (destination.origin === origin && destination.pathname === "/merchant")
          ? `${destination.pathname}${destination.search}` : challengeLink(location, origin);
        if (allowed) return res.redirect(303, allowed);
      }
      const content = response.headers.get("content-type") ?? "";
      if (!response.ok || !content.includes("text/html")) return res.sendStatus(502);
      res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
      return res.type("html").send(await response.text());
    } catch { return res.sendStatus(502); }
  });
  startup = "OpenAPI generation";
  spec = describeRequests(SwaggerModule.createDocument(app, new DocumentBuilder().setTitle("VeilCard local API")
    .setVersion("0.1.0").addCookieAuth("__Host-veilcard").build()));
  startup = "HTTP listener";
  await app.listen(3081, process.env.API_BIND ?? "0.0.0.0");
  const configure = async () => {
    try { await engine.configure(); connectorIssue = null; }
    catch (error) {
      connectorIssue = error instanceof Error ? error.message.split("\n")[0].slice(0, 160) : "Connector initialization failed";
      setTimeout(configure, 15_000).unref();
    }
  };
  void configure();
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, async () => { await app.close(); redis.disconnect(); await db.$disconnect(); });
  }
}

void main().catch(error => {
  console.error(`VeilCard API startup failed at ${startup} (${error instanceof Error ? error.name : "error"}).`);
  redis.disconnect();
  void db.$disconnect();
  process.exitCode = 1;
});

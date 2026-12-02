import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { CardKind, CardStatus, Prisma, type PrismaClient } from "@prisma/client";
import { randomBytes, randomUUID } from "node:crypto";
import type { z } from "zod";
import { CURRENCIES, MERCHANTS, NETWORKS, PRODUCTS } from "./catalogue";
import type { SecretBox } from "./security";
import type { cardSchema, fundingSchema, policy, subscriptionSchema } from "./validators";

const lastFour: Record<keyof typeof NETWORKS, string> = {
  visa: "4242", mastercard: "4444", amex: "0005", discover: "1117", unionpay: "0000", jcb: "0000",
};
const fundingSelect = {
  id: true, name: true, holder: true, last4: true, cardType: true, month: true, year: true,
  network: true, currencies: true, enabled: true, createdAt: true, _count: { select: { cards: true, payments: true } },
} satisfies Prisma.FundingSourceSelect;
const cardSelect = {
  id: true, token: true, name: true, color: true, kind: true, status: true, expiresAt: true,
  createdAt: true, fundingId: true, funding: { select: fundingSelect }, policy: true,
} satisfies Prisma.VirtualPaymentIdentitySelect;

export const lockCard = (tx: Prisma.TransactionClient, id: string) =>
  tx.$queryRaw`SELECT id FROM "VirtualPaymentIdentity" WHERE id = ${id} FOR UPDATE`;
export const lockFunding = (tx: Prisma.TransactionClient, id: string) =>
  tx.$queryRaw`SELECT id FROM "FundingSource" WHERE id = ${id} FOR UPDATE`;

export class Wallet {
  constructor(private db: PrismaClient, private box: SecretBox) {}

  async seed() {
    const networks = Object.entries(NETWORKS).map(([id, label]) => this.db.networkProfile.upsert({
      where: { id }, update: {},
      create: { id, label, online: true, domestic: true, international: true, recurring: true,
        currencies: [...CURRENCIES], auth: "Simulated authentication", categories: [], verified: false },
    }));
    await this.db.$transaction([...networks, ...MERCHANTS.map(merchant =>
      this.db.merchantProfile.upsert({ where: { id: merchant.id }, update: {}, create: merchant })),
    this.db.applicationSettings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } })]);
  }

  catalogue() { return { merchants: MERCHANTS, products: PRODUCTS, currencies: CURRENCIES }; }

  funding() { return this.db.fundingSource.findMany({ select: fundingSelect, orderBy: { createdAt: "desc" } }); }

  async addFunding(data: z.infer<typeof fundingSchema>) {
    const id = randomUUID();
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "ApplicationSettings" WHERE id = 1 FOR UPDATE`;
      const source = await tx.fundingSource.create({ data: { id, ...data, last4: lastFour[data.networkId],
        month: 12, year: new Date().getUTCFullYear() + 3,
        providerRef: this.box.seal(`hyperswitch:fauxpay:${id}`, `funding:${id}`) }, select: fundingSelect });
      await tx.applicationSettings.updateMany({ where: { id: 1, defaultFundingId: null }, data: { defaultFundingId: id } });
      await tx.auditLog.create({ data: { event: "funding.created", subject: id } });
      return source;
    });
  }

  async updateFunding(id: string, action: "default" | "enable" | "disable") {
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "ApplicationSettings" WHERE id = 1 FOR UPDATE`;
      await lockFunding(tx, id);
      const source = await tx.fundingSource.findUnique({ where: { id }, select: fundingSelect });
      if (!source) throw new NotFoundException("Funding source not found");
      if (action === "default") {
        if (!source.enabled) throw new ConflictException("Funding source is disabled");
        await tx.applicationSettings.update({ where: { id: 1 }, data: { defaultFundingId: id } });
      } else {
        await tx.fundingSource.update({ where: { id }, data: { enabled: action === "enable" } });
        if (action === "disable") await tx.applicationSettings.updateMany({
          where: { id: 1, defaultFundingId: id }, data: { defaultFundingId: null },
        });
      }
      await tx.auditLog.create({ data: { event: `funding.${action}`, subject: id } });
      return tx.fundingSource.findUniqueOrThrow({ where: { id }, select: fundingSelect });
    });
  }

  cards() { return this.db.virtualPaymentIdentity.findMany({ select: cardSelect, orderBy: { createdAt: "desc" } }); }

  private validatePolicy(kind: CardKind, rules: z.infer<typeof policy>, fundingCurrencies: string[]) {
    if (rules.currencies.some(currency => !fundingCurrencies.includes(currency))) {
      throw new BadRequestException("Card currencies must be enabled on the funding source");
    }
    if (rules.merchants.some(id => !MERCHANTS.some(merchant => merchant.id === id)) ||
        rules.categories.some(category => !MERCHANTS.some(merchant => merchant.category === category))) {
      throw new BadRequestException("Unknown merchant or category");
    }
    if (kind === CardKind.MERCHANT_SPECIFIC && rules.merchants.length !== 1) throw new BadRequestException("Select exactly one merchant");
    if (kind === CardKind.BUDGET_RESTRICTED && [rules.perPayment, rules.daily, rules.weekly, rules.monthly, rules.lifetime].every(v => v == null)) {
      throw new BadRequestException("Set a monetary limit for a budget-restricted card");
    }
    if (kind === CardKind.SUBSCRIPTION && !rules.recurring) throw new BadRequestException("Enable recurring payments for this card");
  }

  async addCard(data: z.infer<typeof cardSchema>) {
    const { fundingId, expiresAt, policy: rules, ...card } = data;
    const sourceId = fundingId ?? (await this.db.applicationSettings.findUniqueOrThrow({ where: { id: 1 } })).defaultFundingId;
    if (!sourceId) throw new BadRequestException("Select a funding source");
    if (!expiresAt && data.kind === CardKind.TEMPORARY) throw new BadRequestException("Temporary cards need an expiry");
    return this.db.$transaction(async tx => {
      await lockFunding(tx, sourceId);
      const funding = await tx.fundingSource.findUnique({ where: { id: sourceId } });
      if (!funding?.enabled) throw new BadRequestException("Select an active funding source");
      this.validatePolicy(card.kind, rules, funding.currencies);
      const created = await tx.virtualPaymentIdentity.create({
        data: { ...card, expiresAt: expiresAt ? new Date(expiresAt) : null, fundingId: sourceId,
          token: `vc_test_${randomBytes(20).toString("hex")}`, policy: { create: rules } },
        select: cardSelect,
      });
      await tx.auditLog.create({ data: { event: "card.created", subject: created.id } });
      return created;
    });
  }

  async updateCard(id: string, change: { status?: "ACTIVE" | "FROZEN"; policy?: z.infer<typeof policy> }) {
    return this.db.$transaction(async tx => {
      await lockCard(tx, id);
      const card = await tx.virtualPaymentIdentity.findUnique({ where: { id }, select: cardSelect });
      if (!card) throw new NotFoundException("Virtual card not found");
      if (card.status === CardStatus.CONSUMED) throw new ConflictException("Virtual card is spent");
      if (change.policy) this.validatePolicy(card.kind, change.policy, card.funding.currencies);
      const updated = await tx.virtualPaymentIdentity.update({
        where: { id }, data: { status: change.status,
          ...(change.policy && { policy: { update: {
            perPayment: null, daily: null, weekly: null, monthly: null, lifetime: null, count: null, ...change.policy,
          } } }) }, select: cardSelect,
      });
      await tx.auditLog.create({ data: { event: change.status ? `card.${change.status.toLowerCase()}` : "card.policy_updated", subject: id } });
      return updated;
    });
  }

  async addSubscription(data: z.infer<typeof subscriptionSchema>) {
    return this.db.$transaction(async tx => {
      await lockCard(tx, data.cardId);
      const card = await tx.virtualPaymentIdentity.findUnique({ where: { id: data.cardId }, select: cardSelect });
      if (!card?.policy?.recurring) throw new BadRequestException("Select a card that allows recurring payments");
      if (!MERCHANTS.some(merchant => merchant.id === data.merchantId)) throw new BadRequestException("Unknown merchant");
      const subscription = await tx.subscription.create({ data });
      await tx.auditLog.create({ data: { event: "subscription.created", subject: subscription.id } });
      return subscription;
    });
  }

  subscriptions() { return this.db.subscription.findMany({ orderBy: { createdAt: "desc" } }); }
  async toggleSubscription(id: string, active: boolean) {
    return this.db.$transaction(async tx => {
      const count = await tx.subscription.updateMany({ where: { id }, data: { active } });
      if (!count.count) throw new NotFoundException("Subscription not found");
      await tx.auditLog.create({ data: { event: active ? "subscription.resumed" : "subscription.paused", subject: id } });
      return { active };
    });
  }

  async state() {
    const [funding, cards, subscriptions, settings, notifications, networkProfiles] = await Promise.all([
      this.funding(), this.cards(), this.subscriptions(), this.db.applicationSettings.findUniqueOrThrow({ where: { id: 1 } }),
      this.db.notification.findMany({ take: 30, orderBy: { createdAt: "desc" } }),
      this.db.networkProfile.findMany({ orderBy: { label: "asc" } }),
    ]);
    return { funding, cards, subscriptions, defaultFundingId: settings.defaultFundingId, notifications,
      networkProfiles, ...this.catalogue(), mode: "local" as const };
  }
}

import type { OpenAPIObject, SchemaObject } from "@nestjs/swagger";
import { z } from "zod";
import { amount, cardSchema, fundingSchema, policy, purchaseSchema, subscriptionSchema } from "./validators";

const bodies = [
  ["/api/funding", "post", fundingSchema],
  ["/api/funding/{id}", "patch", z.strictObject({ action: z.enum(["default", "enable", "disable"]) })],
  ["/api/cards", "post", cardSchema],
  ["/api/cards/{id}", "patch", z.union([z.strictObject({ status: z.enum(["ACTIVE", "FROZEN"]) }), z.strictObject({ policy })])],
  ["/api/subscriptions", "post", subscriptionSchema],
  ["/api/subscriptions/{id}", "patch", z.strictObject({ active: z.boolean() })],
  ["/api/lab/orders", "post", purchaseSchema],
  ["/api/transactions/{id}/refunds", "post", z.strictObject({ amount })],
] as const;

export function describeRequests(spec: OpenAPIObject) {
  spec.info.description = "Single-owner local wallet. Destructive and state-changing requests require the configured Origin. Amounts use integer minor units.";
  for (const [path, method, input] of bodies) {
    const operation = spec.paths[path]?.[method];
    if (!operation) continue;
    operation.requestBody = { required: true, content: { "application/json": {
      schema: z.toJSONSchema(input, { io: "input", target: "openapi-3.0" }) as SchemaObject,
    } } };
    operation.responses["400"] = { description: "Invalid request" };
    operation.responses["401"] = { description: "Owner session required" };
    operation.responses["403"] = { description: "Invalid request origin" };
  }
  for (const endpoint of ["/api/lab/orders", "/api/transactions/{id}/refunds", "/api/subscriptions/{id}/bill"]) {
    const operation = spec.paths[endpoint]?.post;
    if (!operation) continue;
    operation.parameters = [...(operation.parameters ?? []), {
      in: "header", name: "Idempotency-Key", required: true, schema: { type: "string", minLength: 12, maxLength: 100 },
    }];
    operation.responses["409"] = { description: "Idempotency conflict or illegal payment state" };
  }
  return spec;
}

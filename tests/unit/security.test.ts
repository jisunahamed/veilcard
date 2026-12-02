import { describe, expect, it } from "vitest";
import { SecretBox, totp, totpSecret } from "../../src/security";

describe("Local cryptography", () => {
  it("validates an RFC 6238 SHA-1 test vector truncated to six digits", () => {
    expect(totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 1n)).toBe("287082");
  });
  it("creates distinct base32 enrollment keys", () => {
    const key = totpSecret();
    expect(key).toMatch(/^[A-Z2-7]{32}$/);
    expect(totpSecret()).not.toBe(key);
  });
  it("rejects wrong context, wrong key, and modified ciphertext", () => {
    const box = new SecretBox("ab".repeat(32));
    const value = box.seal("sandbox reference", "funding:1");
    expect(box.open(value, "funding:1")).toBe("sandbox reference");
    expect(box.seal("sandbox reference", "funding:1")).not.toBe(value);
    expect(() => box.open(value, "funding:2")).toThrow();
    expect(() => new SecretBox("cd".repeat(32)).open(value, "funding:1")).toThrow();
    const bytes = Buffer.from(value, "base64url"); bytes[28] ^= 1;
    expect(() => box.open(bytes.toString("base64url"), "funding:1")).toThrow();
  });
});

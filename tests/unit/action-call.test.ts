import { describe, expect, it } from "vitest";
import { attempt, UNREACHABLE } from "../../src/lib/action-call";

/* A refused call from the edge is an answer, not a crash. */
describe("attempt", () => {
  it("passes a resolved call through untouched", async () => {
    await expect(attempt(async () => ({ ok: true as const, votes: 3 }))).resolves.toEqual({ ok: true, votes: 3 });
  });

  it("turns a rejected call into the generic message", async () => {
    await expect(attempt(async () => Promise.reject(new Error("429")))).resolves.toEqual({ error: UNREACHABLE });
  });

  it("says a minute, because the window is sixty seconds and the edge sends no Retry-After", () => {
    expect(UNREACHABLE).toMatch(/a minute/);
  });
});

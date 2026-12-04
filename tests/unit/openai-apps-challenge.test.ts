import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ token: "" }));
vi.mock("@/lib/env", () => ({ env: () => ({ OPENAI_APPS_CHALLENGE: state.token }) }));
import { GET } from "@/app/.well-known/openai-apps-challenge/route";

beforeEach(() => { state.token = ""; });

it("serves the configured domain-verification token as plain text, exactly", async () => {
  state.token = "abc123_DEF-456.xyz";
  const response = GET();
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toMatch(/^text\/plain/);
  expect(await response.text()).toBe("abc123_DEF-456.xyz");
});

it("answers 404 when no token is configured", async () => {
  const response = GET();
  expect(response.status).toBe(404);
  expect(await response.text()).not.toContain("abc");
});

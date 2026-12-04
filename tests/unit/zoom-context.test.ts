import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { decryptZoomContext, MAX_ZOOM_CONTEXT_BYTES } from "@/lib/zoom-context";
import { encryptZoomContext, TEST_ZOOM_CLIENT_SECRET } from "../support/zoom-context";

const now = Date.UTC(2026, 9, 1, 12);
const context = { uid: "zoom-user-a", typ: "meeting", ts: now - 1000, exp: now + 120_000 };
const read = (value: string | null | undefined, secret = TEST_ZOOM_CLIENT_SECRET) => decryptZoomContext(value, secret, now);

// Real encryption/authentication/validation. No Zoom account or network. These
// payloads are hostile even though the helper knows the fixed test secret.
describe("encrypted Zoom Home context", () => {
  it.each([12, 16])("authenticates the Zoom envelope with a %i-byte IV and allowlists JSON", ivLength => {
    const encrypted = encryptZoomContext({ ...context, mid: "private-meeting-id", email: "never-retain@example.com", aud: "app" }, undefined, { ivLength });
    expect(read(encrypted)).toEqual(context);
    expect(read(encrypted + "=")).toEqual(context);
  });
  it("admits Guest Mode without inventing an identity", () => {
    const { uid: _uid, ...guest } = context;
    expect(read(encryptZoomContext(guest))).toEqual(guest);
    expect(read(encryptZoomContext(guest))?.uid).toBeUndefined();
  });
  it("refuses the wrong or absent secret", () => {
    expect(read(encryptZoomContext(context), "another-app-secret")).toBeNull();
    expect(read(encryptZoomContext(context), "")).toBeNull();
  });
  it.each(["iv", "aad", "ciphertext", "tag"])("refuses authenticated data tampered at %s", part => {
    const packed = Buffer.from(encryptZoomContext(context), "base64url");
    const indexes = { iv: 1, aad: 15, ciphertext: 15 + packed.readUInt16LE(13) + 4, tag: packed.length - 1 };
    packed[indexes[part as keyof typeof indexes]] ^= 1;
    expect(read(packed.toString("base64url"))).toBeNull();
  });
  it.each([null, undefined, "", "!garbled!", "eA", "a".repeat(MAX_ZOOM_CONTEXT_BYTES * 2)])("refuses malformed/bounded input (%s)", value => {
    expect(read(value)).toBeNull();
  });
  it.each([0, 11, 17, 255])("bounds the declared IV length (%i)", length => {
    const packed = Buffer.from(encryptZoomContext(context), "base64url"); packed[0] = length;
    expect(read(packed.toString("base64url"))).toBeNull();
  });
  it("bounds AAD and unsigned ciphertext lengths before slicing", () => {
    const aad = Buffer.from(encryptZoomContext(context), "base64url"); aad.writeUInt16LE(65535, 13);
    const cipher = Buffer.from(encryptZoomContext(context), "base64url");
    cipher.writeUInt32LE(0xffffffff, 15 + cipher.readUInt16LE(13));
    expect(read(aad.toString("base64url"))).toBeNull(); expect(read(cipher.toString("base64url"))).toBeNull();
    expect(read(encryptZoomContext(context, undefined, { aad: Buffer.alloc(1025) }))).toBeNull();
  });
  it("requires exactly sixteen tag bytes with no trailing bytes", () => {
    const packed = Buffer.from(encryptZoomContext(context), "base64url");
    for (const changed of [packed.subarray(0, packed.length - 1), Buffer.concat([packed, Buffer.from([0])])]) {
      expect(read(changed.toString("base64url"))).toBeNull();
    }
  });
  it.each([
    { exp: now }, { exp: now - 1 }, { exp: undefined }, { exp: "later" }, { exp: now / 1000 },
    { ts: now + 31_000 }, { ts: undefined }, { ts: -1 }, { ts: context.exp },
    { uid: "" }, { uid: null }, { uid: 42 }, { uid: "x".repeat(257) }, { typ: "" }, { typ: 42 },
  ])("validates the authenticated payload %j", over => {
    expect(read(encryptZoomContext({ ...context, ...over }))).toBeNull();
  });
  it("refuses malformed JSON and non-object JSON after authentication", () => {
    expect(read(encryptZoomContext(context, undefined, { json: "{broken-json" }))).toBeNull();
    for (const payload of [null, [], [context], "text", 42]) expect(read(encryptZoomContext(payload))).toBeNull();
  });
  it("never logs the header or payload on any refusal", () => {
    const spies = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    read("bad-context"); read(encryptZoomContext({ ...context, exp: now - 1 }));
    for (const spy of spies) { expect(spy).not.toHaveBeenCalled(); spy.mockRestore(); }
  });
});

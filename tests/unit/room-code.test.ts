import { describe, expect, it } from "vitest";
import { CODE_ALPHABET, CODE_LENGTH, newRoomCode } from "@/lib/room-code";

/* The join code has to be typed off a screen by a room full of people and has
   to be the room's unguessable public id. What this pins:
   the confusable characters stay out, and the codes are not sequential. */

describe("a join code", () => {
  it("leaves out every character people mistype in a dark room", () => {
    for (const confusable of ["I", "L", "O", "S", "0", "1", "5"]) {
      expect(CODE_ALPHABET).not.toContain(confusable);
    }
  });

  it("is six characters from that alphabet, and matches the database's check", () => {
    const pattern = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);
    for (let i = 0; i < 200; i += 1) {
      const code = newRoomCode();
      expect(code).toMatch(pattern);
      expect(code).toMatch(/^[A-Z0-9]{6}$/);
    }
  });

  it("does not repeat itself", () => {
    const codes = new Set(Array.from({ length: 500 }, () => newRoomCode()));
    expect(codes.size).toBeGreaterThan(495);
  });
});

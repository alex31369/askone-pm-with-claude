import { describe, expect, it } from "vitest";
import { MODERATION_BLOCKLIST, hasBlocklistedWord, textWords, normalizeWord } from "@/lib/moderation-blocklist";

describe("the display-name blocklist", () => {
  it("catches a listed word however it is dressed up", () => {
    for (const name of ["Ciapak", "CIAPAK", "ciapaki", "Ciapaku", "c i a p a k", "c.i.a.p.a.k", "Ciąpak",
      "c1apak", "ci4pak", "сiapak" /* Cyrillic с */, "Ciiiapaaak", "SuperCiapak99", "CiApAk", "Mr_Ciapak",
      "ciapaty", "Ciapata", "pierdolec", "P1erdolec", "Anna Ciapak"]) {
      expect(hasBlocklistedWord(name), name).toBe(true);
    }
  });

  it("leaves ordinary names alone, including ones that share letters with an entry", () => {
    for (const name of ["Anna", "Piotr", "Kasia", "Ciasto", "Pak", "Ciap", "Capac", "Jean-Pierre", "Zoë",
      "Łukasz", "O'Brien", "李雷", "Guest 42", "Ci Pak", "Pierre Dolan", "Ciapała", "Pierdoła", "Ciapa", "Ciapka", ""]) {
      expect(hasBlocklistedWord(name), name).toBe(false);
    }
  });

  // The owner's rule (2026-09-25): letters inside a longer word are not the
  // word. Only a word break — a separator or a case change — makes one.
  it("does not match an entry buried inside a longer word", () => {
    for (const name of ["superciapak", "Nieciapak", "xciapakx"]) expect(hasBlocklistedWord(name), name).toBe(false);
  });

  it("normalizes the way the matcher reads", () => {
    expect(normalizeWord("Ł-ó-d-ź")).toBe("lodz");
    expect(normalizeWord("Aaaanna")).toBe("ana");
  });

  // The audience writes in many scripts; a filter that kept a–z alone turned
  // every one of these into an empty string that could never match.
  it("keeps the letters of every script", () => {
    for (const name of ["שלום", "مرحبا", "नमस्ते", "안녕하세요", "สวัสดี", "你好", "Բարեւ", "Привіт"]) {
      expect(normalizeWord(name).length, name).toBeGreaterThan(0);
    }
    expect(normalizeWord("שָׁלוֹם")).toBe(normalizeWord("שלום")); // pointing is a mark, like a diacritic
  });

  it("matches an exact entry only as the whole word, and an inflecting one at a word's start", () => {
    const list = [{ word: "ab", receipt: "test" }, { word: "stem", receipt: "test", inflects: true }];
    for (const name of ["ab", "Mr Ab", "a b", "a.b", "x-ab-y", "MyAb", "stem", "Stemmy", "a stemless"]) {
      expect(hasBlocklistedWord(name, list), name).toBe(true);
    }
    for (const name of ["Abe", "Xab", "Abs", "ystem", "Ste m", ""]) expect(hasBlocklistedWord(name, list), name).toBe(false);
    expect(textWords("Jean-Pierre")).toEqual(["jean", "piere"]);
    expect(textWords("SuperCiapak")).toEqual(["superciapak", "super", "ciapak"]);
  });

  // A list matched against human names must be narrow: every entry says which
  // measured miss put it there, and a prefix entry is long enough that an
  // ordinary word does not begin with it by accident.
  it("holds every entry to its rule: long enough, already normalized, with a receipt", () => {
    expect(MODERATION_BLOCKLIST.length).toBeGreaterThan(0);
    for (const { word, receipt, inflects } of MODERATION_BLOCKLIST) {
      expect([...word].length, word).toBeGreaterThanOrEqual(inflects ? 4 : 2);
      expect(normalizeWord(word), word).toBe(word);
      expect(receipt, word).toMatch(/\S/);
    }
    const words = MODERATION_BLOCKLIST.map(entry => entry.word);
    expect(new Set(words).size).toBe(words.length);
  });
});

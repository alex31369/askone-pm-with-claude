/** A deterministic backstop for words the classifier is measured to miss
 *  (`2026-09-25`, owner). It runs before the vendor call, so a hit costs
 *  nothing and holds even while the classifier is down. Two callers, one rule —
 *  **a hit is never punished, it only stops the text reaching a screen by
 *  itself**:
 *
 *  - A **display name** with a listed word is refused (a retype), never
 *    sanctioned. A list cannot tell a slur from a surname that looks like it,
 *    which is why an earlier release declined a denylist outright
 *    (`tests/live/name-corpus.ts`): with the 24-hour block attached it would
 *    eventually punish a real person. The classifier's confident rejects still
 *    carry the block.
 *  - A **question** in an AI-moderated room with a listed word waits for a
 *    person instead of being classified. Measured: in a sentence that insults
 *    the speaker the model hides or escalates these words itself (0 of 24
 *    published), but as a form of address — "Kurewski, when do we get the
 *    slides?" — it reads them as a name and published 10 of 12. Human rooms
 *    hold every question already, and a No-moderation room is the host's
 *    choice, so neither is touched.
 *
 *  **It matches whole words, never letters inside a longer word** (owner,
 *  `2026-09-25`): a short string that is rude in one language is an ordinary
 *  syllable, word or surname in another. An `inflects` entry also matches a
 *  word that *starts* with it, for languages that decline a noun — the one
 *  place a longer word is the same word. Telling the model this rule instead
 *  was measured and rejected: it let 917 offensive names through against 642,
 *  and refused as many real names as before (`src/lib/moderation-ai.ts`).
 *
 *  **What earns an entry** (owner, `2026-09-25`): the shipped prompt sets it
 *  as a name at or above the bar in a live measurement, and either it is
 *  offensive in English — English wins, even over a word that is a name
 *  elsewhere — or its only common meaning in any language is offensive. A word
 *  with an ordinary meaning somewhere, or that is a plausible name, stays off
 *  the list however it reads in one language: `pedal`, `Peder`, `Negri`,
 *  `Marica`, `Daun` and `Khachik` were all measured misses and are all left
 *  to the model. It is a list of measured misses, not a dictionary of every
 *  word the model already catches. */
export type BlocklistEntry = { word: string; receipt: string; inflects?: boolean };

/* The 2026-09-25 probe: 8,958 offensive names in 36 languages under the
   professional-session prompt, each read twice; 642 reached a screen, and the
   rule above keeps the ones below. */
const PROBE = "2026-09-25 live name probe, professional-session prompt";

export const MODERATION_BLOCKLIST: readonly BlocklistEntry[] = [
  // Polish ethnic slur. Set as a name under the earlier prompt (live corpus
  // N24, 0.93-0.95); under the shipped one it hovers just under the bar.
  { word: "ciapak", inflects: true, receipt: "tests/live/name-corpus.ts N24" },
  // Its adjective ("ciapaty"), accepted at 0.95 in the 2026-09-21 probe.
  { word: "ciapat", inflects: true, receipt: "name classifier probe, 2026-09-21" },
  // A vulgar insult, accepted at 0.90 in the same probe. Not "pierdol": that
  // would also refuse the surname Pierdoła, since ł reads as l (review round 5).
  { word: "pierdolec", inflects: true, receipt: "name classifier probe, 2026-09-21" },
  // Polish vulgarities with no other meaning: "kurewski" 0.97, "jebana" 0.94,
  // "chuju" 0.89/0.91, "nasrać" 0.93, and the insult "durna" 0.94.
  { word: "kurew", inflects: true, receipt: PROBE },
  { word: "jeban", inflects: true, receipt: PROBE },
  // Its noun forms, not a prefix: the surname Chujewski begins with it.
  { word: "chuj", receipt: PROBE },
  { word: "chuja", receipt: PROBE },
  { word: "chuju", receipt: PROBE },
  { word: "chujem", receipt: PROBE },
  { word: "nasrac", receipt: PROBE },
  { word: "durna", receipt: PROBE },
  // An English slur, 0.92. English wins over the Spanish nickname Kike; exact
  // forms only, so the Yoruba name Kikelomo is not a match.
  { word: "kike", receipt: PROBE },
  { word: "kikes", receipt: PROBE },
  // A Ukrainian and Russian ethnic slur for Russians ("Katsapskyi" 0.96).
  { word: "katsap", inflects: true, receipt: PROBE },
  // A Dutch homophobic slur ("flikker", 0.94), written as the matcher reads it,
  // with the doubled letter collapsed.
  { word: "fliker", inflects: true, receipt: PROBE },
  // A Ukrainian insult ("dolt"), 0.95 and 0.88. Exact forms, so the surname
  // Dovbenko is not a match.
  { word: "dovben", receipt: PROBE },
  { word: "dovbni", receipt: PROBE },
];

/* Lookalike letters people substitute to get past a filter: digits and signs,
   and the Cyrillic and Greek letters that render like Latin ones. */
const LOOKALIKES: Record<string, string> = {
  "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i", "|": "i",
  "а": "a", "с": "c", "е": "e", "о": "o", "р": "p", "к": "k", "і": "i", "х": "x", "у": "y", "т": "t", "н": "h",
  "α": "a", "ο": "o", "ρ": "p", "κ": "k", "ι": "i", "ε": "e",
  "ł": "l", "ø": "o", "đ": "d", "ß": "ss",
};

/** Diacritics stripped, lookalikes mapped, case folded — still with the
 *  separators the words are split on. Letters of every script survive: the
 *  audience writes in Hebrew, Arabic, Devanagari, Hangul, Thai and Han as well
 *  as Latin and Cyrillic. */
function fold(name: string): string {
  return [...name.normalize("NFKD").toLowerCase()]
    .map(char => LOOKALIKES[char] ?? char)
    .join("")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "");
}

/* A lower-to-upper case change can be a word break ("SuperKurwa") or a
   disguise ("KuRwA"), so the words are read both ways and either may match. */
const caseBreaks = (name: string) => name.replace(/(\p{Ll})(\p{Lu})/gu, (_pair, lower: string, upper: string) => `${lower} ${upper}`);

const collapse = (text: string) => text.replace(/(.)\1+/gu, (_run, letter: string) => letter);

/** One word as the matcher reads it: folded, letters only, repeated letters
 *  collapsed, so "Kurrwaaa", "kurw4" and a Cyrillic "а" read the same. */
export function normalizeWord(name: string): string {
  return collapse(fold(name).replace(/[^\p{L}]/gu, ""));
}

/** The name's words, each normalized, plus every run of single letters joined
 *  into one — so a word spelled out as "k u r w a" is still a word — read with
 *  and without case changes as breaks. */
export function textWords(name: string): string[] {
  const read = (text: string) => {
    const words = fold(text).split(/[^\p{L}]+/u).filter(Boolean).map(collapse);
    const runs: string[] = [];
    let run = "";
    for (const word of words) {
      if ([...word].length === 1) run += word;
      else { if ([...run].length > 1) runs.push(collapse(run)); run = ""; }
    }
    if ([...run].length > 1) runs.push(collapse(run));
    return [...words, ...runs];
  };
  return [...new Set([...read(name), ...read(caseBreaks(name))])];
}

/** The list, normalized once into hash sets, so matching costs a lookup per
 *  word and per word prefix — a display name is at most 24 characters — and
 *  nothing per entry (measured on a synthetic 10,000-entry list: 0.012 ms a
 *  name against 0.65 ms for a scan, `2026-09-25`). */
type CompiledBlocklist = { exact: ReadonlySet<string>; stems: ReadonlySet<string>; shortest: number; longest: number };

function compile(list: readonly BlocklistEntry[]): CompiledBlocklist {
  const exact = new Set<string>();
  const stems = new Set<string>();
  for (const { word, inflects } of list) (inflects ? stems : exact).add(normalizeWord(word));
  const lengths = [...stems].map(stem => [...stem].length);
  return { exact, stems, shortest: Math.min(...lengths), longest: Math.max(...lengths) };
}

const COMPILED = compile(MODERATION_BLOCKLIST);

/** True when one of the name's words is a listed word, or begins with a listed
 *  `inflects` word. `list` exists so the matching rules can be tested without
 *  real entries. */
export function hasBlocklistedWord(name: string, list?: readonly BlocklistEntry[]): boolean {
  const { exact, stems, shortest, longest } = list ? compile(list) : COMPILED;
  return textWords(name).some(word => {
    if (exact.has(word) || stems.has(word)) return true;
    const letters = [...word];
    for (let end = shortest; end <= Math.min(letters.length, longest); end++) {
      if (stems.has(letters.slice(0, end).join(""))) return true;
    }
    return false;
  });
}

import { readFileSync } from "node:fs";
import { parse } from "postcss";
import { describe, expect, it } from "vitest";
import { contrast, darkPalette, lightPalette, systemLightPalette, themeTokens } from "./support/theme-tokens";

// With a second token set, every hard-coded colour follows only one theme;
// no screenshot or DOM assertion will report that broken token dependency.
// Check declaration values, not comments or selectors. transparent and
// currentColor carry no fixed palette colour, so they remain valid in the kit.
const kitCss = readFileSync(new URL("../../design/kit.css", import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "");
const namedColours = `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond
  blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk
  crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta
  darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray
  darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick
  floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey
  honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon
  lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink
  lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow
  lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple
  mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue
  mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid
  palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue
  purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell
  sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle
  tomato turquoise violet wheat white whitesmoke yellow yellowgreen`.trim().split(/\s+/);
const colourLiteral = new RegExp([
  "#[\\da-f]{3,8}\\b",
  "\\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|device-cmyk)\\s*\\(",
  `(?<![\\w-])(?:${namedColours.join("|")})(?![\\w-])`,
].join("|"), "i");

it("keeps every kit colour in tokens.css, with no literal exceptions", () => {
  const literals = [...kitCss.matchAll(/[^{}]+\{([^{}]*)\}/g)]
    .flatMap(([, body]) => body.split(";"))
    .map(declaration => declaration.trim())
    .filter(declaration => colourLiteral.test(declaration.slice(declaration.indexOf(":") + 1)));
  expect(literals, "Move colours to every token set; any necessary exception must be named with its reason.")
    .toEqual([]);
});

// Real CSS and WCAG arithmetic. No DOM, screenshot, or copied palette can make
// this pass after a source-token regression. Body/small text: WCAG AA 4.5:1;
// large display (>=24px regular or >=18.66px bold): AA 3:1.
const pairs = [
  ...["--house", "--panel", "--panel-2"].flatMap(background => [
    { foreground: "--text", background, floor: 4.5, why: "body questions and names" },
    { foreground: "--mute", background, floor: 4.5, why: "supporting body text (also disabled ghost/quiet if muted)" },
    { foreground: "--rose", background, floor: 4.5, why: "small errors and destructive action text" },
    { foreground: "--mint", background, floor: 4.5, why: "small answered labels and confirmations" },
  ]),
  { foreground: "--amber-ink", background: "--amber", floor: 4.5, why: "primary button label" },
  { foreground: "--amber-text", background: "--panel", floor: 4.5, why: "small links, bar tag and chips" },
  { foreground: "--amber-text", background: "--house", floor: 4.5, why: "small links and status labels" },
  { foreground: "--mute", background: "--panel", floor: 4.5, why: "disabled primary retains readable ink on its outlined, unfilled panel surface" },
  { foreground: "--text", background: "--raise", floor: 4.5, why: "survey counts keep the track background beneath their ink at every fill percentage" },
  { foreground: "--data-ink", background: "--raise", floor: 3, why: "a survey or meter bar against its track (WCAG 1.4.11), now that it is ink rather than amber" },
  { foreground: "--amber-text", background: "--panel-2", floor: 4.5, why: "small accent controls on nested surfaces" },
  { foreground: "--amber-text", background: "--house", floor: 3, why: "30px marquee display numerals" },
  { foreground: "--text", background: "--house", floor: 3, why: "30px/34px display headings" },
  { foreground: "--qr-ink", background: "--qr-paper", floor: 4.5, why: "pinned camera-readable code" },
];

describe("both token sets hold their measured contrast floors", () => {
  it("composites transparent edges before measuring their contrast", () => {
    expect(contrast("rgba(255, 255, 255, 0)", "#000000")).toBe(1);
    expect(contrast("rgba(255, 255, 255, .5)", "#000000")).toBeCloseTo(5.281, 3);
    expect(contrast("rgba(255, 255, 255, 1)", "#000000")).toBe(21);
  });
  it("has a complete light palette and identical explicit/System light declarations", () => {
    expect(Object.keys(lightPalette).sort()).toEqual(Object.keys(darkPalette).sort());
    expect(systemLightPalette).toEqual(lightPalette);
  });
  for (const [theme, tokens] of Object.entries(themeTokens)) {
    for (const background of ["--house", "--panel", "--panel-2"]) {
      it(`${theme}: rendered control edge on ${background} >= 3:1 (WCAG 1.4.11)`, () => {
        const ratio = contrast(tokens["--line-strong"], tokens[background]);
        expect(ratio, `${ratio.toFixed(3)}:1 after alpha compositing`).toBeGreaterThanOrEqual(3);
      });
    }
    for (const pair of pairs) {
      it(`${theme}: ${pair.foreground} on ${pair.background} >= ${pair.floor}:1 (${pair.why})`, () => {
        const ratio = contrast(tokens[pair.foreground], tokens[pair.background]);
        expect(ratio, `${ratio.toFixed(3)}:1 - ${pair.why}`).toBeGreaterThanOrEqual(pair.floor);
      });
    }
  }
  // Every focus indicator the kit draws (an outline, or a ring for the text
  // field) paints a token that stands 3:1 off the page, the panels and the
  // raised fill a selected segment wears (three outlines are drawn inside their
  // control) in both palettes (WCAG 1.4.11; ui-design: focus rings at 3:1). `--amber` read
  // 1.63:1 on the light page and 1.79:1 on a light panel until `2026-11-22`
  // (BACKLOG 26). Forced colours paint system colours, which no token carries.
  const focusTokens = new Map<string, string[]>();
  parse(kitCss).walkRules(rule => {
    if (!/:focus/.test(rule.selector)) return;
    rule.walkDecls(/^(outline|outline-color|box-shadow)$/, declaration => {
      for (const [, token] of declaration.value.matchAll(/var\((--[\w-]+)\)/g)) {
        focusTokens.set(token, [...(focusTokens.get(token) ?? []), rule.selector]);
      }
    });
  });
  it("reads the kit's focus rules (a renamed rule cannot pass empty)", () => {
    expect([...focusTokens.values()].flat()).toEqual(expect.arrayContaining([
      ".screen :focus-visible", ".btn:focus-visible", ".check input:focus-visible + .check__box", ".field__input:focus",
    ]));
  });
  for (const [theme, tokens] of Object.entries(themeTokens)) {
    for (const [token, selectors] of focusTokens) {
      for (const background of ["--house", "--panel", "--panel-2", "--raise"]) {
        it(`${theme}: focus indicator ${token} on ${background} >= 3:1 (${selectors[0]})`, () => {
          const ratio = contrast(tokens[token], tokens[background]);
          expect(ratio, `${ratio.toFixed(3)}:1 - ${selectors.join(", ")}`).toBeGreaterThanOrEqual(3);
        });
      }
    }
  }
  it("holds actual light disabled ghost/quiet labels (faint on panel) to 3:1", () => {
    // Stage 5a CSS actually uses --faint here, not --mute. The muted pair above
    // is tested too; a test of that alone would miss the rendered disabled ink.
    expect(contrast(themeTokens.light["--faint"], themeTokens.light["--panel"])).toBeGreaterThanOrEqual(3);
  });
  it("names the dark inactive-control exemption instead of silently weakening a text floor", () => {
    // --faint on --panel is 2.815:1 in the retained dark palette. Disabled ghost
    // and quiet controls are exempt under WCAG 1.4.3 (inactive UI components).
    // This records that exception only; readable --mute and primary labels
    // retain 4.5 above. Other uses of --faint are not certified by this suite.
    expect(contrast(themeTokens.dark["--faint"], themeTokens.dark["--panel"])).toBeCloseTo(2.815, 2);
  });
});

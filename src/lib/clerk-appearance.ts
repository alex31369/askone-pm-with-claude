/* Clerk Core 3 derives shades from CSS variables with color-mix() and relative
   colours. The same tokens follow explicit themes and System without a server
   guess or a second palette in JavaScript. */

export const clerkAppearance = {
  elements: {
    // This really accepts several addresses (comma/space/Enter or paste), so
    // retain the tall field. A class hook keeps descendant/state selectors in
    // real CSS: the loaded Clerk renderer flattened our nested appearance
    // object, leaving an idle ring and a short editor despite passing units.
    tagInputContainer: "field__input field__input--addresses",
    // Clerk reuses colorPrimary for recipient text as well as filled buttons.
    // The pill alone needs the readable accent in the light palette.
    tagPillContainer: "field__address",
    // Clerk's navigation, tabs and section actions take colorPrimary as ink.
    // One hook, three rules in kit.css: each needs its own state qualifier,
    // and the inactive states are already correct.
    navbarButton: "clerk-accent clerk-tap",
    navbarMobileMenuButton: "clerk-tap",
    modalCloseButton: "clerk-tap",
    organizationSwitcherTrigger: "clerk-tap",
    organizationSwitcherPopoverActionButton: "clerk-tap",
    userButtonTrigger: "clerk-tap",
    userButtonPopoverActionButton: "clerk-tap",
    tabButton: "clerk-accent",
    profileSectionPrimaryButton: "clerk-accent",
    activeDeviceIcon: {
      "--cl-chassis-bottom": "#d2d2d2", "--cl-chassis-back": "#e6e6e6",
      "--cl-chassis-screen": "#e6e6e6", "--cl-screen": "#111111",
    },
  },
  variables: {
    colorPrimary: "var(--amber)",
    colorPrimaryForeground: "var(--amber-ink)",
    colorBackground: "var(--panel)",
    colorForeground: "var(--text)",
    colorMuted: "var(--panel-2)",
    colorMutedForeground: "var(--mute)",
    colorInput: "var(--house)",
    colorInputForeground: "var(--text)",
    colorBorder: "var(--line-strong)",
    colorNeutral: "var(--text)",
    colorRing: "var(--amber)",
    colorDanger: "var(--rose)",
    colorSuccess: "var(--mint)",
    borderRadius: "var(--r-2)",
    // The faces are already loaded by `next/font`; the tokens name them.
    fontFamily: "var(--font-body)",
    fontFamilyButtons: "var(--font-body)",
  },
} as const;

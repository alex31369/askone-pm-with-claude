"use client";

import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Moon, Sun } from "lucide-react";
import { Icon } from "@/components/kit/Icon";
import { TabsChoice, TabChoice } from "@/components/kit/RoomShell";
import { preferenceForChoice, THEME_COOKIE, EMBED_THEME_COOKIE, themePreference, type Theme, type ThemePreference } from "@/lib/theme";

const ThemeContext = createContext<{ theme: ThemePreference; embed: boolean }>({ theme: "system", embed: false });
const CHANGE = "askone-theme-change";
const LIGHT = "(prefers-color-scheme: light)";

/** The server's value is also the hydration snapshot: no guessed client theme. */
export function ThemeProvider({ theme, embed = false, children }: { theme: ThemePreference; embed?: boolean; children: ReactNode }) {
  return <ThemeContext.Provider value={{ theme, embed }}>{children}</ThemeContext.Provider>;
}

function subscribe(notify: () => void) {
  const device = window.matchMedia(LIGHT);
  window.addEventListener(CHANGE, notify);
  device.addEventListener("change", notify);
  return () => {
    window.removeEventListener(CHANGE, notify);
    device.removeEventListener("change", notify);
  };
}

function deviceTheme(): Theme {
  return window.matchMedia(LIGHT).matches ? "light" : "dark";
}

function currentTheme(): Theme {
  const preference = themePreference(document.documentElement.getAttribute("data-theme"));
  return preference === "system" ? deviceTheme() : preference;
}

/** The palette on screen now, for a vendor control that must be told which to
 *  draw (Google's Sign in with Google button). Null before hydration while
 *  the server only knows "follow the device". */
export function useShownTheme(): Theme | null {
  const { theme } = useContext(ThemeContext);
  return useSyncExternalStore(subscribe, currentTheme, () => (theme === "system" ? null : theme));
}

export function ThemeSwitch() {
  const { theme: serverTheme, embed } = useContext(ThemeContext);
  const theme = useSyncExternalStore(subscribe, currentTheme, () => serverTheme);
  const router = useRouter();

  function changeTheme(choice: Theme) {
    const next = preferenceForChoice(choice, deviceTheme());
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    // Same surface's cookie scope when setting and deleting. Nothing is written
    // until the person chooses; choosing the device's current palette returns
    // to following it. Later device changes never erase an explicit preference.
    const scope = embed ? "; Path=/embed; SameSite=None; Secure; Partitioned" : `; Path=/; SameSite=Lax${secure}`;
    document.cookie = `${embed ? EMBED_THEME_COOKIE : THEME_COOKIE}=${next === "system" ? "" : next}; Max-Age=${next === "system" ? 0 : 31_536_000}${scope}`;
    if (next === "system") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", next);
    window.dispatchEvent(new Event(CHANGE));
    // The attribute repaints immediately. Refresh reconciles server HTML and
    // viewport metadata with the cookie; React does not observe cookie writes.
    router.refresh();
  }

  return <TabsChoice label="Theme">
    <TabChoice aria-label="Light" title="Light" selected={theme === "light"} onClick={() => changeTheme("light")}><Icon glyph={Sun} /></TabChoice>
    <TabChoice aria-label="Dark" title="Dark" selected={theme === "dark"} onClick={() => changeTheme("dark")}><Icon glyph={Moon} /></TabChoice>
  </TabsChoice>;
}

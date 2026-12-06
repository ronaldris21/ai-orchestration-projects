export const THEME_STORAGE_KEY = "hourglass-theme";
export const THEME_MEDIA_QUERY = "(prefers-color-scheme: dark)";

export const THEME_CHOICES = ["light", "dark", "system"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];
export type ResolvedTheme = "light" | "dark";

export function parseThemeChoice(value: unknown): ThemeChoice {
  return value === "light" || value === "dark" ? value : "system";
}

export function resolveTheme(choice: unknown, systemPrefersDark: boolean): ResolvedTheme {
  const parsed = parseThemeChoice(choice);
  if (parsed === "system") return systemPrefersDark ? "dark" : "light";
  return parsed;
}

/** Runs in <head> before first paint. Must agree with resolveTheme (theme.test.ts runs it against all combinations). */
export const themeInitScript = `(()=>{let c=null;try{c=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)})}catch{}const d=c==="dark"||(c!=="light"&&matchMedia(${JSON.stringify(THEME_MEDIA_QUERY)}).matches);const r=document.documentElement;r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light"})()`;

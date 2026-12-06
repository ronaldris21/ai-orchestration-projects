"use client";

import { useEffect, useSyncExternalStore } from "react";
import { parseThemeChoice, resolveTheme, THEME_MEDIA_QUERY, THEME_STORAGE_KEY, type ThemeChoice } from "@/lib/theme";

const listeners = new Set<() => void>();
let memoryChoice: ThemeChoice = "system";

function readChoice(): ThemeChoice {
  try {
    return parseThemeChoice(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return memoryChoice;
  }
}

function applyTheme() {
  const dark = resolveTheme(readChoice(), matchMedia(THEME_MEDIA_QUERY).matches) === "dark";
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const media = matchMedia(THEME_MEDIA_QUERY);
  media.addEventListener("change", listener);
  addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    media.removeEventListener("change", listener);
    removeEventListener("storage", listener);
  };
}

export function setThemeChoice(choice: ThemeChoice) {
  memoryChoice = choice;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {}
  listeners.forEach((listener) => listener());
}

export function useThemeChoice(): ThemeChoice {
  return useSyncExternalStore(subscribe, readChoice, () => "system");
}

/** The inline script in <head> sets the first paint; this keeps the class in step with the toggle, other tabs and the OS. */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    applyTheme();
    return subscribe(applyTheme);
  }, []);
  return children;
}

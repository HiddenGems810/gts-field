"use client";

import { useSyncExternalStore } from "react";
import { THEME_STORAGE_KEY } from "@/lib/color-theme";

const themeChange = "gts-field-theme-change";

function isLight() {
  return document.documentElement.dataset.theme === "light";
}

function applyTheme(light: boolean) {
  const root = document.documentElement;
  if (light) root.dataset.theme = "light";
  else delete root.dataset.theme;
  window.dispatchEvent(new Event(themeChange));
}

function subscribe(callback: () => void) {
  function syncStorage(event: StorageEvent) {
    if (event.key === THEME_STORAGE_KEY || event.key === null) {
      applyTheme(event.newValue === "light");
    }
  }

  window.addEventListener(themeChange, callback);
  window.addEventListener("storage", syncStorage);
  return () => {
    window.removeEventListener(themeChange, callback);
    window.removeEventListener("storage", syncStorage);
  };
}

const serverSnapshot = () => false;

export default function ThemeToggle() {
  const light = useSyncExternalStore(subscribe, isLight, serverSnapshot);

  function toggleTheme() {
    const next = !isLight();
    applyTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next ? "light" : "dark");
    } catch {
      // The active theme still works when storage is unavailable.
    }
  }

  return (
    <button className="theme-toggle" type="button" aria-label="Light mode" aria-pressed={light} title={light ? "Switch to dark mode" : "Switch to light mode"} onClick={toggleTheme}>
      <svg className="theme-sun" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
      </svg>
      <svg className="theme-moon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20.7 14.2A9 9 0 0 1 9.8 3.3a9 9 0 1 0 10.9 10.9Z" />
      </svg>
    </button>
  );
}

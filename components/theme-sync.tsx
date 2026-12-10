"use client";

import { useEffect } from "react";
import { THEME_STORAGE_KEY } from "@/lib/color-theme";

export default function ThemeSync() {
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "light" || saved === "dark") {
        document.documentElement.dataset.theme = saved;
      }
    } catch {
      // Ignore storage access errors in restricted browsing contexts
    }
  }, []);

  return null;
}

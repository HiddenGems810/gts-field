export const THEME_STORAGE_KEY = "gts-field-color-theme";

export const restoreColorTheme = `
  try {
    if (localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)}) === "light") {
      document.documentElement.dataset.theme = "light";
    }
  } catch {}
`;

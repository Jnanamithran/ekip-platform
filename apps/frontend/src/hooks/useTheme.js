import { createContext, useContext } from "react";

export const themeStorageKey = "ekip-theme";
export const systemThemeQuery = "(prefers-color-scheme: dark)";

export function getSavedTheme() {
  try {
    const saved = localStorage.getItem(themeStorageKey);
    return ["light", "dark", "system"].includes(saved) ? saved : "light";
  } catch {
    return "light";
  }
}

export const ThemeContext = createContext(null);

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used inside ThemeProvider");
  return context;
}

import { createContext, useContext } from "react";

export type Theme = "light" | "dark";

export const themeStorageKey = "ekip-theme";
export const systemThemeQuery = "(prefers-color-scheme: dark)";

export function getSavedTheme(): Theme | null {
  try {
    const saved = localStorage.getItem(themeStorageKey);
    return saved === "light" || saved === "dark" ? saved : null;
  } catch {
    return null;
  }
}

export const ThemeContext = createContext<{
  theme: Theme;
  toggleTheme: () => void;
} | null>(null);

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used inside ThemeProvider");
  return context;
}

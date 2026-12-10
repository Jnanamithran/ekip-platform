import { useEffect, useLayoutEffect, useState } from "react";
import {
  getSavedTheme,
  systemThemeQuery,
  ThemeContext,
  themeStorageKey,
} from "../../hooks/useTheme";

export default function ThemeProvider({ children }) {
  const [preference, setPreference] = useState(getSavedTheme);
  const [systemTheme, setSystemTheme] = useState(() =>
    matchMedia(systemThemeQuery).matches ? "dark" : "light"
  );
  const theme = preference ?? systemTheme;

  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  useEffect(() => {
    const media = matchMedia(systemThemeQuery);
    const syncSystemTheme = () => setSystemTheme(media.matches ? "dark" : "light");
    const syncPreference = (event) => {
      if (event.key === themeStorageKey || event.key === null) {
        setPreference(getSavedTheme());
      }
    };
    media.addEventListener("change", syncSystemTheme);
    window.addEventListener("storage", syncPreference);
    syncSystemTheme();
    return () => {
      media.removeEventListener("change", syncSystemTheme);
      window.removeEventListener("storage", syncPreference);
    };
  }, []);

  function toggleTheme() {
    const next = theme === "light" ? "dark" : "light";
    setPreference(next);
    try {
      localStorage.setItem(themeStorageKey, next);
    } catch {
      // The current tab still keeps the chosen theme if storage is unavailable.
    }
  }

  return <ThemeContext.Provider value={{ theme, toggleTheme }}>{children}</ThemeContext.Provider>;
}

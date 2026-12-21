import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import {
  getSavedTheme,
  systemThemeQuery,
  ThemeContext,
  themeStorageKey,
} from "../../hooks/useTheme";

export default function ThemeProvider({ children }) {
  const [preference, setPreference] = useState(getSavedTheme);
  const [systemDark, setSystemDark] = useState(() => matchMedia(systemThemeQuery).matches);
  const theme = preference === "system" ? (systemDark ? "dark" : "light") : preference;

  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  useEffect(() => {
    const syncPreference = (event) => {
      if (event.key === themeStorageKey || event.key === null) {
        setPreference(getSavedTheme());
      }
    };
    window.addEventListener("storage", syncPreference);
    const media = matchMedia(systemThemeQuery);
    const syncSystem = (event) => setSystemDark(event.matches);
    media.addEventListener("change", syncSystem);
    return () => {
      window.removeEventListener("storage", syncPreference);
      media.removeEventListener("change", syncSystem);
    };
  }, []);

  const setTheme = useCallback((next) => {
    if (!["light", "dark", "system"].includes(next)) return;
    setPreference(next);
    try {
      localStorage.setItem(themeStorageKey, next);
    } catch {
      // Keep the selected theme in memory if storage is unavailable.
    }
  }, []);

  function toggleTheme() {
    setTheme(theme === "light" ? "dark" : "light");
  }

  return (
    <ThemeContext.Provider value={{ theme, preference, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

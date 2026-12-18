import { useEffect, useLayoutEffect, useState } from "react";
import {
  getSavedTheme,
  ThemeContext,
  themeStorageKey,
} from "../../hooks/useTheme";

export default function ThemeProvider({ children }) {
  const [preference, setPreference] = useState(getSavedTheme);
  const theme = preference ?? "dark";

  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  useEffect(() => {
    const syncPreference = (event) => {
      if (event.key === themeStorageKey || event.key === null) {
        setPreference(getSavedTheme());
      }
    };
    window.addEventListener("storage", syncPreference);
    return () => {
      window.removeEventListener("storage", syncPreference);
    };
  }, []);

  function setTheme(next) {
    if (next !== "light" && next !== "dark") return;
    setPreference(next);
    try {
      localStorage.setItem(themeStorageKey, next);
    } catch {
      // Keep the selected theme in memory if storage is unavailable.
    }
  }

  function toggleTheme() {
    setTheme(theme === "light" ? "dark" : "light");
  }

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import * as api from "./apiClient";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [bootstrap, setBootstrap] = useState(null);
  const [loading, setLoading] = useState(true);
  const [bootstrapError, setBootstrapError] = useState("");
  const inFlight = useRef(null);
  const restoreAttempt = useRef(null);
  const lastRefresh = useRef(0);
  const generation = useRef(0);
  const signedIn = Boolean(user);

  const accept = useCallback((data) => {
    setBootstrap(data);
    setUser(data.user);
    setBootstrapError("");
    lastRefresh.current = Date.now();
    return data.user;
  }, []);

  const revalidate = useCallback(async () => {
    if (inFlight.current) return inFlight.current;
    const epoch = generation.current;
    const request = api.getBootstrap().then((data) => {
      if (epoch === generation.current) accept(data);
      return data;
    }).catch((error) => {
      if (epoch === generation.current && error.status === 401) {
        setUser(null);
        setBootstrap(null);
      }
      throw error;
    }).finally(() => { if (inFlight.current === request) inFlight.current = null; });
    inFlight.current = request;
    return request;
  }, [accept]);

  useEffect(() => {
    let alive = true;
    const attempt = restoreAttempt.current ??= (async () => {
      if (!api.getRefreshToken()) return null;
      try { return await api.restoreBootstrap(); }
      catch (error) {
        if (error.status === 401) return null;
        return { user: await api.getMe(), error: error.message };
      }
    })();
    attempt.then((data) => {
      if (!alive || !data) return;
      if (data.error) { setUser(data.user); setBootstrapError(data.error); }
      else accept(data);
    }).catch(() => {}).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [accept]);

  useEffect(() => {
    if (!signedIn) return;
    const refresh = () => revalidate().catch(() => {});
    const onFocus = () => { if (Date.now() - lastRefresh.current > 30000) refresh(); };
    window.addEventListener("focus", onFocus);
    window.addEventListener("ekip:revalidate", refresh);
    window.addEventListener("ekip:model-registry-changed", refresh);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("ekip:revalidate", refresh);
      window.removeEventListener("ekip:model-registry-changed", refresh);
    };
  }, [signedIn, revalidate]);

  async function hydrateLogin() {
    generation.current++;
    try { return accept(await api.getBootstrap()); }
    catch (error) {
      const me = await api.getMe();
      setUser(me);
      setBootstrapError(error.message);
      return me;
    }
  }
  async function doLogin(email, password, totpCode) {
    await api.login(email, password, totpCode);
    return hydrateLogin();
  }
  async function doCompleteSso(connection, ticket) {
    await api.completeSso(connection, ticket);
    return hydrateLogin();
  }
  async function doLogout() {
    generation.current++;
    await api.logout();
    setUser(null);
    setBootstrap(null);
    setBootstrapError("");
  }
  async function updatePreferences(changes) {
    const { preferences } = await api.savePreferences(changes);
    setBootstrap((current) => current && { ...current, preferences });
    return preferences;
  }

  return (
    <AuthContext.Provider value={{ user, bootstrap, bootstrapError, loading, revalidate, updatePreferences,
      login: doLogin, completeSso: doCompleteSso, logout: doLogout }}>
      {children}
    </AuthContext.Provider>
  );
}

// Keep the provider and its existing hook together.
// oxlint-disable-next-line react/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

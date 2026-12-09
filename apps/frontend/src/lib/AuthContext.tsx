import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import * as api from "./apiClient";

interface User {
  user_id: string;
  email?: string;
  name?: string;
  role?: string;
  role_id?: string;
  role_scope?: string;
  role_department_id?: string | null;
  department_ids?: string[];
  department?: string;
  department_id?: string;
  additional_department_ids?: string[];
  is_owner?: boolean;
  permissions?: string[];
}

const AuthContext = createContext<{
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
} | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  // true until we've checked whether an existing refresh token can
  // restore a session — App must wait on this before redirecting
  // anyone to /login, or a valid session gets kicked out on reload.
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      if (!api.getRefreshToken()) {
        setLoading(false);
        return;
      }
      try {
        setUser(await api.restoreSession());
      } catch {
        setUser(null);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function doLogin(email: string, password: string) {
    await api.login(email, password);
    const me = await api.getMe();
    setUser(me);
    return me;
  }

  async function doLogout() {
    await api.logout();
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ user, loading, login: doLogin, logout: doLogout }}>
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

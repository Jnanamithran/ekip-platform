import { useEffect, useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import ThemeToggle from "../components/ui/ThemeToggle";
import PageTransition from "../components/motion/PageTransition";
import { useAuth } from "../lib/AuthContext";
import { navForUser } from "../lib/nav";
import { startSso } from "../lib/apiClient";
import Card from "../components/ui/Card";
import Input from "../components/ui/Input";
import Button from "../components/ui/Button";
import StatusBanner from "../components/ui/StatusBanner";

export default function Login() {
  const { login, completeSso } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [connection, setConnection] = useState("");
  const [ssoPending, setSsoPending] = useState(false);

  useEffect(() => {
    const redirect = new URLSearchParams(window.location.hash.slice(1));
    if (!redirect.has("sso") && !redirect.has("sso_error")) return;
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    if (redirect.has("sso_error")) {
      sessionStorage.removeItem("ekip-sso-proof");
      setError("Single sign-on failed. Verify the organization code and contact your administrator if it continues.");
      return;
    }
    setSsoPending(true);
    completeSso(redirect.get("connection"), redirect.get("sso"))
      .then((user) => navigate(navForUser(user)[0]?.path || "/app/account", { replace: true }))
      .catch((failure) => setError(failure.message))
      .finally(() => setSsoPending(false));
  }, [completeSso, navigate]);

  async function handleSso(event) {
    event.preventDefault();
    setSsoPending(true);
    setError("");
    try {
      await startSso(connection.trim().toLowerCase());
    } catch (failure) {
      setError(failure.message);
      setSsoPending(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const user = await login(email, password);
      navigate(navForUser(user)[0]?.path || "/app/account");
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PageTransition className="flex min-h-dvh items-center justify-center bg-background px-4 py-16 sm:py-20">
      <div className="absolute top-4 right-4 sm:top-6 sm:right-6">
        <ThemeToggle />
      </div>
      <Card className="w-full max-w-md p-6 sm:p-8">
        <div className="mb-6 flex flex-col gap-3">
          <div className="flex items-center gap-2.5">
            <div className="grid size-7 place-items-center rounded-md bg-[var(--hero)] font-display text-xs font-bold text-[var(--cta-text)]">
              E
            </div>
            <h1 className="font-display text-xl font-semibold tracking-tight text-content">EKIP</h1>
          </div>
          <p className="text-sm leading-relaxed text-secondary">
            Enterprise Knowledge Intelligence Platform
          </p>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <Input
            id="email"
            label="Work email"
            type="email"
            placeholder="you@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <Input
            id="password"
            label="Password"
            type="password"
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          {error && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} />}
          <Button type="submit" disabled={submitting} className="mt-1">
            {submitting ? "Signing in…" : "Sign in"}
          </Button>
        </form>

        <form onSubmit={handleSso} className="mt-5 flex flex-col gap-2 border-t border-line pt-4">
          <Input id="sso-connection" label="Organization SSO code" value={connection}
            onChange={(event) => setConnection(event.target.value)} maxLength={40} required />
          <Button variant="secondary" disabled={ssoPending || submitting || !connection.trim()} type="submit">
            {ssoPending ? "Connecting to single sign-on" : "Sign in with SSO"}
          </Button>
        </form>

        <p className="mt-6 border-t border-line pt-4 text-xs text-secondary">
          Don&apos;t have an account?{" "}
          <Link to="/signup" className="font-medium text-accent underline-offset-4 hover:underline">
            Create one
          </Link>
        </p>
      </Card>
    </PageTransition>
  );
}

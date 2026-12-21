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
  const [totpCode, setTotpCode] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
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
      const user = await login(email, password, mfaRequired ? totpCode.trim() : undefined);
      navigate(navForUser(user)[0]?.path || "/app/account");
    } catch (err) {
      if (err.code === "MFA_REQUIRED") {
        setMfaRequired(true);
      }
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PageTransition className="relative flex min-h-dvh bg-background">
      <div className="absolute top-4 right-4 z-10 sm:top-6 sm:right-6">
        <ThemeToggle />
      </div>

      {/* Left editorial brand panel */}
      <div className="relative hidden w-[44%] max-w-xl flex-col justify-between overflow-hidden border-r border-line bg-rail p-10 lg:flex">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -left-24 size-72 rounded-full bg-accent/10 blur-3xl"
        />
        <div className="relative flex items-center gap-2.5">
          <img src="/logo-icon.png" alt="EKIP" className="size-8 rounded-lg object-contain dark:invert" />
          <span className="font-display text-lg font-semibold tracking-tight text-content">EKIP</span>
        </div>

        <div className="relative space-y-5">
          <h2 className="font-display text-3xl leading-[1.15] font-semibold tracking-tight text-content">
            Enterprise answers,<br />strictly scoped to your role.
          </h2>
          <p className="max-w-sm text-sm leading-relaxed text-secondary">
            Search internal documents, spreadsheets, and PostgreSQL sources with verified citations and local LLM inference.
          </p>
          <div className="grid gap-3 pt-2 text-xs text-secondary">
            {[
              ["Pre-retrieval RBAC", "Unauthorized vectors are filtered out before ranking or generation.", "bg-accent"],
              ["Hybrid search + citations", "Dense + BM25 retrieval with exact source links and edition checks.", "bg-success"],
              ["Self-hosted & local-first", "Run Ollama, Qdrant, and PostgreSQL on your own infrastructure.", "bg-warning"],
            ].map(([title, desc, dot]) => (
              <div key={title} className="rounded-lg border border-line bg-surface/85 p-3.5">
                <p className="flex items-center gap-2 font-medium text-content">
                  <span className={`size-1.5 rounded-full ${dot}`} aria-hidden="true" />
                  {title}
                </p>
                <p className="mt-0.5 pl-3.5 text-muted">{desc}</p>
              </div>
            ))}
          </div>
        </div>

        <p className="relative text-xs text-muted">Enterprise Knowledge Intelligence Platform</p>
      </div>

      {/* Right sign-in panel */}
      <div className="flex flex-1 items-center justify-center px-4 py-14 sm:px-8">
        <div className="w-full max-w-sm space-y-6">
          <div className="space-y-1.5">
            <div className="mb-3 flex items-center gap-2 lg:hidden">
              <img src="/logo-icon.png" alt="EKIP" className="size-7 rounded-lg object-contain dark:invert" />
              <span className="font-display text-base font-semibold tracking-tight text-content">EKIP</span>
            </div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-content">Welcome back</h1>
            <p className="text-sm text-secondary">Sign in to your workspace to continue.</p>
          </div>

          <Card className="p-6">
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
              {mfaRequired && (
                <Input
                  id="totp-code"
                  label="Authenticator code"
                  hint="Enter the 6-digit code from your authenticator app."
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="123456"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  required
                  autoFocus
                />
              )}
              {error && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} />}
              <Button type="submit" disabled={submitting} className="mt-1 w-full">
                {submitting ? "Signing in…" : "Sign in"}
              </Button>
            </form>

            <div className="my-5 flex items-center gap-3 text-[11px] font-medium uppercase tracking-wider text-muted">
              <span className="h-px flex-1 bg-line" />
              <span>or</span>
              <span className="h-px flex-1 bg-line" />
            </div>

            <form onSubmit={handleSso} className="flex flex-col gap-2.5">
              <Input id="sso-connection" label="Organization SSO code" placeholder="acme-corp" value={connection}
                onChange={(event) => setConnection(event.target.value)} maxLength={40} required />
              <Button variant="secondary" disabled={ssoPending || submitting || !connection.trim()} type="submit" className="w-full">
                {ssoPending ? "Connecting to single sign-on…" : "Sign in with SSO"}
              </Button>
            </form>
          </Card>

          <p className="text-center text-xs text-secondary">
            Don&apos;t have an organization yet?{" "}
            <Link to="/signup" className="font-medium text-content underline underline-offset-4 hover:opacity-80">
              Create one
            </Link>
          </p>
        </div>
      </div>
    </PageTransition>
  );
}

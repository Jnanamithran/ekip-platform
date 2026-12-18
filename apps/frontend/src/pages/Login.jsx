import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import ThemeToggle from "../components/ui/ThemeToggle";
import PageTransition from "../components/motion/PageTransition";
import { useAuth } from "../lib/AuthContext";
import { navForUser } from "../lib/nav";
import Card from "../components/ui/Card";
import Input from "../components/ui/Input";
import Button from "../components/ui/Button";
import StatusBanner from "../components/ui/StatusBanner";

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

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

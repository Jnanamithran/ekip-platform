import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import ThemeToggle from "../components/ui/ThemeToggle";
import PageTransition from "../components/motion/PageTransition";
import { useAuth } from "../lib/AuthContext";
import { registerOrganization } from "../lib/apiClient";
import Card from "../components/ui/Card";
import Input from "../components/ui/Input";
import Button from "../components/ui/Button";
import StatusBanner from "../components/ui/StatusBanner";

export default function Signup() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [orgName, setOrgName] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [departmentName, setDepartmentName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      await registerOrganization({
        organization_name: orgName,
        workspace_name: workspaceName,
        department_name: departmentName,
        admin_email: email,
        admin_password: password,
      });
      await login(email, password);
      navigate("/app");
    } catch (err) {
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

        <div className="relative space-y-4">
          <h2 className="font-display text-3xl leading-[1.15] font-semibold tracking-tight text-content">
            Set up your private<br />knowledge workspace.
          </h2>
          <p className="max-w-sm text-sm leading-relaxed text-secondary">
            Creating an organization provisions your initial workspace, default department, and protected Owner role in one transaction.
          </p>
          <ol className="space-y-2.5 pt-2 text-xs text-secondary">
            {[
              ["1", "Create organization, workspace, and department", "border-accent/25 bg-accent-subtle text-hero-text"],
              ["2", "Connect source connectors or upload files", "border-success/25 bg-success-subtle text-success"],
              ["3", "Invite team members with custom ranked roles", "border-warning/25 bg-warning-subtle text-warning"],
            ].map(([num, step, badge]) => (
              <li key={step} className="flex items-center gap-2.5 rounded-lg border border-line bg-surface/85 px-3.5 py-2.5 font-medium text-content">
                <span className={`flex size-5 shrink-0 items-center justify-center rounded-full border font-mono text-[10px] font-semibold ${badge}`} aria-hidden="true">
                  {num}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </div>

        <p className="relative text-xs text-muted">MIT Licensed · Local-first AI platform</p>
      </div>

      {/* Right form panel */}
      <div className="flex flex-1 items-center justify-center px-4 py-14 sm:px-8">
        <div className="w-full max-w-md space-y-6">
          <div className="space-y-1.5">
            <div className="mb-3 flex items-center gap-2 lg:hidden">
              <img src="/logo-icon.png" alt="EKIP" className="size-7 rounded-lg object-contain dark:invert" />
              <span className="font-display text-base font-semibold tracking-tight text-content">EKIP</span>
            </div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-content">
              Create your organization
            </h1>
            <p className="text-sm text-secondary">
              You will be the permanent organization Owner.
            </p>
          </div>

          <Card className="p-6">
            <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
              <Input
                id="orgName"
                label="Organization name"
                placeholder="Acme Corporation"
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                maxLength={120}
                required
              />
              <div className="grid gap-3.5 sm:grid-cols-2">
                <Input
                  id="workspaceName"
                  label="Default workspace"
                  placeholder="Headquarters"
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  maxLength={120}
                  required
                />
                <Input
                  id="departmentName"
                  label="Default department"
                  placeholder="General"
                  value={departmentName}
                  onChange={(e) => setDepartmentName(e.target.value)}
                  maxLength={120}
                  required
                />
              </div>
              <Input
                id="email"
                label="Your work email"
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
                placeholder="At least 8 characters"
                hint="Min 8 chars with uppercase, lowercase, and a number."
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={8}
                required
              />
              {error && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} />}
              <Button type="submit" disabled={submitting} className="mt-1 w-full">
                {submitting ? "Creating organization…" : "Create organization"}
              </Button>
            </form>
          </Card>

          <p className="text-center text-xs text-secondary">
            Already have an account?{" "}
            <Link to="/login" className="font-medium text-content underline underline-offset-4 hover:opacity-80">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </PageTransition>
  );
}

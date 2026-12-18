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
    <PageTransition className="flex min-h-dvh items-center justify-center bg-background px-4 py-16 sm:py-20">
      <div className="absolute top-4 right-4 sm:top-6 sm:right-6">
        <ThemeToggle />
      </div>
      <Card className="w-full max-w-md p-6 sm:p-8">
        <div className="mb-6 flex flex-col gap-2">
          <h1 className="font-display text-xl font-semibold tracking-tight text-content">
            Create your organization
          </h1>
          <p className="text-xs leading-relaxed text-secondary">
            You will be the organization Owner. This role is permanent and cannot be reassigned.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
          <Input
            id="orgName"
            label="Organization name"
            placeholder="Your organization"
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
            maxLength={120}
            required
          />
          <Input
            id="workspaceName"
            label="Default workspace name"
            placeholder="Headquarters"
            value={workspaceName}
            onChange={(e) => setWorkspaceName(e.target.value)}
            maxLength={120}
            required
          />
          <Input
            id="departmentName"
            label="Default department name"
            placeholder="General"
            value={departmentName}
            onChange={(e) => setDepartmentName(e.target.value)}
            maxLength={120}
            required
          />
          <Input
            id="email"
            label="Your email"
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
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={8}
            required
          />
          {error && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} />}
          <Button type="submit" disabled={submitting} className="mt-1">
            {submitting ? "Creating…" : "Create organization"}
          </Button>
        </form>

        <p className="mt-6 border-t border-line pt-4 text-xs text-secondary">
          Already have an account?{" "}
          <Link to="/login" className="font-medium text-accent underline-offset-4 hover:underline">
            Sign in
          </Link>
        </p>
      </Card>
    </PageTransition>
  );
}

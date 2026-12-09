import type { FormEvent } from "react";
import ThemeToggle from "../components/ui/ThemeToggle";
import PageTransition from "../components/motion/PageTransition";
import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { useAuth } from "../lib/AuthContext";
import { registerOrganization } from "../lib/apiClient";
import Card from "../components/ui/Card";
import Input from "../components/ui/Input";
import Button from "../components/ui/Button";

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

    async function handleSubmit(e: FormEvent<HTMLFormElement>) {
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
            // Account exists now, but we still need a real token — log in
            // right after signing up so the user lands straight in the app.
            await login(email, password);
            navigate("/app");
        } catch (err) {
            setError((err as Error).message);
        } finally {
            setSubmitting(false);
        }
    }

    return (
        <PageTransition className="flex min-h-dvh items-center justify-center px-4 py-16 sm:py-20">
            <div className="absolute top-4 right-4 sm:top-6 sm:right-6"><ThemeToggle /></div>
            <Card className="w-full max-w-md p-6 sm:p-8">
                <div className="mb-6 flex flex-col gap-2">
                    <h1 className="text-2xl font-semibold tracking-tight text-content">Create your organization</h1>
                    <p className="text-sm leading-relaxed text-muted">
                        You will be the organization Owner. This role is permanent and cannot be reassigned.
                    </p>
                </div>

                <form onSubmit={handleSubmit} className="flex flex-col gap-4">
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
                    {error && <p className="notice notice-error">{error}</p>}
                    <Button type="submit" disabled={submitting} className="mt-2">
                        {submitting ? "Creating…" : "Create organization"}
                    </Button>
                </form>

                <p className="mt-6 border-t border-line pt-4 text-sm text-muted">
                    Already have an account?{" "}
                    <Link to="/login" className="font-medium text-accent underline-offset-4 hover:underline">
                        Sign in
                    </Link>
                </p>
            </Card>
        </PageTransition>
    );
}
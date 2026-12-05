import type { FormEvent } from "react";
import PageTransition from "../components/motion/PageTransition";
import { useAuth } from "../lib/AuthContext";
import { useState } from "react";
import { changePassword } from "../lib/apiClient";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";

export default function AccountSettings() {
  const { user } = useAuth();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (newPassword !== confirmPassword) {
      setError("New passwords do not match.");
      return;
    }

    setSaving(true);
    try {
      const result = await changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setNotice(result.message);
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <PageTransition className="page-stack max-w-xl">
      <div className="page-heading">
        <h1 className="text-2xl font-semibold tracking-tight text-content">Account</h1>
        <p className="text-sm text-muted">
          Your account details and password settings.
        </p>
      </div>

      <Card className="p-4 sm:p-6">
        <h2 className="text-base font-semibold text-content">Account details</h2>
        <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3 border-t border-line pt-4 text-sm">
          <dt className="text-muted">Email</dt>
          <dd className="wrap-anywhere text-content">{user?.email ?? "—"}</dd>
          <dt className="text-muted">Role</dt>
          <dd className="wrap-anywhere text-content">
            {user?.is_owner ? "Owner (protected)" : user?.role ?? "—"}
          </dd>
          <dt className="text-muted">Department</dt>
          <dd className="wrap-anywhere text-content">{user?.department ?? "—"}</dd>
        </dl>
      </Card>

      <Card className="p-4 sm:p-6">
        <h2 className="text-base font-semibold text-content">Change password</h2>
        <p className="mt-1 mb-4 text-sm text-muted">
          Update your EKIP account password.
        </p>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1 text-sm text-content">
            Current password
            <input
              required
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              className="form-control"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm text-content">
            New password
            <input
              required
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              className="form-control"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm text-content">
            Confirm new password
            <input
              required
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              className="form-control"
            />
          </label>
          {error && <p role="alert" className="notice notice-error">{error}</p>}
          {notice && <p role="status" className="notice notice-success">{notice}</p>}
          <Button type="submit" disabled={saving} className="sm:self-start">
            {saving ? "Updating…" : "Change password"}
          </Button>
        </form>
      </Card>
    </PageTransition>
  );
}

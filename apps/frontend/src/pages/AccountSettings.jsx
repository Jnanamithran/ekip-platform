import { useState } from "react";
import PageTransition from "../components/motion/PageTransition";
import { useAuth } from "../lib/AuthContext";
import { changePassword } from "../lib/apiClient";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Input from "../components/ui/Input";
import StatusBanner from "../components/ui/StatusBanner";
import Badge from "../components/ui/Badge";
import { PreferenceForm } from "../components/account/Preferences";
import ApiKeys from "../components/account/ApiKeys";
import MfaSettings from "../components/account/MfaSettings";
import { hasPermission } from "../lib/nav";

export default function AccountSettings() {
  const { user, bootstrap } = useAuth();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function submit(event) {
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
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <PageTransition className="page-stack max-w-4xl">
      <div className="page-heading">
        <h1 className="text-2xl font-semibold tracking-tight text-content">Account</h1>
        <p className="text-sm text-secondary">
          Your account details and password settings.
        </p>
      </div>

      <Card className="p-5">
        <h2 className="text-sm font-semibold text-content">Account details</h2>
        <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-3 border-t border-line pt-4 text-sm">
          <dt className="text-xs font-medium text-muted">Email</dt>
          <dd className="wrap-anywhere text-content">{user?.email ?? "—"}</dd>
          <dt className="text-xs font-medium text-muted">Role</dt>
          <dd className="wrap-anywhere">
            <Badge tone="neutral">
              {user?.is_owner ? "Owner (protected)" : user?.role ?? "—"}
            </Badge>
          </dd>
          <dt className="text-xs font-medium text-muted">Department</dt>
          <dd className="wrap-anywhere text-content">{user?.department ?? "—"}</dd>
        </dl>
      </Card>

      {bootstrap && <Card className="space-y-4 p-5"><h2 className="text-base font-semibold">Preferences</h2><PreferenceForm /></Card>}
      {hasPermission(user, "documents:search") && <ApiKeys />}
      <MfaSettings key={String(Boolean(user?.mfa_enabled))} initialEnabled={Boolean(user?.mfa_enabled)} />

      <Card className="p-5">
        <h2 className="text-sm font-semibold text-content">Change password</h2>
        <p className="mt-1 mb-4 text-xs text-secondary">
          Update your EKIP account password.
        </p>
        <form onSubmit={submit} className="flex flex-col gap-3.5">
          <Input
            id="current-password"
            label="Current password"
            required
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
          />
          <Input
            id="new-password"
            label="New password"
            required
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
          />
          <Input
            id="confirm-password"
            label="Confirm new password"
            required
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
          />
          {error && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} />}
          {notice && <StatusBanner tone="success" message={notice} onDismiss={() => setNotice("")} />}
          <Button type="submit" disabled={saving} className="mt-1 sm:self-start">
            {saving ? "Updating…" : "Change password"}
          </Button>
        </form>
      </Card>
    </PageTransition>
  );
}

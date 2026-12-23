import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { ShieldCheck } from "lucide-react";
import { apiFetch } from "../../lib/apiClient";
import Badge from "../ui/Badge";
import Button from "../ui/Button";
import Card from "../ui/Card";
import Input from "../ui/Input";
import StatusBanner from "../ui/StatusBanner";

export default function MfaSettings({ initialEnabled = false }) {
  const [enabled, setEnabled] = useState(Boolean(initialEnabled));
  const [setup, setSetup] = useState(null);
  const [qrResult, setQrResult] = useState(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!setup?.otpauth_uri) return undefined;

    let active = true;
    const uri = setup.otpauth_uri;
    QRCode.toDataURL(uri, { errorCorrectionLevel: "M", margin: 2, width: 220 })
      .then((dataUrl) => {
        if (active) setQrResult({ uri, dataUrl });
      })
      .catch(() => {
        if (active) setQrResult({ uri, error: "Could not generate a QR code. You can enter the setup key manually." });
      });

    return () => {
      active = false;
    };
  }, [setup?.otpauth_uri]);

  const qrResultMatchesSetup = Boolean(setup?.otpauth_uri && qrResult?.uri === setup.otpauth_uri);
  const qrCode = qrResultMatchesSetup ? qrResult.dataUrl : "";
  const qrError = qrResultMatchesSetup ? qrResult.error : "";

  async function startSetup(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const data = await apiFetch("/auth/mfa/setup", {
        method: "POST",
        body: JSON.stringify({ current_password: currentPassword }),
      });
      setSetup(data);
      setCurrentPassword("");
      setCode("");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function enable(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await apiFetch("/auth/mfa/enable", {
        method: "POST",
        body: JSON.stringify({ code: code.trim() }),
      });
      setEnabled(true);
      setSetup(null);
      setCode("");
      setNotice(res.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function disable(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await apiFetch("/auth/mfa/disable", {
        method: "POST",
        body: JSON.stringify({ code: code.trim() }),
      });
      setEnabled(false);
      setCode("");
      setNotice(res.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-4 text-accent" strokeWidth={1.75} aria-hidden="true" />
          <h2 className="text-sm font-semibold text-content">Two-factor authentication</h2>
        </div>
        <Badge tone={enabled ? "success" : "neutral"}>{enabled ? "Enabled" : "Off"}</Badge>
      </div>
      <p className="mt-1 mb-4 text-xs text-secondary">
        Protect your account offline using any TOTP authenticator app (Google Authenticator, Authy, 1Password, or Bitwarden).
      </p>

      {error && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} className="mb-3" />}
      {notice && <StatusBanner tone="success" message={notice} onDismiss={() => setNotice("")} className="mb-3" />}

      {!enabled && !setup && (
        <form onSubmit={startSetup} className="space-y-3.5">
          <Input
            id="mfa-current-password"
            label="Current password"
            type="password"
            autoComplete="current-password"
            required
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
          />
          <Button type="submit" variant="secondary" size="sm" disabled={busy || !currentPassword}>
            {busy ? "Preparing…" : "Set up authenticator app"}
          </Button>
        </form>
      )}

      {!enabled && setup && (
        <form onSubmit={enable} className="space-y-3.5">
          <div className="rounded-lg border border-line bg-rail p-3.5 text-xs">
            <p className="font-medium text-content">Scan this QR code with your authenticator app:</p>
            {qrCode ? (
              <img
                src={qrCode}
                alt="MFA setup QR code. Keep it private because it contains your account secret."
                className="mx-auto my-3 size-56 rounded bg-white p-2"
              />
            ) : !qrError ? (
              <p role="status" className="mt-2 text-muted">Preparing QR code…</p>
            ) : (
              <p role="alert" className="mt-2 text-danger">{qrError}</p>
            )}
            <p className="mt-2 font-medium text-content">Or enter this setup key manually:</p>
            <code className="mt-1.5 block select-all break-all rounded border border-line bg-surface px-2.5 py-2 font-mono text-xs text-content">
              {setup.secret}
            </code>
            <p className="mt-2 text-[11px] text-muted">Keep the QR code and setup key private. Anyone with them can generate your sign-in codes.</p>
          </div>
          <Input
            id="mfa-enable-code"
            label="6-digit verification code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="123456"
            required
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={busy || code.trim().length < 6}>
              {busy ? "Verifying…" : "Verify and enable"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => {
                setSetup(null);
                setCode("");
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}

      {enabled && (
        <form onSubmit={disable} className="space-y-3">
          <Input
            id="mfa-disable-code"
            label="Enter current 6-digit code to disable"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="123456"
            required
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <Button type="submit" variant="danger" size="sm" disabled={busy || code.trim().length < 6}>
            {busy ? "Disabling…" : "Disable two-factor auth"}
          </Button>
        </form>
      )}
    </Card>
  );
}

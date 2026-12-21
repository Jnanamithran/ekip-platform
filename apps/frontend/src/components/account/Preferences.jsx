import { useLayoutEffect, useState } from "react";
import { useAuth } from "../../lib/AuthContext";
import { useTheme } from "../../hooks/useTheme";
import Select from "../ui/Select";
import Switch from "../ui/Switch";
import Button from "../ui/Button";
import Modal from "../ui/Modal";
import StatusBanner from "../ui/StatusBanner";

export function modelOptions(models) {
  return (
    <>
      <option value="">Workspace default</option>
      {["Local", "External API"].map((group) => {
        const entries = models.filter((model) => model.external === (group !== "Local"));
        return entries.length ? (
          <optgroup key={group} label={group}>
            {entries.map((model) => (
              <option key={model.id} value={model.id}
                data-meta={model.external ? "Cloud" : "Local"}
                title={model.vision ? "Vision enabled" : undefined}>
                {model.name} · {model.contextWindow.toLocaleString()} context
              </option>
            ))}
          </optgroup>
        ) : null;
      })}
    </>
  );
}

export function PreferenceForm({ onboarding = false, onDone, busy, setBusy }) {
  const { bootstrap, updatePreferences } = useAuth();
  const { setTheme } = useTheme();
  const [draft, setDraft] = useState(bootstrap.preferences);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [localBusy, setLocalBusy] = useState(false);
  const saving = busy || localBusy;
  const update = (key, value) => setDraft((current) => ({ ...current, [key]: value }));

  async function save(changes) {
    (setBusy || setLocalBusy)(true);
    setError("");
    setNotice("");
    try {
      const next = await updatePreferences(changes);
      setTheme(next.theme);
      setDraft(next);
      setNotice("Preferences saved.");
      onDone?.();
    } catch (error) {
      setError(error.message);
    } finally { (setBusy || setLocalBusy)(false); }
  }

  return (
    <form className="space-y-4" onSubmit={(event) => {
      event.preventDefault();
      save({ ...draft, ...(onboarding && { hasCompletedOnboarding: true }) });
    }}>
      <Select label="Theme" value={draft.theme} onChange={(event) => update("theme", event.target.value)}>
        <option value="light">Light</option><option value="dark">Dark</option><option value="system">System</option>
      </Select>
      <Select label="Default model" value={draft.defaultModelId || ""}
        onChange={(event) => update("defaultModelId", event.target.value || null)}>
        {modelOptions(bootstrap.availableModels)}
      </Select>
      <label className="block text-sm text-secondary">
        Personal instructions
        <textarea className="form-control mt-1 w-full" value={draft.personalInstructions}
          rows={3} maxLength={1600} placeholder="For example, use concise bullet points."
          onChange={(event) => update("personalInstructions", event.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <Switch label="Show reasoning steps" checked={draft.showReasoningSteps} onChange={(value) => update("showReasoningSteps", value)} />
        <Switch label="Auto-scroll" checked={draft.autoScroll} onChange={(value) => update("autoScroll", value)} />
      </div>
      {error && <StatusBanner tone="error" message={error} />}
      {notice && <StatusBanner tone="success" message={notice} />}
      <div className="flex flex-wrap justify-end gap-2">
        {onboarding
          ? <Button type="button" variant="ghost" disabled={saving} onClick={() => save({ hasCompletedOnboarding: true })}>Skip</Button>
          : <Button type="button" variant="ghost" disabled={saving} onClick={() => save({ hasCompletedOnboarding: false })}>Reset onboarding</Button>}
        <Button type="submit" disabled={saving}>{onboarding ? "Get started" : "Save preferences"}</Button>
      </div>
    </form>
  );
}

export default function Onboarding() {
  const { bootstrap, updatePreferences } = useAuth();
  const { setTheme } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const preference = bootstrap?.preferences;
  useLayoutEffect(() => {
    if (preference?.theme) setTheme(preference.theme);
  }, [preference?.theme, setTheme]);
  if (!preference || preference.hasCompletedOnboarding) return null;
  async function skip() {
    setBusy(true);
    setError("");
    try { await updatePreferences({ hasCompletedOnboarding: true }); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return (
    <Modal title="Set up your workspace" busy={busy} onClose={skip}>
      {error && <StatusBanner tone="error" message={error} />}
      <PreferenceForm onboarding busy={busy} setBusy={setBusy} />
    </Modal>
  );
}

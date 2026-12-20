import { useId, useState } from "react";
import { apiFetch } from "../../lib/apiClient";
import Badge from "../ui/Badge";
import Button from "../ui/Button";
import StatusBanner from "../ui/StatusBanner";

export default function VerificationControl({ path, initial, canVerify }) {
  const [saved, setSaved] = useState(null);
  const review = saved || initial;
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const inputId = useId();

  async function save(event) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      setSaved(await apiFetch(path, {
        method: "PUT",
        body: JSON.stringify({ review_by: date, ...(review?.edition && { edition: review.edition }) }),
      }));
      setEditing(false);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {review?.status === "verified" && <Badge tone="success">Verified</Badge>}
        {review?.status === "expired" && <Badge tone="warning">Review expired</Badge>}
        {review?.review_by && <span className="text-xs text-muted">Review by {review.review_by.slice(0, 10)} UTC</span>}
        {canVerify && (
          <Button variant="secondary" size="sm" type="button" onClick={() => setEditing((value) => !value)}>
            {editing ? "Cancel review" : review?.verified_at ? "Renew review" : "Mark verified"}
          </Button>
        )}
      </div>
      {editing && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={save}>
          <label htmlFor={inputId} className="flex flex-col gap-1 text-xs text-secondary">
            Review by (UTC)
            <input id={inputId} type="date" required value={date} onChange={(event) => setDate(event.target.value)}
              className="rounded-md border border-line bg-background px-2 py-1.5 text-content"
              min={new Date().toISOString().slice(0, 10)} />
          </label>
          <Button size="sm" type="submit" disabled={!date || pending}>Save verification</Button>
        </form>
      )}
      {error && <StatusBanner tone="error" message={error} />}
    </div>
  );
}

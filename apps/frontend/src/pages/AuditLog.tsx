import { useEffect, useState } from "react";
import PageTransition from "../components/motion/PageTransition";
import { apiFetch } from "../lib/apiClient";

export default function AuditLog() {
  const [status, setStatus] = useState("Loading audit events?");

  useEffect(() => {
    let active = true;
    apiFetch("/admin/audit")
      .then(({ rows }) => {
        if (active) setStatus(rows.length ? rows.length + " recent events" : "No audit events.");
      })
      .catch(() => {
        if (active) setStatus("Could not load the audit log.");
      });
    return () => { active = false; };
  }, []);

  return (
    <PageTransition className="page-stack max-w-5xl">
      <h1 className="text-2xl font-semibold tracking-tight text-content">Audit log</h1>
      <p role="status" className="text-sm text-muted">{status}</p>
    </PageTransition>
  );
}

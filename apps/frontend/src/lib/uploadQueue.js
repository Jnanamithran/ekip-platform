export function reconcileUploadQueue(queue, requestedKeys, documents) {
  const requested = new Set(requestedKeys);
  const byId = new Map(documents.map((document) => [document.id, document]));
  let changed = false;
  const updated = queue.flatMap((item) => {
    if (item.phase !== "indexing" || !requested.has(item.key)) return [item];
    const document = byId.get(item.documentId);
    const failed = document && (document.ingestion_job?.status === "Failed" ||
      ["Failed", "Timed out"].includes(document.status) || document.stage?.startsWith("Re-index failed."));
    if (document?.status === "Indexed" && !failed) {
      changed = true;
      return [];
    }
    if (!document || failed) {
      changed = true;
      return [{ ...item, phase: "failed", error: document
        ? document.stage || "Indexing failed."
        : "Indexing status is no longer available for this file." }];
    }
    const status = document.stage || "Indexing";
    const progress = document.progress ?? item.progress;
    if (status === item.status && progress === item.progress) return [item];
    changed = true;
    return [{ ...item, status, progress }];
  });
  return changed ? updated : queue;
}

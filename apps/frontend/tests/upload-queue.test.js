import assert from "node:assert/strict";
import test from "node:test";
import { reconcileUploadQueue } from "../src/lib/uploadQueue.js";

const item = (key, documentId) => ({ key, documentId, phase: "indexing", progress: 5, status: "Queued for indexing" });

test("removes finished files one at a time and updates files still indexing", () => {
  const queue = [item("first", "doc-1"), item("second", "doc-2"), { key: "third", phase: "uploading" }];
  const next = reconcileUploadQueue(queue, ["first", "second"], [
    { id: "doc-1", status: "Indexed", ingestion_job: { status: "Complete" } },
    { id: "doc-2", status: "Processing", stage: "Extracting text", progress: 30 },
  ]);
  assert.deepEqual(next, [
    { ...queue[1], status: "Extracting text", progress: 30 },
    queue[2],
  ]);
});

test("keeps a failed replacement visible when the previous edition stays indexed", () => {
  const queue = [item("replacement", "doc-1")];
  const next = reconcileUploadQueue(queue, ["replacement"], [
    { id: "doc-1", status: "Indexed", stage: "Re-index failed. Could not parse file.", ingestion_job: { status: "Failed" } },
  ]);
  assert.deepEqual(next, [{ ...queue[0], phase: "failed", error: "Re-index failed. Could not parse file." }]);
});

test("an earlier poll cannot remove a later upload with the same document ID", () => {
  const queue = [item("first", "doc-1"), item("later", "doc-1")];
  const next = reconcileUploadQueue(queue, ["first"], [{ id: "doc-1", status: "Indexed" }]);
  assert.deepEqual(next, [queue[1]]);
});

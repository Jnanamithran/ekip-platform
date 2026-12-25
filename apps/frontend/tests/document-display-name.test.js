import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { displayFolderPath, sourceLabel, stripHashSuffix } from "../src/lib/documentDisplayName.js";

describe("documentDisplayName", () => {
  it("strips 10-char and 20-char hex hash suffixes before extension", () => {
    assert.equal(stripHashSuffix("policy (76ebde7bca).pdf"), "policy.pdf");
    assert.equal(stripHashSuffix("notes (0123456789abcdef0123).txt"), "notes.txt");
    assert.equal(stripHashSuffix("01_all_staff (76ebde7bca)"), "01_all_staff");
  });

  it("preserves names without hash suffixes", () => {
    assert.equal(stripHashSuffix("handbook (2026).pdf"), "handbook (2026).pdf");
    assert.equal(stripHashSuffix("plain.docx"), "plain.docx");
  });

  it("replaces Connector <uuid> prefix with readable connector name and type", () => {
    const raw = "Connector 1b068d4b-51f1-41df-88df-28bd272ddc6f/01_all_staff (76ebde7bca)";
    assert.equal(
      displayFolderPath(raw, { sourceName: "01_all_staff", sourceKind: "drive" }),
      "01_all_staff · Google Drive / 01_all_staff"
    );
    assert.equal(
      displayFolderPath(raw, { sourceKind: "dropbox" }),
      "Dropbox / 01_all_staff"
    );
    assert.equal(
      displayFolderPath(raw),
      "Removed connector / 01_all_staff"
    );
  });

  it("maps known source kinds to display labels", () => {
    assert.equal(sourceLabel("upload"), "Uploaded");
    assert.equal(sourceLabel("drive"), "Google Drive");
    assert.equal(sourceLabel("dropbox"), "Dropbox");
    assert.equal(sourceLabel(null), "Unknown");
  });
});

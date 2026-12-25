import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAnswerInline, parseAnswerMarkdown } from "../src/lib/answerMarkdown.js";

test("answer Markdown turns unordered markers into list items", () => {
  assert.deepEqual(
    parseAnswerMarkdown("Summary\n\n* **Scope**: Travel and meals.\n* **Limit**: $40."),
    [
      { type: "paragraph", text: "Summary" },
      { type: "list", items: ["**Scope**: Travel and meals.", "**Limit**: $40."] },
    ],
  );
});

test("answer inline parsing preserves bold labels and citation tokens", () => {
  assert.deepEqual(parseAnswerInline("**Scope** applies [1] and [S3]."), [
    { type: "strong", text: "Scope" },
    { type: "text", text: " applies " },
    { type: "citation", text: "[1]" },
    { type: "text", text: " and " },
    { type: "citation", text: "[S3]" },
    { type: "text", text: "." },
  ]);
});

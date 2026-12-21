import assert from "node:assert/strict";
import { test } from "node:test";
import {
  adminPageGuideFor,
  adminPageIdFor,
  adminPageSpotlightSteps,
} from "../src/lib/adminPageGuides.js";

test("admin route pages resolve to valid per-user guide IDs", () => {
  const routes = [
    ["/app/admin", "admin-panel"],
    ["/app/integrations", "integrations"],
    ["/app/data-sources", "data-sources"],
    ["/app/upload", "documents"],
    ["/app/permission-simulator", "permission-simulator"],
    ["/app/settings", "settings"],
  ];

  for (const [pathname, id] of routes) {
    assert.equal(adminPageIdFor({}, pathname), id);
    assert.ok(adminPageGuideFor({ id, label: id }).sections.length > 0);
  }
});

test("explicit admin tab IDs take precedence over route fallbacks", () => {
  assert.equal(adminPageIdFor({ id: "models" }, "/app/admin"), "models");
  assert.equal(adminPageIdFor({}, "/app/unmapped"), null);
});

test("page guides expose an anchored spotlight for the title and each major section", () => {
  const page = { id: "models", label: "Models" };
  const guide = adminPageGuideFor(page);
  const steps = adminPageSpotlightSteps(page, guide);

  assert.equal(steps.length, guide.sections.length + 1);
  assert.equal(steps[0].target, '[data-admin-guide="heading"], main h1');
  assert.ok(steps.slice(1).every(({ target, sectionIndex }) =>
    target === '[data-admin-guide="content"]' && Number.isInteger(sectionIndex)
  ));
});

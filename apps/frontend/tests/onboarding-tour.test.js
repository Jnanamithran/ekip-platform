import assert from "node:assert/strict";
import { test } from "node:test";
import { onboardingStepsForUser } from "../src/lib/onboardingTour.js";

test("document-search onboarding includes assistants but not admin tools", () => {
  const steps = onboardingStepsForUser({
    is_owner: false,
    role_scope: "organization",
    permissions: ["documents:search"],
  }, false);

  assert.ok(steps.some(({ title }) => title === "Explore Assistants"));
  assert.ok(steps.some(({ body }) => body.includes("company documents")));
  assert.ok(!steps.some(({ body }) => body.includes("Admin Panel")));
});

test("database-only onboarding describes database questions without document tools", () => {
  const steps = onboardingStepsForUser({
    is_owner: false,
    role_scope: "organization",
    permissions: ["data:query"],
  }, false);

  assert.ok(steps.some(({ body }) => body.includes("connected databases")));
  assert.ok(!steps.some(({ title }) => title === "Explore Assistants"));
});

test("document managers get a tools step without search-only chat steps", () => {
  const steps = onboardingStepsForUser({
    is_owner: false,
    role_scope: "organization",
    permissions: ["documents:upload"],
  }, false);

  assert.ok(!steps.some(({ title }) => title === "Start a new chat"));
  assert.ok(steps.some(({ body }) => body.includes("Documents")));
});

test("workspace owners get Admin Panel guidance", () => {
  const steps = onboardingStepsForUser({ is_owner: true, permissions: [] }, true);
  const accountStep = steps.find(({ target }) => target.includes("account-menu"));

  assert.equal(accountStep.title, "Profile & Admin Panel");
  assert.ok(accountStep.body.includes("Admin Panel"));
});

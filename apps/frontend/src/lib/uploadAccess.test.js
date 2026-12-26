import test from "node:test";
import assert from "node:assert/strict";
import { adminNavigationGroupsForUser, navForUser } from "./nav.js";

test("owner sees Documents in admin navigation", () => {
  const owner = { is_owner: true, permissions: ["documents:search", "documents:upload", "users:manage"] };
  const adminPaths = adminNavigationGroupsForUser(owner).flatMap((g) => g.items.map((i) => i.path));
  assert.ok(adminPaths.includes("/app/upload"));
});

test("admin sees Documents in admin navigation", () => {
  const admin = { is_owner: false, permissions: ["documents:search", "documents:upload", "users:manage"] };
  const adminPaths = adminNavigationGroupsForUser(admin).flatMap((g) => g.items.map((i) => i.path));
  assert.ok(adminPaths.includes("/app/upload"));
});

test("uploader without admin access has /app/upload in navForUser", () => {
  const uploaderWithChat = { is_owner: false, permissions: ["documents:search", "documents:upload"] };
  const uploaderOnly = { is_owner: false, permissions: ["documents:upload"] };
  assert.ok(navForUser(uploaderWithChat).some((i) => i.path === "/app/upload"));
  assert.ok(navForUser(uploaderOnly).some((i) => i.path === "/app/upload"));
});

test("user without upload permission cannot see /app/upload", () => {
  const viewer = { is_owner: false, permissions: ["documents:search"] };
  assert.equal(navForUser(viewer).some((i) => i.path === "/app/upload"), false);
});

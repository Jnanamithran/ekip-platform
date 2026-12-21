import { hasPermission, navForUser } from "./nav.js";

const DOCUMENT_MANAGEMENT_PERMISSIONS = [
  "documents:upload",
  "documents:delete",
  "documents:reindex",
  "documents:manage_access",
];

export function onboardingStepsForUser(user, canAccessAdmin) {
  const canSearchDocuments = hasPermission(user, "documents:search");
  const canQueryData = hasPermission(user, "data:query");
  const canChat = canSearchDocuments || canQueryData;
  const canManageDocuments = DOCUMENT_MANAGEMENT_PERMISSIONS.some((permission) =>
    hasPermission(user, permission)
  );
  const canManageDataSources = hasPermission(user, "data_sources:manage") ||
    hasPermission(user, "workspace:manage");
  const availablePages = new Set(navForUser(user).map(({ path }) => path));
  const tools = [
    ...(availablePages.has("/app/upload") ? ["Documents"] : []),
    ...(availablePages.has("/app/data-sources") ? ["Data Sources"] : []),
    ...(canAccessAdmin ? ["Admin Panel"] : []),
  ];

  const steps = [];
  if (canChat) {
    const sources = [
      ...(canSearchDocuments ? ["company documents"] : []),
      ...(canQueryData ? ["connected databases"] : []),
    ];
    steps.push({
      target: '[data-tour="new-session"]',
      title: "Start a new chat",
      body: `Ask questions about ${sources.join(" and ")}.`,
      placement: "right",
    });
    steps.push({
      target: '[data-tour="search-chats"]',
      title: "Search chats",
      body: "Find past conversations or open the command palette with Ctrl+K.",
      placement: "right",
    });
  }

  if (canSearchDocuments) {
    steps.push({
      target: '[data-tour="assistants"]',
      title: "Explore Assistants",
      body: "Use specialized team assistants scoped to indexed documents.",
      placement: "right",
    });
  }

  if (canManageDocuments || canManageDataSources || canAccessAdmin) {
    steps.push({
      target: '[data-tour="command-palette"]',
      title: "Your workspace tools",
      body: tools.length
        ? `Press Ctrl+K to find the tools available to you, including ${tools.join(", ")}.`
        : "Press Ctrl+K to find the pages and tools available to you.",
      placement: "bottom",
    });
  } else {
    steps.push({
      target: '[data-tour="command-palette"]',
      title: "Quick search",
      body: "Press Ctrl+K to jump to pages and actions available to your account.",
      placement: "bottom",
    });
  }

  steps.push({
    target: '[data-tour="account-menu"]',
    title: canAccessAdmin ? "Profile & Admin Panel" : "Your account",
    body: canAccessAdmin
      ? "Manage your profile and security settings, or open the Admin Panel to manage your workspace."
      : "Manage your profile and security settings, including two-factor authentication.",
    placement: "right",
  });

  return steps;
}

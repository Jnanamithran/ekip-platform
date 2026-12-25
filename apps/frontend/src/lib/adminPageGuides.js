const GUIDES = {
  "admin-panel": {
    summary: "Find the workspace administration tools available to your account.",
    sections: [
      { title: "Permission-filtered navigation", body: "The Admin Panel only shows pages your account is allowed to use." },
      { title: "Page guidance", body: "Use the help button in the header to replay the guide for the page you are viewing." },
    ],
  },
  "existing-connectors": {
    summary: "Review existing external content connections.",
    sections: [
      { title: "Connection status", body: "Check whether a source is connected, healthy, or needs attention." },
      { title: "Sync controls", body: "Review synchronization settings and run or monitor syncs where available." },
    ],
  },
  "add-connector": {
    summary: "Connect a new external content provider.",
    sections: [
      { title: "Choose a provider", body: "Select the service that contains the documents you want EKIP to index." },
      { title: "Authorize and configure", body: "Grant the minimum required access, then choose the source scope and sync settings." },
    ],
  },
  integrations: {
    summary: "Connect and manage supported workspace integrations.",
    sections: [
      { title: "Provider connection", body: "Authorize EKIP with the provider account used for company content." },
      { title: "Import and sync", body: "Select content to import and check its synchronization status." },
    ],
  },
  "data-sources": {
    summary: "Connect PostgreSQL databases and set query access rules.",
    sections: [
      { title: "Database connections", body: "Add or update a connection and verify that EKIP can reach it." },
      { title: "Table and row policies", body: "Grant roles access only to the tables and rows they need." },
    ],
  },
  documents: {
    summary: "Upload, index, organize, and govern workspace documents.",
    sections: [
      { title: "Upload and indexing", body: "Upload files or folders and watch the queue until each document finishes indexing." },
      { title: "Access and lifecycle", body: "Review document permissions, editions, folders, and re-index or remove content when needed." },
    ],
  },
  "permission-simulator": {
    summary: "Test which documents a user or role can retrieve.",
    sections: [
      { title: "Choose a test identity", body: "Select a user or role whose effective access you want to inspect." },
      { title: "Run a search test", body: "Use a representative question and review the authorized results before changing permissions." },
    ],
  },
  agents: {
    summary: "Manage reusable team assistants and their document scopes.",
    sections: [
      { title: "Assistant instructions", body: "Describe the assistant’s purpose and how it should respond." },
      { title: "Sources and access", body: "Choose authorized documents and a model that fit the assistant’s task." },
    ],
  },
  settings: {
    summary: "Manage workspace-wide preferences.",
    sections: [
      { title: "Workspace defaults", body: "Review settings that affect multiple users rather than only your personal account." },
      { title: "Save and verify", body: "Save changes, then test the affected workflow with an appropriately permissioned account." },
    ],
  },
  models: {
    summary: "Configure approved AI providers and models.",
    sections: [
      { title: "Providers", body: "Connect local or external model services before adding their models." },
      { title: "Models and evaluation", body: "Review availability and quality information, then approve and select a suitable model." },
      { title: "Web search policy", body: "Configure a provider, allowed domains, and permitted roles before enabling public web search." },
    ],
  },
  "search-settings": {
    summary: "Set workspace defaults for retrieval and answer generation.",
    sections: [
      { title: "Question mode and answer length", body: "Choose how EKIP routes questions and set a practical answer-length limit." },
      { title: "Retrieval tuning", body: "Tune candidate passages, context size, relevance threshold, and hybrid search weights." },
      { title: "Versioning and cache", body: "Decide whether to prefer current editions and reuse permission-checked answers." },
    ],
  },
  "document-processing": {
    summary: "Configure how uploaded files are parsed and indexed.",
    sections: [
      { title: "Parsing and chunking", body: "Choose how document text is extracted and divided into searchable passages." },
      { title: "OCR and visual routing", body: "Set scanned-page handling and visual processing thresholds where supported." },
      { title: "Apply changes", body: "Processing changes generally affect documents when they are indexed again." },
    ],
  },
  users: {
    summary: "Manage workspace members and their account access.",
    sections: [
      { title: "Invite and update users", body: "Add members, change role or department assignments, and manage account status." },
      { title: "Sensitive actions", body: "Use password resets and deactivation carefully; changes affect the selected user immediately." },
    ],
  },
  departments: {
    summary: "Organize members and access scopes into departments.",
    sections: [
      { title: "Create and edit", body: "Keep department names and descriptions aligned with the organization’s structure." },
      { title: "Membership and scope", body: "Review which users and department-scoped roles belong to each department." },
    ],
  },
  roles: {
    summary: "Define permission bundles and role hierarchy.",
    sections: [
      { title: "Permission selection", body: "Grant only the capabilities required for each job function." },
      { title: "Scope and hierarchy", body: "Choose organization or department scope and preserve the intended role-assignment hierarchy." },
      { title: "Validate", body: "Use Permission Simulator to confirm what a role can actually retrieve." },
    ],
  },
  "api-keys": {
    summary: "Issue and manage API credentials.",
    sections: [
      { title: "Create a key", body: "Name the key for its integration and give it only the access that integration needs." },
      { title: "Protect and rotate", body: "Copy the secret when created, store it securely, and revoke keys that are no longer used." },
    ],
  },
  analytics: {
    summary: "Review workspace activity, usage, and performance.",
    sections: [
      { title: "Question activity", body: "Compare seven-day question volume, unanswered rates, and average latency by role." },
      { title: "Repeated questions", body: "Use recurring questions to spot topics that may need better documentation." },
    ],
  },
  "query-history": {
    summary: "Review workspace questions, answers, and feedback.",
    sections: [
      { title: "Filter and inspect", body: "Find relevant Ask activity and review its status, sources, and feedback." },
      { title: "Export responsibly", body: "Treat queries and exports as potentially sensitive workspace data." },
    ],
  },
  "knowledge-gaps": {
    summary: "Find recurring questions that the knowledge base does not answer well.",
    sections: [
      { title: "Review clusters", body: "Look for repeated unanswered topics rather than treating every query as a separate gap." },
      { title: "Improve coverage", body: "Add or update suitable source material, then verify its indexing and access." },
    ],
  },
  "knowledge-health": {
    summary: "Check document freshness, duplicates, and recorded conflicts.",
    sections: [
      { title: "Review health signals", body: "Inspect stale editions, duplicate content, and detected conflicts." },
      { title: "Follow up", body: "Open the affected documents and resolve the underlying source or indexing issue." },
    ],
  },
  audit: {
    summary: "Review the organization’s append-only compliance log.",
    sections: [
      { title: "Search the event trail", body: "Filter by actor, action, or time to investigate administrative and security events." },
      { title: "Export evidence", body: "Export only the records needed for an approved review and store them securely." },
    ],
  },
  "document-access": {
    summary: "Audit document grants and access/index consistency.",
    sections: [
      { title: "Review grants", body: "Inspect which roles and departments are authorized for the selected documents." },
      { title: "Investigate drift", body: "Use the audit information to identify stale access or index state before changing permissions." },
    ],
  },
  "evaluation-candidates": {
    summary: "Review opted-in examples for answer-quality evaluation.",
    sections: [
      { title: "Review candidates", body: "Check feedback and evidence before including examples in an evaluation set." },
      { title: "Export fixtures", body: "Use approved, synthetic evaluation data to compare retrieval or model changes." },
    ],
  },
  "document-sets": {
    summary: "Group authorized documents into reusable sets.",
    sections: [
      { title: "Create a set", body: "Choose a clear name and select documents with a shared purpose." },
      { title: "Visibility", body: "Set visibility deliberately; a set does not grant access beyond the underlying document permissions." },
    ],
  },
  "slack-bots": {
    summary: "Configure Slack bot credentials and assistant defaults.",
    sections: [
      { title: "Bot configuration", body: "Set the bot name, channels, and default assistant." },
      { title: "Credentials and status", body: "Store tokens securely and note that saving a configuration does not itself start a live listener." },
    ],
  },
  actions: {
    summary: "Define HTTP actions for custom agents.",
    sections: [
      { title: "Action definition", body: "Set a clear name, endpoint, method, and instructions for when the action is appropriate." },
      { title: "Runtime status", body: "This page stores action definitions; check the status notice before expecting actions to run." },
    ],
  },
  "token-rate-limits": {
    summary: "Configure workspace and role-scoped usage budgets.",
    sections: [
      { title: "Choose a scope", body: "Use a global rule or target a specific role." },
      { title: "Set a budget", body: "Choose token, request, and time-window limits that match your capacity policy." },
      { title: "Runtime status", body: "Check the page notice to see which quotas are currently enforced." },
    ],
  },
};

const GUIDE_ID_BY_PATH = {
  "/app/admin": "admin-panel",
  "/app/integrations": "integrations",
  "/app/data-sources": "data-sources",
  "/app/upload": "documents",
  "/app/permission-simulator": "permission-simulator",
  "/app/settings": "settings",
};

export function adminPageIdFor(page, pathname) {
  return page.id || GUIDE_ID_BY_PATH[pathname] || null;
}

export function adminPageGuideFor(page) {
  return GUIDES[page.id] || {
    summary: page.description || `Review the ${page.label} workspace controls.`,
    sections: [
      { title: "Available controls", body: "Use this page to review the settings and actions available to your role." },
      { title: "Apply changes carefully", body: "Confirm the affected users and workspace scope before saving changes." },
    ],
  };
}

export function adminPageSpotlightSteps(page, guide) {
  return [
    {
      target: '[data-admin-guide="heading"], main h1',
      title: page.label,
      body: guide.summary,
    },
    ...guide.sections.map((section, sectionIndex) => ({
      target: '[data-admin-guide="content"]',
      sectionIndex,
      title: section.title,
      body: section.body,
    })),
  ];
}

CREATE TABLE "TeamAssistant" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workspace_id" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "name" TEXT NOT NULL,
    "instructions" TEXT NOT NULL,
    "model" TEXT NOT NULL
);

CREATE TABLE "TeamAssistantSource" (
    "assistant_id" TEXT NOT NULL REFERENCES "TeamAssistant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "document_id" TEXT NOT NULL REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    PRIMARY KEY ("assistant_id", "document_id")
);

CREATE UNIQUE INDEX "TeamAssistant_workspace_id_name_key" ON "TeamAssistant"("workspace_id", "name");
CREATE INDEX "TeamAssistantSource_document_id_idx" ON "TeamAssistantSource"("document_id");

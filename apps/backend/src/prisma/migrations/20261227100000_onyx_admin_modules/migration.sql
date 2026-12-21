-- CreateTable
CREATE TABLE "DocumentSet" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "is_public" BOOLEAN NOT NULL DEFAULT true,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentSet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentSetMember" (
    "set_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentSetMember_pkey" PRIMARY KEY ("set_id","document_id")
);

-- CreateTable
CREATE TABLE "SlackBotConfig" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "channel_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "assistant_id" TEXT,
    "respond_to_dm" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "encrypted_bot_token" TEXT,
    "encrypted_app_token" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SlackBotConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentAction" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'GET',
    "endpoint_url" TEXT NOT NULL,
    "headers_json" JSONB NOT NULL DEFAULT '{}',
    "encrypted_auth_token" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SearchSettings" (
    "workspace_id" TEXT NOT NULL,
    "default_mode" TEXT NOT NULL DEFAULT 'auto',
    "top_k" INTEGER NOT NULL DEFAULT 12,
    "context_chunks" INTEGER NOT NULL DEFAULT 5,
    "rerank_min_score" DOUBLE PRECISION NOT NULL DEFAULT -6.0,
    "dense_weight" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "bm25_weight" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "versioned_search" BOOLEAN NOT NULL DEFAULT true,
    "semantic_cache_enabled" BOOLEAN NOT NULL DEFAULT true,
    "max_output_tokens" INTEGER NOT NULL DEFAULT 512,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SearchSettings_pkey" PRIMARY KEY ("workspace_id")
);

-- CreateTable
CREATE TABLE "DocumentProcessingConfig" (
    "workspace_id" TEXT NOT NULL,
    "chunking_strategy" TEXT NOT NULL DEFAULT 'structure',
    "child_chunk_words" INTEGER NOT NULL DEFAULT 100,
    "chunk_overlap_words" INTEGER NOT NULL DEFAULT 20,
    "parent_context_enabled" BOOLEAN NOT NULL DEFAULT false,
    "contextual_retrieval_enabled" BOOLEAN NOT NULL DEFAULT false,
    "ocr_char_threshold" INTEGER NOT NULL DEFAULT 50,
    "scanned_page_ratio_threshold" DOUBLE PRECISION NOT NULL DEFAULT 0.30,
    "visual_enabled" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentProcessingConfig_pkey" PRIMARY KEY ("workspace_id")
);

-- CreateTable
CREATE TABLE "TokenRateLimit" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "scope_type" TEXT NOT NULL DEFAULT 'global',
    "role_id" TEXT,
    "max_tokens_per_window" INTEGER NOT NULL,
    "max_queries_per_window" INTEGER NOT NULL,
    "window_hours" INTEGER NOT NULL DEFAULT 24,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TokenRateLimit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DocumentSet_workspace_id_idx" ON "DocumentSet"("workspace_id");
CREATE UNIQUE INDEX "DocumentSet_workspace_id_name_key" ON "DocumentSet"("workspace_id", "name");

-- CreateIndex
CREATE INDEX "DocumentSetMember_document_id_idx" ON "DocumentSetMember"("document_id");

-- CreateIndex
CREATE INDEX "SlackBotConfig_workspace_id_idx" ON "SlackBotConfig"("workspace_id");
CREATE UNIQUE INDEX "SlackBotConfig_workspace_id_name_key" ON "SlackBotConfig"("workspace_id", "name");

-- CreateIndex
CREATE INDEX "AgentAction_workspace_id_idx" ON "AgentAction"("workspace_id");
CREATE UNIQUE INDEX "AgentAction_workspace_id_name_key" ON "AgentAction"("workspace_id", "name");

-- CreateIndex
CREATE INDEX "TokenRateLimit_workspace_id_scope_type_idx" ON "TokenRateLimit"("workspace_id", "scope_type");
CREATE UNIQUE INDEX "TokenRateLimit_workspace_id_name_key" ON "TokenRateLimit"("workspace_id", "name");

-- AddForeignKey
ALTER TABLE "DocumentSet" ADD CONSTRAINT "DocumentSet_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentSetMember" ADD CONSTRAINT "DocumentSetMember_set_id_fkey" FOREIGN KEY ("set_id") REFERENCES "DocumentSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentSetMember" ADD CONSTRAINT "DocumentSetMember_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SlackBotConfig" ADD CONSTRAINT "SlackBotConfig_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentAction" ADD CONSTRAINT "AgentAction_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchSettings" ADD CONSTRAINT "SearchSettings_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentProcessingConfig" ADD CONSTRAINT "DocumentProcessingConfig_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TokenRateLimit" ADD CONSTRAINT "TokenRateLimit_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

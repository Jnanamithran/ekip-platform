-- AlterTable
ALTER TABLE "AiAnswerHistory" ADD COLUMN     "context_document_versions" JSONB,
ADD COLUMN     "web_sources" JSONB;

-- AlterTable
ALTER TABLE "AiConversation" ADD COLUMN     "pinned" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "project_id" TEXT;

-- CreateTable
CREATE TABLE "UserPreference" (
    "user_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "theme" TEXT NOT NULL DEFAULT 'light',
    "default_model_id" TEXT,
    "default_local_model" TEXT,
    "personal_instructions" TEXT NOT NULL DEFAULT '',
    "show_reasoning_steps" BOOLEAN NOT NULL DEFAULT true,
    "auto_scroll" BOOLEAN NOT NULL DEFAULT true,
    "sidebar_collapsed" BOOLEAN NOT NULL DEFAULT false,
    "has_completed_onboarding" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "UserPreference_pkey" PRIMARY KEY ("user_id","workspace_id")
);

-- CreateTable
CREATE TABLE "ChatProject" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "icon" TEXT NOT NULL DEFAULT 'folder',
    "is_shared" BOOLEAN NOT NULL DEFAULT false,
    "default_model_id" TEXT,
    "default_local_model" TEXT,
    "default_assistant_id" TEXT,
    "document_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "connector_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatProject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModelProvider" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "base_url" TEXT NOT NULL,
    "api_key_encrypted" TEXT,
    "api_key_last4" TEXT,
    "is_enabled" BOOLEAN NOT NULL DEFAULT false,
    "is_external" BOOLEAN NOT NULL DEFAULT false,
    "last_health_status" TEXT,
    "last_checked_at" TIMESTAMP(3),

    CONSTRAINT "ModelProvider_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModelConfig" (
    "id" TEXT NOT NULL,
    "provider_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "model_id" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "context_window" INTEGER NOT NULL DEFAULT 4096,
    "supports_vision" BOOLEAN NOT NULL DEFAULT false,
    "supports_tools" BOOLEAN NOT NULL DEFAULT false,
    "supports_thinking" BOOLEAN NOT NULL DEFAULT false,
    "supports_web_search" BOOLEAN NOT NULL DEFAULT false,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_fallback" BOOLEAN NOT NULL DEFAULT false,
    "allowed_role_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "allow_restricted_docs" BOOLEAN NOT NULL DEFAULT false,
    "hardware_notes" TEXT NOT NULL DEFAULT '',
    "max_tokens_per_day" INTEGER,
    "rate_limit_rpm" INTEGER,

    CONSTRAINT "ModelConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModelUsage" (
    "model_id" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL,
    "consumed" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ModelUsage_pkey" PRIMARY KEY ("model_id","bucket","started_at")
);

-- CreateTable
CREATE TABLE "WebSearchConfig" (
    "workspace_id" TEXT NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT false,
    "provider" TEXT NOT NULL DEFAULT 'NONE',
    "api_key_encrypted" TEXT,
    "base_url" TEXT,
    "allowed_role_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "safe_domains" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "blocked_domains" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "send_only_sanitized_query" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "WebSearchConfig_pkey" PRIMARY KEY ("workspace_id")
);

-- CreateIndex
CREATE INDEX "ChatProject_workspace_id_owner_id_idx" ON "ChatProject"("workspace_id", "owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "ModelProvider_workspace_id_name_key" ON "ModelProvider"("workspace_id", "name");

-- CreateIndex
CREATE INDEX "ModelConfig_workspace_id_is_enabled_idx" ON "ModelConfig"("workspace_id", "is_enabled");

-- CreateIndex
CREATE UNIQUE INDEX "ModelConfig_provider_id_model_id_key" ON "ModelConfig"("provider_id", "model_id");

-- CreateIndex
CREATE INDEX "ModelUsage_started_at_idx" ON "ModelUsage"("started_at");

-- CreateIndex
CREATE INDEX "AiConversation_project_id_idx" ON "AiConversation"("project_id");

-- AddForeignKey
ALTER TABLE "AiConversation" ADD CONSTRAINT "AiConversation_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "ChatProject"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPreference" ADD CONSTRAINT "UserPreference_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPreference" ADD CONSTRAINT "UserPreference_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPreference" ADD CONSTRAINT "UserPreference_default_model_id_fkey" FOREIGN KEY ("default_model_id") REFERENCES "ModelConfig"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatProject" ADD CONSTRAINT "ChatProject_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatProject" ADD CONSTRAINT "ChatProject_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatProject" ADD CONSTRAINT "ChatProject_default_model_id_fkey" FOREIGN KEY ("default_model_id") REFERENCES "ModelConfig"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelProvider" ADD CONSTRAINT "ModelProvider_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelConfig" ADD CONSTRAINT "ModelConfig_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "ModelProvider"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelConfig" ADD CONSTRAINT "ModelConfig_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelUsage" ADD CONSTRAINT "ModelUsage_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "ModelConfig"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebSearchConfig" ADD CONSTRAINT "WebSearchConfig_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;


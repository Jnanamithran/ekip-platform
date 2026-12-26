-- Drop the 6 unused admin module tables that have zero runtime consumers.
DROP TABLE IF EXISTS "DocumentSetMember";
DROP TABLE IF EXISTS "DocumentSet";
DROP TABLE IF EXISTS "SlackBotConfig";
DROP TABLE IF EXISTS "AgentAction";
DROP TABLE IF EXISTS "SearchSettings";
DROP TABLE IF EXISTS "DocumentProcessingConfig";
DROP TABLE IF EXISTS "TokenRateLimit";

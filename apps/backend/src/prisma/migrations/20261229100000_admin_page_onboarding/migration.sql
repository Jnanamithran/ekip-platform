ALTER TABLE "UserPreference"
ADD COLUMN "admin_tour_state" JSONB NOT NULL DEFAULT '{}'::jsonb;

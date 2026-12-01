ALTER TABLE desk_cards ADD COLUMN IF NOT EXISTS digest_attempts integer NOT NULL DEFAULT 0;

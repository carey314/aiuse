ALTER TABLE desk_cards ADD COLUMN IF NOT EXISTS also jsonb NOT NULL DEFAULT '[]'::jsonb;

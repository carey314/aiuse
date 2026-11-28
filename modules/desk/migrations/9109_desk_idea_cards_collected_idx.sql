CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS desk_idea_cards_collected_idx ON desk_idea_cards (card_id) WHERE relation IN ('origin', 'source');

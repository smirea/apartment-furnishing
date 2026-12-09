-- Starred configs of furniture and rugs per layout; see Star in packages/shared/src/layouts.ts.
CREATE TABLE stars (
	id TEXT PRIMARY KEY,
	layoutId TEXT NOT NULL REFERENCES layouts(id) ON DELETE CASCADE,
	kind TEXT NOT NULL CHECK (kind IN ('item', 'carpet')),
	productId TEXT NOT NULL,
	config TEXT NOT NULL,
	link TEXT,
	state TEXT NOT NULL,
	createdAt TEXT NOT NULL,
	UNIQUE (layoutId, kind, productId, config)
) STRICT;

CREATE INDEX stars_by_link ON stars (layoutId, link);

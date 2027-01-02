CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY,
  spot TEXT NOT NULL,
  uid INTEGER NOT NULL,
  player TEXT NOT NULL,
  reserved_at INTEGER NOT NULL,
  map_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'reserved'
    CHECK (state IN ('reserved', 'settled', 'expired', 'taken', 'lost')),
  permanent INTEGER NOT NULL DEFAULT 0 CHECK (permanent IN (0, 1))
);

CREATE UNIQUE INDEX IF NOT EXISTS one_spot ON reservations(spot)
  WHERE state IN ('reserved', 'settled');

CREATE INDEX IF NOT EXISTS pending_player ON reservations(uid) WHERE state = 'reserved';
DROP INDEX IF EXISTS one_player;

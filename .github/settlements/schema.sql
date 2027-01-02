CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY,
  spot TEXT NOT NULL,
  uid INTEGER NOT NULL,
  player TEXT NOT NULL,
  reserved_at INTEGER NOT NULL,
  map_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'reserved'
    CHECK (state IN ('reserved', 'settled', 'expired', 'taken', 'lost'))
);

CREATE UNIQUE INDEX IF NOT EXISTS one_spot ON reservations(spot)
  WHERE state IN ('reserved', 'settled');
CREATE UNIQUE INDEX IF NOT EXISTS one_player ON reservations(uid)
  WHERE state IN ('reserved', 'settled');

CREATE TABLE IF NOT EXISTS npc_approvals (
  uid INTEGER PRIMARY KEY,
  approved_by TEXT NOT NULL CHECK (approved_by IN ('Mo', 'Christine'))
);

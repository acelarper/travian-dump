const ORIGIN = 'https://acelarper.github.io';
const MAP = `${ORIGIN}/travian-dump/settlement-map.json`;
const DAY = 86400000;
const WEEK = 7 * DAY;
const readRows = db => db.prepare('SELECT id, spot, uid, player, reserved_at, map_at, state FROM reservations ORDER BY id');

function reply(data, status = 200) {
  const headers = {
    'Access-Control-Allow-Origin': ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  };
  return status === 204 ? new Response(null, { status, headers }) : Response.json(data, { status, headers });
}

function outcome(row, map) {
  if (row.map_at >= map.at) return;
  const village = map.villages[row.spot];
  const matches = at => village?.uid === row.uid && village.since === at;
  if (row.state === 'settled') return matches(row.map_at) ? null : ['lost', map.at];
  if (row.state !== 'reserved') return;
  const arrival = map.history[row.spot].find(([at]) => at > row.map_at);
  const cutoff = map.times.find(at => at > row.reserved_at + WEEK);
  // An occupied field on the first post-deadline map takes precedence over expiry.
  if (arrival && (!cutoff || arrival[0] <= cutoff)) {
    if (arrival[1] !== row.uid) return ['taken', arrival[0]];
    return matches(arrival[0]) ? ['settled', arrival[0]] : ['lost', map.at];
  }
  if (cutoff) return ['expired', cutoff];
}

function candidate(input, map) {
  const { x, y, uid } = input, spot = `${x}|${y}`;
  if (!Number.isInteger(x) || !Number.isInteger(y) || !Object.hasOwn(map.history, spot)) {
    return { error: 'Choose a field on this board.' };
  }
  if (input.at !== map.at) return { error: 'The map has changed. Refresh before reserving.', status: 409 };
  if (map.villages[spot]) return { error: 'This spot is already settled.', status: 409 };
  const account = Number.isSafeInteger(uid) && map.players[uid];
  if (!account || !['L!', 'L#', 'L*'].includes(account.alliance)) {
    return { error: 'Select a player from L!, L# or L* on the latest map.' };
  }
  return { spot, uid, player: account.name };
}

export function publicReservations(rows, map) {
  return rows.map(row => {
    const [state, mapAt] = outcome(row, map) || [row.state, row.map_at];
    return { spot: row.spot, player: map.players[row.uid]?.name ?? row.player, state,
      until: row.reserved_at + WEEK, mapAt };
  });
}

export async function board(db, map, input, now) {
  if (!Number.isSafeInteger(map.at) || map.at > now || map.times.at(-1) !== map.at) {
    return reply({ error: 'The map timestamp is unavailable.' }, 503);
  }
  const claim = input && candidate(input, map);
  if (claim?.error) return reply({ error: claim.error }, claim.status || 400);
  const read = readRows(db);
  let { results: rows } = await read.all();
  const writes = [];
  for (const row of rows) {
    if (row.map_at > map.at) return reply({ error: 'Waiting for the latest map. Refresh shortly.' }, 503);
    const change = outcome(row, map);
    if (change) {
      writes.push(db.prepare(`UPDATE reservations SET state = ?, map_at = ?
        WHERE id = ? AND state = ? AND map_at = ?`).bind(...change, row.id, row.state, row.map_at));
    }
  }
  if (claim) {
    // Check pending holds inside the insert so simultaneous requests cannot both win.
    writes.push(db.prepare(`INSERT INTO reservations (spot, uid, player, reserved_at, map_at)
      SELECT ?, ?, ?, ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM reservations WHERE uid = ? AND state = 'reserved')
        AND NOT EXISTS (SELECT 1 FROM reservations WHERE map_at > ?)
      ON CONFLICT DO NOTHING`).bind(claim.spot, claim.uid, claim.player, now, map.at, claim.uid, map.at));
  }
  let saved = false;
  if (writes.length) {
    const batch = await db.batch([...writes, read]);
    rows = batch.at(-1).results;
    saved = claim && batch.at(-2).meta.changes === 1;
  }
  const data = { at: map.at, now, villages: map.villages, players: map.players, reservations: publicReservations(rows, map) };
  if (claim && !saved) {
    const prior = rows.find(row => row.state === 'reserved' && row.uid === claim.uid);
    if (prior) {
      const days = Math.ceil((prior.reserved_at + WEEK - now) / DAY);
      const wait = days > 0 ? `Wait ${days} more day${days === 1 ? '' : 's'} or settle first.` : 'Wait for the next daily map.';
      return reply({ ...data, error: `${claim.player} already reserved (${prior.spot}). ${wait}` }, 409);
    }
    if (rows.some(row => row.state === 'reserved' && row.spot === claim.spot)) {
      return reply({ ...data, error: 'This spot was just reserved. Choose another.' }, 409);
    }
    return reply({ error: 'Refresh to get the latest map.' }, 409);
  }
  return reply(data, saved ? 201 : 200);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.headers.get('Origin') !== ORIGIN) return reply({ error: 'Use the TS12 settlement board.' }, 403);
    if (request.method === 'OPTIONS') return reply(null, 204);
    const reserve = pathname === '/reserve' && request.method === 'POST';
    if (!reserve && !(request.method === 'GET' && ['/board', '/snapshot'].includes(pathname))) {
      return reply({ error: 'Not found.' }, 404);
    }
    let input;
    if (reserve) {
      if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json' ||
          Number(request.headers.get('Content-Length')) > 1024) return reply({ error: 'Invalid request.' }, 400);
      const text = await request.text();
      try { input = text.length <= 1024 && JSON.parse(text); } catch { input = null; }
      if (!input || typeof input !== 'object' || Array.isArray(input)) return reply({ error: 'Invalid request.' }, 400);
    }
    try {
      if (pathname === '/snapshot') {
        // The Pages build projects these holds onto its new map, before that map is publicly available.
        const { results } = await readRows(env.DB).all();
        return reply({ now: Date.now(), rows: results });
      }
      const response = await fetch(MAP, { cache: 'no-store', redirect: 'error' });
      if (!response.ok) throw new Error('Missing snapshot');
      return await board(env.DB, await response.json(), input, Date.now());
    } catch {
      return reply({ error: 'Cannot check the map and reservations. Refresh before trying again.' }, 503);
    }
  }
};

const ORIGIN = 'https://acelarper.github.io';
const MAP = `${ORIGIN}/travian-dump/settlement-map.json`;
const WEEK = 7 * 86400000;
const active = row => row.state === 'reserved' || row.state === 'settled';
const normalize = name => name.trim().normalize('NFC').toLowerCase();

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
  if (!active(row) || row.map_at >= map.at) return;
  const owner = map.villages[row.spot]?.uid;
  if (row.state === 'settled') return owner !== row.uid ? ['lost', map.at] : null;
  const arrival = map.history[row.spot].find(([at]) => at > row.map_at);
  const cutoff = map.times.find(at => at > row.reserved_at + WEEK);
  // An occupied field on the first post-deadline map takes precedence over expiry.
  if (arrival && (!cutoff || arrival[0] <= cutoff)) {
    if (arrival[1] !== row.uid) return ['taken', arrival[0]];
    return owner === row.uid ? ['settled', arrival[0]] : ['lost', map.at];
  }
  if (cutoff) return ['expired', cutoff];
}

function candidate(input, map) {
  const { x, y, player } = input, spot = `${x}|${y}`;
  if (!Number.isInteger(x) || !Number.isInteger(y) || !Object.hasOwn(map.history, spot)) {
    return { error: 'Choose a field on this board.' };
  }
  if (input.at !== map.at) return { error: 'The map has changed. Refresh before reserving.', status: 409 };
  if (map.villages[spot]) return { error: 'This spot is already settled.', status: 409 };
  const key = typeof player === 'string' && player.length <= 60 && normalize(player);
  const account = key && Object.entries(map.players).find(([, name]) => normalize(name) === key);
  if (!account) return { error: 'Use your exact TS12 player name from the daily map.' };
  const npc = Math.max(Math.abs(x - map.center.x), Math.abs(y - map.center.y)) === 1;
  if (npc && input.npc !== true) return { error: 'Adjacent spots are for approved NPC villages only.' };
  return { spot, uid: Number(account[0]), player: account[1], npc };
}

export async function board(db, map, input, now) {
  if (!Number.isSafeInteger(map.at) || map.at > now || map.times.at(-1) !== map.at) {
    return reply({ error: 'The map timestamp is unavailable.' }, 503);
  }
  const claim = input && candidate(input, map);
  if (claim?.error) return reply({ error: claim.error }, claim.status || 400);
  const read = db.prepare('SELECT id, spot, uid, player, reserved_at, map_at, state FROM reservations ORDER BY id');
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
    // The two partial unique indexes arbitrate simultaneous claims, not the browser's copy of the list.
    writes.push(db.prepare(`INSERT INTO reservations (spot, uid, player, reserved_at, map_at)
      SELECT ?, ?, ?, ?, ?
      WHERE (? = 0 OR EXISTS (SELECT 1 FROM npc_approvals WHERE uid = ?))
        AND NOT EXISTS (SELECT 1 FROM reservations WHERE map_at > ?)
      ON CONFLICT DO NOTHING`).bind(claim.spot, claim.uid, claim.player, now, map.at,
        Number(claim.npc), claim.uid, map.at));
  }
  let saved = false;
  if (writes.length) {
    const batch = await db.batch([...writes, read]);
    rows = batch.at(-1).results;
    saved = claim && batch.at(-2).meta.changes === 1;
  }
  const reservations = rows.map(row => ({
    spot: row.spot, player: map.players[row.uid] ?? row.player, state: row.state,
    until: row.reserved_at + WEEK, mapAt: row.map_at
  }));
  const data = { at: map.at, now, villages: map.villages, reservations };
  if (claim && !saved) {
    const prior = rows.find(row => active(row) && row.uid === claim.uid);
    if (prior) return reply({ ...data, error: `${claim.player} already has (${prior.spot}). One spot per player.` }, 409);
    if (rows.some(row => active(row) && row.spot === claim.spot)) {
      return reply({ ...data, error: 'This spot was just reserved. Choose another.' }, 409);
    }
    if (claim.npc) return reply({ ...data, error: `Mo or Christine must approve ${claim.player} (player ID ${claim.uid}) for an NPC spot first.` }, 403);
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
    if (!reserve && !(pathname === '/board' && request.method === 'GET')) return reply({ error: 'Not found.' }, 404);
    let input;
    if (reserve) {
      if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json' ||
          Number(request.headers.get('Content-Length')) > 1024) return reply({ error: 'Invalid request.' }, 400);
      const text = await request.text();
      try { input = text.length <= 1024 && JSON.parse(text); } catch { input = null; }
      if (!input || typeof input !== 'object' || Array.isArray(input)) return reply({ error: 'Invalid request.' }, 400);
    }
    try {
      const response = await fetch(MAP, { cache: 'no-store', redirect: 'error' });
      if (!response.ok) throw new Error('Missing snapshot');
      return await board(env.DB, await response.json(), input, Date.now());
    } catch {
      return reply({ error: 'Cannot check the map and reservations. Refresh before trying again.' }, 503);
    }
  }
};

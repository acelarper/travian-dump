'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..', '..');
require(path.join(root, 'travian-planner-core.js'));
const { parseMapSql, MAP_LIMIT, ALLIANCES } = globalThis.TravianDefence;
const resetMap = '3629be51ccc513c401d652d466c8101270f12669'; // 2027-01-02 03:02:25 UTC

function buildMaps(terrain, revisions, loadMap) {
  const history = Object.fromEntries(terrain.sites.map(([x, y]) => [`${x}|${y}`, []]));
  const times = [], players = {};
  let villages = {};
  for (const { sha, at } of revisions) {
    if (!Number.isSafeInteger(at) || at <= (times.at(-1) || 0)) throw new Error('Invalid TS12 map chronology.');
    const current = {}, latest = at === revisions.at(-1).at;
    let wonder = false;
    for (const { x, y, uid, player, name, tribe, did, alliance } of parseMapSql(loadMap(sha))) {
      if (x === terrain.center.x && y === terrain.center.y) wonder = true;
      const member = uid > 0 && tribe !== 4 && tribe !== 5 && ALLIANCES.includes(alliance);
      if (latest && member) players[uid] = { name: player, alliance };
      const key = `${x}|${y}`;
      if (!Object.hasOwn(history, key)) continue;
      const previous = villages[key], sameVillage = previous?.did === did;
      // Baseline villages stay occupied but a rename or conquest isn't a new settlement.
      const since = sameVillage ? previous.since : times.length ? at : null;
      const allied = sameVillage ? previous.allied && previous.uid === uid : member;
      const faction = member ? 'legends' : tribe === 5 ? 'natar' : 'other';
      current[key] = { uid, did, player, name, since, allied, faction };
      if (since === at) history[key].push([at, uid]);
    }
    if (!wonder) throw new Error('Missing TS12 Wonder in map.sql.');
    villages = current;
    times.push(at);
  }
  if (!times.length) throw new Error('Missing TS12 campaign maps.');
  return { at: times.at(-1), times, history, villages, players, center: terrain.center };
}

async function build(destination = root) {
  const { publicReservations, inRange, RADIUS } = await import('./worker.mjs');
  const scan = require('./terrain.json');
  // Keep the larger oasis capture: a village at the boundary can use oases beyond it.
  const terrain = { ...scan, radius: RADIUS, sites: scan.sites.filter(([x, y]) => inRange(x, y, scan.center)) };
  const git = (...args) => execFileSync('git', args, { cwd: root, maxBuffer: MAP_LIMIT });
  const log = git('log', '--first-parent', '--reverse', '--format=%H %ct',
    `${resetMap}^..HEAD`, '--', 'map.sql').toString().trim();
  const revisions = log.split('\n').filter(Boolean).map(line => {
    const [sha, time] = line.split(' ');
    return { sha, at: Number(time) * 1000 };
  });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const map = buildMaps(terrain, revisions, sha => decoder.decode(git('show', `${sha}:map.sql`)));
  const snapshot = { ...terrain, at: map.at, villages: map.villages, players: map.players };
  try {
    const response = await fetch('https://ts12-ww-reservations.acelarper.workers.dev/snapshot', {
      headers: { Origin: 'https://acelarper.github.io' }, redirect: 'error', signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { rows, now } = await response.json();
    snapshot.reservations = publicReservations(rows, map);
    snapshot.now = now;
  } catch (error) {
    console.warn(`Reservations need a manual refresh: ${error.message}`);
  }
  fs.writeFileSync(path.join(destination, 'settlement-map.json'), JSON.stringify(map) + '\n');
  fs.writeFileSync(path.join(destination, 'settlement-data.js'), `globalThis.TS12Settlement = ${JSON.stringify(snapshot)};\n`);
  const settled = Object.values(map.villages).filter(v => v.since).length;
  console.log(`${new Date(map.at).toISOString()}: ${terrain.sites.length} sites, ${settled} new settlements.`);
}

module.exports = { buildMaps, build };
if (require.main === module) build();

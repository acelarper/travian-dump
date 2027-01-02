'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..', '..');
require(path.join(root, 'travian-planner-core.js'));
const { parseMapSql, MAP_LIMIT } = globalThis.TravianDefence;

function buildMaps(terrain, revisions, loadMap) {
  const history = Object.fromEntries(terrain.sites.map(([x, y]) => [`${x}|${y}`, []]));
  const times = [], players = {};
  let villages = {};
  for (const { sha, at } of revisions) {
    if (!Number.isSafeInteger(at) || at <= (times.at(-1) || 0)) throw new Error('Invalid TS12 map chronology.');
    const current = {}, latest = at === revisions.at(-1).at;
    let wonder = false;
    for (const { x, y, uid, player, name, tribe } of parseMapSql(loadMap(sha))) {
      if (x === terrain.center.x && y === terrain.center.y) wonder = true;
      if (latest && uid > 0 && tribe !== 4 && tribe !== 5) players[uid] = player;
      const key = `${x}|${y}`;
      if (!Object.hasOwn(history, key)) continue;
      current[key] = { uid, player, name };
      // Keep only arrivals, so a late visit can still resolve a hold against the first relevant map.
      if (times.length && villages[key]?.uid !== uid) history[key].push([at, uid]);
    }
    if (!wonder) throw new Error('Missing TS12 Wonder in map.sql.');
    villages = current;
    times.push(at);
  }
  if (!times.length || !Object.keys(players).length) throw new Error('Missing TS12 campaign maps or players.');
  return { at: times.at(-1), times, history, villages, players, center: terrain.center };
}

function build(destination = root) {
  const terrain = require('./terrain.json');
  const git = (...args) => execFileSync('git', args, { cwd: root, maxBuffer: MAP_LIMIT });
  const log = git('log', '--first-parent', '--reverse', '--since=2027-01-02T00:00:00Z',
    '--format=%H %ct', '--', 'map.sql').toString().trim();
  const revisions = log.split('\n').filter(Boolean).map(line => {
    const [sha, time] = line.split(' ');
    return { sha, at: Number(time) * 1000 };
  });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const map = buildMaps(terrain, revisions, sha => decoder.decode(git('show', `${sha}:map.sql`)));
  const snapshot = { ...terrain, at: map.at, villages: map.villages };
  fs.writeFileSync(path.join(destination, 'settlement-map.json'), JSON.stringify(map) + '\n');
  fs.writeFileSync(path.join(destination, 'settlement-data.js'), `globalThis.TS12Settlement = ${JSON.stringify(snapshot)};\n`);
  console.log(`${new Date(map.at).toISOString()}: ${terrain.sites.length} sites, ${Object.keys(map.villages).length} settled.`);
}

module.exports = { buildMaps, build };
if (require.main === module) build();

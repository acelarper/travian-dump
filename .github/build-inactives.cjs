'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
require(path.join(root, 'travian-planner-core.js'));
require(path.join(root, 'artifact-preview-core.js'));
const { MAP_LIMIT, parseMapSql } = globalThis.TravianDefence;
const mapDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Oslo' });

// Newest first. Seven quiet days require nine maps to prove the preceding gain.
function dailyRevisions(log) {
  const revisions = [];
  for (const line of log.trim().split('\n')) {
    if (!line) continue;
    const [sha, timestamp] = line.trim().split(' ');
    const day = mapDay.format(new Date(timestamp));
    const previous = revisions.at(-1)?.day;
    if (previous === day) continue;
    if (previous && Date.parse(previous) - Date.parse(day) !== 86400000) break;
    revisions.push({ sha, day });
    if (revisions.length === 9) break;
  }
  if (!revisions.length) throw new Error('No committed TS12 map.sql snapshots found.');
  return revisions;
}

function buildReport(revisions, loadMap) {
  let villages;
  const totals = revisions.map(({ sha }, index) => {
    const rows = parseMapSql(loadMap(sha)).filter(v => v.uid > 0 && v.tribe !== 4 && v.tribe !== 5);
    if (!index) villages = rows;
    const day = new Map();
    for (const v of rows) day.set(v.uid, (day.get(v.uid) ?? 0) + v.population);
    return day;
  });
  const players = {};
  for (const [uid, population] of totals[0]) {
    const changes = totals.slice(1).map((older, i) => {
      const before = older.get(uid), after = totals[i].get(uid);
      return before === undefined || after === undefined ? null : after - before;
    });
    const days = changes.findIndex(delta => delta === null || delta > 0);
    if (days > 0 && changes[days] > 0) {
      players[uid] = { population, changes, days, count: 0, group: null };
    }
  }
  const world = globalThis.ArtifactPreview.makeWorld(villages);
  for (const village of world.villages) {
    const player = players[village.uid];
    if (!player) continue;
    player.count++;
    const group = world.byGroup.get(village.groupKey);
    if (group.kind === 'confederation') player.group = group.name;
  }
  return { dates: revisions.map(revision => revision.day), villages, players };
}

function fromGit() {
  const git = (...args) => execFileSync('git', args, { cwd: root, maxBuffer: MAP_LIMIT });
  const revisions = dailyRevisions(git('log', '--first-parent', '--format=%H %cI', '--', 'map.sql').toString());
  const decoder = new TextDecoder('utf-8', { fatal: true });
  return buildReport(revisions, sha => decoder.decode(git('show', `${sha}:map.sql`)));
}

module.exports = { dailyRevisions, buildReport, fromGit };

if (require.main === module) {
  const report = fromGit();
  fs.writeFileSync(path.join(root, 'fresh-inactives-data.js'), `globalThis.TS12History = ${JSON.stringify(report)};\n`);
  console.log(`${report.dates[0]}: ${report.dates.length} daily maps, ${Object.keys(report.players).length} newly inactive players.`);
}

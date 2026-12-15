'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
require(path.join(root, 'travian-planner-core.js'));
require(path.join(root, 'artifact-preview-core.js'));
const { MAP_LIMIT, parseMapSql } = globalThis.TravianDefence;

// Newest first. Seven quiet days require nine maps to prove the preceding gain.
function dailyRevisions(log) {
  const revisions = [];
  for (const line of log.trim().split('\n')) {
    if (!line) continue;
    const [sha, commitTime] = line.trim().split(' ');
    const timestamp = new Date(commitTime).toISOString();
    const day = timestamp.slice(0, 10);
    const previous = revisions.at(-1)?.day;
    if (previous === day) continue;
    if (previous && Date.parse(previous) - Date.parse(day) !== 86400000) break;
    revisions.push({ sha, day, timestamp });
    if (revisions.length === 9) break;
  }
  if (!revisions.length) throw new Error('No committed TS12 map.sql snapshots found.');
  return revisions;
}

function buildReport(revisions, loadMap) {
  let villages;
  const snapshots = revisions.map(({ sha }, index) => {
    const rows = parseMapSql(loadMap(sha)).filter(v => v.uid > 0 && v.tribe !== 4 && v.tribe !== 5);
    if (!index) villages = rows;
    const day = new Map();
    for (const v of rows) {
      if (!day.has(v.uid)) day.set(v.uid, { population: 0, byVillage: new Map() });
      const account = day.get(v.uid);
      account.population += v.population;
      account.byVillage.set(v.did, v);
    }
    return day;
  });
  const players = {};
  for (const [uid, current] of snapshots[0]) {
    const changes = [], gains = [], lostVillages = {}, grownVillages = {};
    for (let i = 1; i < snapshots.length; i++) {
      const before = snapshots[i].get(uid), after = snapshots[i - 1].get(uid), day = revisions[i - 1].day;
      if (!before || !after) {
        changes.push(null);
        gains.push(null);
        continue;
      }
      // Only holdings still present can contribute a negative population change.
      let change = 0, gain = 0;
      for (const [did, { name, x, y, population }] of after.byVillage) {
        const prior = before.byVillage.get(did);
        const delta = population - (prior?.population ?? 0);
        change += delta;
        if (delta > 0) {
          gain += delta;
          (grownVillages[day] ??= []).push({ name, x, y, gain: delta, newlyOwned: !prior });
        }
      }
      const lost = [];
      for (const [did, { name, x, y, population }] of before.byVillage) {
        if (!after.byVillage.has(did)) lost.push({ name, x, y, population });
      }
      if (lost.length) lostVillages[day] = lost;
      changes.push(change);
      gains.push(gain);
    }
    const days = gains.findIndex(gain => gain === null || gain > 0);
    if (days > 0 && gains[days] > 0) {
      players[uid] = { population: current.population, changes, gains, grownVillages, lostVillages, days, count: current.byVillage.size, group: null };
    }
  }
  const world = globalThis.ArtifactPreview.makeWorld(villages);
  for (const village of world.villages) {
    const player = players[village.uid];
    if (!player) continue;
    const group = world.byGroup.get(village.groupKey);
    if (group.kind === 'confederation') player.group = group.name;
  }
  const timestamps = revisions.map(revision => revision.timestamp);
  return { updatedAt: timestamps[0], timestamps, dates: revisions.map(revision => revision.day),
    confederations: world.confederations, villages, players };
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

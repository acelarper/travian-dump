'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { buildReport, dailyRevisions } = require(path.join(__dirname, 'build-inactives.cjs'));
const { nearby } = require(path.join(__dirname, '..', 'fresh-inactives.js'));

test('take the last map per Oslo day and never bridge a missing date', () => {
  const log = ['latest 2026-12-14T06:00:00Z', 'manual 2026-12-13T23:10:00Z',
    'prior 2026-12-13T04:00:00Z', 'gap 2026-12-11T03:00:00Z'].join('\n');
  assert.deepEqual(dailyRevisions(log), [
    { sha: 'latest', day: '2026-12-14' }, { sha: 'prior', day: '2026-12-13' }
  ]);
  assert.throws(() => dailyRevisions(''), /No committed/);
});

const dates = ['2026-12-14', '2026-12-13', '2026-12-12', '2026-12-11', '2026-12-10'];
const villages = [
  // X, player ID, populations from newest to oldest, alliance.
  [200, 10, [700, 700, 700, 690, 690]],
  [199, 10, [500, 500, 500, 500, 500]],
  [-200, 20, [401, 401, 401, 394, 390], 'kAaS'],
  [50, 20, [400, 400, 400, 399, 396], 'kAaS'],
  [198, 30, [600, 600, 603, 600, 600], 'Other'],
  [197, 40, [436, 436, 429, 425, 421]],
  [196, 50, [500, 500, 500, 500, 480]],
  [195, 60, [700, 700, 700, 690, 680]],
  [194, 60, [80, 75, 74, 73, 72]],
  [193, 70, [500, null, 500, 480, 460]],
  [192, 80, [550, 550, 550, 550, 550]],
  [191, 90, [620, 610, 620, 610, 600]],
  [190, 1, [700, 700, 700, 600, 500]]
];
function sql(i) {
  return villages.map(([x, uid, pops, tag], j) => pops[i] === null ? '' :
    `INSERT INTO x_world VALUES (${80401 + x},${x},0,${uid === 1 ? 5 : 3},${j + 1},'Village ${j}',${uid},` +
    `'${i > 1 ? 'Old' : 'New'} name ${uid}',${tag ? uid : 0},'${tag || ''}',${pops[i]});`).join('\n');
}
const report = buildReport(dates.map((day, sha) => ({ day, sha })), sql);
const origin = report.villages[0];
const find = filter => nearby(report, origin, { days: '2', population: 400, sort: 'distance', ...filter });

test('sum by ID across every village before filtering, even after a rename', () => {
  assert.equal(report.players[60], undefined, 'growth in a small village still counts');
  assert.equal(report.players[70], undefined, 'missing player is not a zero');
  assert.equal(report.players[80], undefined, 'no preceding gain');
  assert.equal(report.players[90], undefined, 'a positive day cannot be hidden by a loss');
  assert.deepEqual(report.players[20], { population: 801, count: 2, days: 2, changes: [0, 0, 8, 7], group: 'KAAS' });
  assert.equal(report.players[30].group, null);
  assert.equal(report.players[40].days, 1);
  assert.equal(report.players[50].days, 3);
});

test('strict cutoff, self and Natar exclusion, exact streak and nearest wrapped village', () => {
  assert.deepEqual(find().map(r => [r.village.x, r.distance]), [[-200, 1], [198, 2]]);
  assert.deepEqual(find({ flat: true }).map(r => r.village.uid), [20]);
  assert.deepEqual(find({ days: '1-2' }).map(r => r.village.uid), [20, 30, 40]);
  assert.deepEqual(find({ population: 399, sort: 'village' }).map(r => r.village.population), [600, 401, 400]);
  assert.deepEqual(find({ population: 399, sort: 'player' }).map(r => r.village.uid), [20, 20, 30]);
});

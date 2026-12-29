'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { buildReport, dailyRevisions } = require(path.join(__dirname, 'build-inactives.cjs'));
const { nearby } = require(path.join(__dirname, '..', 'fresh-inactives.js'));

test('keep the latest snapshot and its time per UTC day without bridging a gap', () => {
  const log = ['latest 2026-12-14T06:00:00Z', 'manual 2026-12-14T00:10:00+01:00',
    'prior 2026-12-13T04:00:00Z', 'gap 2026-12-11T03:00:00Z'].join('\n');
  const revisions = dailyRevisions(log);
  assert.deepEqual(revisions.map(r => r.sha), ['latest', 'manual']);
  const history = buildReport(revisions, () => sql(0));
  assert.deepEqual(history.dates, ['2026-12-14', '2026-12-13']);
  assert.deepEqual(history.timestamps, ['2026-12-14T06:00:00.000Z', '2026-12-13T23:10:00.000Z']);
  assert.equal(history.updatedAt, history.timestamps[0]);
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
function sql(i, rows = villages) {
  return rows.map(([x, uid, pops, tag], j) => pops[i] === null ? '' :
    `INSERT INTO x_world VALUES (${80401 + x},${x},0,${uid === 1 ? 5 : 3},${j + 1},'Village ${j}',${uid},` +
    `'${i > 1 ? 'Old' : 'New'} name ${uid}',${tag ? uid : 0},'${tag || ''}',${pops[i]});`).join('\n');
}
const report = buildReport(dates.map((day, sha) => ({ day, sha })), sql);
const origin = report.villages[0];
const find = filter => nearby(report, origin, { days: [2], population: 400, sort: 'distance', excluded: new Set(), ...filter });

test('sum by ID across every village before filtering, even after a rename', () => {
  assert.equal(report.players[60], undefined, 'growth in a small village still counts');
  assert.equal(report.players[70], undefined, 'missing player is not a zero');
  assert.equal(report.players[80], undefined, 'no preceding gain');
  assert.equal(report.players[90], undefined, 'a positive day cannot be hidden by a loss');
  const owner = report.players[20];
  assert.equal(owner.population, 801);
  assert.equal(owner.count, 2);
  assert.equal(owner.days, 2);
  assert.equal(owner.group, 'KAAS');
  assert.deepEqual(owner.changes, [0, 0, 8, 7]);
  assert.deepEqual(owner.grownVillages['2026-12-12'], [
    { name: 'Village 2', x: -200, y: 0, gain: 7, newlyOwned: false },
    { name: 'Village 3', x: 50, y: 0, gain: 1, newlyOwned: false }
  ]);
  assert.equal(report.players[30].group, null);
  assert.equal(report.players[40].days, 1);
  assert.equal(report.players[50].days, 3);
});

test('growth anywhere resets the whole account even when losses hide it', () => {
  const rows = [
    [1, 11, [756, 800, 800, 790, 780]],
    [2, 11, [102, 100, 100, 100, 100]],
    [3, 12, [798, 800, 800, 790, 780]],
    [4, 12, [102, 100, 100, 100, 100]],
    [5, 13, [756, 756, 800, 800, 790]],
    [6, 13, [102, 102, 100, 100, 100]],
    [7, 14, [700, 800, 800, 790, 780]],
    [8, 14, [10, null, null, null, null]]
  ];
  const { players } = buildReport(dates.map((day, sha) => ({ day, sha })), i => sql(i, rows));
  assert.equal(players[11], undefined, '+2 in a small village still counts despite a net loss of 42');
  assert.equal(players[12], undefined, 'exactly offsetting gains and losses are not a quiet day');
  assert.equal(players[14], undefined, 'a new village also counts as growth');
  assert.equal(players[13].days, 1, 'yesterday had growth even though the total fell');
  assert.equal(players[13].changes[1], -42);
  assert.equal(players[13].gains[1], 2);
  assert.deepEqual(players[13].grownVillages['2026-12-13'], [
    { name: 'Village 5', x: 6, y: 0, gain: 2, newlyOwned: false }
  ]);
});

test('the breakdown retains the growth-day village even after it is lost', () => {
  const { players } = buildReport(dates.map((day, sha) => ({ day, sha })), i => sql(i, [
    [1, 11, [600, 600, 600, 600, 600]],
    [2, 11, [null, 100, null, null, null]]
  ]));
  assert.deepEqual(players[11].grownVillages['2026-12-13'], [
    { name: 'Village 1', x: 2, y: 0, gain: 100, newlyOwned: true }
  ]);
  assert.equal(players[11].lostVillages['2026-12-14'][0].population, 100);
});

test('default alliance exclusions use whole confederations and exact tags, not prefixes', () => {
  const visible = ['', 'Aegis', 'B0B', 'HunP', 'Kaas.', 'L*', 'LA', 'LA*', 'Them'];
  const tags = ['kaAS', 'Kaaas', 'RUS', 'RUS M', 'HORDE', 'HORD2', 'HORD3', 'l!', 'L#', 'L^', 'BOB', 'THEY', ...visible];
  const data = buildReport(dates.map((day, sha) => ({ day, sha })), i =>
    sql(i, tags.map((tag, j) => [j, j + 100, [501, 501, 500, 490, 490], tag])));
  const filter = { days: [1], population: 400, sort: 'distance' };
  assert.deepEqual(nearby(data, origin, filter).map(r => r.village.alliance).sort(), visible);
  assert.equal(nearby(data, origin, { ...filter, excluded: new Set() }).length, tags.length);
  assert.deepEqual(nearby(data, origin, { ...filter, excluded: new Set(tags.map(t => t.toLowerCase())) }), []);
});

test('mark lost villages on the right day without counting their populations as drops', () => {
  const { players } = buildReport(dates.map((day, sha) => ({ day, sha })), i => sql(i, [
    [1, 11, [961, 973, 967, 961, 960]],
    [2, i === 0 ? 99 : 11, [362, 373, 373, 373, 373]],
    [3, 12, [500, 500, 500, 490, 490]],
    [4, 12, [null, null, 215, 215, 215]],
    [5, 12, [null, null, 330, 330, 330]],
    [6, 13, [600, 600, 605, 605, 605]],
    [7, 13, [102, 102, 100, 100, 100]],
    [8, 13, [null, null, 410, 410, 410]]
  ]));
  assert.equal(players[11].days, 1);
  assert.equal(players[11].changes[0], -12);
  assert.deepEqual(players[11].lostVillages, {
    '2026-12-14': [{ name: 'Village 1', x: 2, y: 0, population: 373 }]
  });
  assert.equal(players[12].days, 2);
  assert.deepEqual(players[12].changes.slice(0, 2), [0, 0]);
  assert.deepEqual(Object.keys(players[12].lostVillages), ['2026-12-13']);
  assert.deepEqual(players[12].lostVillages['2026-12-13'].map(v => v.population), [215, 330]);
  assert.equal(players[13].days, 1);
  assert.equal(players[13].gains[1], 2);
  assert.equal(players[13].changes[1], -3);
  assert.equal(players[13].lostVillages['2026-12-13'].length, 1);
});

test('strict cutoff, self and Natar exclusion, exact streak and nearest wrapped village', () => {
  assert.deepEqual(find().map(r => [r.village.x, r.distance]), [[-200, 1], [198, 2]]);
  assert.deepEqual(find({ flat: true }).map(r => r.village.uid), [20]);
  assert.deepEqual(find({ days: [1, 2] }).map(r => r.village.uid), [20, 30, 40]);
  assert.deepEqual(find({ population: 399, sort: 'village' }).map(r => r.village.population), [600, 401, 400]);
  assert.deepEqual(find({ population: 399, sort: 'player' }).map(r => r.village.uid), [20, 20, 30]);
});

test('inactive days match only the chosen streaks, not the days between them', () => {
  assert.deepEqual(find({ days: [1, 3] }).map(r => r.village.uid), [40, 50]);
  assert.deepEqual(find({ days: [] }), []);
});

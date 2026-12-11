'use strict';
(() => {
  const { integer, parseCoordinates } = globalThis.TravianDefence;
  const DAY = 86400, SHIFT_MINUTES = 30;
  const PERIODS = Object.freeze([0, 900, 1800, 3600, 7200, 10800, 14400, 21600, 28800, 43200, DAY]);
  const key = name => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
  const mod = (value, period) => ((value % period) + period) % period;
  const absoluteStart = (start, clock) => start < clock ? start + DAY : start;
  const coordSuffix = /(\(\s*[+\-\u2212]?\d+\s*\|\s*[+\-\u2212]?\d+\s*\))$/;

  function readTime(text, duration = false) {
    const match = /^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$/.exec(text);
    if (!match || (!duration && Number(match[1]) > 23)) throw new Error(`Invalid ${duration ? 'travel' : 'send'} time: ${text}.`);
    const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0);
    if (duration && !seconds) throw new Error('Travel time must be greater than zero.');
    return seconds;
  }
  function formatTime(seconds) {
    return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map(value => String(value).padStart(2, '0')).join(':');
  }
  function indexPlaces(places) {
    const index = new Map();
    for (const place of places) {
      const name = key(place.name);
      if (!index.has(name)) index.set(name, []);
      index.get(name).push(place);
    }
    return index;
  }
  function parsePage(text) {
    if (!text.trim()) throw new Error('Paste a Marketplace Trade routes page.');
    if (text.length > 1024 * 1024) throw new Error('Paste one marketplace page (up to 1 MB).');
    const lines = text.replace(/[\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
      .split(/\r\n?|\n/).map(line => line.trim().replace(/\s+/g, ' ')).filter(Boolean);
    const levels = lines.filter(line => /^Marketplace Level\b/i.test(line));
    const clocks = lines.filter(line => /^Local time:/i.test(line));
    if (levels.length > 1 || clocks.length > 1) throw new Error('Paste routes from one sending village at a time.');
    const fleet = levels.length ? integer(Number(levels[0].replace(/^Marketplace Level\s*/i, '')), 1, 20, 'Marketplace level') : null;
    const clock = clocks.length ? readTime(clocks[0].replace(/^Local time:\s*/i, '').split(' ')[0]) : null;
    const population = lines.findIndex(line => /^Population:/i.test(line));
    const origin = population > 0 ? lines[population - 1] : '';
    const routes = [], places = [];
    for (let i = 0; i < lines.length; i++) {
      if (!/^To\s*:/i.test(lines[i])) {
        if (/^(Travel time:|Next trade route starts)/i.test(lines[i])) throw new Error('A route is missing its destination. Copy the full route list.');
        continue;
      }
      let name = lines[i].replace(/^To\s*:\s*/i, '');
      const coord = coordSuffix.exec(name);
      const point = coord ? parseCoordinates(coord[1]) : null;
      if (coord) name = name.slice(0, coord.index).trim() || coord[1];
      const travel = /^Travel time:\s*(\d{1,3}:\d\d:\d\d)\s*h?$/i.exec(lines[i + 1] || '');
      const next = /^Next trade route starts at\s+(\d{1,2}:\d\d(?::\d\d)?)\s+and needs\s+(\d+)\s+merchants?\.?$/i.exec(lines[i + 2] || '');
      if (!name || !travel || !next) throw new Error(`Incomplete route: ${name || 'missing destination'}. Include travel time, next start and merchants.`);
      routes.push({ name, point, oneWay: readTime(travel[1], true), start: readTime(next[1]),
        merchants: integer(Number(next[2]), 1, 1000000, `${name}: merchants`), trips: 1 });
      i += 2;
    }
    if (!routes.length) throw new Error('No trade routes found. Include the lines starting with "To:".');
    const sidebar = lines.findIndex(line => /^Villages\s+\d+\s*\/\s*\d+/i.test(line));
    if (sidebar !== -1) {
      for (let i = sidebar + 2; i < lines.length; i++) {
        if (lines[i].match(coordSuffix)?.[0] === lines[i]) places.push({ name: lines[i - 1], ...parseCoordinates(lines[i]) });
      }
    }
    return { routes, fleet, clock, origin, places: indexPlaces(places) };
  }
  function destinations(route, places, world) {
    if (route.point) return [route.point];
    // The live village list can disambiguate names or include a village newer than the dump.
    const name = key(route.name), matches = world.get(name) || [];
    const hints = places.get(name);
    return hints ? hints.map(p => matches.find(v => v.x === p.x && v.y === p.y) || p) : matches;
  }

  // Each departure holds its merchants until the last return, excluding the return instant.
  // For a repeated route, whole periods are permanently busy; only the remainder moves.
  function footprint(route, period, clock) {
    const duration = 2 * route.oneWay * route.trips;
    if (!period) {
      const start = absoluteStart(route.start, clock);
      return { base: 0, spans: [[start, start + duration]] };
    }
    const start = route.start % period, tail = duration % period, end = start + tail;
    const spans = !tail ? [] : end <= period ? [[start, end]] : [[0, end - period], [start, period]];
    return { base: Math.floor(duration / period), spans };
  }
  function profile(routes, windows, period, skip = -1) {
    const events = new Map([[0, 0]]);
    if (period) events.set(period, 0);
    const add = (time, delta) => events.set(time, (events.get(time) || 0) + delta);
    let busy = 0, peak = 0;
    for (const [i, { base, spans }] of windows.entries()) {
      if (i === skip) continue;
      const count = routes[i].merchants;
      busy += base * count;
      for (const [from, to] of spans) { add(from, count); add(to, -count); }
    }
    const times = [...events.keys()].sort((a, b) => a - b), spans = [];
    for (let i = 0; i < times.length - 1; i++) {
      busy += events.get(times[i]);
      peak = Math.max(peak, busy);
      spans.push({ from: times[i], to: times[i + 1], busy });
    }
    return { peak, spans };
  }
  function analyze(routes, { fleet, period = 0, clock = null }) {
    if (!routes.length) throw new Error('No routes to check.');
    if (fleet !== null) integer(fleet, 0, 1000000, 'Merchant limit');
    if (!PERIODS.includes(period)) throw new Error('Choose a listed repeat interval.');
    if (clock !== null) integer(clock, 0, DAY - 1, 'Page clock');
    for (const route of routes) {
      integer(route.start, 0, DAY - 1, `${route.name}: send time`);
      integer(route.oneWay, 1, 3599999, `${route.name}: travel time`);
      integer(route.merchants, 1, 1000000, `${route.name}: merchants`);
      integer(route.trips, 1, 3, `${route.name}: trips per start`);
    }
    const windows = routes.map(route => footprint(route, period, clock ?? 0));
    const { peak, spans } = profile(routes, windows, period);
    const rows = windows.map((window, i) => {
      let max = Infinity, rowPeak = 0;
      for (const { from, busy } of spans) {
        const copies = window.base + Number(window.spans.some(([a, b]) => a <= from && from < b));
        if (!copies) continue;
        rowPeak = Math.max(rowPeak, busy);
        const others = busy - copies * routes[i].merchants;
        if (fleet !== null) max = Math.min(max, Math.floor((fleet - others) / copies));
      }
      return { max: fleet === null ? null : Math.max(0, max), over: fleet === null ? null : Math.max(0, rowPeak - fleet) };
    });
    return { peak, spare: fleet === null ? null : fleet - peak, rows };
  }

  function placement(others, window, count) {
    let peak = others.peak, overlap = 0;
    for (const [a, b] of window.spans) {
      peak = Math.max(peak, count);
      for (const { from, to, busy } of others.spans) {
        if (from >= b) break;
        const length = Math.min(b, to) - Math.max(a, from);
        if (length > 0) { peak = Math.max(peak, busy + count); overlap += busy * length; }
      }
    }
    return { peak: peak + window.base * count, overlap };
  }
  function suggestTimes(routes, settings) {
    const before = analyze(routes, settings), period = settings.period ?? 0, clock = settings.clock ?? 0;
    if (routes.length > 150) throw new Error('Time suggestions support up to 150 routes.');
    const draft = routes.map(route => ({ ...route })), windows = draft.map(route => footprint(route, period, clock));
    const order = draft.map((_, i) => i).sort((a, b) => draft[b].merchants - draft[a].merchants || draft[b].oneWay - draft[a].oneWay);
    const offsets = [0];
    for (let m = 1; m <= SHIFT_MINUTES; m++) offsets.push(m * 60, -m * 60);
    const dated = !period || settings.clock != null;
    const candidates = routes.map(route => offsets.flatMap(offset => {
      const absolute = absoluteStart(route.start, clock) + offset;
      if (dated && (absolute < clock || absolute >= clock + DAY)) return [];
      const start = mod(absolute, DAY);
      return [{ start, window: footprint({ ...route, start }, period, clock) }];
    }));
    function move(i, candidate) { draft[i].start = candidate.start; windows[i] = candidate.window; }
    const target = before.spare !== null && before.spare < 0 ? settings.fleet : null;
    for (let pass = 0; pass < 4; pass++) {
      let changed = false, fits = false;
      for (const i of order) {
        const others = profile(draft, windows, period, i);
        let best, bestScore;
        for (const candidate of candidates[i]) {
          const score = placement(others, candidate.window, draft[i].merchants);
          if (target !== null && score.peak <= target) { best = candidate; fits = true; break; }
          // On a peak plateau, reduce merchant-seconds overlapping other routes.
          if (!best || score.peak < bestScore.peak || (score.peak === bestScore.peak && score.overlap < bestScore.overlap)) {
            best = candidate; bestScore = score;
          }
        }
        if (best.start !== draft[i].start) { move(i, best); changed = true; }
        if (fits) break;
      }
      if (!changed || fits) break;
    }
    const peak = profile(draft, windows, period).peak;
    if (peak >= before.peak) return { starts: routes.map(r => r.start), peak: before.peak, changes: 0 };
    // Restore unnecessary changes and prefer the smallest shift that still meets the goal.
    const goal = target !== null && peak <= target ? target : peak;
    for (const i of order.slice().reverse()) {
      if (draft[i].start === routes[i].start) continue;
      const others = profile(draft, windows, period, i);
      const nearest = candidates[i].find(c => placement(others, c.window, draft[i].merchants).peak <= goal);
      move(i, nearest);
    }
    const starts = draft.map(r => r.start);
    return { starts, peak: analyze(draft, settings).peak, changes: starts.filter((start, i) => start !== routes[i].start).length };
  }
  globalThis.TravianTradeRoutes = Object.freeze({ parsePage, indexPlaces, destinations, analyze, suggestTimes, readTime, formatTime, PERIODS, SHIFT_MINUTES });
})();

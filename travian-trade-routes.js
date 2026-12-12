'use strict';
(() => {
  const { integer, parseCoordinates } = globalThis.TravianDefence;
  const HOUR = 3600;
  const key = name => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
  const minuteOf = start => Math.floor(start / 60) % 60;
  const withMinute = (start, minute) => start + (integer(minute, 0, 59, 'Departure minute') - minuteOf(start)) * 60;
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
    const population = lines.findIndex(line => /^Population:/i.test(line));
    const origin = population > 0 ? lines[population - 1] : '';
    const routes = [], disabledRoutes = [], places = [];
    const routeHeader = /^To\s*:/i, listEnd = /^(?:No trade route selected|(?:De)?activate all)\.?$/i;
    for (let i = 0; i < lines.length; i++) {
      if (!routeHeader.test(lines[i])) {
        if (/^(Travel time:|Next trade route starts)/i.test(lines[i])) throw new Error('A route is missing its destination. Copy the full route list.');
        continue;
      }
      let name = lines[i].replace(/^To\s*:\s*/i, '');
      const coord = coordSuffix.exec(name);
      const point = coord ? parseCoordinates(coord[1]) : null;
      if (coord) name = name.slice(0, coord.index).trim() || coord[1];
      const travel = /^Travel time:\s*(\d{1,3}:\d\d:\d\d)\s*h?$/i.exec(lines[i + 1] || '');
      if (!name || !travel) throw new Error(`Incomplete route: ${name || 'missing destination'}. Include the destination and travel time.`);
      const entry = { name, point, oneWay: readTime(travel[1], true) }, departure = lines[i + 2];
      // The marketplace omits the entire departure line for a disabled destination.
      if (departure === undefined || routeHeader.test(departure) || listEnd.test(departure)) {
        disabledRoutes.push(entry); i++; continue;
      }
      const next = /^Next trade route starts at\s+(\d{1,2}:\d\d(?::\d\d)?)\s+and needs\s+(\d+)\s+merchants?\.?$/i.exec(departure);
      if (!next) throw new Error(`Incomplete route: ${name}. Include the full next departure and merchant count.`);
      routes.push({ ...entry, start: readTime(next[1]),
        merchants: integer(Number(next[2]), 1, 1000000, `${name}: merchants`), trips: 1 });
      i += 2;
    }
    if (!routes.length && !disabledRoutes.length) throw new Error('No trade routes found. Include the lines starting with "To:".');
    const sidebar = lines.findIndex(line => /^Villages\s+\d+\s*\/\s*\d+/i.test(line));
    if (sidebar !== -1) {
      for (let i = sidebar + 2; i < lines.length; i++) {
        if (lines[i].match(coordSuffix)?.[0] === lines[i]) places.push({ name: lines[i - 1], ...parseCoordinates(lines[i]) });
      }
    }
    return { routes, disabledRoutes, fleet, origin, places: indexPlaces(places) };
  }
  function destinations(route, places, world) {
    if (route.point) return [route.point];
    // The live village list can disambiguate names or include a village newer than the dump.
    const name = key(route.name), matches = world.get(name) || [];
    const hints = places.get(name);
    return hints ? hints.map(p => matches.find(v => v.x === p.x && v.y === p.y) || p) : matches;
  }

  function cycle(route) {
    const duration = 2 * route.oneWay * route.trips;
    return { base: Math.floor(duration / HOUR), tail: duration % HOUR, phase: route.start % HOUR };
  }
  const copiesAt = ({ base, tail, phase }, tick) => base + Number((tick - phase + HOUR) % HOUR < tail);

  function analyze(routes, fleet) {
    if (fleet !== null) integer(fleet, 0, 1000000, 'Merchant limit');
    for (const route of routes) {
      integer(route.start, 0, 24 * HOUR - 1, `${route.name}: send time`);
      integer(route.oneWay, 1, 3599999, `${route.name}: travel time`);
      integer(route.merchants, 1, 1000000, `${route.name}: merchants`);
      integer(route.trips, 1, 3, `${route.name}: trips per start`);
    }
    // Between departures there are only returns. At the return second the merchant is free.
    const cycles = routes.map(cycle), ticks = [...new Set(cycles.map(c => c.phase))];
    const loads = ticks.map(t => cycles.reduce((sum, c, i) => sum + copiesAt(c, t) * routes[i].merchants, 0));
    const peak = Math.max(0, ...loads);
    const rows = cycles.map((c, i) => {
      let max = Infinity, rowPeak = 0;
      for (let j = 0; j < ticks.length; j++) {
        const copies = copiesAt(c, ticks[j]), busy = loads[j];
        if (!copies) continue;
        rowPeak = Math.max(rowPeak, busy);
        const others = busy - copies * routes[i].merchants;
        if (fleet !== null) max = Math.min(max, Math.floor((fleet - others) / copies));
      }
      return { max: fleet === null ? null : Math.max(0, max), over: fleet === null ? null : Math.max(0, rowPeak - fleet) };
    });
    return { peak, spare: fleet === null ? null : fleet - peak, rows };
  }

  function suggestTimes(routes, fleet, priorMinutes = []) {
    integer(fleet, 0, 1000000, 'Merchant limit');
    const before = analyze(routes, fleet), starts = routes.map(r => r.start);
    const unchanged = status => ({ status, starts: starts.slice(), peak: before.peak, changes: 0 });
    if (before.spare >= 0) return unchanged('fits');
    if (routes.length > 150) throw new Error('Time suggestions support up to 150 routes.');
    const cycles = routes.map(cycle);
    const base = cycles.reduce((sum, c, i) => sum + c.base * routes[i].merchants, 0);
    const tails = cycles.map((c, i) => c.tail ? routes[i].merchants : 0);
    const minimum = base + Math.max(Math.max(...tails), Math.ceil(cycles.reduce((sum, c, i) => sum + c.tail * tails[i], 0) / HOUR));
    if (minimum > fleet) return { ...unchanged('insufficient'), minimum };
    const minutes = [...new Set([...starts.map(minuteOf), ...priorMinutes.map(m => integer(m, 0, 59, 'Existing minute'))])];
    if (minutes.length < 2) return unchanged('no-fit');

    // Only possible departure seconds need capacity checks, including seconds preserved from the paste.
    const seconds = [...new Set(routes.filter((_, i) => tails[i]).map(r => r.start % 60))];
    const ticks = minutes.flatMap(m => seconds.map(s => 60 * m + s)).sort((a, b) => a - b), n = ticks.length;
    const lowerBound = value => {
      let a = 0, b = n;
      while (a < b) { const mid = (a + b) >>> 1; if (ticks[mid] < value) a = mid + 1; else b = mid; }
      return a;
    };
    const loads = Array(n).fill(base);
    // Wrapped trips extend beyond index n; the return index itself is already free.
    const book = ({ from, to }, count) => { for (let j = from; j < to; j++) loads[j % n] += count; };
    const covers = ({ from, to }, j) => (from <= j && j < to) || j + n < to;
    const movable = [];
    let minimumBookings = 0;
    for (const [i, { tail, phase }] of cycles.entries()) {
      if (!tail) continue;
      const current = minuteOf(phase), count = tails[i];
      const options = minutes.map(minute => {
        const start = minute * 60 + phase % 60, end = start + tail, diff = Math.abs(minute - current);
        return { minute, distance: Math.min(diff, 60 - diff), from: lowerBound(start), to: lowerBound(end % HOUR) + (end >= HOUR ? n : 0) };
      }).sort((a, b) => a.distance - b.distance || a.minute - b.minute);
      const original = options[0];
      book(original, count);
      minimumBookings += count * Math.min(...options.map(o => o.to - o.from));
      movable.push({ i, count, original, options: options.slice(1) });
    }
    // Even the cheapest placement of each route needs this much capacity across the candidate ticks.
    if (minimumBookings > (fleet - base) * n) return unchanged('no-fit');
    movable.sort((a, b) => b.count - a.count || a.i - b.i);

    // In any fit, an overloaded instant must lose at least one of its original shipments.
    // Branch on those shipments, increasing the edit budget before trying more disruptive plans.
    const moves = [], seen = new Set();
    let work = 2_000_000, best = null, bestDistance = Infinity, deeper;
    function search(left, distance) {
      work -= n + movable.length;
      if (work <= 0 || distance >= bestDistance) return;
      let conflict = -1;
      for (let j = 0; j < n; j++) if (loads[j] > fleet && (conflict < 0 || loads[j] > loads[conflict])) conflict = j;
      if (conflict < 0) { best = starts.slice(); bestDistance = distance; return; }
      if (!left) { deeper = true; return; }
      const state = moves.slice().sort((a, b) => a - b).join(',');
      if (seen.has(state)) return;
      seen.add(state);
      const pool = movable.filter(r => starts[r.i] === routes[r.i].start && covers(r.original, conflict));
      const deficit = loads[conflict] - fleet;
      if (pool.slice(0, left).reduce((sum, r) => sum + r.count, 0) < deficit) { deeper = true; return; }
      for (const { i, count, original, options } of pool) {
        book(original, -count);
        for (const o of options) {
          if (work <= 0 || distance + o.distance >= bestDistance) break;
          if (covers(o, conflict)) continue;
          book(o, count); starts[i] = withMinute(routes[i].start, o.minute); moves.push(i * 60 + o.minute);
          search(left - 1, distance + o.distance);
          moves.pop(); starts[i] = routes[i].start; book(o, -count);
        }
        book(original, count);
        if (work <= 0) break;
      }
    }
    for (let edits = Math.ceil(-before.spare / movable[0].count); edits <= movable.length; edits++) {
      deeper = false; seen.clear(); search(edits, 0);
      if (best || work <= 0 || !deeper) break;
    }
    if (!best) return unchanged(work <= 0 ? 'limit' : 'no-fit');
    const checked = analyze(routes.map((r, i) => ({ ...r, start: best[i] })), fleet);
    if (checked.spare < 0) throw new Error('The proposed minutes did not pass the fleet check.');
    return { status: 'suggested', starts: best, peak: checked.peak, changes: best.filter((s, i) => s !== starts[i]).length };
  }
  globalThis.TravianTradeRoutes = Object.freeze({ parsePage, indexPlaces, destinations, analyze, suggestTimes, readTime, formatTime, minuteOf, withMinute });
})();

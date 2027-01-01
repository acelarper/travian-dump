'use strict';
(() => {
  const { integer, parseCoordinates } = globalThis.TravianDefence;
  const DAY = 86400;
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
  function readTimetable(lines, entry, next, disabledRoutes) {
    const stateWord = '(active|enabled|disabled|inactive|deactivated|paused)';
    const first = new RegExp(`^${stateWord}\\s+(?=\\d)`, 'i'), last = new RegExp(`(\\d)\\s+${stateWord}$`, 'i');
    const bare = new RegExp(`^${stateWord}$`, 'i'), state = word => /^(?:enabled|active)$/i.test(word) ? 'on' : 'off';
    const tokens = lines.map(line => line.replace(first, (_, word) => `before:${state(word)} `)
      .replace(last, (_, digit, word) => `${digit} after:${state(word)}`))
      .join(' ').replace(/(\d)\s*[x\u00d7]\s*(?=\d)/gi, '$1x').trim().split(/\s+/);
    // On some clipboards status is a separate column. Never guess which adjacent row a lone switch belongs to.
    if (tokens.some(t => bare.test(t))) {
      const before = bare.test(tokens[0]), after = bare.test(tokens.at(-1));
      if (before === after) throw new Error(`${entry.name}: ambiguous route status. Omit disabled rows and paste the timetable again.`);
      for (let i = 0; i < tokens.length; i++) if (bare.test(tokens[i])) tokens[i] = `${before ? 'before' : 'after'}:${state(tokens[i])}`;
    }
    const clock = /^\d{1,2}:\d\d(?::\d\d)?$/, sends = [];
    const fail = () => { throw new Error(`${entry.name}: incomplete timetable row. Copy the full departure times and merchant counts.`); };
    let disabledRows = 0;
    for (let i = 0; i < tokens.length;) {
      const prefix = tokens[i].startsWith('before:') ? tokens[i++] : '';
      let crop = null;
      if (!clock.test(tokens[i])) {
        for (let resource = 0; resource < 4; resource++) if (!/^\d+(?:[.,]\d{3})*$/.test(tokens[i++] || '')) fail();
        crop = integer(Number(tokens[i - 1].replace(/[.,]/g, '')), 0, Number.MAX_SAFE_INTEGER, `${entry.name}: crop`);
      }
      const time = tokens[i++], load = /^(?:(\d+)x)?(\d+)$/.exec(tokens[i++] || '');
      if (!clock.test(time) || !load) fail();
      const suffix = tokens[i]?.startsWith('after:') ? tokens[i++] : '';
      if (prefix && suffix) fail();
      if ((prefix || suffix).endsWith(':off')) { disabledRows++; continue; }
      sends.push({ start: readTime(time), precise: time.split(':').length === 3, crop,
        trips: integer(Number(load[1] || 1), 1, 3, `${entry.name}: trips`),
        merchants: integer(Number(load[2]), 1, 1000000, `${entry.name}: merchants`) });
    }
    if (disabledRows) disabledRoutes.push({ ...entry, disabledRows });
    // The next-start line can supply seconds for its own row; it is not another shipment.
    const matching = sends.filter(s => Math.floor(s.start / 60) === Math.floor(next.start / 60) && s.merchants === next.merchants);
    if (matching.length === 1 && !matching[0].precise) matching[0].start = next.start;
    // One edit can cover identical loads at the same minute, but only in the hours actually listed.
    const groups = new Map();
    for (const { start, merchants, trips, crop } of sends) {
      const id = `${minuteOf(start)}|${merchants}|${trips}`;
      if (!groups.has(id)) groups.set(id, { ...entry, start, merchants, trips, departures: [], dailyCrop: 0 });
      const group = groups.get(id);
      group.departures.push(start);
      group.dailyCrop = crop === null || group.dailyCrop === null ? null
        : integer(group.dailyCrop + crop * trips, 0, Number.MAX_SAFE_INTEGER, `${entry.name}: daily crop`);
    }
    return [...groups.values()];
  }
  function parsePage(text) {
    if (!text.trim()) throw new Error('Paste a Marketplace Trade routes page.');
    if (text.length > 1024 * 1024) throw new Error('Paste one marketplace page (up to 1 MB).');
    const lines = text.replace(/[\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
      .split(/\r\n?|\n/).map(line => line.trim().replace(/\s+/g, ' ')).filter(Boolean);
    const levels = lines.filter(line => /^Marketplace Level\b/i.test(line));
    const server = lines.filter(line => /^Server time:/i.test(line)), local = lines.filter(line => /^Local time:/i.test(line));
    if (levels.length > 1 || server.length > 1 || local.length > 1) throw new Error('Paste routes from one sending village at a time.');
    const clockLine = server[0] ?? local[0];
    const clock = clockLine ? readTime(clockLine.replace(/^[^:]+:\s*/, '').split(' ')[0]) : null;
    const fleet = levels.length ? integer(Number(levels[0].replace(/^Marketplace Level\s*/i, '')), 1, 20, 'Marketplace level') : null;
    const population = lines.findIndex(line => /^Population:/i.test(line));
    const origin = population > 0 ? lines[population - 1] : '';
    const routes = [], disabledRoutes = [], places = [];
    const routeHeader = /^To\s*:/i, listEnd = /^(?:Add route to village|No trade route selected|(?:De)?activate all)\.?$/i;
    const tableHeader = /^Resources?(?:\s|$)/i;
    const tableRow = /^(?:(?:active|enabled|disabled|inactive|deactivated|paused)\s+)?(?:\d+(?:[.,]\d{3})*(?:\s|$)|\d{1,2}:\d\d(?:\s|:|$))/i;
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
      const entry = { name, point, oneWay: readTime(travel[1], true) }, departure = lines[i + 2] || '';
      const next = /^Next trade route starts at\s+(\d{1,2}:\d\d(?::\d\d)?)\s+and needs\s+(\d+)\s+merchants?\.?$/i.exec(departure);
      if (!next && departure && !routeHeader.test(departure) && !listEnd.test(departure) && !tableHeader.test(departure)) {
        throw new Error(`Incomplete route: ${name}. Include the full next departure and merchant count.`);
      }
      const upcoming = next && { start: readTime(next[1]), merchants: integer(Number(next[2]), 1, 1000000, `${name}: merchants`) };
      let end = i + (next ? 3 : 2);
      const header = lines[end] || '', hasHeader = tableHeader.test(header);
      if (hasHeader || (upcoming && tableRow.test(header))) {
        const begin = hasHeader ? ++end : end;
        while (end < lines.length && !routeHeader.test(lines[end]) && !listEnd.test(lines[end])) end++;
        if (upcoming) {
          const body = lines.slice(begin, end);
          if (hasHeader) {
            const inline = header.replace(tableHeader, '').trim();
            if (tableRow.test(inline)) body.unshift(inline);
          }
          routes.push(...readTimetable(body, entry, upcoming, disabledRoutes));
        } else disabledRoutes.push(entry);
      } else if (upcoming) {
        const start = upcoming.start + (clock !== null && upcoming.start < clock ? DAY : 0);
        routes.push({ ...entry, ...upcoming, start, trips: 1, notBefore: clock });
      } else disabledRoutes.push(entry);
      i = end - 1;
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

  function departureTimes(route, start = route.start) {
    return route.departures ? route.departures.map(time => withMinute(time, minuteOf(start))) : [start];
  }
  const add = (events, at, delta) => events.set(at, (events.get(at) || 0) + delta);
  function makeWindow(route, start, end) {
    const duration = 2 * route.oneWay * route.trips, changes = new Map();
    const base = route.departures ? Math.floor(duration / DAY) * route.departures.length : 0;
    function span(from, length) {
      const a = Math.max(0, from), b = Math.min(end, from + length);
      if (a >= b) return;
      add(changes, a, 1);
      if (b < end) add(changes, b, -1);
    }
    if (!route.departures) span(start, duration); // A collapsed header proves only one send.
    else if (duration % DAY) {
      for (const time of departureTimes(route, start)) {
        for (let t = time - DAY; t < end; t += DAY) span(t, duration % DAY);
      }
    }
    let copies = base, max = base;
    const edges = [...changes].filter(([, delta]) => delta !== 0).sort((a, b) => a[0] - b[0]).map(([at, delta]) => {
      copies += delta; max = Math.max(max, copies);
      return { at, delta, copies };
    });
    return { base, max, edges };
  }
  function book(events, window, count) {
    for (const { at, delta } of window.edges) add(events, at, delta * count);
  }
  function layout(routes) {
    let end = DAY;
    for (const route of routes) {
      integer(route.start, 0, 2 * DAY - 1, `${route.name}: send time`);
      integer(route.oneWay, 1, 3599999, `${route.name}: travel time`);
      integer(route.merchants, 1, 1000000, `${route.name}: merchants`);
      integer(route.trips, 1, 3, `${route.name}: trips per start`);
      if (route.departures) {
        if (!Array.isArray(route.departures) || !route.departures.length) throw new Error(`${route.name}: empty timetable.`);
        for (const time of route.departures) integer(time, 0, DAY - 1, `${route.name}: listed departure`);
      } else {
        // After the final known one-off, its load only decreases. One more day covers every timetable phase.
        end = Math.max(end, (Math.floor(route.start / DAY) + 2) * DAY);
      }
    }
    const events = new Map([[0, 0]]), windows = routes.map(r => makeWindow(r, r.start, end));
    let base = 0;
    windows.forEach((w, i) => { base += w.base * routes[i].merchants; book(events, w, routes[i].merchants); });
    return { events, windows, base, end };
  }
  function sweep(events, base, points) {
    let busy = base, peak = base, at = 0;
    for (const time of [...events.keys()].sort((a, b) => a - b)) {
      busy += events.get(time);
      if (busy > peak) { peak = busy; at = time; }
      if (points) points.push({ time, busy });
    }
    return { peak, at };
  }
  function analyze(routes, fleet) {
    if (fleet !== null) integer(fleet, 0, 1000000, 'Merchant limit');
    const { events, base, windows } = layout(routes), points = [];
    const { peak } = sweep(events, base, points);
    const rows = windows.map((w, i) => {
      let max = Infinity, rowPeak = 0, copies = w.base, j = 0;
      for (const { time, busy } of points) {
        while (j < w.edges.length && w.edges[j].at <= time) copies = w.edges[j++].copies;
        if (!copies) continue;
        rowPeak = Math.max(rowPeak, busy);
        const others = busy - copies * routes[i].merchants;
        if (fleet !== null) max = Math.min(max, Math.floor((fleet - others) / copies));
      }
      return { max: fleet === null ? null : Math.max(0, max), over: fleet === null ? null : Math.max(0, rowPeak - fleet) };
    });
    return { peak, spare: fleet === null ? null : fleet - peak, rows };
  }
  function copiesAt(w, time) {
    let lo = 0, hi = w.edges.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (w.edges[mid].at <= time) lo = mid + 1; else hi = mid; }
    return lo ? w.edges[lo - 1].copies : w.base;
  }

  function fitTimes(routes, fleet, extraMinutes = []) {
    integer(fleet, 0, 1000000, 'Merchant limit');
    const { events, base, windows, end } = layout(routes);
    const before = sweep(events, base), starts = routes.map(r => r.start);
    const unchanged = status => ({ status, starts: starts.slice(), peak: before.peak, changes: 0 });
    if (before.peak <= fleet) return unchanged('fits');
    if (routes.length > 150) throw new Error('Time suggestions support up to 150 editable groups.');
    const relief = windows.map((w, i) => (w.max - w.base) * routes[i].merchants);
    const dailyWork = routes.reduce((sum, r) => sum + (r.departures?.length ?? 0) * r.merchants * (2 * r.oneWay * r.trips % DAY), 0);
    const minimum = base + Math.max(...relief, Math.ceil(dailyWork / DAY));
    if (minimum > fleet) return { ...unchanged('insufficient'), minimum };
    const minutes = [...new Set([...starts.map(minuteOf), ...extraMinutes.map(m => integer(m, 0, 59, 'Departure minute'))])];
    if (minutes.length < 2) return unchanged('no-fit');
    const movable = routes.flatMap((r, i) => {
      if (!relief[i]) return [];
      const options = minutes.filter(m => m !== minuteOf(r.start)).map(m => ({
        minute: m, start: withMinute(r.start, m), distance: Math.abs(m - minuteOf(r.start))
      })).filter(o => r.notBefore == null || o.start >= r.notBefore).sort((a, b) => a.distance - b.distance || a.minute - b.minute);
      return [{ i, count: r.merchants, original: windows[i], options }];
    }).sort((a, b) => relief[b.i] - relief[a.i] || a.i - b.i);

    // In any fit, an overloaded instant must lose at least one of its original shipments.
    // Branch on those shipments, increasing the edit budget before trying more disruptive plans.
    const moves = [], seen = new Set();
    let work = 2_000_000, best = null, bestDistance = Infinity, deeper;
    function search(left, distance) {
      work -= events.size + movable.length;
      if (work <= 0 || distance >= bestDistance) return;
      const { peak, at } = sweep(events, base);
      if (peak <= fleet) { best = starts.slice(); bestDistance = distance; return; }
      if (!left) { deeper = true; return; }
      const state = moves.slice().sort((a, b) => a - b).join(',');
      if (seen.has(state)) return;
      seen.add(state);
      const pool = movable.filter(r => starts[r.i] === routes[r.i].start && copiesAt(r.original, at) > r.original.base);
      if (pool.slice(0, left).reduce((sum, r) => sum + relief[r.i], 0) < peak - fleet) { deeper = true; return; }
      for (const { i, count, original, options } of pool) {
        const currentCopies = copiesAt(original, at);
        book(events, original, -count);
        for (const o of options) {
          if (work <= 0 || distance + o.distance >= bestDistance) break;
          o.window ??= makeWindow(routes[i], o.start, end);
          work -= o.window.edges.length + 1;
          if (copiesAt(o.window, at) >= currentCopies) continue;
          book(events, o.window, count); starts[i] = o.start; moves.push(i * 60 + o.minute);
          search(left - 1, distance + o.distance);
          moves.pop(); starts[i] = routes[i].start; book(events, o.window, -count);
        }
        book(events, original, count);
        if (work <= 0) break;
      }
    }
    for (let edits = Math.ceil((before.peak - fleet) / Math.max(...relief)); edits <= movable.length; edits++) {
      deeper = false; seen.clear(); search(edits, 0);
      if (best || work <= 0 || !deeper) break;
    }
    if (!best) return unchanged(work <= 0 ? 'limit' : 'no-fit');
    const checked = analyze(routes.map((r, i) => ({ ...r, start: best[i] })), fleet);
    if (checked.spare < 0) throw new Error('The proposed minutes did not pass the fleet check.');
    return { status: 'suggested', starts: best, peak: checked.peak, changes: best.filter((s, i) => s !== starts[i]).length };
  }
  function suggestTimes(routes, fleet, priorMinutes = []) {
    const preferred = fitTimes(routes, fleet, priorMinutes);
    if (!['no-fit', 'limit'].includes(preferred.status)) return preferred;
    return fitTimes(routes, fleet, [...priorMinutes, ...Array.from({ length: 60 }, (_, minute) => minute)]);
  }
  globalThis.TravianTradeRoutes = Object.freeze({ parsePage, indexPlaces, destinations, analyze, suggestTimes, readTime, formatTime, minuteOf, withMinute, departureTimes });
})();

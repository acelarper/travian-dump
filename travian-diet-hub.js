'use strict';
(() => {
  const { SERVER, TRIBES, coordText, createTargetIndex, integer, parseCoordinates } = globalThis.TravianDefence;
  const routes = globalThis.TravianTradeRoutes;
  const key = text => text.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
  const order = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
  const pointAtEnd = /(\(\s*[+\-\u2212]?\d+\s*\|\s*[+\-\u2212]?\d+\s*\))$/;
  const pointAtStart = /^(\(\s*[+\-\u2212]?\d+\s*\|\s*[+\-\u2212]?\d+\s*\))/;
  const samePoint = (a, b) => a.x === b.x && a.y === b.y;
  const count = (n, label) => integer(n, 0, Number.MAX_SAFE_INTEGER, label);
  const DEFAULT_HUB = 101113;
  // Standard crop/h in TRIBES' Rally Point column order, before diet or building bonuses.
  const UNIT_UPKEEP = {
    1: [1, 1, 1, 2, 3, 4, 3, 6, 5, 1],
    2: [1, 1, 1, 1, 2, 3, 3, 6, 4, 1],
    3: [1, 1, 2, 2, 2, 3, 3, 6, 4, 1]
  };
  const unitNames = tribe => TRIBES[tribe] ? [...TRIBES[tribe].units.map(u => u.name), 'Hero'] : [];
  function armyFromUnits(tribe, units, previous) {
    const names = unitNames(tribe);
    if (!names.length) throw new Error('No unit roster for this tribe.');
    const roster = Object.fromEntries(names.map(name => [name, count(units[name], name)]));
    if (previous?.units && names.every(name => previous.units[name] === roster[name])) return previous;
    const base = names.reduce((sum, name, i) => sum + roster[name] * (UNIT_UPKEEP[tribe][i] ?? 6), 0);
    return { observed: count(base, 'Base hourly upkeep'), reduction: 0, groups: 1, fromCounts: true, units: roster };
  }
  function troopRow(tribe, header, row, full) {
    const names = unitNames(tribe), columns = [];
    let rest = key(header.replace(pointAtStart, ''));
    for (const name of names) {
      const label = key(name);
      if (rest !== label && !rest.startsWith(label + ' ')) continue;
      columns.push(name); rest = rest.slice(label.length).trimStart();
    }
    const withoutHero = columns.length === names.length - 1 && columns.at(-1) !== 'Hero';
    if (!columns.length || rest || (full && columns.length !== names.length && !withoutHero)) {
      if (!full) return {};
      throw new Error('Unrecognized troop columns. Copy the complete unit header or use the overview with Consumption.');
    }
    const amounts = row.replace(/^Troops\s*/i, '').trim().split(/\s+/);
    if (amounts.length !== columns.length || amounts.some(s => !/^(?:\d+|\d{1,3}(?:[.,'\u2019]\d{3})+)$/.test(s))) {
      throw new Error(`Copy all ${columns.length} troop counts, including zeros.`);
    }
    const units = Object.fromEntries(columns.map((name, i) => [name, count(Number(amounts[i].replace(/\D/g, '')), name)]));
    if (withoutHero) units.Hero = 0;
    return units;
  }

  function indexMap(villages) {
    const players = new Map(), byId = new Map();
    for (const v of villages) {
      byId.set(v.did, v);
      if (!v.uid) continue;
      if (!players.has(v.uid)) players.set(v.uid, { id: v.uid, name: v.player, villages: [] });
      players.get(v.uid).villages.push(v);
    }
    for (const p of players.values()) p.villages.sort(order);
    return { byId, players, accounts: [...players.values()].sort(order),
      names: routes.indexPlaces(villages), search: createTargetIndex(villages) };
  }
  function profile(world) {
    return { hub: world.byId.has(DEFAULT_HUB) ? DEFAULT_HUB : null, reduction: 50, villages: {} };
  }
  function percent(n) {
    if (!Number.isFinite(n) || n < 0 || n > 99.99) throw new Error('Enter a diet reduction from 0 to 99.99%.');
    return n;
  }
  function gameLink(role, origin, hub) {
    const query = role === 'army'
      ? { id: 16, tt: 2, eventType: 9, at: hub.did, from: origin.did, newdid: origin.did }
      : { id: 17, t: 3, newdid: origin.did };
    return `${SERVER}/building?${new URLSearchParams(query)}`;
  }
  function linesOf(text) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('Paste the full village page.');
    if (text.length > 1024 * 1024) throw new Error('Paste one village page at a time (up to 1 MB).');
    return text.replace(/[\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
      .split(/\r\n?|\n/).map(line => line.trim().replace(/\s+/g, ' ')).filter(Boolean);
  }
  function destination(label) {
    const coords = pointAtEnd.exec(label);
    return coords ? { name: label.slice(0, coords.index).trim(), point: parseCoordinates(coords[1]) } : { name: label };
  }
  function isHub({ name, point }, hub, world) {
    if (point) return samePoint(point, hub);
    if (key(name) !== key(hub.name)) return false;
    if (world.names.get(key(name))?.length !== 1) {
      throw new Error(`More than one village is named "${name}". Add the destination's (x|y) after its name in the paste.`);
    }
    return true;
  }
  function sourceFooter(lines, origin) {
    const indexes = lines.flatMap((line, i) => /^Population\s*:/i.test(line) ? [i] : []);
    if (indexes.length > 1) throw new Error('Paste only one village page.');
    if (!indexes.length) return null;
    const i = indexes[0], label = lines[i - 1] || '';
    const village = key(label) === key(origin.name) ? { name: label } : destination(label);
    if (key(lines[i - 2] || '') !== key(origin.player) || key(village.name) !== key(origin.name)
      || (village.point && !samePoint(village.point, origin))) {
      throw new Error(`Wrong source. Open ${origin.name} ${coordText(origin)} on ${origin.player} and copy its page.`);
    }
    return { end: i - 2, point: village.point };
  }
  function checkSourcePoint(origin, world, identified) {
    if (!identified && world.players.get(origin.uid).villages.filter(v => key(v.name) === key(origin.name)).length > 1) {
      throw new Error(`This account has multiple villages named "${origin.name}". Add the source (x|y) after its name above Population.`);
    }
  }
  function readSendBack(lines, footer, origin, hub, world) {
    if (!footer) throw new Error('Include the sending account and village above Population in the Send back paste.');
    checkSourcePoint(origin, world, footer.point);
    const body = lines.slice(0, footer.end), ownTroops = /^(?:(.+?)\s+)?Own troops$/i;
    const headers = body.flatMap((line, i) => ownTroops.test(line) ? [i] : []);
    const buttons = body.flatMap((line, i) => /^Send back$/i.test(line) ? [i] : []);
    if (headers.length !== 1 || buttons.length !== 1 || headers[0] >= buttons[0]) {
      throw new Error('Copy one Send back page with the hub, Own troops and troop counts.');
    }
    const h = headers[0], name = ownTroops.exec(body[h])[1] || body[h - 1] || '';
    const block = body.slice(h + 1, buttons[0]);
    const troops = block.findIndex(line => /^Troops(?:\s|$)/i.test(line));
    const arrival = block.findIndex(line => /^Arrival(?:\s|$)/i.test(line));
    if (troops < 1 || arrival <= troops) throw new Error('Include the unit names, Troops row and Arrival line.');
    const columns = block.slice(0, troops).join(' '), coords = pointAtStart.exec(columns);
    if (!coords) throw new Error('Include the hub coordinates above the Troops row.');
    // On the Send back form the header identifies the host; the footer identifies the source.
    if (key(name) !== key(hub.name) || !samePoint(parseCoordinates(coords[1]), hub)) {
      throw new Error(`Wrong diet village. Copy the Send back page for ${hub.name} ${coordText(hub)}.`);
    }
    return armyFromUnits(origin.tribe, troopRow(origin.tribe, columns, block.slice(troops, arrival).join(' '), true));
  }
  function readArmy(text, origin, hub, world, reduction) {
    const lines = linesOf(text), footer = sourceFooter(lines, origin);
    const heading = /^(No troops|Troops) in other villages (?:or|and) oases(?:\s*\((\d+)\))?\.?$/i;
    const sections = lines.flatMap((line, i) => heading.test(line) ? [i] : []);
    if (!sections.length && lines.some(line => /^Send back$/i.test(line))) return readSendBack(lines, footer, origin, hub, world);
    if (sections.length !== 1) throw new Error('Copy the Send back page or a Rally Point overview including "Troops in other villages or oases".');
    const start = sections[0], title = heading.exec(lines[start]);
    const expected = /^no/i.test(title[1]) ? 0 : title[2] === undefined ? null : Number(title[2]);
    const body = lines.slice(start + 1, footer?.end);
    const nextSection = body.findIndex(line => /^(?:Troops (?:in |on |of )|(?:Incoming|Outgoing) troops)(?:.*\(\d+\))?$/i.test(line));
    if (nextSection >= 0) body.length = nextSection;
    const blocks = [];
    for (let i = 0; i < body.length; i++) {
      const match = /^(?:(.+?)\s+)?Reinforcement for(?:\s+(.+))?$/i.exec(body[i]);
      if (!match) continue;
      const name = match[2] || body[i + 1];
      if (!name) throw new Error('Missing reinforcement destination. Copy the complete group.');
      blocks.push({ index: i, after: i + (match[2] ? 1 : 2), source: match[1] || body[i - 1], dest: destination(name) });
    }
    if ((expected !== null && blocks.length !== expected) || (!blocks.length && expected !== 0)) {
      throw new Error(`Found ${blocks.length}${expected === null ? '' : ` of ${expected}`} reinforcement groups. Open the linked Rally Point and copy the full stationed-troops section.`);
    }
    let observed = 0, groups = 0, sourcePoint = false;
    const units = Object.fromEntries(unitNames(origin.tribe).map(name => [name, 0]));
    for (const [i, block] of blocks.entries()) {
      const part = body.slice(block.after, blocks[i + 1]?.index);
      // In this overview the coordinates under "Reinforcement for ..." identify the sender, not the hub.
      const coords = pointAtStart.exec(part[0] || '');
      if ((block.source && key(block.source) !== key(origin.name)) || (coords && !samePoint(parseCoordinates(coords[1]), origin))) {
        throw new Error(`This Rally Point group is not from ${origin.name} ${coordText(origin)}.`);
      }
      if (coords) sourcePoint = true;
      if (!isHub(block.dest, hub, world)) continue;
      const values = [...part.join(' ').matchAll(/\bConsumption\s+(\d+(?:[., '\u2019]\d{3})*)\s+per hour/gi)];
      if (values.length !== 1) throw new Error(`Copy the complete Consumption line for ${hub.name}.`);
      observed = count(observed + Number(values[0][1].replace(/\D/g, '')), 'Hourly consumption');
      const startRow = part.findIndex(line => /^Troops(?:\s|$)/i.test(line));
      const endRow = part.findIndex(line => /^Consumption(?:\s|$)/i.test(line));
      const groupUnits = startRow >= 0 && endRow > startRow
        ? troopRow(origin.tribe, part.slice(0, startRow).join(' '), part.slice(startRow, endRow).join(' '), false) : {};
      // A village total is known only for columns present in every matching reinforcement group.
      for (const name of Object.keys(units)) {
        if (Object.hasOwn(groupUnits, name)) units[name] = count(units[name] + groupUnits[name], name);
        else delete units[name];
      }
      groups++;
    }
    if (!footer && !sourcePoint) throw new Error('Include the sending village and Population in the paste.');
    checkSourcePoint(origin, world, sourcePoint || footer?.point);
    const report = { observed, reduction: percent(reduction), groups };
    if (Object.keys(units).length) report.units = units;
    return report;
  }
  function readCrop(text, origin, hub, world) {
    const lines = linesOf(text), footer = sourceFooter(lines, origin);
    if (!footer) throw new Error('Copy the Trade routes page including the sending village above Population.');
    checkSourcePoint(origin, world, footer.point);
    const result = { daily: 0, departures: 0, disabled: 0 };
    const body = lines.slice(0, footer.end);
    if (!body.some(line => /^(?:To\s*:|Travel time:|Next trade route starts)/i.test(line))
      && body.some(line => /^Marketplace Level \d+$/i.test(line)) && body.some(line => /^Create new trade route$/i.test(line))
      && body.some(line => /^No trade routes?(?: selected| available| created)?\.?$/i.test(line))) return result;
    const page = routes.parsePage(text);
    for (const r of page.disabledRoutes) if (isHub(r, hub, world)) result.disabled += r.disabledRows || 1;
    for (const r of page.routes) {
      if (!isHub(r, hub, world)) continue;
      if (r.dailyCrop == null || !r.departures?.length) {
        throw new Error(`Expand the ${hub.name} timetable in Trade routes, then copy all four resources and departure times.`);
      }
      result.daily = count(result.daily + r.dailyCrop, 'Daily crop');
      result.departures += r.departures.length;
    }
    return result;
  }
  function upkeep(report, reduction) {
    return reduction === report.reduction ? report.observed : report.observed * (100 - reduction) / (100 - report.reduction);
  }
  function summarize(villages, setup) {
    const sum = { army: 0, crop: 0, armies: 0, markets: 0, armyRead: 0, cropRead: 0, estimated: false, unitTotals: {}, completeRosters: 0 };
    for (const v of villages) {
      const row = setup.villages[v.did];
      if (!row || !setup.hub || v.did === setup.hub) continue;
      const saved = row.hubs[setup.hub];
      if (row.army) {
        sum.armies++;
        const names = unitNames(v.tribe), roster = saved?.army?.units;
        if (names.length && roster && names.every(name => Object.hasOwn(roster, name))) sum.completeRosters++;
        for (const name of names) {
          const bin = sum.unitTotals[name] ||= { amount: 0, known: 0, sources: 0 };
          bin.sources++;
          if (roster && Object.hasOwn(roster, name)) { bin.amount += roster[name]; bin.known++; }
        }
        if (saved?.army) {
          sum.armyRead++; sum.army += upkeep(saved.army, setup.reduction);
          if (saved.army.observed && (saved.army.fromCounts || saved.army.reduction !== setup.reduction)) sum.estimated = true;
        }
      }
      if (row.crop) {
        sum.markets++;
        if (saved?.crop) { sum.cropRead++; sum.crop += saved.crop.daily; }
      }
    }
    sum.crop /= 24;
    sum.net = (sum.armies || sum.markets) && sum.armyRead === sum.armies && sum.cropRead === sum.markets ? sum.crop - sum.army : null;
    return sum;
  }
  function restore(value, world) {
    if (value?.version !== 1 || value.server !== SERVER) throw new Error('Unrecognized saved setup.');
    const profiles = {};
    for (const [uid, old] of Object.entries(value.profiles)) {
      const player = world.players.get(Number(uid));
      if (!player) continue;
      const next = { hub: world.byId.has(old.hub) ? old.hub : null, reduction: percent(old.reduction), villages: {} };
      for (const v of player.villages) {
        const row = old.villages[v.did];
        if (!row) continue;
        const hubs = {};
        for (const [id, reports] of Object.entries(row.hubs)) {
          if (!world.byId.has(Number(id)) || Number(id) === v.did) continue;
          const saved = {};
          if (reports.army) {
            const { observed, reduction, groups } = reports.army;
            saved.army = { observed: count(observed, 'Consumption'), reduction: percent(reduction), groups: count(groups, 'Groups') };
            if (reports.army.fromCounts === true) saved.army.fromCounts = true;
            if (reports.army.units) {
              const entries = unitNames(v.tribe).filter(name => Object.hasOwn(reports.army.units, name))
                .map(name => [name, count(reports.army.units[name], name)]);
              if (entries.length) saved.army.units = Object.fromEntries(entries);
            }
          }
          if (reports.crop) {
            const { daily, departures, disabled } = reports.crop;
            saved.crop = { daily: count(daily, 'Crop'), departures: count(departures, 'Departures'), disabled: count(disabled, 'Disabled routes') };
          }
          hubs[id] = saved;
        }
        next.villages[v.did] = { army: row.army === true, crop: row.crop === true, hubs };
      }
      profiles[player.id] = next;
    }
    return { version: 1, server: SERVER, account: profiles[value.account] ? Number(value.account) : null, profiles };
  }
  globalThis.TravianDietHub = Object.freeze({ indexMap, profile, percent, gameLink, unitNames, armyFromUnits, readArmy, readCrop, upkeep, summarize, restore });
})();

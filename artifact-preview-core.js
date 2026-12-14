'use strict';
(() => {
  const SERVER = 'https://ts12.x1.europe.travian.com';
  const ALLIES = Object.freeze(['L*', 'L!', 'L#']);
  const SIZE = 401, EDGE = 200.5;
  const COLUMNS = ['did', 'x', 'y', 'name', 'uid', 'player', 'aid', 'alliance', 'population', 'tribe'];
  const CONFEDERATIONS = Object.freeze([
    { name: 'LEGENDS', tags: ['L*', 'L!', 'L#'] },
    { name: 'KAAS', tags: ['Kaas', 'Kaaas'] },
    { name: 'BOB + LA', tags: ['BOB', 'LA', 'LA*'] },
    { name: 'RUS + HORDE', tags: ['RUS', 'RUS M', 'HORDE', 'HORD2', 'HORD3'] },
    { name: 'HUMANITY', tags: ['Human', 'Huma2', 'Huma3'] },
    { name: 'THE UNRULED', tags: ['UNR'] },
    { name: 'AEGIS + THEY + HunP', tags: ['Aegis', 'They', 'Them', 'HunP'] },
    { name: 'REMU', tags: ['REMU'] }
  ].map(group => Object.freeze({ ...group, tags: Object.freeze(group.tags) })));
  const shared = globalThis.TravianDefence;
  const integer = shared.integer;
  const labels = Object.freeze({ small: 'Small', large: 'Big', unique: 'Unique' });
  const GROUP_COLORS = Object.freeze(['#ffd86b', '#ff6fb7', '#dfc4f3', '#8ad4c4', '#d5d9ba', '#efb786', '#d8e5f4', '#afc0ef']);
  const holderStyles = Object.freeze({
    legends: Object.freeze({ code: 'L', label: 'LEGENDS', color: GROUP_COLORS[0] }),
    kaas: Object.freeze({ code: 'K', label: 'KAAS', color: GROUP_COLORS[1] }),
    other: Object.freeze({ code: 'O', label: 'Other alliance', color: '#9aafbf' }),
    unallied: Object.freeze({ code: '-', label: 'No alliance', color: '#738391' }),
    unknown: Object.freeze({ code: '?', label: 'Unknown holder', color: '#b7c2ce' })
  });
  const artefactStyles = Object.freeze({
    small: Object.freeze({ color: '#78d6ff', code: 'S', offset: -13 }),
    large: Object.freeze({ color: '#ffad66', code: 'B', offset: 0 }),
    unique: Object.freeze({ color: '#d7a4ff', code: 'U', offset: 13 })
  });
  function shortArtefactName(artefact) {
    const name = artefact.name.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
      .replace(/\s+/g, ' ').trim();
    const base = name.replace(/\s+-\s+demo$/i, '');
    const families = [
      [/\barchitects?\b/i, 'Architect'], [/\b(?:titan\s+)?boots\b/i, 'Boots'],
      [/\beyes?\b/i, 'Eyes'], [/\bdiet\b/i, 'Diet'], [/\btrainers?\b/i, 'Trainer'],
      [/\bstorage\b/i, 'Storage'], [/\bconfusion\b/i, 'Confusion'], [/\bfool\b/i, 'Fool']
    ];
    const family = families.find(([pattern]) => pattern.test(base));
    if (!family) return name;
    const suffix = /\s+([IVXLCDM]+)$/i.exec(base);
    return `${labels[artefact.size]} ${family[1]}${suffix ? ` ${suffix[1].toUpperCase()}` : ''}`;
  }
  const text = (value, label, empty = false) => {
    if (typeof value !== 'string' || value.length > 1000 || (!empty && !value.trim())) throw new Error(`${label} must contain readable text.`);
    return value;
  };
  const wrap = value => ((value + EDGE) % SIZE + SIZE) % SIZE - EDGE;
  const delta = (value, origin) => wrap(value - origin);
  const position = (point, label) => {
    integer(point.x, -200, 200, `${label} X`); integer(point.y, -200, 200, `${label} Y`);
    return { x: point.x, y: point.y };
  };
  const tagKey = value => value.trim().normalize('NFC').toLowerCase();
  function readConfederations(value) {
    const groups = typeof value === 'string' ? value.split(/\r?\n/).filter(line => line.trim()).map((line, index) => {
      const separator = line.indexOf('=');
      if (separator <= 0) throw new Error(`Group line ${index + 1}: use NAME = tag, tag.`);
      return { name: line.slice(0, separator).trim(), tags: line.slice(separator + 1).split(',').map(tag => tag.trim()) };
    }) : value;
    if (!Array.isArray(groups) || !groups.length || groups.length > 30) throw new Error('Provide between 1 and 30 confederation groups.');
    const names = new Set(), tags = new Set();
    return groups.map((group, index) => {
      const name = text(group?.name, `Confederation ${index + 1}`).trim();
      if (['other alliances', 'no alliance'].includes(tagKey(name))) throw new Error(`${name} is reserved for unassigned villages.`);
      if (names.has(tagKey(name))) throw new Error(`Duplicate confederation name: ${name}.`);
      names.add(tagKey(name));
      if (!Array.isArray(group.tags) || !group.tags.length) throw new Error(`${name}: provide at least one alliance tag.`);
      const members = group.tags.map(value => {
        const tag = text(value, `${name} alliance tag`).trim();
        if (tags.has(tagKey(tag))) throw new Error(`${tag} is assigned more than once. Each alliance can belong to only one display group.`);
        tags.add(tagKey(tag)); return tag;
      });
      return { name, tags: members };
    });
  }
  function confederationText(groups = CONFEDERATIONS) {
    return groups.map(group => `${group.name} = ${group.tags.join(', ')}`).join('\n');
  }
  function groupStyle(group, index) {
    if (group.kind !== 'confederation') return { shape: 'circle', glyph: '\u25cb',
      color: group.kind === 'unallied' ? holderStyles.unallied.color : holderStyles.other.color,
      code: group.kind === 'unallied' ? '--' : '?', allied: false, prominent: false };
    const shapes = ['diamond', 'square', 'triangle', 'hexagon', 'circle', 'plus', 'cross', 'pentagon'];
    const glyphs = ['\u25c7', '\u25a1', '\u25b3', '\u2b21', '\u25cb', '+', '\u00d7', '\u2b20'];
    const allied = group.villages.some(village => village.allied);
    const kaas = group.tags.some(tag => ['kaas', 'kaaas'].includes(tagKey(tag)));
    const styleIndex = allied ? 0 : kaas ? 1 : index % shapes.length;
    return { shape: shapes[styleIndex], glyph: allied ? '\u25c6' : kaas ? '\u25a0' : glyphs[styleIndex], color: GROUP_COLORS[styleIndex],
      code: String(index + 1), allied, prominent: allied || kaas };
  }
  function makeWorld(rows, meta = {}, definitions = CONFEDERATIONS) {
    if (!Array.isArray(rows) || !rows.length || rows.length > SIZE * SIZE) throw new Error('The map must contain at least one valid village.');
    const confederations = readConfederations(definitions), membership = new Map();
    const groups = confederations.map((group, index) => {
      const key = `confed:${index}`;
      for (const tag of group.tags) membership.set(tagKey(tag), key);
      return { id: -index - 1, key, name: group.name, tags: group.tags, kind: 'confederation', villages: [], players: new Set(), alliances: new Set() };
    });
    groups.push({ id: -100, key: 'other', name: 'Other alliances', tags: [], kind: 'other', villages: [], players: new Set(), alliances: new Set() },
      { id: 0, key: 'unallied', name: 'No alliance', tags: [], kind: 'unallied', villages: [], players: new Set(), alliances: new Set() });
    const byGroup = new Map(groups.map(group => [group.key, group]));
    const alliances = new Map(), ids = new Set(), byCoordinate = new Map();
    const villages = rows.map((row, index) => {
      const label = `Village ${index + 1}`;
      const point = position(row, label);
      const did = integer(row.did, 1, 1e12, `${label} ID`), uid = integer(row.uid, 0, 1e12, `${label} player`);
      const aid = integer(row.aid, 0, 1e12, `${label} alliance`);
      const population = integer(row.population, 0, 1e9, `${label} population`);
      const tribe = integer(row.tribe, 1, 9, `${label} tribe`);
      const name = text(row.name, `${label} name`), player = text(row.player, `${label} player name`);
      const alliance = text(row.alliance, `${label} alliance name`, true);
      const key = `${point.x}|${point.y}`;
      if (ids.has(did) || byCoordinate.has(key)) throw new Error(`${label}: duplicate village or coordinates.`);
      ids.add(did);
      if (alliances.has(aid) && alliances.get(aid).name !== alliance) throw new Error(`${label}: conflicting alliance names for ID ${aid}.`);
      if (!alliances.has(aid)) alliances.set(aid, { id: aid, name: alliance, villages: 0 });
      alliances.get(aid).villages++;
      const groupKey = aid === 0 ? 'unallied' : membership.get(tagKey(alliance)) || 'other';
      const village = { did, uid, aid, name, player, alliance, population, tribe, ...point, groupKey, allied: ALLIES.includes(alliance) };
      byCoordinate.set(key, village);
      const group = byGroup.get(groupKey);
      group.villages.push(village); group.players.add(uid); group.alliances.add(alliance);
      return village;
    });
    groups.forEach((group, index) => { group.style = groupStyle(group, index); });
    return {
      villages, allies: villages.filter(v => v.allied), groups, alliances: [...alliances.values()], confederations, byGroup,
      byId: new Map(villages.map(v => [v.did, v])), byCoordinate,
      meta: { ...meta }, players: new Set(villages.map(v => v.uid)).size
    };
  }
  function readSnapshot(data) {
    if (!data || data.format !== 'travian-atlas-map' || data.version !== 1 || data.mapSize !== SIZE
        || JSON.stringify(data.columns) !== JSON.stringify(COLUMNS) || !Array.isArray(data.villages)) {
      throw new Error('Unsupported map snapshot.');
    }
    const rows = data.villages.map(values => {
      if (!Array.isArray(values) || values.length !== COLUMNS.length) throw new Error('Invalid map row.');
      return Object.fromEntries(COLUMNS.map((key, index) => [key, values[index]]));
    });
    return makeWorld(rows, { source: data.source, importedAt: data.importedAt, sha256: data.sha256, bundled: true });
  }
  function readSql(raw, filename = 'map.sql') {
    return makeWorld(shared.parseMapSql(raw), { source: filename, importedAt: new Date().toISOString(), bundled: false });
  }
  function readHolder(value, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label}: holder must contain a player and alliance.`);
    const player = text(value.player, `${label} holder player`).trim();
    const alliance = value.alliance == null ? null : text(value.alliance, `${label} holder alliance`, true).trim();
    return { player, alliance };
  }
  function readArtefacts(raw) {
    if (typeof raw !== 'string' || raw.length > 2 * 1024 * 1024) throw new Error('Artefact data must be text smaller than 2 MB.');
    let data;
    try { data = JSON.parse(raw.replace(/^\uFEFF/, '')); }
    catch (error) { throw new Error(`Invalid artefact JSON. Copy the full text from the converter. ${error.message}`); }
    if (!data || data.format !== 'travian-artefacts' || data.version !== 1 || data.mapSize !== SIZE
        || !Array.isArray(data.artefacts) || !data.artefacts.length || data.artefacts.length > 2000) {
      throw new Error('Paste the converter export: travian-artefacts, version 1, 401 x 401, with at least one artefact.');
    }
    if (data.estimated !== undefined && typeof data.estimated !== 'boolean') throw new Error('The estimated flag must be true or false.');
    if (data.estimated) throw new Error('Spawn estimates are no longer supported. Paste captured artefact data.');
    const ids = new Set(), entries = new Set();
    const artefacts = data.artefacts.map((item, index) => {
      if (!item || typeof item !== 'object') throw new Error(`Artefact ${index + 1} is invalid.`);
      const point = position(item, `Artefact ${index + 1}`);
      const name = text(item.name, `Artefact ${index + 1} name`).trim();
      const size = item.size === 'big' ? 'large' : item.size;
      if (!Object.hasOwn(labels, size)) throw new Error(`${name}: size must be small, large or unique.`);
      const id = item.id === undefined ? `${name}|${point.x}|${point.y}` : String(item.id);
      if (!id || id.length > 1200 || (typeof item.id !== 'string' && item.id !== undefined && !Number.isSafeInteger(item.id))) throw new Error(`${name}: invalid ID.`);
      const key = `${name}|${point.x}|${point.y}`;
      if (ids.has(id) || entries.has(key)) throw new Error(`${name}: duplicate artefact. Nothing was replaced.`);
      if (item.estimated !== undefined && typeof item.estimated !== 'boolean') throw new Error(`${name}: the estimated flag must be true or false.`);
      if (item.estimated) throw new Error('Spawn estimates are no longer supported. Paste captured artefact data.');
      ids.add(id); entries.add(key);
      return { id, name, size, ...point, ...(item.holder === undefined ? {} : { holder: readHolder(item.holder, name) }) };
    });
    return { artefacts, demo: data.demo === true };
  }
  function readArtifactConfig(value) {
    if (!Array.isArray(value)) throw new Error('artifacts must be an array. Use the converter\'s Copy for GitHub output.');
    if (!value.length) return [];
    return readArtefacts(JSON.stringify({
      format: 'travian-artefacts', version: 1, mapSize: SIZE, artefacts: value
    })).artefacts;
  }
  function holderFor(world, artefact) {
    const village = world.byCoordinate.get(`${artefact.x}|${artefact.y}`);
    const captured = artefact.holder;
    const player = captured ? captured.player : village?.player ?? null;
    const alliance = captured ? captured.alliance ?? null : village ? village.aid === 0 ? '' : village.alliance : null;
    const source = captured ? 'capture' : village ? 'map' : 'unknown';
    const kind = alliance === null ? 'unknown' : !alliance ? 'unallied' : ALLIES.includes(alliance) ? 'legends'
      : ['kaas', 'kaaas'].includes(tagKey(alliance)) ? 'kaas' : 'other';
    const group = alliance === null ? null : !alliance ? world.byGroup.get('unallied')
      : world.groups.find(candidate => candidate.tags.some(tag => tagKey(tag) === tagKey(alliance))) || world.byGroup.get('other');
    return { player, alliance, source, kind, groupKey: group?.key ?? null, groupName: group?.name ?? null, ...holderStyles[kind],
      sourceLabel: source === 'capture' ? 'Treasury capture' : source === 'map' ? 'map.sql snapshot' : 'No matching holder data' };
  }
  function holderText(holder) {
    if (!holder.player) return 'Holder unknown';
    return `${holder.player} [${holder.alliance === null ? 'Alliance unknown' : holder.alliance || 'No alliance'}]`;
  }
  function holderNote(holders) {
    if (!holders.length) return '';
    const sources = [...new Set(holders.filter(holder => holder.source !== 'unknown').map(holder => holder.sourceLabel))];
    return sources.length ? `Holder data: ${sources.join(' + ')} (not live).` : 'Holder data unavailable for these coordinates.';
  }
  function artefactTotals(world, artefacts) {
    const empty = () => ({ small: 0, large: 0, unique: 0, total: 0 });
    const rows = world.groups.map(group => ({ key: group.key, name: group.name, style: group.style, counts: empty() }));
    const byKey = new Map(rows.map(row => [row.key, row])), totals = empty();
    const unknown = { key: 'unknown-holder', name: holderStyles.unknown.label,
      style: { glyph: '?', color: holderStyles.unknown.color }, counts: empty() };
    for (const artefact of artefacts) {
      if (!Object.hasOwn(labels, artefact.size)) throw new Error('Cannot count an artefact with an invalid size.');
      const holder = holderFor(world, artefact), row = byKey.get(holder.groupKey) || unknown;
      row.counts[artefact.size]++; row.counts.total++;
      totals[artefact.size]++; totals.total++;
    }
    if (unknown.counts.total) rows.push(unknown);
    return { rows, totals };
  }
  function mapSourceUrl(pageUrl) {
    const url = new URL(pageUrl);
    if (!['https:', 'http:'].includes(url.protocol)) {
      throw new Error('Open this page through GitHub Pages or a local web server to load map.sql.');
    }
    return new URL('map.sql', url).href;
  }
  function closest(world, point) {
    position(point, 'Artefact');
    return world.allies.map(village => ({
      village, distance: shared.distance(village, point),
      wraps: Math.abs(village.x - point.x) > SIZE / 2 || Math.abs(village.y - point.y) > SIZE / 2
    })).sort((a, b) => a.distance - b.distance || a.village.player.localeCompare(b.village.player, undefined, { numeric: true })
      || a.village.name.localeCompare(b.village.name, undefined, { numeric: true }) || a.village.did - b.village.did);
  }
  function mapLink(point) {
    position(point, 'Map');
    return `${SERVER}/map?x=${point.x}&y=${point.y}`;
  }
  function geometry(camera, width, height) {
    const angle = camera.rotation * Math.PI / 2 + (camera.mode === 'tilted' ? -Math.PI / 4 : 0);
    const c = Math.cos(angle), s = Math.sin(angle), tilt = camera.mode === 'tilted' ? 0.58 : 1;
    const extent = Math.abs(c) + Math.abs(s);
    const fit = Math.max(0.1, Math.min(Math.max(100, width - 110) / (SIZE * extent), Math.max(100, height - 130) / (SIZE * extent * tilt)));
    return { c, s, tilt, scale: fit * camera.zoom, cx: width / 2, cy: height / 2 + 12 };
  }
  function project(point, camera, width, height) {
    const g = geometry(camera, width, height), x = point.x - camera.x, y = point.y - camera.y;
    return { x: g.cx + (x * g.c - y * g.s) * g.scale, y: g.cy - (x * g.s + y * g.c) * g.scale * g.tilt };
  }
  function unproject(point, camera, width, height) {
    const g = geometry(camera, width, height);
    const u = (point.x - g.cx) / g.scale, v = -(point.y - g.cy) / (g.scale * g.tilt);
    return { x: camera.x + u * g.c + v * g.s, y: camera.y - u * g.s + v * g.c };
  }
  function zoomAt(camera, factor, anchor, width, height) {
    const before = unproject(anchor, camera, width, height);
    const next = { ...camera, zoom: Math.min(40, Math.max(0.7, camera.zoom * factor)) };
    const after = unproject(anchor, next, width, height);
    next.x += before.x - after.x; next.y += before.y - after.y;
    return next;
  }
  function fitPoints(points, camera, width, height) {
    if (!points.length) return { ...camera, x: 0, y: 0, zoom: 1 };
    const positions = points.reduce((box, p) => ({
      minX: Math.min(box.minX, p.x), maxX: Math.max(box.maxX, p.x),
      minY: Math.min(box.minY, p.y), maxY: Math.max(box.maxY, p.y)
    }), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity });
    const next = { ...camera, x: (positions.minX + positions.maxX) / 2, y: (positions.minY + positions.maxY) / 2, zoom: 1 };
    const projected = points.map(point => project(point, next, width, height));
    const bounds = projected.reduce((box, p) => ({
      minX: Math.min(box.minX, p.x), maxX: Math.max(box.maxX, p.x),
      minY: Math.min(box.minY, p.y), maxY: Math.max(box.maxY, p.y)
    }), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity });
    const centre = geometry(next, width, height);
    const dx = 2 * Math.max(Math.abs(bounds.minX - centre.cx), Math.abs(bounds.maxX - centre.cx));
    const dy = 2 * Math.max(Math.abs(bounds.minY - centre.cy), Math.abs(bounds.maxY - centre.cy));
    next.zoom = Math.max(0.7, Math.min(20, (width - 100) / Math.max(1, dx), (height - 150) / Math.max(1, dy)));
    return next;
  }
  function demoData() {
    return { format: 'travian-artefacts', version: 1, server: SERVER, mapSize: SIZE, demo: true,
      artefacts: [
        { id: 'preview-1', name: "The architects' slight secret - demo", size: 'small', x: -18, y: 185 },
        { id: 'preview-2', name: 'The great titan boots - demo', size: 'large', x: -40, y: 35 },
        { id: 'preview-3', name: 'The unique eagle eyes - demo', size: 'unique', x: 55, y: 45 },
        { id: 'preview-4', name: 'Slight diet control - demo', size: 'small', x: 195, y: -194 },
        { id: 'preview-5', name: 'The trainers unique talent - demo', size: 'unique', x: -104, y: 20 },
        { id: 'preview-6', name: 'Rivals great confusion - demo', size: 'large', x: 42, y: -92 }
      ] };
  }
  globalThis.ArtifactPreview = Object.freeze({ SERVER, ALLIES, CONFEDERATIONS, SIZE, EDGE, labels, artefactStyles, holderStyles, holderFor, holderText, holderNote, artefactTotals, shortArtefactName, makeWorld, readSnapshot, readSql, readArtefacts, readArtifactConfig,
    readConfederations, confederationText, mapSourceUrl, closest, mapLink, wrap, delta, geometry, project, unproject, zoomAt, fitPoints, demoData, distance: shared.distance });
})();

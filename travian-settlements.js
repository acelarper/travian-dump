'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const api = 'https://ts12-ww-reservations.acelarper.workers.dev';
  const scan = globalThis.TS12Settlement;
  const layouts = ['Unknown', '3-3-3-9', '3-4-5-6', '4-4-4-6', '4-5-3-6', '5-3-4-6', '1-1-1-15',
    '4-4-3-7', '3-4-4-7', '4-3-4-7', '3-5-4-6', '4-3-5-6', '5-4-3-6'];
  const resources = ['wood', 'clay', 'iron', 'crop'];
  const alliances = ['L!', 'L#', 'L*'];
  const factions = { legends: 'Legends', natar: 'Natar', other: 'Other' };
  const utc = value => new Date(value).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const element = (tag, text, style) => {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (style) el.className = style;
    return el;
  };
  function notice(text, error = false, target = 'message') {
    const output = $(target);
    output.textContent = text;
    output.hidden = !text;
    output.classList.toggle('error', error);
  }
  if (!scan || !Number.isInteger(scan.radius)) {
    notice('The saved map did not load. Reload this page to try again.', true);
    $('refresh').disabled = true;
    return;
  }

  const { center, bounds, radius } = scan;
  $('radius').textContent = `${radius} fields`;
  const totalBonus = oasis => oasis[3] + oasis[4] + oasis[5] + oasis[6];
  const bonusText = values => values.flatMap((n, i) => n ? [`+${n}% ${resources[i]}`] : []).join(', ');
  const sites = new Map(scan.sites.map(([x, y, layout]) => {
    const spot = `${x}|${y}`, dx = Math.abs(x - center.x), dy = Math.abs(y - center.y);
    const nearby = scan.oases.filter(([ox, oy]) => Math.abs(ox - x) <= 3 && Math.abs(oy - y) <= 3)
      .sort((a, b) => b[2] - a[2] || b[6] - a[6] || totalBonus(b) - totalBonus(a));
    const partial = x - 3 < bounds.left || x + 3 > bounds.right || y - 3 < bounds.bottom || y + 3 > bounds.top;
    const free = nearby.filter(oasis => oasis[2]);
    const best = (free.length ? free : nearby).slice(0, 3);
    const bonuses = resources.map((_, i) => best.reduce((sum, oasis) => sum + oasis[i + 3], 0));
    return [spot, { x, y, spot, layout: layouts[layout], distance: Math.hypot(dx, dy), npc: Math.max(dx, dy) === 1,
      nearby, free, partial, bonuses }];
  }));
  const filters = new Set([...$('filters').querySelectorAll('[aria-pressed=true]')].map(button => button.value));
  const places = new Map();
  let board = { ...scan, reservations: scan.reservations ?? [] };
  let selected, busy = false, checkedAt = 0, playerFilter = 'missing';
  let updates, pendingRevision = 0, disconnected = false;
  const checked = () => !!board.now;
  const unavailable = spot => board.villages[spot] || board.reservations.some(r => r.spot === spot && r.state === 'reserved');
  const expiryRule = until => `Expires only if the first map saved after ${utc(until)} shows the spot empty.`;
  const remaining = until => {
    const now = checkedAt ? board.now + (Date.now() - checkedAt) : Date.now();
    const minutes = Math.max(0, Math.ceil((until - now) / 60000));
    const pad = n => String(n).padStart(2, '0');
    const days = Math.floor(minutes / 1440);
    return minutes ? `${days ? `${days}d ` : ''}${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)} to 7-day mark`
      : 'Awaiting next map';
  };

  function mapLink(x, y) {
    const link = element('a', `(${x}|${y})`);
    link.href = `https://ts12.x1.europe.travian.com/karte.php?zoom=2&x=${x}&y=${y}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  function oasisCell(site, tag = 'td') {
    const { nearby, free, bonuses, partial } = site;
    if (!nearby.length) return element(tag, partial ? 'None seen (edge)' : 'No oases', 'oases muted');
    const cell = element(tag, undefined, 'oases');
    const button = element('button', bonusText(bonuses), free.length ? 'oasis-button' : 'oasis-button owned');
    button.dataset.oases = site.spot;
    button.title = 'View all nearby oases';
    const availability = free.length ? `${free.length} of ${nearby.length} free` : `${nearby.length} owned, none free`;
    button.append(element('small', availability + (partial ? ' (edge)' : '')));
    cell.append(button);
    return cell;
  }

  function showOases(site) {
    $('oasisTitle').textContent = `Oases near (${site.spot})`;
    $('oasisSummary').textContent = `Best crop bonus from up to three free oases: +${site.free.length ? site.bonuses[3] : 0}%. ` +
      (site.partial ? 'The 7 x 7 area extends past the capture. Some oases may be missing.' : 'All 7 x 7 fields were scanned.');
    $('captured').textContent = `Captured ${utc(scan.capturedAt)}. Ownership may have changed. The daily map updates villages only.`;
    $('oasisList').replaceChildren(...site.nearby.map(([x, y, free, ...bonuses]) => {
      const li = element('li');
      li.append(mapLink(x, y), element('span', bonusText(bonuses)), element('small', free ? 'Free' : 'Owned', free ? 'available' : ''));
      return li;
    }));
    $('oasisInfo').showModal();
  }

  function statusCell({ site, hold, village, status }, tag = 'td') {
    const result = element(tag, undefined, 'result');
    if (village) {
      const owner = element('bdi', village.player, `owner ${village.faction}`);
      const caption = tag === 'td' ? `Settled - ${factions[village.faction]} - ${village.name}` : village.name;
      result.append(owner, element('small', caption));
      if (status === 'settled' && checked() && village.allied && hold?.state !== 'settled') {
        result.append(element('small', 'Settled without reservation', 'unreserved'));
      }
    } else if (hold) {
      result.append(element('bdi', hold.player));
      if (hold.until === null) {
        result.append(element('small', 'No expiry'));
      } else {
        const counter = element('button', remaining(hold.until), 'countdown');
        counter.dataset.until = hold.until;
        counter.title = `${expiryRule(hold.until)} Click to update the countdown.`;
        result.append(counter);
      }
    } else {
      const button = element('button', 'Reserve', 'reserve');
      button.dataset.reserve = site.spot;
      button.setAttribute('aria-label', `Reserve (${site.spot})`);
      result.append(button);
    }
    return result;
  }

  function renderRow(place, rank) {
    const { site, village, status } = place;
    const row = element('tr', undefined, status);
    row.dataset.spot = site.spot;
    const tile = element('td', undefined, 'tile');
    tile.append(mapLink(site.x, site.y));
    if (site.npc && !village) tile.append(element('span', 'NPC', 'npc'));
    row.append(element('td', rank, 'rank'), element('td', site.distance.toFixed(2), 'distance'), tile,
      element('td', site.layout, 'layout'), oasisCell(site), statusCell(place));
    return row;
  }

  const grid = $('mapGrid'), viewport = $('mapViewport'), cells = new Map();
  const wonder = `${center.x}|${center.y}`, sizes = [16, 24, 34, 42, 54, 68];
  const labels = { free: 'Free', reserved: 'Reserved', settled: 'Settled', taken: 'Taken',
    wonder: 'World Wonder', terrain: 'Not settleable', oasis: 'Oasis' };
  let inspected = wonder, zoom = 3;

  function sizeGrid() {
    grid.style.setProperty('--cell', `${sizes[zoom]}px`);
    grid.classList.toggle('names', sizes[zoom] >= 34);
    $('zoomOut').disabled = zoom === 0;
    $('zoomIn').disabled = zoom === sizes.length - 1;
  }

  function buildGrid() {
    const oases = new Map(scan.oases.map(([x, y, free, ...bonuses]) => [`${x}|${y}`, { free, bonuses }]));
    const left = Math.max(bounds.left, center.x - radius), right = Math.min(bounds.right, center.x + radius);
    const bottom = Math.max(bounds.bottom, center.y - radius), top = Math.min(bounds.top, center.y + radius);
    grid.style.setProperty('--columns', right - left + 1);
    sizeGrid();
    grid.append(element('span', '', 'axis x y'));
    for (let x = left; x <= right; x++) grid.append(element('span', x, 'axis x'));
    for (let y = top; y >= bottom; y--) {
      grid.append(element('span', y, 'axis y'));
      for (let x = left; x <= right; x++) {
        if (Math.hypot(x - center.x, y - center.y) > radius) {
          grid.append(element('span'));
          continue;
        }
        const key = `${x}|${y}`, button = element('button', key === wonder ? 'WW' : '');
        button.dataset.coord = key;
        button.tabIndex = -1;
        cells.set(key, { x, y, button, oasis: oases.get(key) });
        grid.append(button);
      }
    }
  }

  function inspect(key) {
    const cell = cells.get(key);
    if (!cell) return;
    const previous = cells.get(inspected).button;
    previous.tabIndex = -1;
    previous.setAttribute('aria-pressed', 'false');
    inspected = key;
    const { x, y, button, status, oasis } = cell, place = places.get(key);
    button.tabIndex = 0;
    button.setAttribute('aria-pressed', 'true');
    const info = $('mapInfo'), title = element('h2');
    title.append(mapLink(x, y));
    if (key !== wonder) title.append(element('small', `${Math.hypot(x - center.x, y - center.y).toFixed(2)} fields`));
    const label = element('span', labels[status], 'kind');
    info.className = status;
    info.replaceChildren(title, label);
    if (place) {
      if (place.village) label.textContent += ` - ${factions[place.village.faction]}`;
      if (place.site.npc && !place.village) label.append(element('span', 'NPC', 'npc'));
      info.append(element('span', `Layout ${place.site.layout}`, 'layout'), oasisCell(place.site, 'div'), statusCell(place, 'div'));
    } else if (oasis) {
      label.textContent = oasis.free ? 'Free oasis' : 'Owned oasis';
      info.append(element('p', bonusText(oasis.bonuses)), element('p', `Captured ${utc(scan.capturedAt)}`, 'muted'));
    } else if (key === wonder) {
      info.append(element('p', 'Drag to move the map. Select a tile to see its details.', 'muted'));
    }
  }

  function centerOn(key) {
    const tile = cells.get(key).button.getBoundingClientRect(), frame = viewport.getBoundingClientRect();
    const axis = grid.firstElementChild;
    viewport.scrollLeft += tile.left - frame.left + (tile.width - viewport.clientWidth - axis.offsetWidth) / 2;
    viewport.scrollTop += tile.top - frame.top + (tile.height - viewport.clientHeight - axis.offsetHeight) / 2;
  }

  function renderMap() {
    const first = !cells.size;
    if (first) buildGrid();
    for (const [key, cell] of cells) {
      const place = places.get(key), { button, oasis } = cell;
      const status = place?.status ?? (key === wonder ? 'wonder' : oasis ? 'oasis' : 'terrain');
      cell.status = status;
      const dim = place && status !== 'taken' && !filters.has(status);
      const village = place?.village;
      button.className = `marker ${status}${oasis?.free ? ' wild' : ''}${dim ? ' dim' : ''}`;
      if (village) {
        button.classList.add(village.faction);
        button.replaceChildren(element('bdi', village.player, 'tile-owner'));
      } else if (place) button.replaceChildren();
      const detail = oasis ? `${oasis.free ? 'Free' : 'Owned'} - ${bonusText(oasis.bonuses)}` :
        village ? `${village.player} (${factions[village.faction]})` : place?.hold?.player || place?.site.layout;
      button.title = `(${key}) ${labels[status]}${detail ? ` - ${detail}` : ''}`;
      button.setAttribute('aria-label', button.title);
    }
    inspect(inspected);
    if (first) centerOn(wonder);
  }

  function changeZoom(step) {
    const frame = viewport.getBoundingClientRect();
    const middle = document.elementFromPoint(frame.left + frame.width / 2, frame.top + frame.height / 2);
    zoom = Math.max(0, Math.min(sizes.length - 1, zoom + step));
    sizeGrid();
    centerOn(middle?.dataset.coord || inspected);
  }

  $('zoomOut').addEventListener('click', () => changeZoom(-1));
  $('zoomIn').addEventListener('click', () => changeZoom(1));
  $('centerMap').addEventListener('click', () => { inspect(wonder); centerOn(wonder); });

  // Touch uses native two-axis scrolling. Capture mouse drags so releasing doesn't select another tile.
  let drag, moved = false;
  grid.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    moved = false;
    if (event.pointerType !== 'mouse' || event.target.classList.contains('axis')) return;
    event.target.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
  });
  grid.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!moved && Math.hypot(dx, dy) < 5) return;
    moved = true;
    grid.classList.add('dragging');
    viewport.scrollTo(drag.left - dx, drag.top - dy);
  });
  grid.addEventListener('lostpointercapture', event => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    grid.classList.remove('dragging');
  });
  grid.addEventListener('click', event => {
    if (!moved || !event.detail) inspect(event.target.dataset.coord);
  });
  grid.addEventListener('keydown', event => {
    const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    if (event.key !== 'Home' && !Object.hasOwn(moves, event.key)) return;
    event.preventDefault();
    const { x, y } = cells.get(inspected), [dx, dy] = moves[event.key] ?? [0, 0];
    inspect(event.key === 'Home' ? wonder : `${x + dx}|${y + dy}`);
    const button = cells.get(inspected).button;
    button.focus({ preventScroll: true });
    if (event.key === 'Home') centerOn(wonder);
    else button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  function roster() {
    return Object.entries(board.players)
      .filter(([, player]) => alliances.includes(player.alliance))
      .map(([uid, player]) => ({ uid: Number(uid), ...player }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  function renderPlayers() {
    const reserved = new Set(), settled = new Set();
    for (const { site, village, hold } of places.values()) {
      const completed = village?.since && (village.allied || hold?.state === 'settled');
      if (village && (site.distance < radius || completed)) settled.add(village.uid);
      if (hold?.state === 'reserved') reserved.add(hold.uid);
    }
    const ready = checked() && !reserved.has(undefined);
    const groups = { missing: [], pending: [] };
    for (const player of roster()) {
      if (settled.has(player.uid)) continue;
      groups[reserved.has(player.uid) ? 'pending' : 'missing'].push(player);
    }
    for (const button of $('playerFilters').children) {
      button.setAttribute('aria-pressed', String(button.value === playerFilter));
      $(`${button.value}Count`).textContent = ready ? groups[button.value].length : '\u2013';
    }
    $('playerLists').replaceChildren();
    if (!ready) {
      $('playerHeading').textContent = 'Refresh to check player reservations.';
      return;
    }
    $('playerHeading').textContent = playerFilter === 'missing' ? 'No reservation or settlement' : 'Reserved, not yet settled';
    for (const alliance of alliances) {
      const members = groups[playerFilter].filter(player => player.alliance === alliance);
      const section = element('section'), title = element('h3', alliance), names = element('ul');
      title.append(element('small', members.length));
      for (const player of members) {
        const item = element('li');
        item.append(element('bdi', player.name));
        names.append(item);
      }
      section.append(title, names);
      $('playerLists').append(section);
    }
  }

  function showActiveHolds() {
    const uid = Number($('player').value);
    const holds = board.reservations.filter(hold => hold.uid === uid && hold.state === 'reserved');
    const spots = holds.map(hold => `(${hold.spot})`).join(', ');
    notice(holds.length ? `${holds.length} active reservation${holds.length === 1 ? '' : 's'}: ${spots}` : '', false, 'activeHolds');
  }

  function render() {
    const view = ['#list', '#players'].includes(location.hash) ? location.hash : '#map';
    for (const link of $('views').children) {
      link.setAttribute('aria-current', link.hash === view ? 'page' : 'false');
    }
    const counts = { free: 0, reserved: 0, settled: 0 };
    const holds = new Map(), missed = [], visible = [];
    let confirmed = 0;
    for (const hold of board.reservations) {
      if (hold.state === 'reserved' || hold.state === 'settled') {
        holds.set(hold.spot, hold);
      } else {
        const reason = { expired: 'Expired without settling', taken: 'Settled by another player', lost: 'Village lost' };
        missed.push(element('li', `${hold.player} (${hold.spot}) - ${reason[hold.state]} - ${utc(hold.mapAt)}`));
      }
    }
    for (const site of sites.values()) {
      const hold = holds.get(site.spot), village = board.villages[site.spot];
      const status = village ? (village.since ? 'settled' : 'taken') : hold ? 'reserved' : 'free';
      const place = { site, village, hold, status };
      places.set(site.spot, place);
      if (status === 'taken') continue;
      counts[status]++;
      if (village && hold?.state === 'settled') confirmed++;
      if (view === '#list' && filters.has(status)) visible.push(renderRow(place, visible.length + 1));
    }
    $('missed').hidden = !missed.length;
    $('missedSummary').textContent = `Unfulfilled reservations (${missed.length})`;
    $('missedList').replaceChildren(...missed.reverse());
    $('confirmed').textContent = checked() ? confirmed : '\u2013';
    $('mapAt').dateTime = new Date(board.at).toISOString();
    $('mapAt').textContent = utc(board.at);
    showFreshness();
    for (const button of $('filters').children) {
      button.setAttribute('aria-pressed', String(filters.has(button.value)));
      $(`${button.value}Count`).textContent = checked() || button.value === 'settled' ? counts[button.value] : '\u2013';
    }
    $('filters').hidden = view === '#players';
    $('playerFilters').hidden = $('playerPanel').hidden = view !== '#players';
    if (view === '#players') renderPlayers();
    if ($('booking').open) showActiveHolds();
    $('spots').hidden = !visible.length;
    $('empty').hidden = view !== '#list' || !!visible.length;
    $('empty').textContent = filters.size ? 'No spots match these filters.' : 'Turn on a status to show spots.';
    $('results').replaceChildren(...visible);
    $('mapPanel').hidden = view !== '#map';
    if (view === '#map') renderMap();
    else $('mapInfo').replaceChildren();
  }

  function showFreshness() {
    const stamp = checked() ? `Reservations: ${utc(board.now)}` : 'Map only. Refresh for reservations.';
    $('checked').textContent = disconnected ? `${stamp} - Live updates paused. Refresh to reconnect.` : stamp;
  }

  // Collapse notifications received during a read or booking into at most one follow-up read.
  function refreshIfNewer(revision = 0) {
    pendingRevision = Math.max(pendingRevision, revision);
    if (busy) return;
    const needed = pendingRevision > (board.revision ?? 0);
    pendingRevision = 0;
    if (needed) sync();
  }

  function listen() {
    if (updates) return;
    try {
      const socket = new WebSocket(`${api.replace('https:', 'wss:')}/updates`);
      updates = socket;
      socket.addEventListener('open', () => {
        if (updates !== socket) return;
        disconnected = false;
        showFreshness();
      });
      socket.addEventListener('message', event => {
        const revision = Number(event.data);
        if (updates === socket && Number.isSafeInteger(revision)) refreshIfNewer(revision);
      });
      socket.addEventListener('close', () => {
        if (updates !== socket) return;
        updates = null;
        disconnected = true;
        showFreshness();
      });
    } catch {
      disconnected = true;
      showFreshness();
    }
  }

  function refresh() {
    if (!busy) sync();
    listen();
  }

  async function sync(input) {
    busy = true;
    $('refresh').disabled = $('confirm').disabled = true;
    $('refresh').textContent = 'Checking...';
    if (input || $('message').classList.contains('error')) notice('');
    if (input) notice('', false, 'bookingError');
    const errorTarget = input ? 'bookingError' : 'message';
    try {
      const response = await fetch(`${api}/${input ? 'reserve' : 'board'}`, {
        cache: 'no-store', credentials: 'omit', redirect: 'error',
        ...(input && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
      });
      const data = await response.json();
      if (data.at >= board.at && data.now && data.villages && data.players && Array.isArray(data.reservations)) {
        board = data;
        checkedAt = Date.now();
        if (response.ok && input) filters.add('reserved');
        render();
      } else if (response.ok) throw new Error('Outdated board');
      if (!response.ok) {
        notice(data.error || 'Refresh before trying again.', true, errorTarget);
        return false;
      }
      return true;
    } catch {
      notice(input ? 'No confirmation received. Refresh the board before trying again.' :
        'Reservations could not be checked. Refresh to verify availability.', true, errorTarget);
      return false;
    } finally {
      busy = false;
      $('refresh').disabled = false;
      $('refresh').textContent = 'Refresh';
      const taken = $('booking').open && unavailable(selected.spot);
      $('confirm').disabled = !!taken;
      if (taken && !input) notice('This spot is no longer free. Choose another.', true, 'bookingError');
      refreshIfNewer();
    }
  }

  document.addEventListener('click', () => {
    for (const counter of document.querySelectorAll('.countdown')) {
      counter.textContent = remaining(Number(counter.dataset.until));
    }
  }, { capture: true });
  window.addEventListener('hashchange', render);
  $('refresh').addEventListener('click', refresh);
  window.addEventListener('pagehide', () => {
    const socket = updates;
    updates = null;
    socket?.close();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) refresh(); });
  window.addEventListener('online', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) listen(); });
  $('filters').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || busy) return;
    if (filters.has(button.value)) filters.delete(button.value);
    else filters.add(button.value);
    notice('');
    render();
  });
  $('playerFilters').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || busy) return;
    playerFilter = button.value;
    renderPlayers();
  });
  async function onSpotAction(event) {
    const button = event.target.closest('button');
    if (!button || busy) return;
    if (button.dataset.oases) return showOases(sites.get(button.dataset.oases));
    if (!button.dataset.reserve) return;
    const site = sites.get(button.dataset.reserve);
    if (!checkedAt && !await sync()) return;
    if (unavailable(site.spot)) {
      notice(`(${site.spot}) is no longer free. Choose another spot.`, true);
      return;
    }
    selected = site;
    $('bookingTitle').textContent = `Reserve (${site.spot})`;
    const players = roster();
    if (!players.length) return notice('The alliance roster is unavailable. Refresh the board.', true);
    $('player').replaceChildren(new Option('Choose your name', ''),
      ...players.map(player => new Option(`${player.name} (${player.alliance})`, player.uid)));
    showActiveHolds();
    $('confirm').disabled = false;
    notice('', false, 'bookingError');
    $('booking').showModal();
    $('player').focus();
  }
  $('results').addEventListener('click', onSpotAction);
  $('mapInfo').addEventListener('click', onSpotAction);
  $('player').addEventListener('change', showActiveHolds);
  $('confirm').addEventListener('click', async () => {
    if (busy || !selected) return;
    if (!$('player').reportValidity()) return;
    const { x, y, spot } = selected;
    if (await sync({ x, y, uid: Number($('player').value), at: board.at })) {
      $('booking').close();
      const hold = board.reservations.find(r => r.spot === spot && r.state === 'reserved');
      notice(`Reserved (${spot}) for ${hold.player}. ${expiryRule(hold.until)}`);
    }
  });
  for (const button of document.querySelectorAll('[data-close]')) {
    button.addEventListener('click', () => { if (!busy) button.closest('dialog').close(); });
  }
  $('booking').addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  render();
  refresh();
})();

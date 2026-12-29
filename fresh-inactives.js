'use strict';
(() => {
  const core = globalThis.TravianDefence;
  const hiddenGroups = ['KAAS', 'RUS + HORDE'];
  const hiddenTags = ['L!', 'L#', 'L^', 'BOB', 'They'];
  const tagKey = tag => tag.trim().normalize('NFC').toLowerCase();
  const villageUrl = tileId => `${core.SERVER}/karte.php?d=${tileId}`;
  const profileUrl = uid => `${core.SERVER}/profile/${uid}`;

  function defaultExclusions(report) {
    const groups = report.confederations.filter(group => hiddenGroups.includes(group.name));
    return new Set([...hiddenTags, ...groups.flatMap(group => group.tags)].map(tagKey));
  }

  function nearby(report, origin, { population, days, flat, sort, excluded = defaultExclusions(report) }) {
    const rows = [];
    for (const village of report.villages) {
      const owner = report.players[village.uid];
      if (!owner || village.uid === origin.uid || village.population <= population) continue;
      if (excluded.has(tagKey(village.alliance))) continue;
      if (!days.includes(owner.days)) continue;
      if (flat && owner.changes.slice(0, owner.days).some(change => change !== 0)) continue;
      rows.push({ village, owner, distance: core.distance(origin, village) });
    }
    return rows.sort((a, b) => {
      const order = sort === 'player' ? b.owner.population - a.owner.population
        : sort === 'village' ? b.village.population - a.village.population : 0;
      return order || a.distance - b.distance || a.village.tileId - b.village.tileId;
    });
  }

  if (typeof document === 'undefined') {
    module.exports = { nearby, profileUrl };
    return;
  }

  const report = globalThis.TS12History;
  const $ = id => document.getElementById(id);
  const input = $('origin'), options = $('options');
  const fmt = new Intl.NumberFormat('en-US').format;
  const mapTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
  const snapshot = i => `${mapTime.format(Date.parse(report.timestamps[i]))} UTC`;
  const list = new Intl.ListFormat('en-GB');
  const comparison = (newer, ...older) => `Comparing ${snapshot(newer)} with ${list.format(older.map(snapshot))}`;
  const element = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const count = (n, label) => `${fmt(n)} ${label}${n === 1 ? '' : 's'}`;
  let origin, index, suggestions = [], active = -1, lastPicked = -1, drag = null;
  const excluded = new Set();

  function setupAlliances() {
    const defaults = defaultExclusions(report);
    const names = new Map(), checks = [];
    const remember = tag => names.set(tagKey(tag), tag);
    for (const v of report.villages) remember(v.alliance);
    for (const group of report.confederations) group.tags.forEach(remember);
    const pinned = [...hiddenTags, 'L*', ''];
    pinned.forEach(remember);

    function sync() {
      for (const { box, keys } of checks) {
        const visible = keys.filter(key => !excluded.has(key)).length;
        box.checked = visible === keys.length;
        box.indeterminate = visible > 0 && !box.checked;
      }
      const usingDefaults = excluded.size === defaults.size && [...defaults].every(key => excluded.has(key));
      $('allianceSummary').textContent = usingDefaults ? `Hidden: ${[...hiddenGroups, ...hiddenTags].join(', ')}`
        : excluded.size ? `${names.size - excluded.size} shown, ${excluded.size} hidden` : 'All shown';
    }
    function toggle(parent, name, tags) {
      const label = element('label', undefined, 'check');
      const box = element('input'), keys = tags.map(tagKey);
      box.type = 'checkbox';
      box.value = name;
      label.append(box, name || 'No alliance');
      if (tags.length > 1) label.title = tags.join(', ');
      checks.push({ box, keys });
      box.addEventListener('change', () => {
        for (const key of keys) {
          if (box.checked) excluded.delete(key);
          else excluded.add(key);
        }
        sync();
        render();
      });
      parent.append(label);
    }
    for (const group of report.confederations) toggle($('allianceQuick'), group.name, group.tags);
    const other = [...names.values()].filter(tag => !pinned.includes(tag)).sort((a, b) => a.localeCompare(b));
    for (const tag of [...pinned, ...other]) toggle($('allianceTags'), tag, [tag]);
    $('allianceSearch').addEventListener('input', () => {
      const query = tagKey($('allianceSearch').value);
      for (const label of $('allianceTags').children) label.hidden = !tagKey(label.textContent).includes(query);
      $('noTags').hidden = !!$('allianceTags').querySelector('label:not([hidden])');
    });
    function replace(keys) {
      excluded.clear();
      for (const key of keys) excluded.add(key);
      sync();
      render();
    }
    $('showAll').addEventListener('click', () => replace([]));
    $('hideAll').addEventListener('click', () => replace(names.keys()));
    $('defaultAlliances').addEventListener('click', () => replace(defaults));
    for (const tag of defaults) excluded.add(tag);
    sync();
  }

  function selection() {
    const boxes = [...$('results').querySelectorAll('.rank input:checked')];
    return { boxes, players: [...new Set(boxes.map(box => box.dataset.uid))] };
  }

  function updateSelection(status = '', retry = '') {
    const total = $('results').rows.length;
    const { boxes, players } = selection();
    const selected = boxes.length;
    $('selectAll').checked = selected > 0 && selected === total;
    $('selectAll').indeterminate = selected > 0 && selected < total;
    $('selectAll').disabled = !total;
    $('bulk').hidden = !selected && !status;
    $('bulkStatus').textContent = status || `${count(selected, 'village')} selected \u00b7 ${count(players.length, 'unique player')}`;
    $('bulkStatus').classList.toggle('problem', !!retry);
    $('clearSelected').textContent = selected ? 'Clear selection' : 'Dismiss';
    for (const id of ['openSelected', 'openPlayers']) {
      $(id).disabled = $(id).hidden = !selected;
    }
    $('openSelected').textContent = `${retry === 'villages' ? 'Open remaining villages' : 'Open villages'} (${fmt(selected)})`;
    $('openPlayers').textContent = `${retry === 'players' ? 'Open remaining players' : 'Open unique players'} (${fmt(players.length)})`;
  }

  function selectAll(checked) {
    for (const box of $('results').querySelectorAll('.rank input')) box.checked = checked;
    lastPicked = -1;
    updateSelection();
  }

  function dragTo(end) {
    if (drag.end === end) return;
    const { boxes, before, start } = drag;
    drag.end = end;
    const low = Math.min(start, end), high = Math.max(start, end);
    // Restore the original checks outside the range when the pointer reverses.
    boxes.forEach((box, i) => {
      box.checked = i >= low && i <= high ? !before[start] : before[i];
    });
    updateSelection();
  }

  function finishDrag(cancelled) {
    if (!drag) return;
    const { pointerId, boxes, before, end } = drag;
    drag = null;
    const results = $('results');
    results.classList.remove('dragging');
    if (results.hasPointerCapture(pointerId)) results.releasePointerCapture(pointerId);
    if (cancelled) {
      boxes.forEach((box, i) => { box.checked = before[i]; });
      updateSelection();
    } else lastPicked = end;
  }

  function openSelected(mode) {
    const { boxes, players } = selection();
    if (!boxes.length) return;
    if (typeof openRemainingTabs !== 'function') {
      updateSelection('The tab helper did not load. Reload the page or open individual links.', mode);
      return;
    }
    const profiles = mode === 'players';
    const idOf = box => profiles ? box.dataset.uid : box.value;
    const ids = profiles ? players : boxes.map(idOf);
    const type = profiles ? 'player profile' : 'village';
    if (ids.length > 1 && !window.confirm(`Open ${fmt(ids.length)} TS12 ${type} tabs in the order shown?`)) return;
    const urls = ids.map(profiles ? profileUrl : villageUrl);
    const result = openRemainingTabs(urls, 0, (url, target) => window.open(url, target));
    const completed = new Set(ids.slice(0, result.nextIndex));
    for (const box of boxes) if (completed.has(idOf(box))) box.checked = false;
    lastPicked = -1;
    const opened = `Opened ${result.nextIndex} of ${count(ids.length, `${type} tab`)}.`;
    const issue = result.blocked ? `Pop-up blocked. Allow pop-ups for this site, then open the remaining ${mode}.` : result.error;
    updateSelection(issue ? `${opened} ${issue}` : opened, issue ? mode : '');
  }

  function message(title, hint, invalid = false) {
    $('message').hidden = false;
    $('message').classList.toggle('error', invalid);
    $('messageTitle').textContent = title;
    $('hint').textContent = hint;
  }

  function hideTip() {
    $('growthTip').hidden = true;
  }

  function showTip(button, text) {
    const tip = $('growthTip');
    tip.textContent = text;
    tip.hidden = false;
    const rect = button.getBoundingClientRect();
    tip.style.left = `${Math.max(12, Math.min(rect.right - tip.offsetWidth, innerWidth - tip.offsetWidth - 12))}px`;
    tip.style.top = `${rect.bottom + tip.offsetHeight + 12 < innerHeight ? rect.bottom + 6 : rect.top - tip.offsetHeight - 6}px`;
  }

  function disclosure(button, history, id, text, style) {
    const detail = element('p', text, style);
    detail.id = id;
    detail.hidden = true;
    history.append(detail);
    button.type = 'button';
    button.setAttribute('aria-controls', detail.id);
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', () => {
      hideTip();
      detail.hidden = !detail.hidden;
      button.setAttribute('aria-expanded', String(!detail.hidden));
    });
  }

  function growthButton(history, day, owner, villageId, gained) {
    const button = element('button', `+${gained}`, 'gain');
    const lines = owner.grownVillages[day].map(v =>
      `+${fmt(v.gain)}  ${v.name} ${core.coordText(v)}${v.newlyOwned ? ' (new to player)' : ''}`);
    const text = [`${day}: +${fmt(gained)} population`, ...lines].join('\n');
    button.title = '';
    button.setAttribute('aria-label', text);
    button.addEventListener('mouseenter', () => showTip(button, text));
    button.addEventListener('focus', () => showTip(button, text));
    button.addEventListener('mouseleave', hideTip);
    button.addEventListener('blur', hideTip);
    button.addEventListener('keydown', event => { if (event.key === 'Escape') hideTip(); });
    disclosure(button, history, `growth-${villageId}-${day}`, text, 'growth-detail');
    return button;
  }

  function lossDay(chip, lost, day, history, villageId) {
    const wrapper = element('div', undefined, 'loss-day');
    const badge = element('button', `Lost ${lost.length}`, 'lost-villages');
    const label = `${day}: ${count(lost.length, 'village')} lost`;
    const names = lost.map(v => `${v.name} ${core.coordText(v)}, ${fmt(v.population)} pop.`).join('; ');
    badge.title = `${label}. Previous map: ${names}`;
    badge.setAttribute('aria-label', label);
    disclosure(badge, history, `loss-${villageId}-${day}`, badge.title, 'loss-detail');
    wrapper.append(chip, badge);
    return wrapper;
  }

  function gameLink(text, url) {
    const link = element('a', text);
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  function resultRow({ village, owner, distance }, position) {
    const row = document.createElement('tr');
    const cell = (name, label, value) => {
      const td = element('td', value, name);
      td.dataset.label = label;
      row.append(td);
      return td;
    };
    const pick = element('input'), label = element('label', undefined, 'check');
    pick.type = 'checkbox';
    pick.value = village.tileId;
    pick.dataset.uid = village.uid;
    pick.setAttribute('aria-label', `Select #${position + 1}: ${village.name} ${core.coordText(village)}`);
    label.append(pick, String(position + 1));
    cell('rank', '#').append(label);
    cell('distance', 'Distance', distance.toFixed(2));
    const link = gameLink(village.name, villageUrl(village.tileId));
    link.append(element('small', core.coordText(village)));
    cell('village', 'Village').append(link);
    cell('village-pop', 'Village pop.', fmt(village.population));
    cell('player', 'Player').append(gameLink(village.player, profileUrl(village.uid)),
      element('small', `${fmt(owner.population)} pop. \u00b7 ${count(owner.count, 'village')}`));
    const alliance = cell('alliance', 'Alliance', village.alliance || '\u2014');
    if (owner.group) {
      row.className = 'flagged';
      alliance.prepend(element('span', '! TOP TIER', 'badge'));
      alliance.append(element('small', owner.group));
    }
    cell('quiet', 'Quiet', count(owner.days, 'day'));
    const history = cell('history', 'Player gains and losses / newest first');
    const dates = $('dates').cloneNode(true);
    dates.removeAttribute('id');
    const grid = element('div', undefined, 'days');
    history.append(dates, grid);
    owner.changes.forEach((change, i) => {
      const day = report.dates[i], lost = owner.lostVillages[day];
      const gained = owner.gains[i];
      const text = change === null ? '\u2014' : change > 0 ? `+${change}` : String(change);
      let chip;
      if (gained > 0) {
        const button = growthButton(history, day, owner, village.did, gained);
        const drop = gained - change;
        if (drop) {
          chip = element('span', undefined, 'change mixed');
          chip.append(button, element('span', `-${drop}`, 'drop'));
          chip.title = `${day}: +${gained} gained, ${drop} lost (net ${text})`;
        } else {
          chip = button;
          chip.classList.add('change');
        }
      } else {
        chip = element('span', text, `change ${change === null ? 'missing' : change < 0 ? 'drop' : 'flat'}`);
        chip.title = `${day}: ${change === null ? 'No comparison' : text}`;
      }
      grid.append(lost ? lossDay(chip, lost, day, history, village.did) : chip);
    });
    return row;
  }

  function render() {
    finishDrag(true);
    hideTip();
    $('results').replaceChildren();
    lastPicked = -1;
    updateSelection();
    $('message').hidden = $('list').hidden = $('overview').hidden = true;
    const population = $('population').valueAsNumber;
    const selected = [...$('days').querySelectorAll('button[aria-pressed=true]')].map(button => Number(button.value));
    // A streak also needs the map before its last gain.
    const days = selected.filter(day => day + 2 <= report.dates.length);
    $('comparison').hidden = !days.length;
    if (!selected.length) {
      message('No days selected', 'Select one or more numbers under Days inactive.');
      return;
    }
    if (!days.length) {
      message('Not enough consecutive maps', `This filter needs ${selected[0] + 2} daily maps, including the day before growth stopped. Only ${report.dates.length} are available.`, true);
      return;
    }
    const range = comparison(0, ...days);
    $('comparison').textContent = days.at(-1) === 1 ? range : `${range}. Each day is checked separately.`;
    if (days.length < selected.length) {
      $('comparison').textContent += ` Only streaks up to ${count(report.dates.length - 2, 'day')} can be verified.`;
    }
    if (!$('population').validity.valid || !Number.isSafeInteger(population)) {
      message('Check village population', 'Enter a whole number of zero or more.', true);
      return;
    }
    if (!origin) {
      message('Choose your village to see nearby matches', 'Search by village or player, then select the correct coordinates.');
      return;
    }
    const rows = nearby(report, origin, { population, days, flat: $('flat').checked, sort: $('sort').value, excluded });
    const flags = rows.filter(row => row.owner.group).length;
    $('overview').hidden = false;
    $('matches').textContent = count(rows.length, 'village');
    $('owners').textContent = count(new Set(rows.map(row => row.village.uid)).size, 'player');
    $('flags').textContent = flags ? count(flags, 'top-tier village') : '';
    if (!rows.length) {
      message('No matching villages', 'Check the alliance filters, lower the population cutoff or select another number of quiet days.');
      return;
    }
    $('results').replaceChildren(...rows.map(resultRow));
    updateSelection();
    $('list').hidden = false;
  }

  function closeOptions() {
    active = -1;
    options.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function choose(village) {
    origin = village;
    input.value = `${village.name} ${core.coordText(village)} / ${village.player}`;
    input.blur();
    render();
  }

  function suggest() {
    closeOptions();
    const query = input.value.trim();
    if (!query || origin) return;
    suggestions = core.searchTargets(index, query).matches;
    options.replaceChildren(...suggestions.map((v, i) => {
      const option = element('li', `${v.name} ${core.coordText(v)}`);
      option.id = `village-${i}`;
      option.setAttribute('role', 'option');
      option.append(element('small', v.player + (v.alliance ? ` [${v.alliance}]` : '')));
      option.addEventListener('click', () => choose(v));
      return option;
    }));
    if (!suggestions.length) options.append(element('li', 'No match on this map. Try another name.', 'muted'));
    options.hidden = false;
    options.scrollTop = 0;
    input.setAttribute('aria-expanded', 'true');
  }

  input.addEventListener('input', () => {
    if (origin) { origin = null; render(); }
    suggest();
  });
  input.addEventListener('focus', () => origin ? input.select() : suggest());
  input.addEventListener('blur', closeOptions);
  options.addEventListener('mousedown', event => event.preventDefault());
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !options.hidden) {
      event.preventDefault();
      closeOptions();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (options.hidden) suggest();
      if (options.hidden || !suggestions.length) return;
      event.preventDefault();
      if (active >= 0) options.children[active].setAttribute('aria-selected', 'false');
      active = event.key === 'ArrowDown' ? (active + 1) % suggestions.length : active <= 0 ? suggestions.length - 1 : active - 1;
      const item = options.children[active];
      item.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', item.id);
      item.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && !options.hidden) {
      event.preventDefault();
      if (active >= 0) choose(suggestions[active]);
      else if (suggestions.length === 1) choose(suggestions[0]);
    }
  });

  $('population').addEventListener('input', render);
  for (const id of ['sort', 'flat']) $(id).addEventListener('change', render);
  for (const button of $('days').querySelectorAll('button')) {
    button.addEventListener('click', () => {
      button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
      render();
    });
  }
  window.addEventListener('scroll', hideTip, { passive: true });
  window.addEventListener('resize', hideTip);
  $('results').addEventListener('pointerdown', event => {
    const rank = event.target.closest('.rank');
    if (!rank || drag || event.button !== 0 || !event.isPrimary || event.shiftKey) return;
    event.preventDefault();
    const results = event.currentTarget;
    const boxes = [...results.querySelectorAll('.rank input')];
    const start = rank.parentElement.sectionRowIndex;
    results.setPointerCapture(event.pointerId);
    results.classList.add('dragging');
    drag = { pointerId: event.pointerId, start, boxes, before: boxes.map(box => box.checked) };
    boxes[start].focus({ preventScroll: true });
    dragTo(start);
  });
  $('results').addEventListener('pointermove', event => {
    if (drag?.pointerId !== event.pointerId) return;
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest('#results tr');
    if (row) dragTo(row.sectionRowIndex);
  });
  $('results').addEventListener('pointerup', event => {
    if (drag?.pointerId === event.pointerId) finishDrag(false);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    $('results').addEventListener(type, event => {
      if (drag?.pointerId === event.pointerId && event.target === event.currentTarget) finishDrag(true);
    });
  }
  window.addEventListener('blur', () => finishDrag(true));
  window.addEventListener('keydown', event => { if (event.key === 'Escape') finishDrag(true); });
  $('results').addEventListener('click', event => {
    // A tap can still activate the checkbox after pointerdown already toggled it.
    if (event.detail > 0 && !event.shiftKey && event.target.closest('.rank')) {
      event.preventDefault();
      return;
    }
    const box = event.target.closest('.rank input');
    if (!box) return;
    const i = box.closest('tr').sectionRowIndex;
    if (event.shiftKey && lastPicked >= 0) {
      const boxes = $('results').querySelectorAll('.rank input');
      for (let j = Math.min(lastPicked, i); j <= Math.max(lastPicked, i); j++) boxes[j].checked = box.checked;
    }
    lastPicked = i;
    updateSelection();
  });
  $('selectAll').addEventListener('change', () => selectAll($('selectAll').checked));
  $('clearSelected').addEventListener('click', () => selectAll(false));
  $('openSelected').addEventListener('click', () => openSelected('villages'));
  $('openPlayers').addEventListener('click', () => openSelected('players'));
  if (!core || !report?.dates?.length || !report.villages?.length || !report.players
      || !Array.isArray(report.confederations)
      || report.timestamps?.length !== report.dates.length || report.timestamps.some(t => !Number.isFinite(Date.parse(t)))
      || Object.values(report.players).some(owner => !Array.isArray(owner.gains) || !owner.lostVillages || !owner.grownVillages)) {
    $('error').textContent = 'Daily map history is unavailable. Reload the hosted page or check the latest TS12 map build.';
    $('error').hidden = false;
    return;
  }
  setupAlliances();
  index = core.createTargetIndex(report.villages);
  $('mapDate').dateTime = report.timestamps[0];
  $('mapDate').textContent = `Map updated: ${snapshot(0)}`;
  $('coverage').textContent = `${report.dates.length} daily maps \u00b7 ${count(report.villages.length, 'village')}`;
  for (const [i, day] of report.dates.slice(0, -1).entries()) {
    const label = element('span', `${day.slice(8)}/${day.slice(5, 7)}`);
    label.title = comparison(i, i + 1);
    $('dates').append(label);
  }
  $('controls').hidden = false;
  render();
})();

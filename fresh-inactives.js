'use strict';
(() => {
  const core = globalThis.TravianDefence;
  const hiddenGroups = ['KAAS', 'RUS + HORDE'];
  const hiddenTags = ['L!', 'L#', 'L^'];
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
      if (days === '1-2' ? owner.days > 2 : owner.days !== Number(days)) continue;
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

  let report;
  const $ = id => document.getElementById(id);
  const input = $('origin'), options = $('options');
  const fmt = new Intl.NumberFormat('en-US').format;
  const mapTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
  const snapshot = i => `${mapTime.format(Date.parse(report.timestamps[i]))} UTC`;
  const comparison = (newer, older) => `Comparing ${snapshot(newer)} with ${snapshot(older)}`;
  const element = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const count = (n, label) => `${fmt(n)} ${label}${n === 1 ? '' : 's'}`;
  let origin, index, suggestions = [], active = -1, lastPicked = -1;
  const excluded = new Set();

  function setupAlliances(firstLoad) {
    const defaults = defaultExclusions(report);
    const names = new Map(), checks = [];
    const allHidden = !firstLoad && !$('allianceTags').querySelector('input:checked');
    $('allianceQuick').replaceChildren();
    $('allianceTags').replaceChildren();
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
    $('allianceSearch').oninput = () => {
      const query = tagKey($('allianceSearch').value);
      for (const label of $('allianceTags').children) label.hidden = !tagKey(label.textContent).includes(query);
      $('noTags').hidden = !!$('allianceTags').querySelector('label:not([hidden])');
    };
    $('allianceSearch').oninput();
    function replace(keys) {
      excluded.clear();
      for (const key of keys) excluded.add(key);
      sync();
      render();
    }
    $('showAll').onclick = () => replace([]);
    $('hideAll').onclick = () => replace(names.keys());
    $('defaultAlliances').onclick = () => replace(defaults);
    for (const key of excluded) if (!names.has(key)) excluded.delete(key);
    if (firstLoad || allHidden) {
      for (const key of firstLoad ? defaults : names.keys()) excluded.add(key);
    }
    sync();
  }

  function updateSelection(status = '', problem = false) {
    const total = $('results').rows.length;
    const selected = $('results').querySelectorAll('.rank input:checked').length;
    $('selectAll').checked = selected > 0 && selected === total;
    $('selectAll').indeterminate = selected > 0 && selected < total;
    $('selectAll').disabled = !total;
    $('bulk').hidden = !selected && !status;
    $('bulkStatus').textContent = status || `${count(selected, 'village')} selected. Shift-click to select a range.`;
    $('bulkStatus').classList.toggle('problem', problem);
    $('clearSelected').textContent = selected ? 'Clear selection' : 'Dismiss';
    $('openSelected').disabled = !selected;
    $('openSelected').hidden = !selected;
    $('openSelected').textContent = `${problem ? 'Open remaining' : 'Open selected'} (${fmt(selected)})`;
  }

  function selectAll(checked) {
    for (const box of $('results').querySelectorAll('.rank input')) box.checked = checked;
    lastPicked = -1;
    updateSelection();
  }

  function openSelected() {
    const selected = [...$('results').querySelectorAll('.rank input:checked')];
    if (!selected.length) return;
    if (typeof openRemainingTabs !== 'function') {
      updateSelection('The tab helper did not load. Reload the page or open individual village links.', true);
      return;
    }
    if (selected.length > 1 && !window.confirm(`Open ${fmt(selected.length)} TS12 village tabs in the order shown?`)) return;
    const urls = selected.map(box => villageUrl(box.value));
    const result = openRemainingTabs(urls, 0, (url, target) => window.open(url, target));
    for (const box of selected.slice(0, result.nextIndex)) box.checked = false;
    lastPicked = -1;
    const opened = `Opened ${result.nextIndex} of ${count(selected.length, 'tab')}.`;
    const issue = result.blocked ? 'Pop-up blocked. Allow pop-ups for this site, then open the remaining villages.' : result.error;
    updateSelection(issue ? `${opened} ${issue}` : opened, !!issue);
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
    hideTip();
    $('results').replaceChildren();
    lastPicked = -1;
    updateSelection();
    $('message').hidden = $('list').hidden = $('overview').hidden = true;
    const population = $('population').valueAsNumber, days = $('days').value;
    const span = days === '1-2' ? 2 : Number(days);
    $('comparison').hidden = report.dates.length <= span;
    if (!$('comparison').hidden) {
      const range = days === '1-2' ? `${comparison(0, 1)} and ${snapshot(2)}` : comparison(0, span);
      $('comparison').textContent = span === 1 ? range : `${range}. Each day is checked separately.`;
    }
    if (!$('population').validity.valid || !Number.isSafeInteger(population)) {
      message('Check village population', 'Enter a whole number of zero or more.', true);
      return;
    }
    const needed = span + 2;
    if (report.dates.length < needed) {
      message('Not enough consecutive maps', `This filter needs ${needed} daily maps, including the day before growth stopped. Only ${report.dates.length} are available.`, true);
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

  function setOrigin(village) {
    origin = village;
    input.value = village ? `${village.name} ${core.coordText(village)} / ${village.player}` : '';
  }

  function choose(village) {
    setOrigin(village);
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
  for (const id of ['days', 'sort', 'flat']) $(id).addEventListener('change', render);
  window.addEventListener('scroll', hideTip, { passive: true });
  window.addEventListener('resize', hideTip);
  $('results').addEventListener('click', event => {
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
  $('openSelected').addEventListener('click', openSelected);

  function validReport(data) {
    return Array.isArray(data?.dates) && data.dates.length && Array.isArray(data.villages) && data.villages.length
      && data.villages.every(v => typeof v?.name === 'string' && typeof v.player === 'string' && typeof v.alliance === 'string')
      && Array.isArray(data.confederations) && data.confederations.every(group => Array.isArray(group?.tags))
      && Array.isArray(data.timestamps) && data.players
      && data.timestamps.length === data.dates.length && data.timestamps.every(t => Number.isFinite(Date.parse(t)))
      && Object.values(data.players).every(owner => Array.isArray(owner?.gains) && Array.isArray(owner.changes)
        && owner.gains.length === data.dates.length - 1 && owner.changes.length === owner.gains.length
        && owner.lostVillages && owner.grownVillages
        && owner.gains.every((gain, i) => !(gain > 0) || Array.isArray(owner.grownVillages[data.dates[i]])));
  }

  function displayReport(data) {
    const firstLoad = !report;
    index = core.createTargetIndex(data.villages);
    closeOptions();
    options.replaceChildren();
    suggestions = [];
    if (origin) setOrigin(data.villages.find(v => v.did === origin.did && v.uid === origin.uid));
    report = globalThis.TS12History = data;
    setupAlliances(firstLoad);
    $('mapDate').dateTime = report.timestamps[0];
    $('mapDate').textContent = `Map updated: ${snapshot(0)}`;
    $('coverage').textContent = `${report.dates.length} daily maps \u00b7 ${count(report.villages.length, 'village')}`;
    $('dates').replaceChildren();
    for (const [i, day] of report.dates.slice(0, -1).entries()) {
      const label = element('span', `${day.slice(8)}/${day.slice(5, 7)}`);
      label.title = comparison(i, i + 1);
      $('dates').append(label);
    }
    $('error').hidden = true;
    $('controls').hidden = false;
    render();
  }

  function refreshStatus(text, problem = false) {
    $('refreshStatus').classList.toggle('problem', problem);
    $('refreshStatus').textContent = text;
    $('refreshStatus').hidden = false;
  }

  async function loadLatest() {
    const button = $('loadLatest');
    if (button.disabled) return;
    button.disabled = true;
    refreshStatus('Checking the published map...');
    try {
      const url = new URL('fresh-inactives-data.js', location.href);
      url.searchParams.set('v', Date.now());
      const response = await fetch(url, {
        mode: 'same-origin', credentials: 'omit', cache: 'no-store', redirect: 'error',
        referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(30000)
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (Number(response.headers.get('content-length')) > core.MAP_LIMIT) throw new Error('Report exceeds 40 MB.');
      // Read the published data assignment as JSON, never as executable code.
      const source = (await response.text()).trim();
      const prefix = 'globalThis.TS12History = ';
      if (source.length > core.MAP_LIMIT || !source.startsWith(prefix) || !source.endsWith(';')) {
        throw new Error('Unexpected report format.');
      }
      const next = JSON.parse(source.slice(prefix.length, -1));
      if (!validReport(next)) throw new Error('The published report is incomplete.');
      if (report && Date.parse(next.timestamps[0]) <= Date.parse(report.timestamps[0])) {
        refreshStatus(`No newer map published yet. Still showing ${snapshot(0)}.`);
        return;
      }
      const priorOrigin = origin;
      displayReport(next);
      refreshStatus(`Loaded ${snapshot(0)}.${priorOrigin && !origin ? ' Your previous village is no longer available. Choose another.' : ''}`);
    } catch (error) {
      refreshStatus(`Could not load the published map: ${error.message}`, true);
    } finally {
      button.disabled = false;
    }
  }

  $('refreshMap').addEventListener('click', () => {
    const after = $('loadLatest').hidden ? 'open the hosted site' : 'select Load latest here';
    refreshStatus(`On GitHub, choose Run workflow, keep main selected and confirm Run workflow. After deployment, ${after}.`);
  });
  $('loadLatest').hidden = !core || !['https:', 'http:'].includes(location.protocol);
  $('loadLatest').addEventListener('click', loadLatest);
  if (!core || !validReport(globalThis.TS12History)) {
    $('error').textContent = 'Daily map history is unavailable. Reload the hosted page or check the latest TS12 map build.';
    $('error').hidden = false;
    return;
  }
  displayReport(globalThis.TS12History);
})();

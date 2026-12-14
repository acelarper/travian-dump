'use strict';
(() => {
  const core = globalThis.TravianDefence;

  function nearby(report, origin, { population, days, flat, sort }) {
    const rows = [];
    for (const village of report.villages) {
      const owner = report.players[village.uid];
      if (!owner || village.uid === origin.uid || village.population <= population) continue;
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
    module.exports = { nearby };
    return;
  }

  const report = globalThis.TS12History;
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
  let origin, index, suggestions = [], active = -1;

  function message(title, hint, invalid = false) {
    $('message').hidden = false;
    $('message').classList.toggle('error', invalid);
    $('messageTitle').textContent = title;
    $('hint').textContent = hint;
  }

  function lossDay(chip, lost, day, history, villageId) {
    const wrapper = element('div', undefined, 'loss-day');
    const badge = element('button', `Lost ${lost.length}`, 'lost-villages');
    const label = `${day}: ${count(lost.length, 'village')} lost`;
    const names = lost.map(v => `${v.name} ${core.coordText(v)}, ${fmt(v.population)} pop.`).join('; ');
    const detail = element('p', `${label}. Previous map: ${names}`, 'loss-detail');
    detail.id = `loss-${villageId}-${day}`;
    detail.hidden = true;
    history.append(detail);
    badge.type = 'button';
    badge.title = detail.textContent;
    badge.setAttribute('aria-label', label);
    badge.setAttribute('aria-controls', detail.id);
    badge.setAttribute('aria-expanded', 'false');
    badge.addEventListener('click', () => {
      detail.hidden = !detail.hidden;
      badge.setAttribute('aria-expanded', String(!detail.hidden));
    });
    wrapper.append(chip, badge);
    return wrapper;
  }

  function resultRow({ village, owner, distance }) {
    const row = document.createElement('tr');
    const cell = (name, label, value) => {
      const td = element('td', value, name);
      td.dataset.label = label;
      row.append(td);
      return td;
    };
    cell('distance', 'Distance', distance.toFixed(2));
    const link = element('a', village.name);
    link.href = `${core.SERVER}/karte.php?d=${village.tileId}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.append(element('small', core.coordText(village)));
    cell('village', 'Village').append(link);
    cell('village-pop', 'Village pop.', fmt(village.population));
    cell('player', 'Player', village.player).append(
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
      const chip = element('span', undefined, 'change');
      if (gained > 0 && gained > change) {
        const drop = gained - change;
        chip.classList.add('mixed');
        chip.append(element('span', `+${gained}`, 'gain'), element('span', `-${drop}`, 'drop'));
        chip.title = `${day}: +${gained} gained, ${drop} lost (net ${text})`;
      } else {
        chip.classList.add(change === null ? 'missing' : change > 0 ? 'gain' : change < 0 ? 'drop' : 'flat');
        chip.textContent = text;
        chip.title = `${day}: ${change === null ? 'No comparison' : text}`;
      }
      grid.append(lost ? lossDay(chip, lost, day, history, village.did) : chip);
    });
    return row;
  }

  function render() {
    $('results').replaceChildren();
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
    const rows = nearby(report, origin, { population, days, flat: $('flat').checked, sort: $('sort').value });
    const flags = rows.filter(row => row.owner.group).length;
    $('overview').hidden = false;
    $('matches').textContent = count(rows.length, 'village');
    $('owners').textContent = count(new Set(rows.map(row => row.village.uid)).size, 'player');
    $('flags').textContent = flags ? count(flags, 'top-tier village') : '';
    if (!rows.length) {
      message('No matching villages', 'Try a lower village population or another number of quiet days.');
      return;
    }
    $('results').replaceChildren(...rows.map(resultRow));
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
  for (const id of ['days', 'sort', 'flat']) $(id).addEventListener('change', render);
  if (!core || !report?.dates?.length || !report.villages?.length || !report.players
      || report.timestamps?.length !== report.dates.length || report.timestamps.some(t => !Number.isFinite(Date.parse(t)))
      || Object.values(report.players).some(owner => !Array.isArray(owner.gains) || !owner.lostVillages)) {
    $('error').textContent = 'Daily map history is unavailable. Reload the hosted page or check the latest TS12 map build.';
    $('error').hidden = false;
    return;
  }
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

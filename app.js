(() => {
  'use strict';

  const config = window.MARATHON_CONFIG;
  document.title = `${config.marathon.title} — Марафон кураторов`;
  const { buildRequest, parseRanking, fetchRanking, fetchAllWinners, rankingPollDelay, shouldKeepRanking, httpsUrl,
    countdownState, missionAvailability } = window.MarathonRanking;
  const preview = document.documentElement.dataset.mode === 'preview';
  const byId = id => document.getElementById(id);
  const screens = ['games', 'ranking'];
  const navigation = [...document.querySelectorAll('[data-screen]')];
  const selection = byId('game-select');
  const refresh = byId('refresh');
  const status = byId('status');
  const rankSection = byId('ranking');
  const winnersToggle = byId('winners-toggle');
  const scoreFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
  const snapshots = new Map();
  const telegram = window.Telegram?.WebApp;
  const refreshInterval = 60_000;
  let activeScreen = 'games';
  let request;
  let pending = false;
  let poll;
  let automaticRefresh;
  let focused = true;
  let scheduleKey;
  let winnersView;
  let winnersLoading = false;
  const medals = { 1: '🥇', 2: '🥈', 3: '🥉' };
  const timeZone = config.marathon.timeZone;
  const openingDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone });
  const openingTime = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone });

  const icons = {
    trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0V4ZM7 6H3v2a4 4 0 0 0 5 4m9-6h4v2a4 4 0 0 1-5 4m-4 2v5m-4 1h8"/>',
    gamepad: '<path d="M7 7h10a3 3 0 0 1 3 2.5l1 5a2 2 0 0 1-3.4 1.8L15 14H9l-2.6 2.3A2 2 0 0 1 3 14.5l1-5A3 3 0 0 1 7 7Z"/><path d="M7 9v4M5 11h4m6-1h.01m3 2h.01"/>',
    right: '<path d="m9 6 6 6-6 6"/>',
    lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v2"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    refresh: '<path d="M20 6v5h-5m5 0a8 8 0 1 0-2 6"/>',
    snow: '<path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 3 3-3M9 20l3-3 3 3M4 10l4-1-1-4m13 9-4 1 1 4M4 14l4 1-1 4m13-9-4-1 1-4"/>',
    team: '<circle cx="9" cy="8" r="3"/><path d="M3 19v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-14a3 3 0 0 1 0 6m5 8v-2a4 4 0 0 0-3-4"/>',
    knowledge: '<path d="M12 6C9 4 6 4 3 5v13c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1Zm0 0v13"/>',
    secret: '<path d="M12 3 4 6v5c0 5 3.5 8 8 10 4.5-2 8-5 8-10V6l-8-3Z"/><circle cx="12" cy="10" r="1"/><path d="M12 11v3"/>',
    beyond: '<circle cx="12" cy="12" r="8"/><path d="m15.5 8.5-2 5-5 2 2-5 5-2Z"/>',
  };

  function textNode(tag, text, className) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.textContent = text;
    return element;
  }

  function paintIcon(node, name) {
    node.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] ?? ''}</svg>`;
  }

  function cover(game) {
    const element = document.createElement('span');
    element.className = 'cover';
    element.dataset.game = game.key;
    element.setAttribute('aria-hidden', 'true');
    paintIcon(element, game.key);
    if (/^assets\/images\/mission-0[1-5]\.webp$/.test(game.cover ?? '')) {
      const image = new Image();
      image.alt = '';
      image.addEventListener('load', () => element.replaceChildren(image), { once: true });
      image.src = game.cover;
    }
    return element;
  }

  const missionLabel = index => `Миссия ${String(index + 1).padStart(2, '0')}`;

  function gameCard(game, index, availability) {
    const url = availability.state === 'open' ? httpsUrl(game.launchUrl) : null;
    const card = document.createElement(url ? 'a' : 'article');
    card.className = 'game-card';
    card.dataset.availability = availability.state;
    if (availability.state !== 'open') card.setAttribute('aria-disabled', 'true');
    if (url) {
      card.href = url.href;
      card.target = '_blank';
      card.rel = 'noopener noreferrer';
    }
    const copy = document.createElement('div');
    copy.className = 'mission-copy';
    copy.append(textNode('span', missionLabel(index), 'mission-number'), textNode('h2', game.title));
    const arrow = document.createElement('span');
    arrow.className = 'card-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    if (availability.state === 'locked' && availability.opening !== null) {
      const opens = new Date(availability.opening);
      copy.append(textNode('span', `Откроется ${openingDate.format(opens)} в ${openingTime.format(opens)}`, 'opening-label'));
    }
    paintIcon(arrow, availability.state === 'open' ? 'right' : 'lock');
    card.append(cover(game), copy, arrow);
    return card;
  }

  function updateSelected() {
    const index = config.games.findIndex(game => game.key === selection.value);
    const game = config.games[index];
    if (!game) {
      byId('selected-cover').replaceChildren();
      byId('selected-number').textContent = '';
      byId('selected-title').textContent = 'Миссии пока закрыты';
      return;
    }
    byId('selected-cover').replaceChildren(cover(game));
    byId('selected-number').textContent = missionLabel(index);
    byId('selected-title').textContent = game.title;
  }

  function updateCountdown(now) {
    const state = countdownState(config.marathon, now);
    byId('countdown').hidden = !state;
    if (!state) return;
    byId('countdown-label').textContent = state.label;
    byId('countdown-value').hidden = !state.parts;
    if (!state.parts) return;
    document.querySelectorAll('[data-unit]').forEach((node, i) => { node.textContent = state.parts[i]; });
    const [day, hour, minute, second] = state.parts;
    byId('countdown-description').textContent =
      `Дни: ${Number(day)}, часы: ${Number(hour)}, минуты: ${Number(minute)}, секунды: ${Number(second)}`;
  }

  function tick() {
    const now = preview ? window.MarathonPreview.now() : Date.now();
    updateCountdown(now);
    const availability = config.games.map(game => missionAvailability(config.marathon, game.opensAt, now));
    const key = availability.map(item => `${item.state}:${item.canRank}`).join(',');
    if (key === scheduleKey) return;
    scheduleKey = key;
    byId('game-list').replaceChildren(...config.games.map((game, index) => gameCard(game, index, availability[index])));

    const previous = selection.value;
    const options = config.games.flatMap((game, index) => availability[index].canRank
      ? [new Option(missionLabel(index) + ' · ' + game.title, game.key)] : []);
    selection.replaceChildren(...options);
    selection.disabled = options.length === 0;
    if (selection.disabled) refresh.disabled = true;
    if (options.some(option => option.value === previous)) selection.value = previous;
    if (activeScreen === 'ranking' && previous !== selection.value) showSelection();
    else updateSelected();
  }

  function showScreen(name) {
    if (!screens.includes(name) || name === activeScreen) return;
    activeScreen = name;
    for (const id of screens) byId(id).hidden = id !== name;
    for (const button of navigation) {
      if (button.dataset.screen === name) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    window.scrollTo(0, 0);
    if (name === 'ranking') showSelection();
    else collapseWinners();
    updatePolling(false);
  }

  function medalRow(row) {
    const card = document.createElement('article');
    card.className = 'medal-card';
    card.dataset.place = row.place;
    const medal = textNode('span', medals[row.place] ?? String(row.place), 'medal');
    medal.setAttribute('role', 'img');
    medal.setAttribute('aria-label', `Место ${row.place}`);
    card.append(medal, textNode('p', row.name, 'leader-name'),
      textNode('strong', scoreFormat.format(row.score), 'leader-score'));
    return card;
  }

  function tableRow(row) {
    const tr = document.createElement('tr');
    tr.dataset.place = row.place;
    tr.append(textNode('td', String(row.place), 'place'),
      textNode('td', row.name), textNode('td', scoreFormat.format(row.score), 'score'));
    return tr;
  }

  function renderRankingTable(topRows) {
    const expandedRows = winnersView?.rows;
    byId('top-title').textContent = expandedRows ? 'Все победители' : 'Топ-10';
    byId('ranking-rows').replaceChildren(...(expandedRows ?? topRows).map(tableRow));
  }

  function render(snapshot) {
    const rows = snapshot?.rows ?? [];
    const summary = snapshot?.winners;
    const manyWinners = summary?.count > 10;
    if (winnersView && (winnersView.key !== selection.value || winnersView.version !== summary?.version || !manyWinners)) {
      collapseWinners();
    }
    const podium = byId('podium');
    podium.dataset.count = String(manyWinners ? 1 : Math.min(rows.length, 3));
    if (manyWinners) {
      const card = medalRow({
        place: 1, name: `Победителей: ${scoreFormat.format(summary.count)}`, score: summary.maxScore,
      });
      card.classList.add('winners-summary');
      podium.replaceChildren(card);
    } else {
      podium.replaceChildren(...rows.slice(0, 3).map(medalRow));
    }
    if (!winnersView?.rows) renderRankingTable(rows);
    byId('podium-section').hidden = !rows.length;
    byId('table-section').hidden = !rows.length;
    winnersToggle.hidden = !manyWinners;
  }

  function collapseWinners() {
    winnersView?.controller?.abort();
    winnersView = null;
    winnersToggle.setAttribute('aria-expanded', 'false');
    winnersToggle.textContent = 'Показать всех победителей';
    byId('winners-status').textContent = '';
  }

  async function toggleWinners() {
    if (winnersToggle.getAttribute('aria-expanded') === 'true') {
      collapseWinners();
      renderRankingTable(snapshots.get(selection.value)?.rows ?? []);
      byId('table-section').scrollIntoView({ block: 'start' });
      return;
    }
    if (request || winnersLoading) return;
    const key = selection.value;
    const summary = snapshots.get(key)?.winners;
    const game = config.games.find(item => item.key === key);
    if (!game || !(summary?.count > 10)) return;
    const controller = new AbortController();
    const view = { key, version: summary.version, controller };
    winnersView = view;
    winnersLoading = true;
    refresh.disabled = true;
    const status = byId('winners-status');
    winnersToggle.setAttribute('aria-expanded', 'true');
    winnersToggle.textContent = 'Свернуть список';
    status.textContent = 'Загружаем список победителей…';
    try {
      const rows = await fetchAllWinners(config.apiUrl, game, summary, controller.signal);
      if (winnersView !== view) return;
      view.rows = rows;
      renderRankingTable(snapshots.get(key)?.rows ?? []);
      status.textContent = '';
    } catch (error) {
      if (winnersView !== view) return;
      winnersToggle.setAttribute('aria-expanded', 'false');
      winnersToggle.textContent = 'Показать всех победителей';
      status.textContent = error.message === 'WINNERS_CHANGED'
        ? 'Список изменился. Обнови рейтинг и попробуй снова.'
        : 'Не удалось загрузить список. Попробуй снова.';
    } finally {
      winnersLoading = false;
      refresh.disabled = selection.disabled || !!request;
      if (view.key !== selection.value) queueAutomaticRefresh();
    }
  }

  function canRefresh() {
    return activeScreen === 'ranking' && focused && !document.hidden && telegram?.isActive !== false;
  }

  function showSelection() {
    updateSelected();
    const snapshot = snapshots.get(selection.value);
    render(snapshot);
    status.textContent = selection.disabled ? 'Рейтинг появится после открытия первой миссии.'
      : snapshot ? '' : 'Загружаем рейтинг…';
    queueAutomaticRefresh();
  }

  function queueAutomaticRefresh() {
    clearTimeout(automaticRefresh);
    if (canRefresh() && !selection.disabled) {
      automaticRefresh = setTimeout(loadRanking, preview ? 0 : Math.random() * 6000);
    }
  }

  function scheduleRankingPoll() {
    poll = setTimeout(() => {
      if (!canRefresh()) return;
      loadRanking();
      scheduleRankingPoll();
    }, rankingPollDelay(refreshInterval));
  }

  function updatePolling(refreshNow = true) {
    clearTimeout(poll);
    if (!canRefresh()) {
      clearTimeout(automaticRefresh);
      pending = false;
      request?.controller.abort();
      return;
    }
    if (refreshNow) queueAutomaticRefresh();
    scheduleRankingPoll();
  }

  async function loadRanking() {
    if (!canRefresh() || selection.disabled) {
      if (selection.disabled) request?.controller.abort();
      return;
    }
    if (winnersLoading) return;
    const selected = config.games.find(game => game.key === selection.value);
    const game = preview && selected ? { ...selected, maxScore: selected.maxScore ?? 30 } : selected;
    if (request) {
      if (request.key !== game?.key || request.controller.signal.aborted) {
        pending = true;
        request.controller.abort();
      }
      return;
    }
    const url = buildRequest(config.apiUrl, game);
    if (!url) {
      refresh.disabled = true;
      status.textContent = 'Рейтинг этой миссии пока не подключён.';
      return;
    }

    const controller = new AbortController();
    request = { key: game.key, controller };
    refresh.disabled = true;
    winnersToggle.disabled = true;
    const previous = snapshots.get(game.key);
    if (!previous) {
      rankSection.setAttribute('aria-busy', 'true');
      status.textContent = 'Загружаем рейтинг…';
    }
    const isCurrent = () => canRefresh() && selection.value === game.key && !pending;
    try {
      let payload;
      if (preview) {
        payload = await window.MarathonPreview.load(game, controller.signal);
      } else {
        payload = await fetchRanking(url, controller.signal);
        if (payload?.error?.code === 'RANKING_PENDING' && !previous) {
          if (isCurrent()) status.textContent = 'Рейтинг ещё готовится.';
          return;
        }
        if (payload?.error?.code === 'RATE_LIMITED') {
          if (isCurrent()) status.textContent = 'Слишком много запросов. Попробуй чуть позже.';
          return;
        }
      }
      if (!isCurrent() || controller.signal.aborted) return;
      const snapshot = parseRanking(payload, game);
      const syncStatus = payload.data.sync?.status;
      if (shouldKeepRanking(previous, snapshot, syncStatus)) {
        status.textContent = 'Обновление недоступно. Показан сохранённый рейтинг.';
        return;
      }
      snapshots.set(game.key, snapshot);
      render(snapshot);
      if (syncStatus === 'unavailable') {
        status.textContent = snapshot.rows.length ? 'Обновление недоступно. Показан сохранённый рейтинг.'
          : 'Не удалось загрузить рейтинг. Попробуй обновить.';
      } else {
        status.textContent = snapshot.rows.length ? '' : 'Зачётных результатов пока нет.';
      }
    } catch {
      if (!isCurrent()) return;
      status.textContent = previous
        ? 'Обновление недоступно. Показан сохранённый рейтинг.'
        : 'Не удалось загрузить рейтинг. Попробуй обновить.';
    } finally {
      request = null;
      winnersToggle.disabled = false;
      rankSection.setAttribute('aria-busy', 'false');
      if (pending) {
        pending = false;
        loadRanking();
      } else refresh.disabled = selection.disabled;
    }
  }

  async function applyDisplayFont() {
    const titles = [...document.querySelectorAll('[data-villula]')];
    const text = titles.map(title => title.dataset.villula).join(' ');
    try {
      const faces = await document.fonts?.load('400 1em Villula', text);
      if (!faces?.length) return;
      for (const title of titles) {
        title.setAttribute('aria-label', title.textContent);
        title.textContent = title.dataset.villula;
        title.classList.add('villula');
      }
    } catch {
      // Keep readable headings when the display font fails to load.
    }
  }

  const typography = byId('marathon-typography');
  // WebKit can run app.js while the font stylesheet is still loading.
  if (typography?.sheet) applyDisplayFont();
  else typography?.addEventListener('load', applyDisplayFont, { once: true });

  for (const node of document.querySelectorAll('[data-icon]')) paintIcon(node, node.dataset.icon);
  for (const button of navigation) button.addEventListener('click', () => showScreen(button.dataset.screen));
  selection.addEventListener('change', showSelection);
  winnersToggle.addEventListener('click', toggleWinners);
  refresh.addEventListener('click', () => {
    clearTimeout(automaticRefresh);
    loadRanking();
  });
  document.addEventListener('visibilitychange', () => {
    tick();
    updatePolling();
  });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    tick();
    updatePolling();
  });
  window.addEventListener('focus', () => {
    focused = true;
    tick();
    updatePolling();
  });
  window.addEventListener('blur', () => {
    focused = false;
    updatePolling(false);
  });
  telegram?.onEvent?.('activated', () => {
    tick();
    updatePolling();
  });
  telegram?.onEvent?.('deactivated', () => updatePolling(false));
  if (preview) byId('preview-day').addEventListener('change', tick);
  tick();
  setInterval(tick, 1000);
})();

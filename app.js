(() => {
  'use strict';

  const config = window.MARATHON_CONFIG;
  const { buildRequest, parseRanking, httpsUrl } = window.MarathonRanking;
  const preview = document.documentElement.dataset.mode === 'preview';
  const byId = id => document.getElementById(id);
  const screens = ['games', 'ranking'];
  const navigation = [...document.querySelectorAll('[data-screen]')];
  const selection = byId('game-select');
  const refresh = byId('refresh');
  const status = byId('status');
  const rankSection = byId('ranking');
  const noLaunchLinks = !config.games.some(game => httpsUrl(game.launchUrl));
  const scoreFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
  const dateFormat = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
  let activeScreen = 'games';
  let request;
  let shownGame;
  let lastSnapshot;

  function textNode(tag, text, className) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.textContent = text;
    return element;
  }

  function gameCard(game) {
    const card = document.createElement('article');
    card.className = 'game-card';
    card.dataset.game = game.key;
    card.append(textNode('h2', game.title));
    const url = httpsUrl(game.launchUrl);
    if (url) {
      const launch = textNode('a', 'Начать игру', 'launch');
      launch.href = url.href;
      launch.target = '_blank';
      launch.rel = 'noopener noreferrer';
      card.append(launch);
    } else {
      const launch = textNode('button', 'Начать игру', 'launch');
      launch.type = 'button';
      launch.disabled = true;
      card.append(launch);
      if (noLaunchLinks) {
        launch.setAttribute('aria-describedby', 'links-status');
      } else {
        const hint = textNode('span', 'Ссылка пока недоступна', 'link-hint');
        hint.id = `link-${game.key}`;
        launch.setAttribute('aria-describedby', hint.id);
        card.append(hint);
      }
    }
    return card;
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
    if (name === 'ranking') loadRanking();
    else {
      request?.abort();
      request = null;
    }
  }

  function medalRow(row) {
    const card = document.createElement('article');
    card.className = 'medal-card';
    card.dataset.place = row.place;
    const medal = textNode('span', String(row.place), 'medal');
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

  function render(snapshot) {
    lastSnapshot = snapshot;
    const rows = snapshot?.rows ?? [];
    const podium = byId('podium');
    podium.dataset.count = String(Math.min(rows.length, 3));
    podium.replaceChildren(...rows.slice(0, 3).map(medalRow));
    byId('ranking-rows').replaceChildren(...rows.map(tableRow));
    byId('podium-section').hidden = !rows.length;
    byId('table-section').hidden = !rows.length;
    byId('updated').hidden = snapshot?.updatedAt == null;
    if (snapshot?.updatedAt != null) {
      byId('updated-time').dateTime = new Date(snapshot.updatedAt).toISOString();
      byId('updated-time').textContent = dateFormat.format(snapshot.updatedAt);
    }
  }

  async function loadRanking() {
    request?.abort();
    request = null;
    const selected = config.games.find(game => game.key === selection.value);
    const game = preview && selected ? { ...selected, maxScore: selected.maxScore ?? 30 } : selected;
    if (game?.key !== shownGame) {
      shownGame = game?.key;
      render(null);
    }
    const url = buildRequest(config.apiUrl, game);
    if (!url) {
      refresh.disabled = true;
      rankSection.setAttribute('aria-busy', 'false');
      status.textContent = 'Рейтинг этой игры пока не подключён.';
      return;
    }

    const controller = new AbortController();
    request = controller;
    refresh.disabled = true;
    rankSection.setAttribute('aria-busy', 'true');
    status.textContent = lastSnapshot ? 'Обновляем рейтинг…' : 'Загружаем рейтинг…';
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      let payload;
      if (preview) {
        payload = await window.MarathonPreview.load(game, controller.signal);
      } else {
        const response = await fetch(url, { signal: controller.signal, credentials: 'omit', cache: 'no-store' });
        if (!response.ok) throw new Error('Ranking request failed');
        payload = await response.json();
        if (payload?.error?.code === 'RATE_LIMITED') {
          if (request === controller) status.textContent = 'Слишком много запросов. Попробуй чуть позже.';
          return;
        }
      }
      if (request !== controller || activeScreen !== 'ranking') return;
      const snapshot = parseRanking(payload, game);
      render(snapshot);
      status.textContent = snapshot.rows.length ? '' : 'Зачётных результатов пока нет.';
    } catch {
      if (request !== controller || activeScreen !== 'ranking') return;
      status.textContent = lastSnapshot
        ? 'Обновление недоступно. Показан сохранённый рейтинг.'
        : 'Не удалось загрузить рейтинг. Попробуй обновить.';
    } finally {
      clearTimeout(timer);
      if (request === controller) {
        request = null;
        refresh.disabled = false;
        rankSection.setAttribute('aria-busy', 'false');
      }
    }
  }

  byId('links-status').hidden = !noLaunchLinks;
  byId('game-list').replaceChildren(...config.games.map(gameCard));
  for (const game of config.games) {
    const option = textNode('option', game.title);
    option.value = game.key;
    selection.append(option);
  }
  for (const button of navigation) button.addEventListener('click', () => showScreen(button.dataset.screen));
  selection.addEventListener('change', loadRanking);
  refresh.addEventListener('click', loadRanking);
})();

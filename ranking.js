((root, factory) => {
  const model = factory();
  if (typeof module === 'object' && module.exports) module.exports = model;
  else root.MarathonRanking = model;
})(globalThis, () => {
  'use strict';

  const topLimit = 10;
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const winnersVersion = /^[A-Za-z0-9_-]{43}$/;

  function httpsUrl(value) {
    if (typeof value !== 'string' || /[\s\\]/.test(value)) return null;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password ? url : null;
    } catch {
      return null;
    }
  }

  function buildRequest(apiUrl, game) {
    const url = httpsUrl(apiUrl);
    if (!url || url.search || url.hash || !game || !uuid.test(game.courseId)
        || !Number.isFinite(game.maxScore) || game.maxScore <= 0) return null;
    url.searchParams.set('action', 'leaderboard');
    url.searchParams.set('courseId', game.courseId);
    url.searchParams.set('limit', String(topLimit));
    return url;
  }

  function parseRanking(payload, game) {
    const data = payload?.data;
    if (payload?.ok !== true || data?.rankingRule !== 'positive-completed'
        || data.courseId !== game.courseId || data.maxScore !== game.maxScore
        || !Number.isSafeInteger(data.totalParticipants) || data.totalParticipants < 0
        || !Array.isArray(data.top) || data.top.length !== Math.min(topLimit, data.totalParticipants)) {
      throw new Error('Invalid ranking response');
    }
    const rows = data.top.map((entry, index) => {
      if (!entry || !Number.isSafeInteger(entry.rank) || entry.rank < 1 || entry.rank > index + 1
          || typeof entry.participantName !== 'string' || !entry.participantName.trim()
          || !Number.isFinite(entry.gameScore) || entry.gameScore <= 0 || entry.gameScore > game.maxScore) {
        throw new Error('Invalid ranking entry');
      }
      return { place: entry.rank, name: entry.participantName, score: entry.gameScore };
    });
    const updatedAt = Date.parse(data.sync?.lastSuccessAt);
    const snapshot = { rows, updatedAt: Number.isFinite(updatedAt) ? updatedAt : null };
    if (data.winnerCount !== undefined) {
      if (!Number.isSafeInteger(data.winnerCount) || data.winnerCount < 0 || data.winnerCount > data.totalParticipants
          || (data.winnerCount > topLimit && !winnersVersion.test(data.winnersVersion ?? ''))) {
        throw new Error('Invalid winners summary');
      }
      snapshot.winners = { count: data.winnerCount, version: data.winnersVersion, maxScore: data.maxScore };
    }
    return snapshot;
  }

  async function fetchAllWinners(apiUrl, game, summary, signal, request = fetchRanking) {
    const url = buildRequest(apiUrl, game);
    if (!url || !winnersVersion.test(summary?.version ?? '')) throw new Error('Invalid winners request');
    url.searchParams.set('action', 'winners');
    url.searchParams.delete('limit');
    url.searchParams.set('version', summary.version);
    const rows = [];
    for (let page = 1; page <= 1000; page++) {
      if (signal.aborted) throw signal.reason;
      url.searchParams.set('page', String(page));
      const payload = await request(url, signal);
      if (payload?.error?.code === 'WINNERS_CHANGED') throw new Error('WINNERS_CHANGED');
      const data = payload?.data;
      if (payload?.ok !== true || data?.courseId !== game.courseId || data?.version !== summary.version
          || data?.page !== page || data?.winnerCount !== summary.count || data?.maxScore !== game.maxScore
          || !Array.isArray(data?.names) || !data.names.length || rows.length + data.names.length > summary.count
          || !data.names.every(name => typeof name === 'string' && name.trim())) {
        throw new Error('Invalid winners page');
      }
      rows.push(...data.names.map(name => ({ place: 1, name, score: data.maxScore })));
      if (data.nextPage === null && rows.length === summary.count) return rows;
      if (data.nextPage !== page + 1 || rows.length === summary.count) throw new Error('Invalid winners pagination');
    }
    throw new Error('Winners page limit');
  }

  function retryPause(delay, signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, delay);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  async function fetchRanking(url, signal, { fetcher = fetch, pause = retryPause, random = Math.random,
    timeout = 8000 } = {}) {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal.aborted) throw signal.reason;
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      signal.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(onAbort, timeout);
      let payload;
      let retry = false;
      try {
        const response = await fetcher(url, { signal: controller.signal, credentials: 'omit', cache: 'no-store' });
        if (signal.aborted) throw signal.reason;
        if (response.status === 429) return { error: { code: 'RATE_LIMITED' } };
        if (!response.ok) {
          retry = [408, 500, 502, 503, 504].includes(response.status);
        } else {
          payload = await response.json();
          retry = payload?.error?.code === 'INTERNAL_ERROR';
        }
      } catch (error) {
        // An attempt timeout can be retried. Leaving the view cancels the whole sequence.
        if (signal.aborted) throw signal.reason;
        if (!(error instanceof TypeError) && !controller.signal.aborted) throw error;
        retry = true;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
      }
      if (!retry || attempt === 2) {
        if (payload) return payload;
        throw new Error('Ranking request failed');
      }
      await pause(750 * 2 ** attempt * (0.5 + random()), signal);
    }
  }

  function rankingPollDelay(interval = 60_000, random = Math.random) {
    return Math.round(interval * (0.85 + 0.3 * random()));
  }

  function shouldKeepRanking(previous, next, syncStatus) {
    return !!previous && ((Number.isFinite(previous.updatedAt) && Number.isFinite(next.updatedAt)
      && next.updatedAt < previous.updatedAt)
      || (previous.rows.length > 0 && next.rows.length === 0
        && ['updating', 'unavailable'].includes(syncStatus)));
  }

  function countdownState(marathon, now) {
    const start = Date.parse(marathon?.startsAt);
    const end = Date.parse(marathon?.endsAt);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return null;
    if (now >= end) return { label: 'Марафон завершён' };
    const before = now < start;
    const seconds = Math.ceil(((before ? start : end) - now) / 1000);
    const parts = [Math.floor(seconds / 86400), Math.floor(seconds / 3600) % 24,
      Math.floor(seconds / 60) % 60, seconds % 60].map(value => String(value).padStart(2, '0'));
    return { label: before ? 'До старта марафона' : 'До конца марафона', parts };
  }

  function missionAvailability(marathon, opensAt, now) {
    const start = Date.parse(marathon?.startsAt);
    const end = Date.parse(marathon?.endsAt);
    const opening = Math.max(start, Date.parse(opensAt));
    if (!Number.isFinite(opening) || !Number.isFinite(end) || opening >= end) {
      return { state: 'locked', opening: null, canRank: false };
    }
    const canRank = now >= opening;
    const state = now >= end ? 'ended' : canRank ? 'open' : 'locked';
    return { state, opening, canRank };
  }

  return { httpsUrl, buildRequest, parseRanking, fetchRanking, fetchAllWinners, rankingPollDelay, shouldKeepRanking,
    countdownState, missionAvailability };
});

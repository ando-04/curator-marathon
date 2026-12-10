((root, factory) => {
  const model = factory();
  if (typeof module === 'object' && module.exports) module.exports = model;
  else root.MarathonRanking = model;
})(globalThis, () => {
  'use strict';

  const topLimit = 10;
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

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
    return { rows, updatedAt: Number.isFinite(updatedAt) ? updatedAt : null };
  }

  return { httpsUrl, buildRequest, parseRanking };
});

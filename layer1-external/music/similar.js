/**
 * 相似歌曲候选（种子电台）— ★ v3.10.3 抽离便于单测
 */

/**
 * @param {string} songId
 * @param {{ limit?: number, fetcher?: (songId: string) => Promise<Array> }} [opts]
 * @returns {Promise<Array<{song_id: string, title: string, artist: string}>>}
 */
export async function getSimilarTracks(songId, { limit = 5, fetcher } = {}) {
  const id = String(songId || '').trim();
  if (!id) return [];
  const max = Math.max(1, Math.min(10, Number(limit) || 5));
  const fetchFn = fetcher || (async (sid) => {
    const { getSimilarSongs } = await import('./netease.js');
    return getSimilarSongs(sid);
  });
  const songs = await fetchFn(id);
  return (Array.isArray(songs) ? songs : [])
    .filter(s => s && (s.song_id || s.id))
    .map(s => ({
      song_id: String(s.song_id || s.id),
      title: s.title || s.name || '',
      artist: s.artist || '',
    }))
    .slice(0, max);
}

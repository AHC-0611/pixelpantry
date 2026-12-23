// Pixel Pantry leaderboards: games send a logged-in player's stats, anyone can read the top players.
// Storage: the same Upstash Redis database as accounts (sorted sets, one per game and board).
const envEnd = sfx => { const k = Object.keys(process.env).find(n => n.endsWith(sfx) && !/READ_ONLY/.test(n)); return k ? process.env[k] : undefined; };
const DB_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || envEnd('KV_REST_API_URL') || envEnd('REDIS_REST_URL');
const DB_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || envEnd('KV_REST_API_TOKEN') || envEnd('REDIS_REST_TOKEN');

// which boards each game has, and the highest number a board accepts
const BOARDS = {
  fusionbowl: { w: 100000, td: 1000000, tr: 10000, pl: 100000 },
};
const TOP_N = 25;

async function pipe(cmds) {
  const r = await fetch(DB_URL.replace(/\/$/, '') + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + DB_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error('db');
  return j.map(x => { if (x.error) throw new Error(x.error); return x.result; });
}

async function whoFromToken(token) {
  if (!/^[a-f0-9]{48}$/.test(String(token || ''))) return null;
  const [lower] = await pipe([['GET', 'pp:s:' + token]]);
  if (!lower) return null;
  const [u] = await pipe([['GET', 'pp:u:' + lower]]);
  return u ? { lower, name: JSON.parse(u).name } : null;
}

async function top(game, board, me) {
  const key = 'lb:' + game + ':' + board;
  const cmds = [['ZREVRANGE', key, 0, TOP_N - 1, 'WITHSCORES'], ['ZCARD', key]];
  if (me) cmds.push(['ZREVRANK', key, me], ['ZSCORE', key, me]);
  const out = await pipe(cmds);
  const flat = out[0] || [], ids = [], scores = [];
  for (let i = 0; i < flat.length; i += 2) { ids.push(flat[i]); scores.push(+flat[i + 1]); }
  const names = ids.length ? (await pipe([['HMGET', 'lb:names', ...ids]]))[0] : [];
  return {
    board, total: out[1] | 0,
    rows: ids.map((id, i) => ({ name: names[i] || id, score: scores[i], me: id === me })),
    me: me && out[2] != null ? { rank: out[2] + 1, score: +out[3] } : null,
  };
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!DB_URL || !DB_TOKEN) return res.status(503).json({ error: 'Leaderboards are not set up yet (no database connected).' });

  let body = req.method === 'GET' ? (req.query || {}) : req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  const game = String(body.game || ''), B = BOARDS[game];
  if (!B) return res.status(400).json({ error: 'Unknown game' });

  try {
    if (req.method === 'GET' || body.action === 'top') {
      const board = String(body.board || Object.keys(B)[0]);
      if (!B[board]) return res.status(400).json({ error: 'Unknown board' });
      const u = body.token ? await whoFromToken(body.token) : null;
      return res.json({ ...(await top(game, board, u && u.lower)), user: u ? u.name : null });
    }
    if (body.action === 'submit') {
      const u = await whoFromToken(body.token);
      if (!u) return res.status(401).json({ error: 'Logged out' });
      const [fresh] = await pipe([['SET', 'lb:rl:' + game + ':' + u.lower, '1', 'NX', 'EX', 8]]);
      if (!fresh) return res.status(429).json({ error: 'Slow down' });
      const st = body.stats && typeof body.stats === 'object' ? body.stats : {};
      const cmds = [['HSET', 'lb:names', u.lower, u.name]];
      for (const k of Object.keys(B)) {
        const v = Math.floor(+st[k]);
        if (Number.isFinite(v) && v >= 0) cmds.push(['ZADD', 'lb:' + game + ':' + k, Math.min(v, B[k]), u.lower]);
      }
      await pipe(cmds);
      return res.json({ ok: true, user: u.name });
    }
    return res.status(400).json({ error: 'Unknown action' });
  } catch (e) {
    return res.status(500).json({ error: 'Server error. Try again in a moment.' });
  }
};

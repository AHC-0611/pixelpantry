// Pixel Pantry accounts: sign up, log in, and cloud saves for every game.
// Storage: Upstash Redis (connected through Vercel). No emails, no passwords stored in plain text.
const crypto = require('crypto');

// find the Upstash keys Vercel added, even if they have a custom prefix (like STORAGE_KV_REST_API_URL)
const envEnd = sfx => { const k = Object.keys(process.env).find(n => n.endsWith(sfx) && !/READ_ONLY/.test(n)); return k ? process.env[k] : undefined; };
const DB_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || envEnd('KV_REST_API_URL') || envEnd('REDIS_REST_URL');
const DB_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || envEnd('KV_REST_API_TOKEN') || envEnd('REDIS_REST_TOKEN');

const GAMES = ['pantry', 'testsubject', 'reelluck', 'megaworm', 'fusionbowl', 'calciumking'];
const NAME_RE = /^[A-Za-z0-9_]{3,14}$/;           // usernames: 3 to 14 characters
const CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I/L, so codes are easy to read
const SESSION_SECS = 60 * 60 * 24 * 90;           // stay logged in for 90 days
const MAX_SAVE = 600000;                          // biggest save a game can store (characters)

async function db(...cmd) {
  const r = await fetch(DB_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + DB_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

const newCode = () => Array.from({ length: 8 }, () => CODE_ABC[crypto.randomInt(CODE_ABC.length)]).join('');
const cleanCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashCode = (code, salt) => crypto.createHash('sha256').update(salt + ':' + cleanCode(code)).digest('hex');
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function newSession(lower) {
  const token = crypto.randomBytes(24).toString('hex');
  await db('SET', 'pp:s:' + token, lower, 'EX', SESSION_SECS);
  return token;
}
async function whoFromToken(token) {
  if (!/^[a-f0-9]{48}$/.test(String(token || ''))) return null;
  const lower = await db('GET', 'pp:s:' + token);
  if (!lower) return null;
  const u = await db('GET', 'pp:u:' + lower);
  return u ? { lower, ...JSON.parse(u) } : null;
}
async function tooMany(key, limit, secs) {
  const n = await db('INCR', key);
  if (n === 1) await db('EXPIRE', key, secs);
  return n > limit;
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method === 'GET') return res.json({ service: 'Pixel Pantry accounts', database: !!(DB_URL && DB_TOKEN), keysFound: Object.keys(process.env).filter(n => /KV_|REDIS|UPSTASH/.test(n)).map(n => n.replace(/(URL|TOKEN)$/, '$1')) });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  if (!DB_URL || !DB_TOKEN) return res.status(503).json({ error: 'Accounts are not set up yet (no database connected).' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x';

  try {
    switch (body.action) {
      case 'signup': {
        const name = String(body.username || '').trim();
        if (!NAME_RE.test(name)) return res.status(400).json({ error: 'Usernames are 3 to 14 letters, numbers or _' });
        if (await tooMany('pp:rs:' + ip, 8, 3600)) return res.status(429).json({ error: 'Too many new accounts. Try again later.' });
        const lower = name.toLowerCase(), code = newCode(), salt = crypto.randomBytes(12).toString('hex');
        const ok = await db('SET', 'pp:u:' + lower, JSON.stringify({ name, salt, h: hashCode(code, salt), created: Date.now() }), 'NX');
        if (!ok) return res.status(409).json({ error: 'That username is taken.' });
        return res.json({ user: name, code, token: await newSession(lower) });
      }
      case 'login': {
        const name = String(body.username || '').trim(), lower = name.toLowerCase();
        if (!NAME_RE.test(name)) return res.status(400).json({ error: 'Wrong username or code.' });
        if (await tooMany('pp:rl:' + lower, 10, 900)) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes.' });
        const raw = await db('GET', 'pp:u:' + lower);
        const u = raw && JSON.parse(raw);
        if (!u || cleanCode(body.code).length !== 8 || !same(hashCode(body.code, u.salt), u.h)) return res.status(401).json({ error: 'Wrong username or code.' });
        await db('DEL', 'pp:rl:' + lower);
        return res.json({ user: u.name, token: await newSession(lower) });
      }
      case 'load': {
        const u = await whoFromToken(body.token);
        if (!u) return res.status(401).json({ error: 'Logged out' });
        if (!GAMES.includes(body.game)) return res.status(400).json({ error: 'Unknown game' });
        const raw = await db('HGET', 'pp:d:' + u.lower, body.game);
        return res.json({ user: u.name, snap: raw ? JSON.parse(raw) : null });
      }
      case 'save': {
        const u = await whoFromToken(body.token);
        if (!u) return res.status(401).json({ error: 'Logged out' });
        if (!GAMES.includes(body.game)) return res.status(400).json({ error: 'Unknown game' });
        const keys = body.keys && typeof body.keys === 'object' ? body.keys : null;
        if (!keys || Object.values(keys).some(v => typeof v !== 'string')) return res.status(400).json({ error: 'Bad save' });
        const snap = JSON.stringify({ ts: Date.now(), keys });
        if (snap.length > MAX_SAVE) return res.status(413).json({ error: 'Save is too big' });
        await db('HSET', 'pp:d:' + u.lower, body.game, snap);
        return res.json({ ts: JSON.parse(snap).ts });
      }
      case 'whoami': {
        const u = await whoFromToken(body.token);
        return u ? res.json({ user: u.name }) : res.status(401).json({ error: 'Logged out' });
      }
      case 'logout': {
        if (/^[a-f0-9]{48}$/.test(String(body.token || ''))) await db('DEL', 'pp:s:' + body.token);
        return res.json({ ok: true });
      }
      default:
        return res.status(400).json({ error: 'Unknown action' });
    }
  } catch (e) {
    return res.status(500).json({ error: 'Server error. Try again in a moment.' });
  }
};

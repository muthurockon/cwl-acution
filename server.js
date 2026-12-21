// CNL server — server-authoritative state, WebSocket sync.
const express = require('express');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const HOST_ID = process.env.HOST_ID || 'host';
const HOST_PASS = process.env.HOST_PASS || 'change-me';
const LEAGUE_KEY = (process.env.LEAGUE || 'jpl').toLowerCase();
const DATA = path.join(__dirname, LEAGUE_KEY === 'cnl' ? 'data.json' : 'data-' + LEAGUE_KEY + '.json');
const SPIN_MS = 6000;      // wheel animation length
const SOLD_MS = 11500;      // time the SOLD banner stays before auto-next

const SEED_CNL = {
  teams: [
    { id: 't1', name: '5Adi Arakkans', players: [['Siva Yuvi Anand', 'Legend 2', 'L'], ['JC Aswinth', 'Legend 2', 'R']] },
    { id: 't2', name: 'Throne Breakers', players: [['Mind Flayer', 'Legend 2', 'L'], ['Chaos', 'Legend 1', 'R']] },
    { id: 't3', name: 'Why So Serious', players: [['Muthu Pandy', 'Legend 3', 'L']] },
    { id: 't4', name: 'Clash Mafia', players: [['Night Fury', 'Legend 3', 'L'], ['Black Lion', 'Legend 2', 'R']] },
    { id: 't5', name: 'Vigorous Wizards', players: [['Determanator', 'Legend 2', 'L'], ['Jegan', 'Legend 2', 'R']] },
    { id: 't6', name: 'The Elites', players: [['Kathir', 'Legend 1', 'L'], ['Knull', 'Legend 2', 'R']] },
  ],
  auction: [['Reno', 'Legend 2', 70], ['Wet Concrete', 'Legend 1', 100], ['Strix', 'Legend 3', 50], ['Dinesh', 'Electro 33', 50], ['Ghost', 'Legend 3', 50], ['KD prabha', 'Dragon 30', 50], ['Vishal', 'Legend 3', 50], ['Jeffrin', 'Legend 3', 50], ['JRRR', 'Legend 3', 50], ['Asuran OP', 'Legend 2', 70], ['Ajay Dharshan', 'Legend 1', 100], ['Romima', 'Legend 3', 50], ['JC Navi', 'Legend 3', 50], ['Kabil Kabilan', 'Legend 2', 70], ['Dani Sasi', 'Legend 2', 70], ['JC Vulfric', 'Legend 2', 70], ['Kingfisher', 'Electro 33', 50], ['JC Shan', 'Legend 2', 70], ['Hemaraj Rocky', 'Legend 2', 70]],
};

const TARGETS_CNL = { 'Reno': 'mid', 'Wet Concrete': '1-3' };   // scheduled picks (hidden): mid-auction, and one of the first three
const LAST_ORDER_CNL = ['Kaipulla', 'Ghost'];   // stay on the wheel, but are only picked once everyone else is done (in this order)
/* ---------------- leagues: pick with the LEAGUE env var (cnl | jpl) ---------------- */
const SEED_JPL = {
  teams: [
    { id: 't1', name: 'Chennai', color: '#ef4444', players: [['Arthikan (Kapil Kapilan)', 'Captain', 'L']] },
    { id: 't2', name: 'Trichy', color: '#3b82f6', players: [['Aasir Jason', 'Captain', 'L']] },
    { id: 't3', name: 'Coimbatore', color: '#f59e0b', players: [['Stars', 'Captain', 'L']] },
    { id: 't4', name: 'Tirunelveli', color: '#22c55e', players: [['Bharathi', 'Captain', 'L']] },
    { id: 't5', name: 'Madurai', color: '#a855f7', players: [['Aswinth', 'Captain', 'L']] },
    { id: 't6', name: 'Ramnad', color: '#f97316', players: [['Ajay', 'Captain', 'L']] },
    { id: 't7', name: 'Kanyakumari', color: '#06b6d4', players: [['Kathir', 'Captain', 'L']] },
    { id: 't8', name: 'Dindigul', color: '#ec4899', players: [['Venom (TN72 Vicky)', 'Captain', 'L']] },
  ],
  auction: ['Knull', 'Navi', 'Wag Vijay', 'Ragul', 'Wet Concrete', 'Hemaraj', 'Punk', 'Smk', 'Shan', 'Vulfric', 'Madhavan', 'Omega', 'Sniper', 'Maaran', 'Aravind Akilan', 'Kolaru'].map(n => [n, 'Player', 70]),
};
const LEAGUES = {
  cnl: { seed: SEED_CNL, targets: TARGETS_CNL, lastOrder: LAST_ORDER_CNL, title: 'CNL Auction', sub: 'Clash Nexus League', purse: 1000, squad: 5, reserve: 50, retention: 300, logoDir: '', posterOrder: ['t1', 't2', 't4', 't3', 't5', 't6'] },
  jpl: { seed: SEED_JPL, targets: {}, lastOrder: [], title: 'JPL Auction', sub: 'Jallikattu Premier League', purse: 500, squad: 3, reserve: 70, retention: 0, logoDir: 'jpl/', posterOrder: null },
};
const LG = LEAGUES[LEAGUE_KEY] || LEAGUES.cnl;
const SEED = LG.seed, TARGETS = LG.targets, LAST_ORDER = LG.lastOrder, RETENTION_COST = LG.retention;

const CHAT_MS = 30000;            // one message/emoji per person per 30 s
const CHAT = []; let chatOn = true, chatSeq = 0;
const lastPost = new Map(), ipPosts = new Map();
setInterval(() => { const now = Date.now(); for (const [k, v] of lastPost) if (now - v > CHAT_MS) lastPost.delete(k); for (const [k, v] of ipPosts) { const a = v.filter(t => now - t < CHAT_MS); a.length ? ipPosts.set(k, a) : ipPosts.delete(k); } }, 60000);
const rnd = n => crypto.randomInt(n);
const newPin = () => String(1000 + rnd(9000));

const PUB_DIR = () => [path.join(__dirname, 'public'), __dirname].find(d => fs.existsSync(path.join(d, 'index.html'))) || __dirname;
function planPool() {
  const pool = SEED.auction.map((p, i) => { const o = { id: 'a' + i, n: p[0], l: p[1], b: p[2] }; if (LAST_ORDER.includes(p[0])) o.last = LAST_ORDER.indexOf(p[0]) + 1; return o; });
  pool.forEach(o => { const t = TARGETS[o.n]; if (t === 'mid') o.target = Math.ceil(pool.length / 2); else if (t === '1-3') o.target = 1 + rnd(3); });
  return pool;
}
function build(purse) {
  purse = Number(purse) || LG.purse;
  return {
    cfg: { purse, squad: LG.squad, reserve: LG.reserve, timer: 20, bump: 15, auto: true, needLeader: true, incs: [10, 20, 50] },
    teams: SEED.teams.map(t => ({
      id: t.id, name: t.name, ...(t.color ? { color: t.color } : {}), ...(fs.existsSync(path.join(PUB_DIR(), 'logos', LG.logoDir, t.id + '.jpg')) ? { logo: '/logos/' + LG.logoDir + t.id + '.jpg' } : {}),
      players: t.players.map(p => ({ n: p[0], l: p[1], k: p[2], p: p[2] === 'R' ? RETENTION_COST : 0 })),
    })),
    pool: planPool(),
    spinNo: 0,
    tiers: [{ max: 100, label: 'GOOD BUY', gif: '' }, { max: 200, label: 'GREAT BUY!', gif: '' }, { max: 300, label: 'EPIC BUY!!', gif: '' }, { max: 1e9, label: 'LEGENDARY!!!', gif: '' }],
    title: LG.title, sub: LG.sub, posterOrder: LG.posterOrder, auctioneer: '',
    unsold: [], cur: null, status: 'idle', last: null, spin: null, nextAt: 0, log: [], seq: 0, undo: null,
  };
}

let S = null;            // game state
let PINS = {};           // teamId -> pin (never sent to captains/spectators)
let lastSave = 0;

function load() {
  try {
    const d = JSON.parse(fs.readFileSync(DATA, 'utf8'));
    S = d.S; PINS = d.PINS || {};
  } catch (e) { S = null; }
}
function save() {
  S.seq++;
  const now = Date.now();
  if (now - lastSave < 400) return; lastSave = now;
  fs.writeFile(DATA, JSON.stringify({ S, PINS }), () => {});
}
function lg(m, k, ex) {
  const t = Date.now(); S.log.unshift({ t, m }); S.log.length = Math.min(S.log.length, 60);
  k = k || (m.startsWith('SOLD') ? 'sold' : m.startsWith('UNSOLD') ? 'unsold' : m.startsWith('Spin') ? 'spin' : / bids Rs /.test(m) ? 'bid' : 'info');
  (S.full = S.full || []).push(Object.assign({ t, k, m }, ex || {})); if (S.full.length > 5000) S.full.shift();
}

function tinfo(t) {
  const spent = t.players.reduce((a, p) => a + p.p, 0);
  const slots = S.cfg.squad - t.players.length;
  const left = S.cfg.purse - spent;
  const maxBid = slots <= 0 ? 0 : Math.max(0, left - S.cfg.reserve * (slots - 1));
  return { spent, left, slots, maxBid };
}
const minNext = () => (S.cur.ht ? S.cur.hi + S.cfg.incs[0] : S.cur.b);

function checkBid(teamId, amt) {
  if (!S || !S.cur || S.status !== 'bidding') return 'Bidding is not open';
  if (S.cur.paused) return 'Bidding is paused';
  const t = S.teams.find(x => x.id === teamId);
  if (!t) return 'Unknown team';
  if (S.cur.ht === teamId) return 'You already hold the highest bid';
  const ti = tinfo(t);
  if (ti.slots <= 0) return 'Your squad is full';
  if (!Number.isFinite(amt) || amt < minNext()) return 'Bid must be at least Rs ' + minNext();
  if (amt % S.cfg.incs[0] !== 0) return 'Bid in multiples of ' + S.cfg.incs[0];
  if (amt > ti.maxBid) return 'Over your max bid (Rs ' + ti.maxBid + ')';
  return null;
}

function applyBid(teamId, amt) {
  const t = S.teams.find(x => x.id === teamId);
  S.cur.hi = amt; S.cur.ht = teamId;
  S.cur.end = Date.now() + S.cfg.bump * 1000;       // every bid resets clock to exactly 15 s
  S.cur.hist.unshift({ t: teamId, a: amt });
  const ld = t.players.find(p => p.k === 'L'); lg(t.name + (ld ? ' – ' + ld.n : '') + ' bids Rs ' + amt + ' for ' + S.cur.n, 'bid', { player: S.cur.n, team: t.name, amt });
}

function startSpin() {
  if (S.cfg.needLeader !== false && !presence().leaders.length) return 'Need at least 1 leader online to spin';
  if (S.status === 'spinning' || S.status === 'bidding') return 'A player is already live';
  if (!S.pool.length) return 'No players left in the pool';
  const k = (S.spinNo || 0) + 1, minBy = (arr, f) => arr.reduce((a, b) => (f(b) < f(a) ? b : a));
  const due = S.pool.filter(x => x.target && x.target <= k), normal = S.pool.filter(x => !x.target && !x.last), later = S.pool.filter(x => x.target), lastOnes = S.pool.filter(x => x.last && !x.target);
  let p;
  if (due.length) p = minBy(due, x => x.target);
  else if (normal.length) p = normal[rnd(normal.length)];
  else if (later.length) p = minBy(later, x => x.target);
  else p = minBy(lastOnes, x => x.last);
  S.spinNo = k;
  const i = S.pool.indexOf(p);
  S.cur = { id: p.id, n: p.n, l: p.l, b: p.b, last: p.last, target: p.target, hi: 0, ht: null, end: 0, paused: false, left: 0, hist: [] };
  S.status = 'spinning';
  S.spin = { wheel: S.pool.map(x => x.n), idx: i, at: Date.now(), dur: SPIN_MS };
  S.nextAt = 0; S.last = null;
  lg('Spin → ' + p.n);
  return null;
}

function beginBidding() {
  S.status = 'bidding';
  S.cur.end = Date.now() + S.cfg.timer * 1000;
  S.spin = null;
}

function finalize() {
  const c = S.cur;
  if (c.ht) {
    const t = S.teams.find(x => x.id === c.ht);
    t.players.push({ n: c.n, l: c.l, k: 'A', p: c.hi });
    S.pool = S.pool.filter(x => x.id !== c.id);
    S.last = { kind: 'sold', n: c.n, l: c.l, team: t.name, tid: t.id, amt: c.hi, at: Date.now() };
    S.undo = { c: JSON.parse(JSON.stringify(c)), tid: t.id };
    lg('SOLD: ' + c.n + ' → ' + t.name + ' for Rs ' + c.hi, 'sold', { player: c.n, team: t.name, amt: c.hi });
  } else {
    S.pool = S.pool.filter(x => x.id !== c.id);
    S.unsold.push({ id: c.id, n: c.n, l: c.l, b: c.b, last: c.last });
    S.last = { kind: 'unsold', n: c.n, l: c.l, at: Date.now() };
    S.undo = null;
    lg('UNSOLD: ' + c.n, 'unsold', { player: c.n });
  }
  S.cur = null; S.status = 'idle';
  S.nextAt = (S.cfg.auto && S.pool.length) ? Date.now() + SOLD_MS : 0;
}

function tick() {
  if (!S) return;
  const now = Date.now();
  let ch = false;
  if (S.status === 'spinning' && now >= S.spin.at + S.spin.dur + 1200) { beginBidding(); ch = true; }
  else if (S.status === 'bidding' && !S.cur.paused && now >= S.cur.end) { finalize(); ch = true; }
  else if (S.status === 'idle' && S.nextAt && now >= S.nextAt) { S.nextAt = 0; if (!startSpin()) ch = true; else if (S.pool.length) { S.nextAt = now + 3000; ch = true; } }
  if (ch) { save(); broadcast(); }
}

/* ---------- networking ---------- */
const app = express();
const PUB = [path.join(__dirname, 'public'), __dirname].find(d => fs.existsSync(path.join(d, 'index.html')));
if (PUB) app.use(express.static(PUB, { index: 'index.html' }));
app.get('/', (q, r) => PUB ? r.sendFile(path.join(PUB, 'index.html')) : r.status(500).send('index.html not found. Upload the public folder (public/index.html) to GitHub next to server.js.'));
app.get('/healthz', (q, r) => r.send('ok'));
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

const stripPlan = p => { const { last, target, ...r } = p; return r; };
const pub = () => S && Object.assign({}, S, { undo: !!S.undo, full: undefined, pool: S.pool.map(stripPlan), unsold: S.unsold.map(stripPlan), cur: S.cur ? stripPlan(S.cur) : null });
function send(ws, o) { if (ws.readyState === 1) ws.send(JSON.stringify(o)); }
let connSeq = 0;
function presence() {
  const leaders = new Set(), seen = new Map(), rank = { spectator: 0, captain: 1, host: 2 };
  wss.clients.forEach(w => {
    if (w.role === 'captain' && w.team) leaders.add(w.team);
    const key = w.cid || ('x' + (w.id || (w.id = ++connSeq))), cur = seen.get(key);
    if (!cur || rank[w.role] > rank[cur.r]) {
      let n = w.name || 'Guest';
      if (w.role === 'host') n = (S && S.auctioneer) || w.name || 'Host';
      else if (w.role === 'captain' && w.team && S) { const tm = S.teams.find(x => x.id === w.team), ld = tm && tm.players.find(p => p.k === 'L'); if (ld) n = ld.n; }
      seen.set(key, { n, r: w.role, t: w.team || null });
    }
  });
  return { viewers: seen.size, leaders: [...leaders], people: [...seen.values()] };
}
let pt = null; function schedPresence() { if (pt) return; pt = setTimeout(() => { pt = null; broadcast(); }, 250); }
function view(ws) {
  return { type: 'state', now: Date.now(), league: { title: LG.title, sub: LG.sub, purse: LG.purse, squad: LG.squad }, presence: presence(), S: pub(), role: ws.role, team: ws.team || null, pins: ws.role === 'host' ? PINS : null , plan: ws.role === 'host' && S ? S.pool.filter(p => p.last || p.target).map(p => ({ id: p.id, n: p.n, last: p.last || 0, target: p.target || 0 })) : null };
}
function broadcast() { wss.clients.forEach(ws => send(ws, view(ws))); }

const tokens = new Map();   // host session token -> expiry
const fails = new Map();    // ip -> {n, until}
function safeEq(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}
function throttled(ip) { const f = fails.get(ip); return f && f.n >= 5 && Date.now() < f.until; }
function fail(ip) { const f = fails.get(ip) || { n: 0, until: 0 }; f.n++; f.until = Date.now() + 60000; fails.set(ip, f); }

wss.on('connection', (ws, req) => {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  ws.role = 'spectator'; ws.team = null;
  ws.on('close', schedPresence);
  send(ws, view(ws)); schedPresence(); send(ws, { type: 'chatlog', rows: CHAT, on: chatOn });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    const err = e => send(ws, { type: 'err', msg: e });
    const done = () => { save(); broadcast(); };

    if (m.type === 'loginHost') {
      if (throttled(ip)) return err('Too many attempts. Wait a minute.');
      if (safeEq(m.id, HOST_ID) && safeEq(m.pw, HOST_PASS)) {
        const tok = crypto.randomBytes(24).toString('hex'); tokens.set(tok, Date.now() + 12 * 3600e3);
        ws.role = 'host'; send(ws, { type: 'token', tok }); send(ws, view(ws));
      } else { fail(ip); err('Wrong host ID or password'); }
      return;
    }
    if (m.type === 'resumeHost') {
      const exp = tokens.get(m.tok);
      if (exp && exp > Date.now()) { ws.role = 'host'; send(ws, view(ws)); } else send(ws, { type: 'token', tok: null });
      return;
    }
    if (m.type === 'loginCaptain') {
      if (throttled(ip)) return err('Too many attempts. Wait a minute.');
      if (S && PINS[m.team] && safeEq(PINS[m.team], m.pin)) { ws.role = ws.role === 'host' ? 'host' : 'captain'; ws.team = m.team; send(ws, view(ws)); schedPresence(); }
      else { fail(ip); err('Wrong team PIN'); }
      return;
    }
    if (m.type === 'setName') { ws.name = String(m.name || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 20); ws.cid = String(m.cid || '').slice(0, 40); schedPresence(); return; }
    if (m.type === 'chat') {
      const isHost = ws.role === 'host', now = Date.now();
      if (!chatOn && !isHost) return send(ws, { type: 'chatWait', off: true });
      const cid = String(m.cid || '').slice(0, 40) || ip;
      if (!isHost) {
        const last = lastPost.get(cid) || 0;
        if (now - last < CHAT_MS) return send(ws, { type: 'chatWait', secs: Math.ceil((CHAT_MS - (now - last)) / 1000) });
        if ((ipPosts.get(ip) || []).filter(t => now - t < CHAT_MS).length >= 8) return send(ws, { type: 'chatWait', secs: 10 });
      }
      const text = String(m.text || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 140); if (!text) return;
      let name = String(m.name || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 20), tag = '';
      if (isHost) { name = (S && S.auctioneer) || 'Host'; tag = 'Host'; }
      else if (ws.role === 'captain' && ws.team && S) { const t = S.teams.find(x => x.id === ws.team), ld = t && t.players.find(p => p.k === 'L'); name = ld ? ld.n : 'Leader'; tag = t ? t.name : 'Leader'; }
      else { if (!name) return send(ws, { type: 'err', msg: 'Enter your name to chat' }); if (/^(host|admin|auctioneer)$/i.test(name)) return send(ws, { type: 'err', msg: 'Pick a different name' }); }
      if (!isHost) { lastPost.set(cid, now); const a = (ipPosts.get(ip) || []).filter(t => now - t < CHAT_MS); a.push(now); ipPosts.set(ip, a); }
      const msg = { id: ++chatSeq, t: now, name, tag, text, role: ws.role }; CHAT.push(msg); if (CHAT.length > 150) CHAT.shift();
      wss.clients.forEach(w => send(w, { type: 'chat', msg })); send(ws, { type: 'chatSent' }); return;
    }
    if (m.type === 'getLog') { if (S) send(ws, { type: 'log', rows: S.full || [] }); return; }
    if (m.type === 'logout') { ws.role = 'spectator'; ws.team = null; send(ws, view(ws)); schedPresence(); return; }

    if (m.type === 'bid') {
      if (!S || !ws.team) return err('Log in as a leader first');
      const e = checkBid(ws.team, Number(m.amt)); if (e) return err(e);
      applyBid(ws.team, Number(m.amt)); return done();
    }

    // ---- host only below ----
    if (ws.role !== 'host') return err('Host only');
    if (m.type === 'chatDel') { const i = CHAT.findIndex(x => x.id === m.id); if (i >= 0) { CHAT.splice(i, 1); wss.clients.forEach(w => send(w, { type: 'chatDel', id: m.id })); } return; }
    if (m.type === 'chatToggle') { chatOn = !chatOn; wss.clients.forEach(w => send(w, { type: 'chatState', on: chatOn })); return; }
    if (m.type === 'create') {
      S = build(Number(m.purse) || LG.purse); PINS = {}; S.teams.forEach(t => PINS[t.id] = newPin()); lg('Auction created'); return done();
    }
    if (m.type === 'restore' && m.S && m.PINS) { S = m.S; PINS = m.PINS; (m.plan || []).forEach(q => { const p = S.pool.find(x => x.id === q.id); if (p) { if (q.last) p.last = q.last; if (q.target) p.target = q.target; } }); lg('Restored from backup'); return done(); }
    if (!S) return err('Create the auction first');
    switch (m.type) {
      case 'spin': { const e = startSpin(); if (e) return err(e); break; }
      case 'hostBid': {
        const e = checkBid(m.team, Number(m.amt)); if (e) return err(e); applyBid(m.team, Number(m.amt)); break; }
      case 'pause':
        if (S.status === 'bidding' && !S.cur.paused) { S.cur.paused = true; S.cur.left = Math.max(0, S.cur.end - Date.now()); }
        else if (S.status === 'bidding') { S.cur.paused = false; S.cur.end = Date.now() + S.cur.left; }
        break;
      case 'addTime': if (S.status === 'bidding' && !S.cur.paused) S.cur.end += 10000; break;
      case 'endNow': if (S.status === 'bidding') { S.cur.end = Date.now(); } break;
      case 'skip':
        if (S.cur && S.status !== 'idle') { S.pool = S.pool.filter(x => x.id !== S.cur.id); S.unsold.push({ id: S.cur.id, n: S.cur.n, l: S.cur.l, b: S.cur.b, last: S.cur.last }); lg('Skipped ' + S.cur.n); S.cur = null; S.spin = null; S.status = 'idle'; S.nextAt = 0; }
        break;
      case 'undo':
        if (S.undo && S.status === 'idle') {
          const t = S.teams.find(x => x.id === S.undo.tid); t.players.pop();
          const c = S.undo.c; S.pool.unshift({ id: c.id, n: c.n, l: c.l, b: c.b, last: c.last }); lg('UNDO sale of ' + c.n);
          S.undo = null; S.last = null; S.nextAt = 0;
        } break;
      case 'respinUnsold': S.pool.push(...S.unsold); S.unsold = []; lg('Unsold players returned to pool'); break;
      case 'cfg': if (S.status === 'idle') { const c = m.cfg || {}; ['purse', 'squad', 'timer', 'bump', 'reserve'].forEach(k => { const v = Number(c[k]); if (v > 0) S.cfg[k] = v; }); if (typeof c.needLeader === 'boolean') S.cfg.needLeader = c.needLeader; if (typeof c.auto === 'boolean') { S.cfg.auto = c.auto; if (!c.auto) S.nextAt = 0; } } break;
      case 'addPlayer': {
        if (S.status !== 'idle') return err('Add/remove players between auctions (while idle)');
        const n = String(m.name || '').trim().slice(0, 40), l = String(m.level || 'Legend 3').slice(0, 20), b = Number(m.base) || 50;
        if (!n) return err('Enter a player name');
        if (m.to === 'pool') { S.pool.push({ id: 'x' + Date.now() + rnd(1000), n, l, b }); lg('Added to pool: ' + n); }
        else { const t = S.teams.find(x => x.id === m.to); if (!t) return err('Unknown team');
          if (t.players.length >= S.cfg.squad) return err(t.name + ' squad is full');
          t.players.push({ n, l, k: 'A', p: Number(m.price) || 0 }); lg('Added ' + n + ' to ' + t.name); }
        break; }
      case 'removePlayer': {
        if (S.status !== 'idle') return err('Add/remove players between auctions (while idle)');
        if (m.from === 'pool' || m.from === 'unsold') { const a = S[m.from], i = a.findIndex(x => x.id === m.id); if (i < 0) return; lg('Removed ' + a[i].n + ' from ' + m.from); a.splice(i, 1); }
        else { const t = S.teams.find(x => x.id === m.from); const p = t && t.players[m.idx]; if (!p) return; t.players.splice(m.idx, 1); S.undo = null; lg('Removed ' + p.n + ' from ' + t.name + (p.p ? ' (Rs ' + p.p + ' refunded)' : '')); }
        break; }
      case 'renameTeam': { const t = S.teams.find(x => x.id === m.team), n = String(m.name || '').trim().slice(0, 40); if (!t || !n) return err('Enter a team name'); lg('Team renamed: ' + t.name + ' → ' + n); t.name = n; break; }
      case 'setLogo': { const t = S.teams.find(x => x.id === m.team); if (!t) return;
        if (m.logo === null) { delete t.logo; lg('Logo removed for ' + t.name); }
        else if (typeof m.logo === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(m.logo) && m.logo.length < 80000) { t.logo = m.logo; lg('Logo set for ' + t.name); }
        else return err('Logo must be a small PNG/JPG image'); break; }
      case 'editPlayer': { if (S.status !== 'idle') return err('Edit players between auctions (while idle)');
        const t = S.teams.find(x => x.id === m.team), p = t && t.players[m.idx]; if (!p) return;
        const n = String(m.name || '').trim().slice(0, 40); if (!n) return err('Enter a player name');
        p.n = n; p.l = String(m.level || p.l).slice(0, 20); if (p.k !== 'L') p.p = Math.max(0, Number(m.price) || 0);
        S.undo = null; lg('Edited player ' + n + ' in ' + t.name); break; }
      case 'setBg': { const u = String(m.url || '').trim(); if (u && !/^https:\/\/[^\s'"()]+$/.test(u)) return err('Use a full https:// image link'); S.bg = u; break; }
      case 'setTiers': { const T = Array.isArray(m.tiers) ? m.tiers.slice(0, 4) : []; if (T.length !== 4) return;
        const out = []; for (let i = 0; i < 4; i++) { const t = T[i]; const gif = String(t.gif || '').trim(); if (gif && !/^https:\/\/[^\s'"()]+$/.test(gif)) return err('GIF must be a full https:// link');
          out.push({ max: i === 3 ? 1e9 : Math.max(0, Number(t.max) || 0), label: String(t.label || '').slice(0, 24) || 'SOLD', gif }); }
        for (let i = 1; i < 3; i++) if (out[i].max <= out[i - 1].max) return err('Price limits must increase'); S.tiers = out; lg('Celebrations updated'); break; }
      case 'setMeta': S.title = String(m.title || '').trim().slice(0, 50) || LG.title; S.auctioneer = String(m.auctioneer || '').trim().slice(0, 40); break;
      case 'setMainLogo': { if (m.logo === null) delete S.mainLogo; else if (typeof m.logo === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(m.logo) && m.logo.length < 110000) S.mainLogo = m.logo; else return err('Logo too large or not PNG/JPG'); break; }
      case 'editPool': { if (S.status !== 'idle') return err('Edit players between auctions (while idle)'); const p = S.pool.find(x => x.id === m.id) || S.unsold.find(x => x.id === m.id); if (!p) return;
        const n = String(m.name || '').trim().slice(0, 40); if (!n) return err('Enter a player name'); p.n = n; p.l = String(m.level || p.l).slice(0, 20); p.b = Math.max(10, Number(m.base) || p.b); lg('Edited pool player: ' + n); break; }
      case 'setLast': { const p = S.pool.find(x => x.id === m.id); if (!p) return; p.last = Math.max(0, ...S.pool.map(x => x.last || 0)) + 1; break; }
      case 'setTarget': { const p = S.pool.find(x => x.id === m.id), n = Math.round(Number(m.pos)); if (!p || !(n >= 1)) return err('Enter a position of 1 or more'); p.target = n; delete p.last; break; }
      case 'clearTarget': { const p = S.pool.find(x => x.id === m.id); if (p) delete p.target; break; }
      case 'clearLast': { const p = S.pool.find(x => x.id === m.id); if (p) delete p.last; break; }
      case 'cancelNext': S.nextAt = 0; break;
      case 'newPin': if (PINS[m.team]) PINS[m.team] = newPin(); break;
      case 'reset': S = null; PINS = {}; break;
      default: return;
    }
    if (S) done(); else { try { fs.unlink(DATA, () => {}); } catch (e) {} broadcast(); }
  });
});

load();
setInterval(tick, 250);
server.listen(PORT, () => console.log('CNL auction on :' + PORT + ' host id=' + HOST_ID + (HOST_PASS === 'change-me' ? ' (DEFAULT PASSWORD - set HOST_PASS!)' : '')));

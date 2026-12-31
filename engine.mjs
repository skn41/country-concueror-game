import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const TICK_MS = 3000;
export const MAX_PLAYERS = 8;
export const ROOM_TTL_MS = 6 * 60 * 60 * 1000;
export const MAX_ARMY = 10_000_000;
export const COSTS = Object.freeze({ training: 150, base: 300, city: 250, factory: 350, port: 200, ship: 400, missile: 500, fort: 250, shield: 350 });
const COLORS = ['#6ccf91', '#ff8585', '#6cbfff', '#c7a0ff', '#ffb86b', '#79dfdc', '#f08bc4', '#d9e883'];
const BOT_NAMES = ['Atlas', 'Nova', 'Orion', 'Vega', 'Titan', 'Comet', 'Phoenix'];
const NAMES = ['Canada','United States','Mexico','Brazil','Argentina','United Kingdom','France','Germany','Spain','Italy','Norway','Russia','Turkey','Egypt','Nigeria','South Africa','India','China','Japan','South Korea','Indonesia','Australia','New Zealand','Saudi Arabia','Iran','Pakistan','Thailand','Vietnam','Kenya','Morocco','Sweden','Poland','Ukraine','Peru','Chile','Colombia','Cuba','Iceland','Greece','Mongolia'];
// Country capitals projected onto the equirectangular 1000x600 world map.
const COORDS = [[289.7,148.6],[286,170.3],[224.6,235.2],[367,352.6],[337.8,415.3],[499.6,128.3],[506.5,137.1],[537.2,124.9],[489.7,165.3],[534.7,160.3],[529.9,100.3],[604.5,114.1],[591.3,166.9],[586.8,199.9],[520.8,269.8],[578.4,385.8],[714.5,204.6],[823.4,167],[888,181],[852.7,174.8],[796.8,320.7],[914.2,417.6],[985.5,437.6],[629.7,217.6],[642.7,181],[702.9,187.7],[779.2,254.1],[794,229.9],[602.3,304.3],[481,186.6],[550.2,102.2],[558.4,125.9],[584.8,131.8],[286,340.2],[303.7,411.5],[294.2,284.3],[271.2,223],[439,86.2],[565.9,173.4],[797,140.4]];
const dist = (a, b) => Math.hypot(Math.min(Math.abs(a.x - b.x), 1000 - Math.abs(a.x - b.x)), a.y - b.y);
const CONTINENTS = { 'North America': [[0,1,2,36], 40], 'South America': [[3,4,33,34,35], 60], Europe: [[5,6,7,8,9,10,30,31,32,37,38], 120], Asia: [[11,12,16,17,18,19,20,23,24,25,26,27,39], 150], Africa: [[13,14,15,28,29], 60], Oceania: [[21,22], 25] };
const points = COORDS.map(([x, y]) => ({ x, y }));
const near = points.map(() => new Set());
const link = (a, b) => { near[a].add(b); near[b].add(a); };
points.forEach((p, i) => points.map((q, j) => j).filter(j => j !== i).sort((a, b) => dist(p, points[a]) - dist(p, points[b])).slice(0, 3).forEach(j => link(i, j)));
// Join any isolated clusters so every country can be reached over land.
for (const seen = new Set([0]); seen.size < 40;) {
  for (const i of seen) for (const j of near[i]) seen.add(j);
  if (seen.size === 40) break;
  let best;
  for (const i of seen) for (let j = 0; j < 40; j++) if (!seen.has(j) && (!best || dist(points[i], points[j]) < best[0])) best = [dist(points[i], points[j]), i, j];
  if (best) { link(best[1], best[2]); seen.add(best[2]); }
}
export const COUNTRIES = NAMES.map((name, id) => Object.freeze({ id, name, ...points[id], near: [...near[id]] }));
export const CONFIG = Object.freeze({ countries: COUNTRIES, costs: COSTS, maxPlayers: MAX_PLAYERS, tickMs: TICK_MS, maxArmy: MAX_ARMY });

export class GameError extends Error {
  constructor(message, status = 400) { super(message); this.name = 'GameError'; this.status = status; }
}
function check(condition, message, status = 400) { if (!condition) throw new GameError(message, status); }
function integer(value, min, max, label) {
  check(Number.isSafeInteger(value) && value >= min && value <= max, `${label} must be a whole number from ${min} to ${max}.`);
  return value;
}
function text(value, max, label, fallback) {
  check(value === undefined || typeof value === 'string', `${label} must be text.`);
  const result = (value ?? fallback ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  check(result.length > 0 && result.length <= max, `${label} must be 1-${max} characters.`);
  return result;
}
function difficulty(value = 'normal') { check(['easy', 'normal', 'hard'].includes(value), 'Choose easy, normal, or hard AI.'); return value; }
function startCountry(value = null) { return value === null ? null : integer(value, 0, COUNTRIES.length - 1, 'Starting country'); }
function hash(token) { return createHash('sha256').update(token).digest(); }
function world() { return COUNTRIES.map(c => ({ ...c, owner: null, army: 40, buildings: [] })); }
function land(room, player) { return room.territories.filter(t => t.owner === player.id); }
function structures(room, player) {
  const result = Object.fromEntries(Object.keys(COSTS).map(key => [key, 0]));
  for (const t of land(room, player)) for (const b of t.buildings) result[b]++;
  return result;
}
function strength(room, player) {
  const b = structures(room, player);
  return 1 + (b.base ? Math.max(1, player.baseLevel) * 0.2 : 0) + Math.min(b.ship, 5) * 0.1;
}
function income(room, player) {
  const b = structures(room, player);
  const owned = new Set(land(room, player).map(t => t.id));
  const bonus = Object.values(CONTINENTS).reduce((sum, [ids, value]) => sum + (ids.every(i => owned.has(i)) ? value : 0), 0);
  return owned.size * 20 + b.training * 40 + b.city * 30 + b.factory * 60 + b.port * 20 + bonus;
}
function log(room, message) {
  room.log.unshift({ id: ++room.logId, tick: room.tick, message });
  room.log.length = Math.min(room.log.length, 40);
}
function target(room, id) { return room.territories[integer(id, 0, COUNTRIES.length - 1, 'Territory')]; }
function spend(player, amount) { check(player.army >= amount, `You need ${amount} reserve soldiers.`); player.army -= amount; }
function alivePlayer(room, player) { check(room.status === 'running', 'This match is not running.'); check(!player.eliminated && !player.left, 'You have been eliminated. You can still watch the match.'); }
function finishCheck(room) {
  if (room.status !== 'running') return;
  for (const p of room.players) {
    if (!p.eliminated && land(room, p).length === 0) {
      p.eliminated = true; p.army = 0;
      log(room, `${p.name} has been eliminated.`);
    }
  }
  const alive = room.players.filter(p => !p.eliminated && !p.left);
  if (alive.length <= 1) {
    room.status = 'finished'; room.winnerId = alive[0]?.id ?? null;
    log(room, alive.length ? `${alive[0].name} wins the world!` : 'The match ended without a winner.');
  }
}
function source(room, player, t) {
  return land(room, player).filter(o => o.near.includes(t.id) || (o.buildings.includes('port') && dist(o, t) < 300)).sort((a, b) => dist(a, t) - dist(b, t))[0];
}
function attack(room, player, territoryId, amount) {
  alivePlayer(room, player);
  const t = target(room, territoryId);
  check(t.owner !== player.id, 'Use Reinforce for your own territory.');
  integer(amount, 1, MAX_ARMY, 'Soldiers');
  check(amount <= player.army, 'You cannot send more soldiers than you have in reserve.');
  const from = source(room, player, t);
  check(from, 'Out of reach. Attack a neighbor, or build a port for sea routes.');
  check(!(t.hot > room.tick), 'That country is still irradiated.');
  player.army -= amount;
  room.marches.push({ kind: 'army', owner: player.id, from: from.id, to: t.id, amount, power: strength(room, player), at: room.tick + (dist(from, t) > 150 ? 2 : 1) });
}
function arrive(room, m) {
  const p = room.players.find(x => x.id === m.owner), t = room.territories[m.to];
  if (!p || p.eliminated || p.left) return;
  const foe = room.players.find(x => x.id === t.owner);
  if (m.kind !== 'army') {
    if (t.owner === null || t.owner === p.id) return;
    if (t.buildings.includes('shield')) { t.buildings.splice(t.buildings.indexOf('shield'), 1); log(room, `Air defense over ${t.name} stopped a missile!`); }
    else if (m.kind === 'bomb') { t.army = Math.ceil(t.army / 2); log(room, `${p.name} bombed ${t.name}: half the garrison is gone.`); }
    else if (land(room, foe).length > 1) { t.owner = null; t.army = 0; t.hot = room.tick + 10; foe.grudge = p.id; log(room, `${p.name} nuked ${t.name}! It is unusable for 30 seconds.`); }
    return;
  }
  if (t.owner === p.id) { t.army += m.amount; return; }
  if (t.hot > room.tick) { p.army += m.amount; return; }
  const wall = t.buildings.includes('fort') ? 1.5 : 1, damage = Math.floor(m.amount * m.power), defense = Math.ceil(t.army * wall);
  if (foe) foe.grudge = p.id;
  if (damage > defense) {
    t.owner = p.id; t.army = Math.max(1, m.amount - Math.ceil(defense / m.power));
    log(room, `${p.name} captured ${t.name} with ${t.army} survivors.`);
  } else { t.army = Math.max(0, t.army - Math.floor(damage / wall)); log(room, `${p.name}'s attack on ${t.name} failed.`); }
}
function worldTurn(room, rng) {
  const due = room.marches.filter(m => m.at <= room.tick);
  room.marches = room.marches.filter(m => m.at > room.tick);
  for (const m of due) { arrive(room, m); finishCheck(room); }
  if (room.status !== 'running') return;
  if (room.tick % 20 === 0) {
    const alive = room.players.filter(p => !p.eliminated && !p.left), p = alive[Math.floor(rng() * alive.length)], kind = Math.floor(rng() * 3);
    if (kind === 0) { p.army += 300; log(room, `OIL BOOM: ${p.name} gains 300 reserves.`); }
    else if (kind === 1) { const own = land(room, p), t = own[Math.floor(rng() * own.length)]; t.army = Math.ceil(t.army / 2); log(room, `REBELLION in ${t.name}: its garrison is halved.`); }
    else { for (const t of room.territories) if (t.owner) t.army = Math.ceil(t.army * 0.8); log(room, 'PANDEMIC: every garrison loses 20%.'); }
  }
  const leader = room.players.find(p => !p.eliminated && land(room, p).length >= 25);
  if (!leader) room.claim = null;
  else if (room.claim?.id !== leader.id) { room.claim = { id: leader.id, at: room.tick + 20 }; log(room, `${leader.name} holds 25 countries. Stop them within 60 seconds!`); }
  else if (room.tick >= room.claim.at) { room.status = 'finished'; room.winnerId = leader.id; log(room, `${leader.name} wins by domination!`); }
}
function build(room, player, territoryId, type) {
  alivePlayer(room, player);
  check(typeof type === 'string' && Object.hasOwn(COSTS, type), 'Unknown building.');
  const t = target(room, territoryId);
  check(t.owner === player.id, 'Select one of your own territories to build.');
  check(!t.buildings.includes(type), 'This territory already has that building.');
  if (type === 'ship') check(t.buildings.includes('port'), 'Build a port in this territory first.');
  check(t.buildings.length < 2, 'Only two buildings fit in one country.');
  spend(player, COSTS[type]); t.buildings.push(type);
  log(room, `${player.name} built ${type} in ${t.name}.`);
}
function upgrade(room, player) {
  alivePlayer(room, player);
  check(structures(room, player).base > 0, 'Build an army base first.');
  check(player.baseLevel < 5, 'Your army base is already at maximum level.');
  spend(player, 250 * (player.baseLevel + 1)); player.baseLevel++;
  log(room, `${player.name} upgraded their army to level ${player.baseLevel}.`);
}
function reinforce(room, player, territoryId, amount, withdraw = false) {
  alivePlayer(room, player);
  const t = target(room, territoryId); integer(amount, 1, MAX_ARMY, 'Soldiers');
  check(t.owner === player.id, 'This territory is not yours.');
  if (withdraw) {
    check(amount < t.army, 'Leave at least one soldier in the garrison.');
    check(player.army + amount <= MAX_ARMY, 'Reserve limit reached.');
    t.army -= amount; player.army += amount;
  } else {
    check(t.army + amount <= MAX_ARMY, 'Garrison limit reached.');
    spend(player, amount); t.army += amount;
  }
  log(room, `${player.name} ${withdraw ? 'withdrew' : 'sent'} ${amount} soldiers ${withdraw ? 'from' : 'to'} ${t.name}.`);
}
function missile(room, player, territoryId, nuclear) {
  alivePlayer(room, player);
  check(typeof nuclear === 'boolean', 'Choose a bomb type.');
  check(structures(room, player).missile > 0, 'Build a missile launcher first.');
  check(!(player.cooldown > room.tick), 'Launchers are reloading.');
  const t = target(room, territoryId);
  check(t.owner !== null && t.owner !== player.id, 'Choose an occupied enemy territory.');
  const foe = room.players.find(p => p.id === t.owner);
  check(!nuclear || land(room, foe).length > 1, 'You cannot nuke a commander\'s last country.');
  spend(player, nuclear ? 800 : 300);
  player.cooldown = room.tick + 5;
  room.marches.push({ kind: nuclear ? 'nuke' : 'bomb', owner: player.id, from: land(room, player)[0].id, to: t.id, at: room.tick + 2 });
  log(room, `WARNING: ${player.name} launched a ${nuclear ? 'nuclear strike' : 'bomb'} at ${t.name}!`);
}
function botTurn(room, player, rng) {
  if (player.eliminated || room.status !== 'running') return;
  const ai = {
    easy: { every: 4, attacks: 1, maxBase: 1, grace: 40, missiles: false },
    normal: { every: 2, attacks: 1, maxBase: 2, grace: 20, missiles: false },
    hard: { every: 1, attacks: 2, maxBase: 4, grace: 0, missiles: true }
  }[room.difficulty];
  if (room.tick % ai.every !== 0) return;
  const owned = land(room, player), has = structures(room, player), style = ['aggressive', 'defensive', 'vengeful'][COLORS.indexOf(player.color) % 3];
  const plan = style === 'defensive' ? ['factory', 'fort', 'shield', 'city', 'training'] : ['base', 'factory', 'training', 'port', 'missile', 'city', 'ship'];
  const type = plan.find(k => has[k] < (k === 'factory' || k === 'city' ? 4 : 1));
  const site = type && owned.find(t => t.buildings.length < 2 && !t.buildings.includes(type) && (type !== 'ship' || t.buildings.includes('port')));
  if (site && player.army > COSTS[type] + 200) build(room, player, site.id, type);
  else if (has.base && player.baseLevel < ai.maxBase && player.army > 250 * (player.baseLevel + 1) + 500) upgrade(room, player);
  const enemies = room.territories.filter(t => t.owner && t.owner !== player.id);
  if (ai.missiles && has.missile && enemies.length && !(player.cooldown > room.tick) && player.army > 900) missile(room, player, enemies.sort((a, b) => b.army - a.army)[0].id, false);
  const power = strength(room, player);
  const score = t => t.army + (t.owner === null ? 0 : style === 'aggressive' ? -60 : 40) - (style === 'vengeful' && t.owner === player.grudge ? 150 : 0);
  const options = room.territories.filter(t => t.owner !== player.id && (room.tick >= ai.grace || !room.players.some(p => p.id === t.owner && !p.isAI)) && !(t.hot > room.tick) && !room.marches.some(m => m.owner === player.id && m.to === t.id) && source(room, player, t)).sort((a, b) => score(a) - score(b));
  for (const t of options.slice(0, ai.attacks)) {
    const amount = Math.ceil((t.army * (t.buildings.includes('fort') ? 1.5 : 1) * (1.2 + rng() * 0.5) + 10) / power);
    if (amount <= player.army) attack(room, player, t.id, amount);
  }
}
function newPlayer(name, isAI, color, now, country = null) {
  const token = isAI ? null : randomBytes(32).toString('base64url');
  return {
    token,
    player: {
      id: randomBytes(8).toString('hex'), name, isAI, color, tokenHash: token ? hash(token) : null,
      army: 0, baseLevel: 0, startId: country, eliminated: false, left: false,
      lastSeenAt: now, requests: new Set(), rateAt: now, rateCount: 0,
    },
  };
}

export class GameService {
  constructor({ clock = Date.now, rng = Math.random, maxRooms = 100 } = {}) {
    this.clock = clock; this.rng = rng; this.maxRooms = maxRooms; this.rooms = new Map();
  }
  cleanup() {
    const now = this.clock();
    for (const [code, room] of this.rooms) if (now - room.lastActiveAt > ROOM_TTL_MS) this.rooms.delete(code);
  }
  room(code) {
    check(typeof code === 'string' && /^[A-Z2-9]{8}$/.test(code), 'Invalid room code.', 404);
    const room = this.rooms.get(code);
    check(room && this.clock() - room.lastActiveAt <= ROOM_TTL_MS, 'Room not found. It may have expired, or the free server restarted. Create a new room.', 404);
    return room;
  }
  create(data) {
    check(data && typeof data === 'object' && !Array.isArray(data), 'Expected a JSON object.');
    const mode = data.mode ?? 'friends'; check(['solo', 'friends'].includes(mode), 'Unknown game mode.');
    const name = text(data.name, 24, 'Commander name', 'Commander');
    const roomName = text(data.roomName, 40, 'Room name', mode === 'solo' ? 'Solo campaign' : 'World conquest');
    const botCount = integer(data.bots ?? (mode === 'solo' ? 3 : 1), mode === 'solo' ? 1 : 0, mode === 'solo' ? 7 : 6, 'AI players');
    const level = difficulty(data.difficulty), country = startCountry(data.country);
    this.cleanup(); check(this.rooms.size < this.maxRooms, 'The free server is full. Try again after an unused room expires.', 503);
    let code;
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    do { code = [...randomBytes(8)].map(n => alphabet[n % alphabet.length]).join(''); } while (this.rooms.has(code));
    const now = this.clock(), host = newPlayer(name, false, COLORS[0], now, country);
    const room = {
      code, name: roomName, mode, difficulty: level, status: 'lobby', hostId: host.player.id,
      players: [host.player], territories: world(), winnerId: null, version: 1, tick: 0,
      marches: [], claim: null, nextTickAt: now + TICK_MS, lastActiveAt: now, log: [], logId: 0,
    };
    for (let i = 0; i < botCount; i++) this.addBot(room);
    log(room, `${name} created the room.`);
    this.rooms.set(code, room);
    if (mode === 'solo') this.start(room);
    return { code, playerId: host.player.id, token: host.token, state: this.snapshot(room, host.player) };
  }
  join(code, data) {
    const room = this.room(code);
    check(room.mode === 'friends', 'Solo campaigns cannot be joined.', 403);
    check(room.status === 'lobby', 'This match has started. Ask the host to start a new lobby.', 409);
    check(room.players.length < MAX_PLAYERS, 'This room is full. Ask the host to remove an AI player.', 409);
    const name = text(data.name, 24, 'Commander name', 'Commander');
    check(!room.players.some(p => p.name.toLowerCase() === name.toLowerCase()), 'That name is already used in this room.');
    const color = COLORS.find(c => !room.players.some(p => p.color === c));
    const joined = newPlayer(name, false, color, this.clock());
    room.players.push(joined.player); room.lastActiveAt = this.clock(); room.version++;
    this.ensureHost(room); log(room, `${name} joined the room.`);
    return { code, playerId: joined.player.id, token: joined.token, state: this.snapshot(room, joined.player) };
  }
  authenticate(room, token) {
    check(typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token), 'Your player session is missing. Join or create a room again.', 401);
    const digest = hash(token);
    const player = room.players.find(p => p.tokenHash && !p.left && timingSafeEqual(p.tokenHash, digest));
    check(player, 'Your player session is no longer valid.', 401);
    return player;
  }
  prepare(room, player) {
    const now = this.clock();
    if (room.status === 'running') {
      if (now - room.lastActiveAt > 30_000) {
        // No offline catch-up attacks: unattended games pause until a human returns.
        room.nextTickAt = now + TICK_MS;
      } else {
        let steps = 0;
        while (now >= room.nextTickAt && steps++ < 10 && room.status === 'running') {
          room.nextTickAt += TICK_MS; room.tick++; room.version++;
          for (const p of room.players) if (!p.eliminated && !p.left) p.army = Math.min(MAX_ARMY, p.army + income(room, p));
          worldTurn(room, this.rng);
          const bots = room.players.filter(p => p.isAI && !p.eliminated);
          // Rotate AI order so the same bot does not always get the first move.
          const shift = bots.length ? room.tick % bots.length : 0;
          for (const p of [...bots.slice(shift), ...bots.slice(0, shift)]) botTurn(room, p, this.rng);
          finishCheck(room);
        }
      }
    }
    player.lastSeenAt = now; room.lastActiveAt = now; this.ensureHost(room);
  }
  ensureHost(room) {
    const now = this.clock(), host = room.players.find(p => p.id === room.hostId && !p.left);
    if (host && now - host.lastSeenAt <= 60_000) return;
    const replacement = room.players.find(p => !p.isAI && !p.left && now - p.lastSeenAt <= 30_000);
    if (replacement && replacement.id !== room.hostId) {
      room.hostId = replacement.id; room.version++;
      log(room, `${replacement.name} is now the host.`);
    }
  }
  state(code, token) {
    const room = this.room(code), player = this.authenticate(room, token);
    this.prepare(room, player); return { state: this.snapshot(room, player) };
  }
  addBot(room) {
    check(room.players.length < MAX_PLAYERS, 'Rooms support at most eight players.');
    const name = BOT_NAMES.map(n => `AI ${n}`).find(n => !room.players.some(p => p.name === n)) ?? 'AI Commander';
    const color = COLORS.find(c => !room.players.some(p => p.color === c));
    room.players.push(newPlayer(name, true, color, this.clock()).player);
  }
  start(room) {
    check(room.players.length >= 2, 'Add an AI player or wait for a friend before starting.');
    room.territories = world(); room.tick = 0; room.winnerId = null; room.marches = []; room.claim = null;
    for (const p of room.players) { p.cooldown = 0; p.grudge = null; }
    const reserved = new Set(room.players.filter(p => p.startId !== null).map(p => p.startId));
    const assigned = [];
    for (const p of room.players) {
      let chosen = p.startId;
      if (chosen === null) {
        const available = room.territories.filter(t => !reserved.has(t.id));
        if (!assigned.length) chosen = available[Math.floor(this.rng() * available.length)].id;
        else chosen = available.sort((a, b) => {
          const distance = t => Math.min(...assigned.map(id => Math.hypot(t.x - room.territories[id].x, t.y - room.territories[id].y)));
          return distance(b) - distance(a);
        })[0].id;
      }
      reserved.add(chosen); assigned.push(chosen);
      p.army = 900; p.baseLevel = 0; p.eliminated = false; p.left = false;
      const t = room.territories[chosen]; t.owner = p.id; t.army = 100;
    }
    room.status = 'running'; room.nextTickAt = this.clock() + TICK_MS; room.lastActiveAt = this.clock(); room.version++;
    log(room, 'The conquest begins! Each commander has 900 reserves and a 100-soldier garrison.');
  }
  action(code, token, data) {
    const room = this.room(code), player = this.authenticate(room, token);
    check(data && typeof data === 'object' && !Array.isArray(data), 'Expected a JSON object.');
    check(typeof data.requestId === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(data.requestId), 'A unique requestId is required.');
    this.prepare(room, player);
    if (player.requests.has(data.requestId)) return { state: this.snapshot(room, player) };
    const now = this.clock();
    if (now - player.rateAt >= 1000) { player.rateAt = now; player.rateCount = 0; }
    check(player.rateCount++ < 8, 'Too many commands. Try again in a moment.', 429);
    const hostOnly = () => check(room.hostId === player.id, 'Only the room host can do that.', 403);
    const lobbyOnly = () => check(room.status === 'lobby', 'This command is only available in the lobby.', 409);
    switch (data.action) {
      case 'country': {
        lobbyOnly(); const country = startCountry(data.country);
        check(country === null || !room.players.some(p => p.id !== player.id && p.startId === country), 'Another commander chose that country.');
        player.startId = country; break;
      }
      case 'difficulty': hostOnly(); lobbyOnly(); room.difficulty = difficulty(data.difficulty); break;
      case 'add_bot': hostOnly(); lobbyOnly(); this.addBot(room); log(room, 'An AI commander joined.'); break;
      case 'remove_bot': {
        hostOnly(); lobbyOnly(); const bot = room.players.find(p => p.id === data.playerId && p.isAI);
        check(bot, 'AI player not found.'); room.players = room.players.filter(p => p !== bot); log(room, `${bot.name} left.`); break;
      }
      case 'start': hostOnly(); lobbyOnly(); this.start(room); break;
      case 'attack': attack(room, player, data.target, data.amount, now); break;
      case 'build': build(room, player, data.target, data.building); break;
      case 'upgrade': upgrade(room, player); break;
      case 'reinforce': reinforce(room, player, data.target, data.amount); break;
      case 'withdraw': reinforce(room, player, data.target, data.amount, true); break;
      case 'missile': missile(room, player, data.target, data.nuclear, now); break;
      case 'rematch': {
        hostOnly(); check(room.status === 'finished', 'Finish this match before starting a rematch.');
        room.players = room.players.filter(p => !p.left);
        for (const p of room.players) { p.eliminated = false; p.army = 0; p.baseLevel = 0; }
        room.status = 'lobby'; room.territories = world(); room.winnerId = null; room.tick = 0;
        log(room, 'Rematch lobby opened. Choose countries, then start.');
        if (room.mode === 'solo') this.start(room);
        break;
      }
      case 'leave': {
        if (room.status === 'lobby') room.players = room.players.filter(p => p !== player);
        else {
          for (const t of land(room, player)) t.owner = null;
          player.left = true; player.eliminated = true; player.army = 0; finishCheck(room);
        }
        log(room, `${player.name} left the room.`);
        if (!room.players.some(p => !p.isAI && !p.left)) this.rooms.delete(code);
        else if (room.hostId === player.id) {
          room.hostId = room.players.find(p => !p.isAI && !p.left).id;
          log(room, 'Host controls transferred to the next human player.');
        }
        room.version++; return { left: true };
      }
      default: throw new GameError('Unknown command.');
    }
    player.requests.add(data.requestId);
    if (player.requests.size > 100) player.requests.delete(player.requests.values().next().value);
    room.version++; return { state: this.snapshot(room, player) };
  }
  snapshot(room, viewer) {
    const now = this.clock();
    return {
      code: room.code, name: room.name, mode: room.mode, difficulty: room.difficulty,
      status: room.status, hostId: room.hostId, yourId: viewer.id, winnerId: room.winnerId,
      version: room.version, tick: room.tick,
      players: room.players.map(p => {
        const buildings = structures(room, p);
        return {
          id: p.id, name: p.name, isAI: p.isAI, color: p.color, reserve: p.army,
          land: land(room, p).length, training: buildings.training, buildings,
          baseLevel: p.baseLevel, power: strength(room, p), income: income(room, p),
          eliminated: p.eliminated, left: p.left, startId: p.startId,
          connected: p.isAI || (!p.left && now - p.lastSeenAt < 15_000),
        };
      }),
      territories: room.territories.map(t => ({ ...t, buildings: [...t.buildings] })),
      marches: room.marches.map(m => ({ ...m })), claim: room.claim,
      log: room.log.map(e => ({ ...e })),
    };
  }
}

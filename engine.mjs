import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const TICK_MS = 3000;
export const MAX_PLAYERS = 8;
export const ROOM_TTL_MS = 6 * 60 * 60 * 1000;
export const MAX_ARMY = 10_000_000;
export const COSTS = Object.freeze({ training: 150, base: 300, city: 250, factory: 350, port: 200, ship: 400, missile: 500 });
const COLORS = ['#6ccf91', '#ff8585', '#6cbfff', '#c7a0ff', '#ffb86b', '#79dfdc', '#f08bc4', '#d9e883'];
const BOT_NAMES = ['Atlas', 'Nova', 'Orion', 'Vega', 'Titan', 'Comet', 'Phoenix'];
const NAMES = ['Canada','United States','Mexico','Brazil','Argentina','United Kingdom','France','Germany','Spain','Italy','Norway','Russia','Turkey','Egypt','Nigeria','South Africa','India','China','Japan','South Korea','Indonesia','Australia','New Zealand','Saudi Arabia','Iran','Pakistan','Thailand','Vietnam','Kenya','Morocco','Sweden','Poland','Ukraine','Peru','Chile','Colombia','Cuba','Iceland','Greece','Mongolia'];
// Country capitals projected onto the equirectangular 1000x600 world map.
const COORDS = [[289.7,148.6],[286,170.3],[224.6,235.2],[367,352.6],[337.8,415.3],[499.6,128.3],[506.5,137.1],[537.2,124.9],[489.7,165.3],[534.7,160.3],[529.9,100.3],[604.5,114.1],[591.3,166.9],[586.8,199.9],[520.8,269.8],[578.4,385.8],[714.5,204.6],[823.4,167],[888,181],[852.7,174.8],[796.8,320.7],[914.2,417.6],[985.5,437.6],[629.7,217.6],[642.7,181],[702.9,187.7],[779.2,254.1],[794,229.9],[602.3,304.3],[481,186.6],[550.2,102.2],[558.4,125.9],[584.8,131.8],[286,340.2],[303.7,411.5],[294.2,284.3],[271.2,223],[439,86.2],[565.9,173.4],[797,140.4]];
export const COUNTRIES = NAMES.map((name, id) => Object.freeze({ id, name, x: COORDS[id][0], y: COORDS[id][1] }));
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
  return (b.base ? Math.max(1, player.baseLevel * 2) : 1) + Math.min(b.ship, 5) * 0.1;
}
function income(room, player) {
  const b = structures(room, player);
  return land(room, player).length * 20 + b.training * 100 + b.city * 25 + b.factory * 50 + b.port * 15;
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
function attack(room, player, territoryId, amount, now) {
  alivePlayer(room, player);
  const t = target(room, territoryId);
  check(t.owner !== player.id, 'Use Reinforce for your own territory.');
  check(now >= room.captureReadyAt, `A territory was just occupied. You can attack again in ${Math.ceil((room.captureReadyAt - now) / 1000)} seconds.`);
  integer(amount, 1, MAX_ARMY, 'Soldiers');
  check(amount <= player.army, 'You cannot send more soldiers than you have in reserve.');
  const power = strength(room, player), damage = Math.floor(amount * power), defense = t.army;
  player.army -= amount;
  if (damage > defense) {
    t.owner = player.id;
    t.army = Math.max(1, amount - Math.ceil(defense / power));
    room.captureReadyAt = now + 2000;
    log(room, `${player.name} captured ${t.name} with ${t.army} survivors.`);
  } else {
    t.army -= damage;
    log(room, `${player.name}'s attack on ${t.name} failed. Defense: ${t.army}.`);
  }
  finishCheck(room);
}
function build(room, player, territoryId, type) {
  alivePlayer(room, player);
  check(typeof type === 'string' && Object.hasOwn(COSTS, type), 'Unknown building.');
  const t = target(room, territoryId);
  check(t.owner === player.id, 'Select one of your own territories to build.');
  check(!t.buildings.includes(type), 'This territory already has that building.');
  if (type === 'ship') check(t.buildings.includes('port'), 'Build a port in this territory first.');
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
function missile(room, player, territoryId, nuclear, now) {
  alivePlayer(room, player);
  check(typeof nuclear === 'boolean', 'Choose a bomb type.');
  check(structures(room, player).missile > 0, 'Build a missile launcher first.');
  check(now >= player.missileReadyAt, 'Your launcher is cooling down.');
  const t = target(room, territoryId);
  check(t.owner !== null && t.owner !== player.id, 'Choose an occupied enemy territory to neutralize.');
  spend(player, nuclear ? 800 : 300);
  const formerOwner = room.players.find(p => p.id === t.owner);
  t.owner = null;
  t.army = 0;
  player.missileReadyAt = now + 15_000;
  log(room, `${player.name} launched a ${nuclear ? 'nuclear strike' : 'bomb'} on ${t.name}; it is now neutral and can be claimed.`);
  if (formerOwner) finishCheck(room);
}
function botTurn(room, player, rng, now) {
  if (player.eliminated || room.status !== 'running') return;
  if (room.difficulty === 'easy' && room.tick % 2 !== 0) return;
  let owned = land(room, player), b = structures(room, player);
  const emptyTraining = owned.find(t => !t.buildings.includes('training'));
  if (emptyTraining && b.training < 4 && player.army >= 240) {
    build(room, player, emptyTraining.id, 'training');
  } else if (!b.base && player.army > 650) {
    build(room, player, owned[0].id, 'base');
  } else if (b.base && player.baseLevel < (room.difficulty === 'hard' ? 5 : 3) && player.army > 250 * (player.baseLevel + 1) + 450) {
    upgrade(room, player);
  } else if (player.army > 1200) {
    const city = owned.find(t => !t.buildings.includes('city'));
    if (city) build(room, player, city.id, 'city');
  }
  // Bots pay the same costs and use the same combat functions as human players.
  owned = land(room, player);
  const weakest = owned.reduce((a, t) => t.army < a.army ? t : a, owned[0]);
  if (weakest.army < 80 && player.army > 350 && rng() < 0.45) {
    reinforce(room, player, weakest.id, Math.min(120 - weakest.army, Math.floor(player.army / 4)));
  }
  if (now < room.captureReadyAt) return;
  const power = strength(room, player);
  const candidates = room.territories.filter(t => t.owner !== player.id && Math.ceil((t.army + 35) / power) < player.army * 0.7);
  if (!candidates.length) return;
  const score = t => {
    const distance = Math.min(...owned.map(o => Math.hypot(o.x - t.x, o.y - t.y)));
    const enemyBias = t.owner === null ? 0 : (room.difficulty === 'hard' ? -55 : 35);
    return t.army / power + distance * 0.12 + enemyBias;
  };
  candidates.sort((a, b2) => score(a) - score(b2));
  const choice = candidates[Math.floor(rng() * Math.min(3, candidates.length))];
  const amount = Math.min(player.army, Math.max(65, Math.ceil((choice.army + 45) / power)));
  attack(room, player, choice.id, amount);
}
function newPlayer(name, isAI, color, now, country = null) {
  const token = isAI ? null : randomBytes(32).toString('base64url');
  return {
    token,
    player: {
      id: randomBytes(8).toString('hex'), name, isAI, color, tokenHash: token ? hash(token) : null,
      army: 0, baseLevel: 0, startId: country, eliminated: false, left: false,
      lastSeenAt: now, missileReadyAt: 0, requests: new Set(), rateAt: now, rateCount: 0,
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
      nextTickAt: now + TICK_MS, lastActiveAt: now, captureReadyAt: 0, log: [], logId: 0,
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
          const bots = room.players.filter(p => p.isAI && !p.eliminated);
          // Rotate AI order so the same bot does not always get the first move.
          const shift = bots.length ? room.tick % bots.length : 0;
          for (const p of [...bots.slice(shift), ...bots.slice(0, shift)]) botTurn(room, p, this.rng, now);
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
    room.territories = world(); room.tick = 0; room.winnerId = null; room.captureReadyAt = 0;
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
      p.army = 900; p.baseLevel = 0; p.eliminated = false; p.left = false; p.missileReadyAt = 0;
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
        room.status = 'lobby'; room.territories = world(); room.winnerId = null; room.tick = 0; room.captureReadyAt = 0;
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
      captureCooldown: Math.max(0, Math.ceil((room.captureReadyAt - now) / 1000)),
      players: room.players.map(p => {
        const buildings = structures(room, p);
        return {
          id: p.id, name: p.name, isAI: p.isAI, color: p.color, reserve: p.army,
          land: land(room, p).length, training: buildings.training, buildings,
          baseLevel: p.baseLevel, power: strength(room, p), income: income(room, p),
          eliminated: p.eliminated, left: p.left, startId: p.startId,
          connected: p.isAI || (!p.left && now - p.lastSeenAt < 15_000),
          missileCooldown: Math.max(0, Math.ceil((p.missileReadyAt - now) / 1000)),
        };
      }),
      territories: room.territories.map(t => ({ ...t, buildings: [...t.buildings] })),
      log: room.log.map(e => ({ ...e })),
    };
  }
}

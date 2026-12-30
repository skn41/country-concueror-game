'use strict';
const $ = id => document.getElementById(id);
const SESSION_KEY = 'world-conqueror-session-v1';
const BUILDINGS = {
  fort: ['Fort', '+50% defense here.'],
  shield: ['Air defense', 'Stops one missile.'],
  training: ['Training', '+40 reserves every 3 seconds.'],
  base: ['Army base', 'Unlocks army upgrades.'],
  city: ['City', '+30 reserves every 3 seconds.'],
  factory: ['Factory', '+60 reserves every 3 seconds.'],
  port: ['Port', '+20 reserves every 3 seconds; required for a warship here.'],
  ship: ['Warship', '+0.1 attack multiplier, up to five warships. Requires a local port.'],
  missile: ['Launcher', 'Unlocks bomb and nuclear strikes.'],
};
const canvas = $('world'), ctx = canvas.getContext('2d');
const W = 1000, H = 600;
let config = null, session = null, state = null, selected = null, missileMode = null;
let pollTimer = null, toastTimer = null, homeBusy = false, commandBusy = false, online = true, failures = 0, booting = false;
let worldGeoJSON = null;

function toast(message, error = false) {
  const el = $('toast'); el.textContent = message; el.className = `toast${error ? ' error' : ''}`; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, error ? 8000 : 4500);
}
function showScreen(id) { for (const name of ['home', 'lobby', 'game']) $(name).hidden = name !== id; }
function setConnection(message, error = false) {
  for (const id of ['gameConnection', 'lobbyConnection']) { $(id).textContent = message; $(id).className = `connection${error ? ' error' : ''}`; }
}
function updateHomeButtons() { for (const id of ['playSolo', 'createRoom', 'joinRoom']) $(id).disabled = homeBusy || !config || booting; }
function storeSession() {
  try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(session)); }
  catch { toast('Browser storage is blocked. Refreshing this tab will lose your player session.', true); }
}
function readSession() {
  try {
    const value = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? 'null');
    return value && /^[A-Z2-9]{8}$/.test(value.code) && /^[a-f0-9]{16}$/.test(value.playerId) && /^[A-Za-z0-9_-]{43}$/.test(value.token) ? value : null;
  } catch { return null; }
}
function clearSession(message = '') {
  clearTimeout(pollTimer); session = null; state = null; selected = null; missileMode = null; failures = 0; online = true;
  try { sessionStorage.removeItem(SESSION_KEY); } catch { /* Private browsing can disable storage. */ }
  history.replaceState(null, '', location.pathname); showScreen('home'); updateHomeButtons();
  if (message) toast(message, true);
}
function idempotencyKey() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return [...crypto.getRandomValues(new Uint8Array(16))].map(n => n.toString(16).padStart(2, '0')).join('');
}
async function api(path, { method = 'GET', data, token } = {}) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const headers = { Accept: 'application/json' };
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data), cache: 'no-store', credentials: 'omit', signal: controller.signal });
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) throw new Error('The server is waking up or unavailable. Please reconnect shortly.');
    const result = await response.json();
    if (!response.ok) { const error = new Error(result.error || 'Request failed.'); error.status = response.status; throw error; }
    return result;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Connection timed out. Check the refreshed state before repeating a command.');
    throw error;
  } finally { clearTimeout(timer); }
}
function countryOptions(select, includeRandom = true) {
  const prior = select.value;
  select.replaceChildren();
  if (includeRandom) select.add(new Option('Choose for me', ''));
  for (const c of config.countries) select.add(new Option(c.name, String(c.id)));
  select.value = prior;
}
function homeSettings(mode) {
  const name = $('commanderName').value.trim();
  if (!name) throw new Error('Enter your commander name first.');
  try { localStorage.setItem('world-conqueror-name', name); } catch { /* Name persistence is optional. */ }
  return {
    name, mode, roomName: mode === 'solo' ? 'Solo campaign' : $('roomName').value.trim(),
    bots: Number($(mode === 'solo' ? 'soloBots' : 'partyBots').value),
    country: $('homeCountry').value === '' ? null : Number($('homeCountry').value),
    difficulty: $('homeDifficulty').value,
  };
}
async function enterRoom(mode) {
  if (homeBusy) return;
  homeBusy = true; updateHomeButtons();
  try {
    const settings = homeSettings(mode);
    let result;
    if (mode === 'join') {
      const code = $('joinCode').value.trim().toUpperCase();
      if (!/^[A-Z2-9]{8}$/.test(code)) throw new Error('Enter the full 8-character room code.');
      result = await api(`/api/rooms/${code}/join`, { method: 'POST', data: { name: settings.name } });
    } else result = await api('/api/rooms', { method: 'POST', data: settings });
    session = { code: result.code, playerId: result.playerId, token: result.token }; storeSession();
    history.replaceState(null, '', mode === 'solo' ? location.pathname : `${location.pathname}?room=${result.code}`);
    state = null; selected = null; online = true; failures = 0;
    applyState(result.state); schedulePoll();
  } catch (error) { toast(error.message, true); }
  finally { homeBusy = false; updateHomeButtons(); }
}
function applyState(next) {
  if (!session || next.code !== session.code || next.yourId !== session.playerId) return;
  if (state && next.version < state.version) return;
  if (state?.status === 'lobby' && next.status === 'running') selected = null;
  state = next;
  if (selected === null) selected = state.territories.find(t => t.owner === state.yourId)?.id ?? 0;
  render();
}
function schedulePoll(delay) {
  clearTimeout(pollTimer);
  if (!session) return;
  const wait = delay ?? (document.hidden ? 6000 : state?.status === 'lobby' ? 3000 : 1000);
  pollTimer = setTimeout(poll, wait);
}
async function poll() {
  const active = session;
  if (!active) return;
  if (commandBusy) { schedulePoll(500); return; }
  try {
    const result = await api(`/api/rooms/${active.code}`, { token: active.token });
    if (session?.token !== active.token) return;
    online = true; failures = 0; applyState(result.state);
    setConnection('Connected. Shared state updates approximately every 2 seconds.');
  } catch (error) {
    if (session?.token !== active.token) return;
    if ([401, 404].includes(error.status)) { clearSession(error.message); return; }
    online = false; failures++;
    setConnection('Connection interrupted. Retrying automatically; do not repeat a purchase yet.', true);
    render();
  } finally {
    if (session?.token === active.token) schedulePoll(failures ? Math.min(15_000, 2000 * 2 ** Math.min(failures, 3)) : undefined);
  }
}
async function command(action, payload = {}) {
  if (!session || commandBusy) return;
  const active = session; commandBusy = true; render();
  try {
    const result = await api(`/api/rooms/${active.code}/action`, {
      method: 'POST', token: active.token, data: { action, ...payload, requestId: idempotencyKey() },
    });
    if (session?.token !== active.token) return;
    online = true;
    if (result.left) { clearSession(); return; }
    applyState(result.state);
  } catch (error) {
    if (session?.token !== active.token) return;
    if ([401, 404].includes(error.status)) { clearSession(error.message); return; }
    if (!error.status || error.status >= 500) { online = false; setConnection('Connection interrupted. Retrying automatically.', true); }
    toast(error.message, true);
  } finally {
    commandBusy = false;
    if (session?.token === active.token) { render(); schedulePoll(500); }
  }
}
function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function render() {
  if (!state || !session) return;
  const me = state.players.find(p => p.id === state.yourId);
  if (!me) { clearSession('Your commander is no longer in this room.'); return; }
  if (state.status === 'lobby') { showScreen('lobby'); renderLobby(me); }
  else { showScreen('game'); renderGame(me); }
}
function renderLobby(me) {
  const host = state.hostId === me.id;
  $('lobbyTitle').textContent = state.name; $('lobbyCode').textContent = state.code;
  const nodes = state.players.map(p => {
    const row = el('div', undefined, 'member'); row.style.borderLeftColor = p.color;
    const info = el('div', undefined, 'member-main');
    info.append(el('strong', `${p.name}${p.id === me.id ? ' (you)' : ''}`));
    const role = p.isAI ? 'AI commander' : `${p.id === state.hostId ? 'Room host' : 'Human commander'}${p.connected ? '' : ' / offline'}`;
    const country = p.startId === null ? 'Automatic country' : config.countries[p.startId].name;
    info.append(el('small', `${role} / ${country}`)); row.append(info);
    if (p.isAI && host) { const button = el('button', 'Remove'); button.dataset.remove = p.id; button.disabled = commandBusy || !online; row.append(button); }
    return row;
  });
  $('lobbyMembers').replaceChildren(...nodes);
  const select = $('lobbyCountry');
  for (const option of select.options) option.disabled = option.value !== '' && state.players.some(p => p.id !== me.id && p.startId === Number(option.value));
  if (document.activeElement !== select) select.value = me.startId === null ? '' : String(me.startId);
  select.disabled = commandBusy || !online;
  if (document.activeElement !== $('lobbyDifficulty')) $('lobbyDifficulty').value = state.difficulty;
  $('lobbyDifficulty').disabled = !host || commandBusy || !online;
  $('addBot').hidden = !host; $('addBot').disabled = state.players.length >= config.maxPlayers || commandBusy || !online;
  $('startMatch').hidden = !host; $('startMatch').disabled = state.players.length < 2 || commandBusy || !online;
  $('leaveLobby').disabled = commandBusy;
  $('lobbyHint').textContent = `${state.players.length} / ${config.maxPlayers} commanders. ${host ? 'Start once all your friends have joined. At least two commanders are required.' : 'Choose your country. Waiting for the host to start.'}`;
}
function renderGame(me) {
  $('matchLabel').textContent = `${state.mode === 'solo' ? 'Solo campaign' : state.name} / ${me.name} / ${state.difficulty} AI`;
  $('armyStat').textContent = me.reserve.toLocaleString();
  $('landStat').textContent = `${me.land} / 40`;
  $('incomeStat').textContent = `+${me.income.toLocaleString()}`;
  $('powerStat').textContent = `${Number(me.power.toFixed(1))}x`;
  $('tickLabel').textContent = `TICK ${state.tick}`;
  const winner = state.players.find(p => p.id === state.winnerId);
  const banner = $('gameBanner');
  banner.hidden = state.status !== 'finished' && !me.eliminated;
  banner.textContent = state.status === 'finished'
    ? `${winner?.id === me.id ? 'VICTORY! You' : winner ? winner.name : 'No commander'} ${winner ? 'won the world.' : 'won this match.'} ${state.hostId === me.id ? 'Use Play again to begin a rematch.' : 'The host can open a rematch.'}`
    : 'You have been eliminated. You can watch the rest of the match.';
  $('rematch').hidden = state.status !== 'finished' || state.hostId !== me.id;
  $('rematch').disabled = commandBusy || !online;
  $('leaveGame').disabled = commandBusy;
  $('copyGameInvite').hidden = state.mode === 'solo';
  const select = $('territorySelect');
  if (select.options.length !== state.territories.length) select.replaceChildren(...state.territories.map(t => new Option(t.name, String(t.id))));
  for (const t of state.territories) {
    const owner = state.players.find(p => p.id === t.owner);
    select.options[t.id].textContent = `${t.name} / ${owner ? owner.id === me.id ? 'Yours' : owner.name : 'Neutral'} / ${t.army.toLocaleString()}`;
  }
  if (document.activeElement !== select) select.value = String(selected);
  renderCommands(me); renderScoreboard(me); renderLog(); draw(); feedback();
  if (state.status === 'finished') banner.textContent += ' Highlights: ' + state.log.filter(e => /eliminated|nuked|domination/.test(e.message)).reverse().map(e => `T${e.tick} ${e.message}`).join(' ');
}
function renderCommands(me) {
  const t = state.territories[selected], own = t?.owner === me.id;
  const active = state.status === 'running' && !me.eliminated && !commandBusy && online;
  const info = $('selectedInfo'); info.replaceChildren();
  if (t) {
    const owner = state.players.find(p => p.id === t.owner);
    info.append(el('strong', t.name));
    const ownerLine = el('span', owner ? `${own ? 'Your territory' : owner.name}${owner.isAI ? ' / AI' : ''}` : 'Neutral territory');
    ownerLine.style.color = owner?.color ?? '#f4d35e';
    info.append(ownerLine, el('span', `Garrison: ${t.army.toLocaleString()} soldiers`));
    if (t.buildings.length) info.append(el('span', `Buildings: ${t.buildings.map(b => BUILDINGS[b][0]).join(', ')}`));
  }
  $('attack').textContent = own ? 'Reinforce' : 'Attack';
  $('attack').disabled = !active || !t || me.reserve < 1;
  $('withdraw').hidden = !own;
  $('withdraw').disabled = !active || !own || t.army <= 1;
  for (const button of $('buildings').children) {
    const type = button.dataset.build, built = t?.buildings.includes(type);
    button.classList.toggle('built', !!built);
    button.disabled = !active || !own || built || t.buildings.length >= 2 || me.reserve < config.costs[type] || (type === 'ship' && !t.buildings.includes('port'));
    button.lastElementChild.textContent = built ? 'Built' : `${config.costs[type]} reserves`;
  }
  const upgradeCost = 250 * (me.baseLevel + 1);
  $('upgrade').textContent = me.baseLevel >= 5 ? 'Army base: maximum level' : `Upgrade to level ${me.baseLevel + 1} / ${upgradeCost.toLocaleString()}`;
  $('upgrade').disabled = !active || me.baseLevel >= 5 || !me.buildings.base || me.reserve < upgradeCost;
  $('bomb').disabled = !active || !me.buildings.missile || me.reserve < 300;
  $('nuclear').disabled = !active || !me.buildings.missile || me.reserve < 800;
  $('bomb').textContent = missileMode === false ? 'Bomb armed / 300' : 'Bomb / 300';
  $('nuclear').textContent = missileMode === true ? 'Nuclear armed / 800' : 'Nuclear / 800';
  $('bomb').setAttribute('aria-pressed', String(missileMode === false));
  $('nuclear').setAttribute('aria-pressed', String(missileMode === true));
  $('missileHint').textContent = missileMode !== null
    ? `Select an occupied enemy country to neutralize with the ${missileMode ? 'nuclear strike' : 'bomb'}. Click the armed button again to cancel.`
    : 'Requires a launcher. Choose a bomb, then select an occupied enemy country.';
}
function renderScoreboard(me) {
  const players = [...state.players].sort((a, b) => b.land - a.land || b.reserve - a.reserve);
  $('scoreboard').replaceChildren(...players.map(p => {
    const row = el('div', undefined, `score-row${p.eliminated ? ' out' : ''}`); row.style.borderLeftColor = p.color;
    const name = el('div'); name.append(el('div', `${p.name}${p.id === me.id ? ' (you)' : ''}`));
    name.append(el('small', p.left ? 'Left' : p.eliminated ? 'Eliminated' : p.isAI ? 'AI commander' : p.connected ? 'Connected' : 'Offline'));
    const stats = el('div', `${p.land} land`); stats.append(el('br'), el('small', `${p.reserve.toLocaleString()} reserves`));
    row.append(name, stats); return row;
  }));
}
function renderLog() {
  const container = $('log'), previous = container.scrollTop;
  container.replaceChildren(...state.log.map(item => {
    const line = el('p'); line.append(el('small', `T${item.tick}`), document.createTextNode(item.message)); return line;
  }));
  container.scrollTop = previous;
}
function projectLongitude(longitude) {
  return (longitude + 180) / 360 * W;
}
function projectLatitude(latitude) {
  return (90 - latitude) / 180 * H;
}
function traceRing(ring) {
  if (!ring.length) return;
  ring.forEach(([longitude, latitude], index) => {
    const x = projectLongitude(longitude), y = projectLatitude(latitude);
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
}
function drawWorldCountries() {
  ctx.strokeStyle = '#b6c5ac';
  ctx.lineWidth = 0.7;
  for (const feature of worldGeoJSON.features) {
    const geometry = feature.geometry;
    if (!geometry) continue;
    const name = feature.properties?.name;
    const territory = state.territories.find(t => t.name === name || (t.name === 'United States' && name === 'United States of America'));
    const owner = state.players.find(p => p.id === territory?.owner);
    ctx.fillStyle = owner?.color ?? '#738c78';
    ctx.beginPath();
    if (geometry.type === 'Polygon') {
      for (const ring of geometry.coordinates) traceRing(ring);
    } else if (geometry.type === 'MultiPolygon') {
      for (const polygon of geometry.coordinates)
        for (const ring of polygon) traceRing(ring);
    }
    ctx.fill('evenodd');
    ctx.stroke();
  }
}
let audio = null, seen = 0, owners = [];
document.addEventListener('click', () => { audio ??= window.AudioContext ? new AudioContext() : null; });
function beep(freq) {
  if (!audio) return;
  const o = audio.createOscillator(), g = audio.createGain();
  g.gain.value = 0.05; o.frequency.value = freq; o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.15);
}
function feedback() {
  const top = state.log[0];
  if (top && top.id !== seen) { seen = top.id; if (/WARNING|captured|OIL|REBEL|PANDEMIC|wins/.test(top.message)) beep(top.message.startsWith('WARNING') ? 180 : 520); }
  const threat = state.marches.find(m => m.owner !== state.yourId && state.territories[m.to].owner === state.yourId);
  if (threat) toast(`Under attack: ${state.territories[threat.to].name}!`, true);
}
function drawMarches() {
  for (const m of state.marches) {
    const a = state.territories[m.from], b = state.territories[m.to];
    ctx.strokeStyle = m.kind === 'army' ? state.players.find(p => p.id === m.owner)?.color ?? '#fff' : '#ff3030';
    ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#fff'; ctx.fillText(`${m.amount ?? m.kind} (${Math.max(1, m.at - state.tick) * 3}s)`, (a.x + b.x) / 2, (a.y + b.y) / 2);
  }
  for (const t of state.territories) {
    if (owners[t.id] !== undefined && owners[t.id] !== t.owner) { ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.arc(t.x, t.y, 22, 0, 7); ctx.stroke(); }
    if (t.id === selected) { ctx.strokeStyle = '#ffffff66'; for (const i of t.near) { const n = state.territories[i]; if (Math.abs(n.x - t.x) < 500) { ctx.beginPath(); ctx.moveTo(t.x, t.y); ctx.lineTo(n.x, n.y); ctx.stroke(); } } }
  }
  owners = state.territories.map(t => t.owner);
}
function draw() {
  if (!state || !ctx) return;
  ctx.clearRect(0, 0, W, H); ctx.fillStyle = '#1b3542'; ctx.fillRect(0, 0, W, H);
  // Subtle 40-pixel grid and square markers add a pixel-world feel without sacrificing geography.
  ctx.strokeStyle = '#29434a'; ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  // Natural Earth country boundaries provide recognizable continent and island shapes.
  if (worldGeoJSON) drawWorldCountries();
  else {
    ctx.fillStyle = '#d8bd55'; ctx.globalAlpha = .22;
    ctx.fillRect(75, 70, 230, 190); ctx.fillRect(265, 290, 110, 250);
    ctx.fillRect(420, 65, 220, 210); ctx.fillRect(520, 275, 140, 240);
    ctx.fillRect(620, 80, 350, 225); ctx.fillRect(800, 340, 170, 210);
    ctx.globalAlpha = 1;
  }
  for (const t of state.territories) {
    const owner = state.players.find(p => p.id === t.owner), color = owner?.color ?? '#f4d35e';
    const size = t.owner ? 12 : 9;
    ctx.fillStyle = color; ctx.fillRect(t.x - size / 2, t.y - size / 2, size, size);
    ctx.strokeStyle = '#101820'; ctx.lineWidth = 2; ctx.strokeRect(t.x - size / 2, t.y - size / 2, size, size);
    if (t.id === selected) {
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.strokeRect(t.x - 10, t.y - 10, 20, 20);
    }
    const showLabel = t.owner === state.yourId || t.id === selected;
    if (showLabel) {
      const alignRight = t.x > W - 170;
      const labelX = t.x + (alignRight ? -10 : 10);
      const nameY = t.y - 7;
      ctx.font = '11px system-ui'; ctx.textAlign = alignRight ? 'right' : 'left';
      const nameWidth = ctx.measureText(t.name).width;
      const nameLeft = alignRight ? labelX - nameWidth - 4 : labelX - 4;
      ctx.fillStyle = '#101820'; ctx.fillRect(nameLeft, nameY - 10, nameWidth + 8, 14);
      ctx.fillStyle = '#f5f7f8'; ctx.fillText(t.name, labelX, nameY);
      const count = t.army.toLocaleString();
      ctx.font = 'bold 10px ui-monospace, monospace';
      const countWidth = ctx.measureText(count).width;
      const countLeft = alignRight ? labelX - countWidth - 16 : labelX - 4;
      ctx.fillStyle = '#101820'; ctx.fillRect(countLeft, nameY + 4, countWidth + 20, 15);
      ctx.fillStyle = color; ctx.fillRect(alignRight ? labelX - 13 : labelX, nameY + 8, 5, 5);
      ctx.fillStyle = color; ctx.fillText(count, alignRight ? labelX - 8 : labelX + 8, nameY + 15);
      if (t.buildings.length) {
        ctx.font = 'bold 10px ui-monospace, monospace'; ctx.textAlign = 'center';
        ctx.fillStyle = '#f4d35e'; ctx.fillText(`+${t.buildings.length}`, t.x, t.y + 25);
      }
    }
  }
  ctx.textAlign = 'left';
  drawMarches();
}
function chooseTerritory(id) {
  if (!state || !state.territories[id]) return;
  selected = id; $('territorySelect').value = String(id);
  const me = state.players.find(p => p.id === state.yourId); renderCommands(me); draw();
}
function chooseMissileTarget(id) {
  const nuclear = missileMode;
  if (nuclear === null) return;
  chooseTerritory(id);
  missileMode = null;
  renderCommands(state.players.find(p => p.id === state.yourId));
  command('missile', { target: id, nuclear });
}
function nearest(x, y) {
  let best = null, distance = Infinity;
  for (const t of state?.territories ?? []) { const d = Math.hypot(t.x - x, t.y - y); if (d < distance) { distance = d; best = t; } }
  return distance < 30 ? best : null;
}
function armyAmount() {
  const value = Number($('armyInput').value);
  if (!Number.isSafeInteger(value) || value < 1 || value > config.maxArmy) { toast('Enter a positive whole number of soldiers.', true); return null; }
  return value;
}
async function copyInvite() {
  if (!session) return;
  const invite = new URL(location.href); invite.search = ''; invite.hash = ''; invite.searchParams.set('room', session.code);
  try { await navigator.clipboard.writeText(invite.href); toast(`Invite copied. Room code: ${session.code}`); }
  catch { window.prompt(`Room ${session.code}. Copy this invite link:`, invite.href); }
}
async function leaveRoom() {
  if (state?.status === 'running' && !window.confirm('Leave and surrender all your territories? Keeping this tab open preserves your session. Closing it does not surrender, but may lose access to this commander.')) return;
  await command('leave');
}
function initBuildings() {
  $('buildings').replaceChildren(...Object.entries(BUILDINGS).map(([type, [name, hint]]) => {
    const button = el('button'); button.dataset.build = type; button.title = hint;
    button.append(el('b', name), el('span', `${config.costs[type]} reserves`)); return button;
  }));
}
async function boot() {
  if (booting) return;
  booting = true; $('retryBoot').hidden = true; updateHomeButtons();
  $('bootStatus').hidden = false; $('bootStatus').className = 'notice'; $('bootStatus').textContent = 'Connecting to the game server...';
  try {
    config = await api('/api/config'); countryOptions($('homeCountry')); countryOptions($('lobbyCountry')); initBuildings();
    try {
      const mapResponse = await fetch('/static/world-countries.geojson', { cache: 'force-cache' });
      if (!mapResponse.ok) throw new Error('World map could not be loaded.');
      worldGeoJSON = await mapResponse.json();
      if (state) draw();
    } catch (error) {
      console.warn(error.message);
    }
    const saved = readSession(), invited = new URLSearchParams(location.search).get('room')?.toUpperCase();
    if (invited) $('joinCode').value = invited;
    if (saved && (!invited || invited === saved.code)) {
      session = saved;
      try { const result = await api(`/api/rooms/${saved.code}`, { token: saved.token }); applyState(result.state); schedulePoll(); }
      catch (error) { if ([401, 404].includes(error.status)) clearSession(error.message); else throw error; }
    }
    $('bootStatus').hidden = true;
    setConnection('Connected. Shared state updates approximately every 2 seconds.');
  } catch (error) {
    config = null; $('bootStatus').textContent = error.message; $('bootStatus').className = 'notice error'; $('retryBoot').hidden = false;
  } finally { booting = false; updateHomeButtons(); }
}

$('playSolo').addEventListener('click', () => enterRoom('solo'));
$('createRoom').addEventListener('click', () => enterRoom('friends'));
$('joinForm').addEventListener('submit', event => { event.preventDefault(); enterRoom('join'); });
$('joinCode').addEventListener('input', () => { $('joinCode').value = $('joinCode').value.toUpperCase().replace(/[^A-Z2-9]/g, ''); });
$('retryBoot').addEventListener('click', boot);
$('lobbyCountry').addEventListener('change', () => command('country', { country: $('lobbyCountry').value === '' ? null : Number($('lobbyCountry').value) }));
$('lobbyDifficulty').addEventListener('change', () => command('difficulty', { difficulty: $('lobbyDifficulty').value }));
$('addBot').addEventListener('click', () => command('add_bot'));
$('startMatch').addEventListener('click', () => command('start'));
$('lobbyMembers').addEventListener('click', event => { const button = event.target.closest('button[data-remove]'); if (button) command('remove_bot', { playerId: button.dataset.remove }); });
$('rematch').addEventListener('click', () => command('rematch'));
for (const id of ['copyLobbyInvite', 'copyGameInvite']) $(id).addEventListener('click', copyInvite);
for (const id of ['leaveLobby', 'leaveGame']) $(id).addEventListener('click', leaveRoom);
for (const id of ['homeHelp', 'gameHelp']) $(id).addEventListener('click', () => { if (!$('helpDialog').open) $('helpDialog').showModal(); });
$('closeHelp').addEventListener('click', () => $('helpDialog').close());
$('territorySelect').addEventListener('change', () => {
  const id = Number($('territorySelect').value);
  if (missileMode !== null) chooseMissileTarget(id);
  else chooseTerritory(id);
});
$('homeTerritory').addEventListener('click', () => {
  const owned = state?.territories.filter(t => t.owner === state.yourId) ?? [];
  if (!owned.length) { toast('You have no territories remaining.'); return; }
  const current = owned.findIndex(t => t.id === selected); chooseTerritory(owned[(current + 1) % owned.length].id);
});
canvas.addEventListener('click', event => {
  const rect = canvas.getBoundingClientRect(); const t = nearest((event.clientX - rect.left) * W / rect.width, (event.clientY - rect.top) * H / rect.height);
  if (t && missileMode !== null) chooseMissileTarget(t.id);
  else if (t) chooseTerritory(t.id);
});
$('attack').addEventListener('click', () => {
  const amount = armyAmount(); if (amount === null || selected === null || !state) return;
  command(state.territories[selected].owner === state.yourId ? 'reinforce' : 'attack', { target: selected, amount });
});
$('withdraw').addEventListener('click', () => { const amount = armyAmount(); if (amount !== null) command('withdraw', { target: selected, amount }); });
$('buildings').addEventListener('click', event => { const button = event.target.closest('button[data-build]'); if (button && !button.disabled) command('build', { target: selected, building: button.dataset.build }); });
$('upgrade').addEventListener('click', () => command('upgrade'));
for (const [id, nuclear] of [['bomb', false], ['nuclear', true]]) $(id).addEventListener('click', () => {
  missileMode = missileMode === nuclear ? null : nuclear;
  renderCommands(state.players.find(p => p.id === state.yourId));
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && session) schedulePoll(100); });
try { $('commanderName').value = localStorage.getItem('world-conqueror-name') || `Commander ${Math.floor(100 + Math.random() * 900)}`; } catch { /* The default name still works. */ }
boot(); 

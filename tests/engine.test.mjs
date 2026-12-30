import test from 'node:test';
import assert from 'node:assert/strict';
import { GameService } from '../engine.mjs';

let requestNumber = 0;
function action(service, code, token, name, payload = {}) {
  return service.action(code, token, {
    action: name,
    ...payload,
    requestId: `${name}-test-${++requestNumber}`,
  });
}

test('only neighbors can be attacked and armies march', () => {
  let now = 100_000;
  const service = new GameService({ clock: () => now, rng: () => 0 });
  const host = service.create({ mode: 'friends', bots: 0, country: 0, name: 'Host' });
  const guest = service.join(host.code, { name: 'Guest' });
  action(service, host.code, guest.token, 'country', { country: 1 });
  action(service, host.code, host.token, 'start');

  action(service, host.code, host.token, 'attack', { target: service.room(host.code).territories[0].near.find(i => i !== 1), amount: 100 });
  action(service, host.code, guest.token, 'attack', { target: service.room(host.code).territories[1].near.find(i => i !== 0), amount: 100 });
  assert.equal(service.room(host.code).marches.length, 2);
  assert.throws(() => action(service, host.code, host.token, 'attack', { target: 21, amount: 10 }), /Out of reach/);
});

test('missiles warn first and reload before firing again', () => {
  const service = new GameService({ clock: () => 100_000, rng: () => 0 });
  const host = service.create({ mode: 'friends', bots: 1, country: 0, name: 'Host' });
  const guest = service.join(host.code, { name: 'Guest' });
  action(service, host.code, guest.token, 'country', { country: 1 });
  action(service, host.code, host.token, 'start');

  const room = service.room(host.code);
  const player = room.players.find(p => p.id === host.playerId);
  const home = room.territories[0];
  home.buildings.push('missile');
  player.army = 2000;
  const enemy = room.players.find(p => p.isAI);
  const target = room.territories.find(t => t.owner === enemy.id);
  const nearbyNeutral = room.territories.find(t => t.owner === null);

  action(service, host.code, host.token, 'missile', { target: target.id, nuclear: false });

  assert.equal(target.army, 100);
  assert.equal(room.marches.length, 1);
  assert.equal(nearbyNeutral.army, 40);
  assert.throws(() => action(service, host.code, host.token, 'missile', { target: target.id, nuclear: false }), /reloading/);
});

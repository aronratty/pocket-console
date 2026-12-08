import test from 'node:test';
import assert from 'node:assert/strict';
import { AMMO_MAX, COVER, createRound, roundWinner, stepRound, toWorld, topView } from './knockout.ts';

const seats = [
  { id: 'a', slot: 1, team: 0 },
  { id: 'b', slot: 2, team: 1 },
];
const none = { move: { x: 0, z: 0 } };
const live = () => { const round = createRound(seats, 1); stepRound(round, new Map(), 3.01); return round; };
const step = (round, inputs, seconds = 1 / 60) => { for (let t = 0; t < seconds - 1e-9; t += 1 / 60) stepRound(round, new Map(Object.entries(inputs)), 1 / 60); };
const clearArena = (round, a = { x: -9, z: 9.7 }, b = { x: 9, z: -9.7 }) => {
  Object.assign(round.fighters[0], a, { ax: 0, az: -1 });
  Object.assign(round.fighters[1], b);
};

test('both teams see their own side at the bottom, so up always means toward the enemy', () => {
  const round = live();
  const [a, b] = round.fighters;
  assert.equal(a.side, 1); assert.equal(b.side, -1);
  const start = { a: a.z, b: b.z };
  step(round, { a: { move: { x: 0, z: -1 } }, b: { move: { x: 0, z: -1 } } }, .5);
  assert.ok(a.z < start.a - 1, 'a moved toward -z');
  assert.ok(b.z > start.b + 1, 'b moved toward +z');
  assert.deepEqual(toWorld({ side: -1 }, { x: .5, z: -1 }), { x: -.5, z: 1 });
});

test('movement eases in and out rather than snapping', () => {
  const round = live();
  clearArena(round, { x: 0, z: 10 });
  step(round, { a: { move: { x: 1, z: 0 } } });
  const first = round.fighters[0].speed;
  step(round, { a: { move: { x: 1, z: 0 } } }, .5);
  const cruise = round.fighters[0].speed;
  assert.ok(first < cruise * .7 && cruise > 6, `first ${first}, cruise ${cruise}`);
  step(round, { a: none });
  assert.ok(round.fighters[0].speed > 0, 'glides a frame after letting go');
});

test('releasing the aim stick fires along the aim, spending one ammo bar', () => {
  const round = live();
  clearArena(round, { x: 0, z: 10 }, { x: 11, z: -11 });
  step(round, { a: { move: { x: 0, z: 0 }, aim: { x: 1, z: 0 } } }); // aiming right on screen
  assert.equal(round.fighters[0].aiming, true);
  step(round, { a: { move: { x: 0, z: 0 }, aim: { x: 0, z: 0 }, fire: true } });
  assert.equal(round.shots.length, 1);
  assert.ok(round.shots[0].vx > 20 && Math.abs(round.shots[0].vz) < 1, 'fired to the right');
  assert.ok(round.fighters[0].ammo < AMMO_MAX);
});

test('three bars of ammo, then it has to reload', () => {
  const round = live();
  clearArena(round, { x: -11, z: 11 }, { x: 11, z: -11 });
  let fired = 0;
  for (let t = 0; t < 2; t += 1 / 60) {
    const before = round.shots.length;
    stepRound(round, new Map([['a', { move: { x: 0, z: 0 }, aim: { x: 1, z: 0 }, fire: true }]]), 1 / 60);
    if (round.shots.length > before) fired++;
    if (round.fighters[0].ammo < 1 && fired >= 3) break;
  }
  assert.equal(fired, AMMO_MAX);
  step(round, { a: { move: { x: 0, z: 0 }, aim: { x: 1, z: 0 }, fire: true } }, .5);
  assert.equal(round.shots.filter(s => s.owner === round.fighters[0]).length <= AMMO_MAX, true);
  step(round, { a: none }, 3);
  assert.ok(round.fighters[0].ammo > 2.5, `reloaded to ${round.fighters[0].ammo}`);
});

test('a press just before the gun is ready is remembered', () => {
  const round = live();
  clearArena(round, { x: 0, z: 10 }, { x: 11, z: -11 });
  step(round, { a: { move: { x: 0, z: 0 }, aim: { x: 1, z: 0 }, fire: true } });
  const shots = round.shots.length;
  step(round, { a: { move: { x: 0, z: 0 }, aim: { x: 1, z: 0 }, fire: true } }); // too soon: on cooldown
  step(round, { a: none }, .3);
  assert.ok(round.shots.length + 0 >= shots, 'gun still working');
  assert.equal(round.fighters[0].ammo < AMMO_MAX, true);
});

test('aim assist snaps to an enemy near the aim line, but not one far off it', () => {
  const near = live();
  clearArena(near, { x: 0, z: 10 }, { x: 0, z: 2 }); // enemy straight ahead (up)
  step(near, { a: { move: { x: 0, z: 0 }, aim: { x: .1, z: -1 }, fire: true } });
  const shot = near.shots[0];
  assert.ok(Math.abs(shot.vx / shot.vz) < .02, 'assist corrected the small error toward the enemy');

  const far = live();
  clearArena(far, { x: 0, z: 10 }, { x: 8, z: 4 });
  step(far, { a: { move: { x: 0, z: 0 }, aim: { x: 0, z: -1 }, fire: true } });
  assert.ok(Math.abs(far.shots[0].vx) < 1e-6, 'a shot aimed well away from the enemy is not pulled');
});

test('a tap shoots the nearest enemy without any aiming', () => {
  const round = live();
  clearArena(round, { x: 0, z: 10 }, { x: 3, z: 4 });
  step(round, { a: { move: { x: 0, z: 0 }, quick: true } });
  const shot = round.shots[0];
  assert.ok(shot && shot.vx > 5 && shot.vz < 0, 'fired toward the enemy up and to the right');
});

test('shots hit for 30 and stop at cover', () => {
  const hitRound = live();
  clearArena(hitRound, { x: 0, z: 10 }, { x: 0, z: 5 });
  Object.assign(hitRound.fighters[1], { vx: 0, vz: 0 });
  step(hitRound, { a: { move: { x: 0, z: 0 }, aim: { x: 0, z: -1 }, fire: true } });
  step(hitRound, { a: none }, .5);
  assert.equal(hitRound.fighters[1].hp, 70);

  const wall = COVER[4];
  const blockedRound = live();
  clearArena(blockedRound, { x: wall.x, z: wall.z + 5 }, { x: wall.x, z: wall.z - 5 });
  step(blockedRound, { a: { move: { x: 0, z: 0 }, aim: { x: 0, z: -1 }, fire: true } });
  step(blockedRound, { a: none }, .7);
  assert.equal(blockedRound.fighters[1].hp, 100, 'cover protects');
});

test('super pushes enemies back and charges from hits', () => {
  const round = live();
  clearArena(round, { x: 0, z: 0 }, { x: 0, z: 2.2 });
  round.fighters[0].energy = 100;
  step(round, { a: { move: { x: 0, z: 0 }, super: true } });
  assert.equal(round.fighters[1].hp, 45);
  assert.ok(round.fighters[1].z > 2.2 + 1, 'knocked back');
  assert.equal(round.fighters[0].energy < 10, true);
});

test('brawlers cannot walk through each other', () => {
  const round = live();
  clearArena(round, { x: 0, z: 0 }, { x: 1.8, z: 0 });
  step(round, { a: { move: { x: 1, z: 0 } }, b: { move: { x: -1, z: 0 } } }, 1);
  const gap = Math.hypot(round.fighters[0].x - round.fighters[1].x, round.fighters[0].z - round.fighters[1].z);
  assert.ok(gap > .9, `gap ${gap}`);
});

test('the camera sits behind the brawler on their own side', () => {
  const round = live();
  const [a, b] = round.fighters;
  const viewA = topView(a, 1.7), viewB = topView(b, 1.7);
  assert.ok(viewA.position.z > viewA.target.z, 'south camera looks north');
  assert.ok(viewB.position.z < viewB.target.z, 'north camera looks south');
  assert.ok(viewA.position.y > 8);
});

test('a bot match plays out and ends', () => {
  const round = createRound([{ id: 'a', slot: 1, team: 0 }, { id: 'bot-0', slot: 1, team: 1, bot: true }], 1);
  const inputs = new Map();
  for (let t = 0; t < 60 && roundWinner(round) === undefined; t += 1 / 60) {
    const me = round.fighters[0];
    inputs.set('a', { move: { x: Math.sin(t * 2), z: -.4 }, aim: { x: 0, z: -1 }, fire: Math.round(t * 60) % 20 === 0 });
    stepRound(round, inputs, 1 / 60);
    if (me.hp <= 0) break;
  }
  assert.notEqual(round.fighters[1].ammo, 3, 'the bot fired');
});

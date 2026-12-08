import test from 'node:test';
import assert from 'node:assert/strict';
import { BOT_PACE, ballPosition, createMatch, makeBot, shotWindow, stepMatch } from './blacktop.ts';

const idle = { move: { x: 0, z: 0 } };
const run = (match, seconds, inputs = () => [idle, idle], random = () => .5) => {
  for (let t = 0; t < seconds; t += 1 / 60) stepMatch(match, inputs(match), 1 / 60, random);
};
const live = () => { const match = createMatch(0); run(match, 1.2); assert.equal(match.check, 0); return match; };

test('the ball is dribbled automatically: it bounces off the floor and back to the hand', () => {
  const match = live();
  let low = Infinity, high = -Infinity;
  for (let t = 0; t < 2; t += 1 / 60) {
    stepMatch(match, [idle, idle], 1 / 60);
    const y = ballPosition(match).y;
    low = Math.min(low, y); high = Math.max(high, y);
  }
  assert.ok(low < .3, `ball should reach the floor, lowest ${low}`);
  assert.ok(high > .7, `ball should come back up to the hand, highest ${high}`);
  assert.ok(low > .2, 'ball never goes through the floor');
});

test('the dribbling hand is the one away from the defender', () => {
  const match = live();
  const [offense, defender] = match.players;
  Object.assign(offense, { x: 0, z: 0, yaw: Math.PI });
  Object.assign(defender, { x: 1.2, z: 0 });
  run(match, 1);
  const sideOfDefender = (defender.x - offense.x) * Math.cos(offense.yaw) - (defender.z - offense.z) * Math.sin(offense.yaw);
  assert.ok(Math.sign(offense.hand) === -Math.sign(sideOfDefender), `hand ${offense.hand} should oppose defender side ${sideOfDefender}`);
});

test('one tap starts a shot and it releases by itself, with no second tap needed', () => {
  const match = live();
  stepMatch(match, [{ ...idle, action: true }, idle], 1 / 60);
  assert.notEqual(match.shooting, null);
  run(match, 1.4);
  assert.ok(match.ball.kind === 'flight' || match.ball.kind === 'loose' || match.score[0] > 0, 'the shot was released');
  assert.equal(match.shooting, null);
});

test('a second tap inside the green window is a guaranteed make when open', () => {
  const match = live();
  Object.assign(match.players[0], { x: 0, z: -3.2 });
  Object.assign(match.players[1], { x: 5, z: 3 });
  stepMatch(match, [{ ...idle, action: true }, idle], 1 / 60);
  const { center } = shotWindow(match, match.players[0]);
  let guard = 0;
  while (match.shooting !== null && match.shooting < center && guard++ < 600) stepMatch(match, [idle, idle], 1 / 60);
  stepMatch(match, [{ ...idle, action: true }, idle], 1 / 60);
  assert.equal(match.ball.kind, 'flight');
  assert.equal(match.ball.shot.made, true);
  assert.equal(match.ball.shot.kind === 'perfect' || match.ball.shot.kind === 'timed', true);
});

test('the green window is forgiving and shrinks under pressure', () => {
  const match = live();
  Object.assign(match.players[0], { x: 0, z: -3 });
  Object.assign(match.players[1], { x: 6, z: 3 });
  const open = shotWindow(match, match.players[0]);
  Object.assign(match.players[1], { x: .9, z: -3 });
  match.players[1].challenge = .3;
  const tight = shotWindow(match, match.players[0]);
  assert.ok(open.halfWidth >= .12, 'open window is generous');
  assert.ok(tight.halfWidth < open.halfWidth);
  assert.ok(tight.halfWidth >= .06, 'never shrinks to nothing');
});

test('auto released shots go in sometimes, not always, and less often when contested', () => {
  const rate = (contested) => {
    let made = 0, total = 0;
    for (let n = 0; n < 200; n++) {
      const match = live();
      Object.assign(match.players[0], { x: 0, z: -3.2 });
      Object.assign(match.players[1], contested ? { x: .9, z: -3.2 } : { x: 6, z: 3 });
      if (contested) match.players[1].challenge = .3;
      let seed = n * 7919 + 1;
      const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      stepMatch(match, [{ ...idle, action: true }, idle], 1 / 60, random);
      for (let t = 0; t < 1.6 && match.ball.kind !== 'flight'; t += 1 / 60) stepMatch(match, [idle, idle], 1 / 60, random);
      if (match.ball.kind === 'flight') { total++; if (match.ball.shot.made) made++; }
    }
    return made / total;
  };
  const open = rate(false), tight = rate(true);
  assert.ok(open > .3 && open < .8, `open auto rate ${open}`);
  assert.ok(tight < open, `contested ${tight} < open ${open}`);
});

test('players speed up and stop smoothly instead of snapping', () => {
  const match = live();
  stepMatch(match, [{ move: { x: 1, z: 0 } }, idle], 1 / 60);
  const first = match.players[0].speed;
  run(match, .5, () => [{ move: { x: 1, z: 0 } }, idle]);
  const cruise = match.players[0].speed;
  assert.ok(first < cruise * .7, `first frame ${first} is slower than cruising ${cruise}`);
  stepMatch(match, [idle, idle], 1 / 60);
  assert.ok(match.players[0].speed > 0, 'still gliding a frame after letting go');
});

test('the bot is slower than a person and reacts late', () => {
  const match = live();
  const bot = makeBot(() => .5);
  const input = bot(match);
  assert.ok((input.pace ?? 1) <= BOT_PACE + .1);
  assert.ok(BOT_PACE < .9);
  // Human blasts past; the bot tracks where the human WAS, so it trails behind.
  Object.assign(match.players[0], { x: -3, z: 2 });
  Object.assign(match.players[1], { x: 0, z: 0 });
  const human = match.players[0];
  match.ball = { kind: 'held', side: 0 };
  for (let t = 0; t < .12; t += 1 / 60) { match.time += 1 / 60; bot(match); }
  human.x = 3;
  match.time += 1 / 60;
  const reaction = bot(match);
  assert.ok(reaction.move.x < .5, 'bot has not yet reacted to the human cutting right');
});

test('the bot does not spam steals', () => {
  let attempts = 0;
  const match = live();
  match.ball = { kind: 'held', side: 0 };
  const bot = makeBot(() => .3);
  Object.assign(match.players[0], { x: 0, z: -1 });
  Object.assign(match.players[1], { x: .5, z: -1 });
  for (let t = 0; t < 5; t += 1 / 60) { match.time += 1 / 60; if (bot(match).action) attempts++; }
  assert.ok(attempts <= 3, `${attempts} reaches in five seconds`);
});

test('a full bot game progresses without stalling', () => {
  const match = createMatch(0);
  const bot = makeBot();
  let seed = 3;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let t = 0; t < 90 && match.winner === null; t += 1 / 60) {
    const human = { move: { x: Math.sin(t) * .6, z: -.3 }, action: match.ball.kind === 'held' && match.ball.side === 0 && Math.round(t * 60) % 150 === 0 };
    stepMatch(match, [human, bot(match)], 1 / 60, random);
  }
  assert.ok(match.score[0] + match.score[1] > 0, 'someone scored');
});

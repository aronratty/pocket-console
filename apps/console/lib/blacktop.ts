export const COURT = { halfWidth: 7.25, baseline: -6.75, halfCourt: 6.7, hoopZ: -5.34, rimY: 3.05, arc: 5.65 };
export const SCORE_TO_WIN = 11;
export const SCORE_CAP = 15;
export const SHOT_CLOCK = 14;
export const TEAMS = [
  { name: 'Gold', color: '#ffd065' },
  { name: 'Mint', color: '#63edcd' },
] as const;

export type Side = 0 | 1;
export type Point = { x: number; z: number };
type Position = Point & { y: number };
export type Hooper = Point & {
  side: Side; yaw: number; speed: number; jump: number; boost: number;
  burstCooldown: number; challenge: number; challengeCooldown: number;
  vx: number; vz: number; // smoothed velocity, so starts and stops feel weighty instead of snapping
  hand: number; dribble: number; // which hand the ball is in (-1 left, 1 right) and the bounce phase
};
export type CourtInput = { move: Point; action?: boolean; sprint?: boolean; pace?: number };
export type CourtEvent = 'shoot' | 'swish' | 'rim' | 'turnover' | 'steal';
export type ShotKind = 'perfect' | 'timed' | 'auto';
type Flight = { origin: Position; end: Point; duration: number; elapsed: number; lift: number; made: boolean; side: Side; points: number; kind: ShotKind };
type Ball =
  | { kind: 'held'; side: Side }
  | ({ kind: 'loose'; velocity: Position; lastTouch: Side; lock: number } & Position)
  | { kind: 'flight'; shot: Flight };
export type Match = {
  time: number; score: [number, number]; players: [Hooper, Hooper]; ball: Ball;
  clock: number; check: number; shooting: number | null; mustClear: boolean;
  possession: Side; winner: Side | null; notice: string; noticeLeft: number;
  event: CourtEvent | null; eventId: number;
};

const other = (side: Side): Side => side === 0 ? 1 : 0;
const zero = { x: 0, z: 0 };
const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value));
const gap = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const fromHoop = (player: Point) => Math.hypot(player.x, player.z - COURT.hoopZ);
const offArc = (player: Point) => fromHoop(player) >= COURT.arc;
export const SHOT_METER_SECONDS = .9;

function newPlayer(side: Side): Hooper {
  return { side, x: 0, z: 0, yaw: Math.PI, speed: 0, jump: 0, boost: 0, burstCooldown: 0, challenge: 0, challengeCooldown: 0, vx: 0, vz: 0, hand: 1, dribble: 0 };
}

function say(match: Match, notice: string, seconds = 1.4) {
  match.notice = notice;
  match.noticeLeft = seconds;
}
function sound(match: Match, event: CourtEvent) { match.event = event; match.eventId++; }

function checkBall(match: Match, side: Side, message: string) {
  const offense = match.players[side];
  const defense = match.players[other(side)];
  Object.assign(offense, { x: side === 0 ? -.65 : .65, z: 1.2, yaw: Math.PI });
  Object.assign(defense, { x: side === 0 ? .25 : -.25, z: -1.55, yaw: 0 });
  for (const player of match.players) {
    Object.assign(player, { speed: 0, jump: 0, challenge: 0, boost: 0, challengeCooldown: 0, burstCooldown: 0, vx: 0, vz: 0, dribble: 0 });
  }
  match.ball = { kind: 'held', side };
  match.possession = side;
  match.clock = SHOT_CLOCK;
  match.check = 1;
  match.shooting = null;
  match.mustClear = false;
  say(match, message);
}

export function createMatch(startingSide: Side = 0): Match {
  const match: Match = {
    time: 0, score: [0, 0], players: [newPlayer(0), newPlayer(1)],
    ball: { kind: 'held', side: startingSide }, clock: SHOT_CLOCK, check: 0,
    shooting: null, mustClear: false, possession: startingSide, winner: null,
    notice: '', noticeLeft: 0, event: null, eventId: 0,
  };
  checkBall(match, startingSide, 'Check ball');
  return match;
}

export function shotWindow(match: Match, shooter: Hooper) {
  const distance = fromHoop(shooter);
  const defender = match.players[other(shooter.side)];
  const pressure = clamp((2.35 - gap(shooter, defender)) / 1.65, 0, 1) * (defender.challenge > 0 ? 1 : .66);
  return {
    center: distance < 2.25 ? .5 : .64,
    halfWidth: Math.max(.06, (distance < 2.25 ? .2 : distance < COURT.arc ? .16 : .13) - pressure * .06),
    pressure,
  };
}

export function ballPosition(match: Match): Position {
  const ball = match.ball;
  if (ball.kind === 'loose') return { x: ball.x, y: ball.y, z: ball.z };
  if (ball.kind === 'flight') {
    const { shot } = ball;
    const t = Math.min(1, shot.elapsed / shot.duration);
    return {
      x: shot.origin.x + (shot.end.x - shot.origin.x) * t,
      z: shot.origin.z + (shot.end.z - shot.origin.z) * t,
      y: shot.origin.y + (COURT.rimY - shot.origin.y) * t + shot.lift * 4 * t * (1 - t),
    };
  }
  const player = match.players[ball.side];
  const raised = match.shooting !== null;
  // Dribbling is automatic: the ball really bounces off the floor and back into the hand, and it swaps to
  // the hand away from the defender. It travels ahead of a runner and stays low and tight when standing.
  const moving = clamp(player.speed / 5.5, 0, 1.4);
  const bounce = Math.pow(Math.abs(Math.cos(Math.PI * player.dribble)), .82);
  const handHeight = .74 + Math.min(1, moving) * .26;
  const right = raised ? .23 : player.hand * (.47 + moving * .06);
  const forward = raised ? .38 : .3 + moving * .34 * (1 - bounce);
  return {
    x: player.x + Math.cos(player.yaw) * right + Math.sin(player.yaw) * forward,
    z: player.z - Math.sin(player.yaw) * right + Math.cos(player.yaw) * forward,
    y: raised ? 1.88 : .235 + bounce * (handHeight - .235),
  };
}

function takeBall(match: Match, side: Side) {
  const change = match.possession !== side;
  match.ball = { kind: 'held', side };
  match.shooting = null;
  match.possession = side;
  if (change) {
    match.mustClear = !offArc(match.players[side]);
    match.clock = SHOT_CLOCK;
  } else {
    match.clock = Math.max(match.clock, 7);
  }
  return change;
}

function release(match: Match, player: Hooper, timing: number, random: () => number, auto: boolean) {
  const origin = ballPosition(match);
  const { center, halfWidth, pressure } = shotWindow(match, player);
  const distance = fromHoop(player);
  // A tap in the green is a clean release. Letting the shot go by itself still has a chance,
  // lower from deep or when contested, so the first tap always gives you a real shot.
  const spread = halfWidth * (1.9 + distance * .12) * (1 + pressure * .9);
  const error = auto ? (random() * 2 - 1) * spread : timing - center;
  const inBounds = Math.abs(player.x) < 7.1 && distance < 10.6;
  const made = Math.abs(error) <= halfWidth && inBounds;
  const kind: ShotKind = auto ? 'auto' : Math.abs(error) <= halfWidth * .35 ? 'perfect' : 'timed';
  const miss = .28 + Math.min(.65, Math.abs(error) * 1.1) + pressure * .18;
  const sign = random() < .5 ? -1 : 1;
  const side = player.side;
  match.ball = { kind: 'flight', shot: {
    side, origin, elapsed: 0, duration: clamp(.55 + distance * .052, .62, 1.16), kind,
    lift: .91 + distance * .094, points: offArc(player) ? 2 : 1, made,
    end: { x: made ? 0 : sign * miss, z: COURT.hoopZ + (made ? 0 : error * .9) },
  } };
  player.jump = .42;
  match.shooting = null;
  say(match, auto ? (made ? 'Nice shot' : pressure > .5 ? 'Contested' : 'Rushed') : kind === 'perfect' ? 'Perfect release' : made ? 'Clean release' : error < 0 ? 'Early' : 'Late', .9);
  sound(match, 'shoot');
}

function looseBall(match: Match, position: Position, lastTouch: Side, vx: number, vy: number, vz: number) {
  match.ball = { kind: 'loose', ...position, velocity: { x: vx, y: vy, z: vz }, lastTouch, lock: .14 };
}

function finishShot(match: Match, shot: Flight) {
  if (!shot.made) {
    looseBall(match, { ...shot.end, y: COURT.rimY }, shot.side, shot.end.x * 3.7, 2.1, 3.1);
    say(match, 'Rebound');
    sound(match, 'rim');
    return;
  }
  match.score[shot.side] += shot.points;
  const score = match.score[shot.side], rival = match.score[other(shot.side)];
  sound(match, 'swish');
  if (score >= SCORE_CAP || (score >= SCORE_TO_WIN && score - rival >= 2)) {
    match.winner = shot.side;
    return;
  }
  match.possession = other(shot.side);
  match.clock = SHOT_CLOCK;
  match.ball = { kind: 'loose', x: 0, y: COURT.rimY, z: COURT.hoopZ, velocity: { x: 0, y: -2.5, z: 0 }, lastTouch: shot.side, lock: .8 };
  match.check = .76;
  say(match, `+${shot.points} · ${TEAMS[shot.side].name}`, 1.5);
}

function updateLoose(match: Match, dt: number) {
  const ball = match.ball;
  if (ball.kind !== 'loose') return;
  ball.lock = Math.max(0, ball.lock - dt);
  ball.velocity.y -= 9.81 * dt;
  ball.x += ball.velocity.x * dt;
  ball.y += ball.velocity.y * dt;
  ball.z += ball.velocity.z * dt;
  if (ball.y < .225) {
    ball.y = .225;
    ball.velocity.y = Math.abs(ball.velocity.y) < 1 ? 0 : -ball.velocity.y * .52;
    ball.velocity.x *= Math.exp(-dt * 7);
    ball.velocity.z *= Math.exp(-dt * 7);
  }
}

function collectLoose(match: Match) {
  const ball = match.ball;
  if (ball.kind !== 'loose') return;
  if (Math.abs(ball.x) > COURT.halfWidth + .22 || ball.z < COURT.baseline - .2 || ball.z > COURT.halfCourt + .2) {
    sound(match, 'turnover');
    checkBall(match, other(ball.lastTouch), 'Out of bounds');
    return;
  }
  if (ball.lock > 0) return;
  const closest = gap(match.players[0], ball) < gap(match.players[1], ball) ? match.players[0] : match.players[1];
  if (ball.y < (closest.challenge > 0 ? 2.46 : 1.55) && gap(closest, ball) < .94) {
    takeBall(match, closest.side);
    say(match, match.mustClear ? 'Clear it past the arc' : 'Rebound secured');
  }
}

function challenge(match: Match, defender: Hooper, random: () => number) {
  if (defender.challengeCooldown > 0) return;
  defender.challenge = .42;
  defender.challengeCooldown = 1.3;
  defender.jump = .4;
  if (match.ball.kind === 'flight') {
    const shot = match.ball.shot;
    const position = ballPosition(match);
    if (shot.side !== defender.side && shot.elapsed < .22 && position.y < 2.88 && gap(position, defender) < 1.2) {
      looseBall(match, position, shot.side, Math.sin(defender.yaw) * 2.2, 1.4, Math.cos(defender.yaw) * 2.2);
      say(match, 'Blocked');
      sound(match, 'steal');
    }
    return;
  }
  if (match.ball.kind !== 'held' || match.ball.side === defender.side) return;
  const offense = match.players[match.ball.side];
  if (gap(defender, offense) > (match.shooting !== null ? 1.19 : .93) || offense.boost > 0) return;
  // A steal is a reach, not a guarantee: easier on the ball side, and harder against a runner.
  const right = { x: Math.cos(offense.yaw), z: -Math.sin(offense.yaw) };
  const onBallSide = ((defender.x - offense.x) * right.x + (defender.z - offense.z) * right.z) * offense.hand > 0;
  const chance = (match.shooting !== null ? .8 : .46) * (onBallSide ? 1.2 : .7) * (1 - clamp(offense.speed / 9, 0, .4));
  if (random() > chance) { say(match, 'Reached', .6); return; }
  takeBall(match, defender.side);
  say(match, match.mustClear ? 'Steal · Clear past the arc' : 'Steal');
  sound(match, 'steal');
}

function movePlayer(match: Match, player: Hooper, input: CourtInput, dt: number) {
  const charging = match.shooting !== null && match.ball.kind === 'held' && match.ball.side === player.side;
  if (input.sprint && player.burstCooldown <= 0 && !charging) {
    player.boost = .3;
    player.burstCooldown = 1.05;
  }
  const magnitude = Math.hypot(input.move.x, input.move.z);
  const top = (charging ? 1.5 : 5.6) * (input.pace ?? 1) * (player.boost > 0 ? 1.7 : 1);
  const push = Math.min(1, magnitude);
  const unit = magnitude > .001 ? { x: input.move.x / magnitude, z: input.move.z / magnitude } : { x: 0, z: 0 };
  // Smoothed velocity: quick to start, a short slide to stop. This is what makes a crossover read.
  const ease = 1 - Math.exp(-dt * (magnitude > .05 ? 15 : 11));
  player.vx += (unit.x * push * top - player.vx) * ease;
  player.vz += (unit.z * push * top - player.vz) * ease;
  const next = {
    x: clamp(player.x + player.vx * dt, -COURT.halfWidth + .34, COURT.halfWidth - .34),
    z: clamp(player.z + player.vz * dt, COURT.baseline + .34, COURT.halfCourt - .34),
  };
  const rival = match.players[other(player.side)];
  const separation = gap(rival, next);
  if (separation >= .72 || separation >= gap(rival, player)) {
    player.speed = gap(next, player) / dt;
    Object.assign(player, next);
  } else { player.speed = 0; player.vx = 0; player.vz = 0; }
  if (charging) player.yaw = Math.atan2(-player.x, COURT.hoopZ - player.z);
  else if (magnitude > .13) {
    // Turn toward the stick rather than snapping, which also keeps the dribbling hand from flickering.
    const target = Math.atan2(input.move.x, input.move.z);
    const turn = Math.atan2(Math.sin(target - player.yaw), Math.cos(target - player.yaw));
    player.yaw += turn * (1 - Math.exp(-dt * 18));
  }
}

// The ball handler keeps the ball on the hand farthest from the defender, and the bounce speeds up with pace.
function dribble(match: Match, player: Hooper, dt: number) {
  const defender = match.players[other(player.side)];
  const right = { x: Math.cos(player.yaw), z: -Math.sin(player.yaw) };
  const side = (defender.x - player.x) * right.x + (defender.z - player.z) * right.z;
  const wanted = Math.abs(side) > .3 && gap(player, defender) < 3.2 ? (side > 0 ? -1 : 1) : Math.sign(player.hand) || 1;
  player.hand += (wanted - player.hand) * (1 - Math.exp(-dt * 8));
  player.dribble += dt * (1.9 + Math.min(player.speed, 9) * .24);
}

export function stepMatch(match: Match, inputs: [CourtInput, CourtInput], dt: number, random = Math.random) {
  if (match.winner !== null || dt <= 0) return;
  match.time += dt;
  match.noticeLeft = Math.max(0, match.noticeLeft - dt);
  if (match.check > 0) {
    match.check = Math.max(0, match.check - dt);
    if (match.ball.kind === 'loose') {
      updateLoose(match, dt);
      if (!match.check) checkBall(match, match.possession, `${TEAMS[match.possession].name} ball`);
    }
    return;
  }

  const inFlight = match.ball.kind === 'flight';
  if (!inFlight) match.clock = Math.max(0, match.clock - dt);
  if (!match.clock && match.ball.kind === 'held') {
    sound(match, 'turnover');
    checkBall(match, other(match.possession), 'Shot clock violation');
    return;
  }
  const offenseSide = match.ball.kind === 'held' ? match.ball.side : null;
  for (const player of match.players) {
    player.challenge = Math.max(0, player.challenge - dt);
    player.jump = Math.max(0, player.jump - dt);
    player.challengeCooldown = Math.max(0, player.challengeCooldown - dt);
    player.boost = Math.max(0, player.boost - dt);
    player.burstCooldown = Math.max(0, player.burstCooldown - dt);
    movePlayer(match, player, inputs[player.side], dt);
    if (match.ball.kind === 'held' && match.ball.side === player.side) dribble(match, player, dt);
  }
  for (const defender of match.players) {
    if (defender.side !== offenseSide && inputs[defender.side].action) challenge(match, defender, random);
  }
  if (offenseSide !== null && match.ball.kind === 'held' && match.ball.side === offenseSide) {
    const player = match.players[offenseSide];
    if (match.mustClear && offArc(player)) {
      match.mustClear = false;
      say(match, 'Cleared');
    }
    if (match.shooting === null && inputs[offenseSide].action) {
      if (match.mustClear) say(match, 'Clear past the arc first');
      else {
        player.yaw = Math.atan2(-player.x, COURT.hoopZ - player.z);
        match.shooting = 0;
      }
    } else if (match.shooting !== null) {
      match.shooting += dt / SHOT_METER_SECONDS;
      const { center, halfWidth } = shotWindow(match, player);
      const manual = inputs[offenseSide].action;
      // No second tap needed: the shot lets go on its own just after the green window closes.
      if (manual || match.shooting >= center + halfWidth + .05) release(match, player, match.shooting, random, !manual);
    }
  }
  if (match.ball.kind === 'flight') {
    const { shot } = match.ball;
    shot.elapsed += dt;
    if (shot.elapsed >= shot.duration) finishShot(match, shot);
  } else if (match.ball.kind === 'loose') {
    updateLoose(match, dt);
    collectLoose(match);
  }
}

// A relaxed opponent: slower than a person, reacts a third of a second late, gives space on defense,
// reaches in rarely, and shoots like someone who is just having fun. Pass a seeded random in tests.
export const BOT_PACE = .78;
const BOT_REACTION = .32;
export function makeBot(random: () => number = Math.random) {
  const trail: { t: number; x: number; z: number }[] = [];
  let releaseAt = .64, wasCharging = false, hadBall = false, shootAt = 0, reachAt = 0;
  let seenShot: unknown = null, blockShot = false;
  function toward(player: Point, target: Point, scale = 1): Point {
    const d = gap(player, target);
    return d < .25 ? zero : { x: (target.x - player.x) * scale / d, z: (target.z - player.z) * scale / d };
  }
  return (match: Match): CourtInput => {
    const bot = match.players[1], human = match.players[0], ball = match.ball, t = match.time;
    trail.push({ t, x: human.x, z: human.z });
    while (trail.length > 1 && trail[1].t <= t - BOT_REACTION) trail.shift();
    const seen = trail[0]; // where the human was a moment ago: quick crossovers beat the bot
    const holding = ball.kind === 'held' && ball.side === 1;
    if (holding && !hadBall) shootAt = t + 1.1 + random() * 1.5;
    hadBall = holding;

    if (ball.kind === 'loose') return { move: toward(bot, ball), pace: BOT_PACE + .08, sprint: gap(bot, ball) > 3.8 };
    if (ball.kind === 'flight') {
      if (seenShot !== ball.shot) { seenShot = ball.shot; blockShot = ball.shot.side === 0 && random() < .3; }
      return {
        move: toward(bot, { x: ball.shot.end.x, z: ball.shot.end.z + .8 }, .8), pace: BOT_PACE,
        action: blockShot && ball.shot.elapsed > .07 && ball.shot.elapsed < .17 && gap(bot, ballPosition(match)) < 1.05,
      };
    }
    if (ball.side === 0) {
      wasCharging = false;
      // Guard from a respectful distance, between the player and the rim.
      const toHoop = toward(seen, { x: 0, z: COURT.hoopZ });
      const target = { x: seen.x + toHoop.x * 1.6, z: seen.z + toHoop.z * 1.6 };
      const close = gap(bot, human) < .9 && (match.shooting === null || match.shooting > .3);
      const reach = close && t >= reachAt && random() < .5;
      if (reach) reachAt = t + 1.8 + random() * 1.6;
      return { move: toward(bot, target, .85), pace: BOT_PACE, action: reach };
    }
    if (match.mustClear) return { move: toward(bot, { x: bot.x < 0 ? -3.8 : 3.8, z: 1.7 }), pace: BOT_PACE };
    if (match.shooting !== null) {
      if (!wasCharging) {
        const { center, halfWidth, pressure } = shotWindow(match, bot);
        releaseAt = center + (random() * 2 - 1) * halfWidth * (2.1 + pressure * 1.4);
        wasCharging = true;
      }
      return { move: zero, action: match.shooting >= releaseAt };
    }
    wasCharging = false;
    const lane = human.x > .25 ? -3.2 : 3.2;
    const distance = fromHoop(bot);
    const open = gap(bot, human) > 1.9;
    const ready = t >= shootAt && distance < 5.8 && (open || distance < 2.3);
    return {
      move: toward(bot, distance < 4.2 ? { x: lane * .8, z: -3.2 } : { x: lane, z: -2.7 }, .8),
      pace: BOT_PACE - .06,
      action: ready || match.clock < 2.2,
    };
  };
}

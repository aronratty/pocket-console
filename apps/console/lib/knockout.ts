export type Mode = 'versus' | 'bots';
export type Team = 0 | 1;
export type Point = { x: number; z: number };
type Position = Point & { y: number };
export type Seat = { id: string; slot: number; team: Team; bot?: boolean };
export type Fighter = Seat & Point & {
  hp: number; energy: number;
  ax: number; az: number;          // the way the brawler faces and fires, in world space
  side: 1 | -1;                    // 1 starts on the +z edge and sees the arena "up" as -z; -1 is turned around so every team attacks upward
  vx: number; vz: number; speed: number;
  ammo: number;                    // 0..AMMO_MAX, fractions are the reload in progress
  reloadDelay: number; buffer: number;
  aiming: boolean; focus: number;
  hit: number; fire: number; dash: number; dashCooldown: number;
};
// Phones and the keyboard send move/aim in screen space (x right, z down). Bots send world space with `world: true`.
export type Input = {
  move: Point; aim?: Point; world?: boolean;
  fire?: boolean;   // let go of the aim stick, or click: shoots along the aim
  quick?: boolean;  // a tap: auto-aims at the nearest brawler in range
  super?: boolean; dash?: boolean; focus?: boolean;
};
type Shot = Position & { owner: Fighter; vx: number; vy: number; vz: number; life: number; damage: number };
type Burst = Point & { life: number; kind: 'hit' | 'super' | 'ko'; team: Team };
export type Round = {
  time: number; tideSouth: boolean; fighters: Fighter[]; shots: Shot[]; bursts: Burst[];
};
export const TEAM_NAMES = ['Tide', 'Ember'] as const;
export const TEAM_COLORS = ['#3fb4ff', '#ff6b4a'] as const;
export const ROUND_SECONDS = 50;
export const COUNTDOWN = 3;
export const WINS_NEEDED = 3;
export const LIMIT = 13;
export const SUPER_RADIUS = 4.4;
export const AMMO_MAX = 3;
export const RELOAD_SECONDS = 1.15;
export const RANGE = 11.5;
export const SHOT_SPEED = 24;
export const SHOT_DAMAGE = 30;
export const BOT_DAMAGE = 17;
export const COVER = [
  { x: -6.4, z: -3.6, w: 3.8, d: 1.8 },
  { x: 6.4, z: 3.6, w: 3.8, d: 1.8 },
  { x: 6.1, z: -5.6, w: 1.75, d: 3.2 },
  { x: -6.1, z: 5.6, w: 1.75, d: 3.2 },
  { x: -.2, z: 0, w: 2.5, d: 1.65 },
  { x: -3.4, z: 6.6, w: 1.5, d: 1.5 },
  { x: 3.4, z: -6.6, w: 1.5, d: 1.5 },
];
const SHOT_HEIGHT = 1.02;
const RADIUS = .51;
const HIT_RADIUS = .62;
const AIM_DEAD = .22;
const FIRE_GAP = .27;
const AIM_CONE = Math.cos(13 * Math.PI / 180); // aim assist only snaps to someone you were already pointing near

export function createRoster(phones: { controllerId: string; playerSlot: number }[], mode: Mode): Seat[] {
  const humans = [...phones].sort((a, b) => a.playerSlot - b.playerSlot).slice(0, 4).map((p, index): Seat => ({
    id: p.controllerId, slot: p.playerSlot, team: mode === 'bots' ? 0 : (index % 2) as Team,
  }));
  if (mode === 'versus') return humans;
  if (!humans.length) humans.push({ id: 'keyboard', slot: 1, team: 0 });
  return [...humans, ...humans.map((_, index): Seat => ({ id: `bot-${index}`, slot: index + 1, team: 1, bot: true }))];
}

export function createRound(seats: Seat[], number: number): Round {
  const index = [0, 0];
  const tideSouth = number % 2 === 1;
  return {
    time: -COUNTDOWN, tideSouth, shots: [], bursts: [],
    fighters: seats.map(seat => {
      const groupSize = seats.filter(member => member.team === seat.team).length;
      const side: 1 | -1 = (seat.team === 0) === tideSouth ? 1 : -1;
      return {
        ...seat, x: (index[seat.team]++ - (groupSize - 1) / 2) * 2.65, z: side * 9.7, side,
        hp: 100, energy: 60, ax: 0, az: -side, speed: 0, vx: 0, vz: 0,
        ammo: AMMO_MAX, reloadDelay: 0, buffer: 0, aiming: false, focus: 0,
        fire: 0, hit: 0, dash: 0, dashCooldown: 0,
      };
    }),
  };
}

export function safeRadius(time: number) {
  return 14 - Math.min(1, Math.max(0, (time - 24) / 22)) * 10;
}

function blocked(x: number, z: number, padding = 0) {
  return COVER.some(cover => Math.abs(x - cover.x) < cover.w / 2 + padding && Math.abs(z - cover.z) < cover.d / 2 + padding);
}

// A fixed, angled camera that follows the brawler. Everyone sees their own team at the bottom of the screen.
export function topView(fighter: Fighter, aspect: number) {
  const distance = Math.min(22, Math.max(16.5, 9.4 / (Math.tan(19 * Math.PI / 180) * Math.max(.4, aspect))));
  const pitch = 57 * Math.PI / 180;
  const lead = 2.2; // look a little toward where the brawler is aiming
  const focus = { x: fighter.x + fighter.ax * lead * .5, z: fighter.z + fighter.az * lead * .5 - fighter.side * 1.1 };
  return {
    target: { x: focus.x, y: 0, z: focus.z },
    position: { x: focus.x, y: Math.sin(pitch) * distance, z: focus.z + fighter.side * Math.cos(pitch) * distance },
    fov: 38,
  };
}

// Screen space to world space for this brawler's camera.
export function toWorld(fighter: Pick<Fighter, 'side'>, p: Point): Point {
  return { x: p.x * fighter.side, z: p.z * fighter.side };
}

function clearPath(from: Point, to: Point, padding = 0) {
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) * 4);
  for (let i = 1; i <= steps; i++) {
    if (blocked(from.x + (to.x - from.x) * i / steps, from.z + (to.z - from.z) * i / steps, padding)) return false;
  }
  return true;
}

function damage(round: Round, target: Fighter, amount: number, source?: Fighter) {
  if (target.hp <= 0) return;
  target.hp = Math.max(0, target.hp - amount);
  if (source) {
    target.hit = .18;
    source.energy = Math.min(100, source.energy + 13);
    round.bursts.push({ x: target.x, z: target.z, kind: target.hp <= 0 ? 'ko' : 'hit', life: .55, team: target.team });
  } else if (target.hp <= 0) {
    round.bursts.push({ x: target.x, z: target.z, kind: 'ko', life: .55, team: target.team });
  }
}

function enemyAt(round: Round, team: Team, point: Point) {
  return round.fighters.find(fighter => fighter.team !== team && fighter.hp > 0 && Math.hypot(fighter.x - point.x, fighter.z - point.z) <= HIT_RADIUS);
}

// Pick the enemy the player most plausibly meant: inside the cone around the aim, or simply the nearest for a tap.
function pickTarget(round: Round, fighter: Fighter, base: Point | null) {
  let best: Fighter | undefined, bestScore = -Infinity;
  for (const enemy of round.fighters) {
    if (enemy.team === fighter.team || enemy.hp <= 0) continue;
    const dx = enemy.x - fighter.x, dz = enemy.z - fighter.z, distance = Math.hypot(dx, dz);
    if (distance < .01 || distance > RANGE + .4 || !clearPath(fighter, enemy)) continue;
    const alignment = base ? (dx * base.x + dz * base.z) / distance : 0;
    if (base && alignment < AIM_CONE) continue;
    const score = base ? alignment : -distance;
    if (score > bestScore) { best = enemy; bestScore = score; }
  }
  return best;
}

// Shots lead a moving target a little, so strafing is a defence and standing still is not.
function leadAt(fighter: Fighter, enemy: Fighter): Point {
  const distance = Math.hypot(enemy.x - fighter.x, enemy.z - fighter.z);
  const t = distance / SHOT_SPEED * .8;
  const x = enemy.x + enemy.vx * t - fighter.x, z = enemy.z + enemy.vz * t - fighter.z;
  const length = Math.hypot(x, z) || 1;
  return { x: x / length, z: z / length };
}

function botInput(round: Round, fighter: Fighter): Input | undefined {
  let target: Fighter | undefined;
  let distance = Infinity;
  for (const enemy of round.fighters) {
    if (enemy.team === fighter.team || enemy.hp <= 0) continue;
    const gap = Math.hypot(enemy.x - fighter.x, enemy.z - fighter.z);
    if (gap < distance) { target = enemy; distance = gap; }
  }
  if (!target || distance < .01) return;
  const x = (target.x - fighter.x) / distance, z = (target.z - fighter.z) / distance;
  const clear = clearPath(fighter, target);
  const strafe = Math.sin(round.time * 1.5 + fighter.slot * 2) * .64;
  const advance = distance > 6 || !clear ? .9 : distance < 3 ? -.62 : .12;
  let move = { x: x * advance - z * strafe, z: z * advance + x * strafe };
  if (Math.hypot(fighter.x, fighter.z) > safeRadius(round.time) - 1.1) {
    const center = Math.hypot(fighter.x, fighter.z);
    move = { x: -fighter.x / center, z: -fighter.z / center };
  }
  if (blocked(fighter.x + move.x * 1.15, fighter.z + move.z * 1.15, RADIUS)) {
    // Pick a clear step that moves toward the current destination.
    const desired = move;
    let best = -Infinity;
    for (let i = 0; i < 12; i++) {
      const angle = i * Math.PI / 6;
      const step = { x: Math.cos(angle), z: Math.sin(angle) };
      if (blocked(fighter.x + step.x * 1.15, fighter.z + step.z * 1.15, RADIUS)) continue;
      const dot = step.x * desired.x + step.z * desired.z + .18 * (step.x * -z + step.z * x) * Math.sign(strafe);
      if (dot > best) { best = dot; move = step; }
    }
  }
  const wobble = Math.sin(round.time * 3.5 + fighter.slot) * .115;
  return {
    world: true, move, aim: { x: x - z * wobble, z: z + x * wobble },
    fire: distance < 10.5 && clear,
    super: distance <= SUPER_RADIUS && fighter.energy >= 100,
  };
}

function shove(fighter: Fighter, dx: number, dz: number) {
  const x = Math.max(-LIMIT, Math.min(LIMIT, fighter.x + dx));
  const z = Math.max(-LIMIT, Math.min(LIMIT, fighter.z + dz));
  if (!blocked(x, fighter.z, RADIUS)) fighter.x = x;
  if (!blocked(fighter.x, z, RADIUS)) fighter.z = z;
}

function moveFighter(fighter: Fighter, move: Point, dt: number) {
  const amount = Math.min(1, Math.hypot(move.x, move.z));
  const top = (fighter.bot ? 5 : 7.3) * (1 - .45 * fighter.focus);
  let tx = 0, tz = 0;
  if (fighter.dash > 0) {
    const dir = amount > .05 ? { x: move.x / Math.hypot(move.x, move.z), z: move.z / Math.hypot(move.x, move.z) } : { x: fighter.ax, z: fighter.az };
    tx = dir.x * top * 2.7; tz = dir.z * top * 2.7;
  } else if (amount > 0) {
    const length = Math.hypot(move.x, move.z);
    tx = move.x / length * amount * top; tz = move.z / length * amount * top;
  }
  // Quick to get going and a short slide to stop, so movement feels weighty without feeling slow.
  const ease = 1 - Math.exp(-dt * (fighter.dash > 0 ? 45 : amount > 0 ? 17 : 12));
  fighter.vx += (tx - fighter.vx) * ease;
  fighter.vz += (tz - fighter.vz) * ease;
  const oldX = fighter.x, oldZ = fighter.z;
  const x = Math.max(-LIMIT, Math.min(LIMIT, fighter.x + fighter.vx * dt));
  const z = Math.max(-LIMIT, Math.min(LIMIT, fighter.z + fighter.vz * dt));
  if (!blocked(x, fighter.z, RADIUS)) fighter.x = x; else fighter.vx = 0;
  if (!blocked(fighter.x, z, RADIUS)) fighter.z = z; else fighter.vz = 0;
  fighter.speed = Math.hypot(fighter.x - oldX, fighter.z - oldZ) / dt;
}

const zero = { x: 0, z: 0 };
function turn(fighter: Fighter, dir: Point, rate: number, dt: number) {
  const length = Math.hypot(dir.x, dir.z);
  if (length < .001) return;
  const want = Math.atan2(dir.x, dir.z), have = Math.atan2(fighter.ax, fighter.az);
  const delta = Math.atan2(Math.sin(want - have), Math.cos(want - have));
  const next = have + delta * (rate >= 100 ? 1 : 1 - Math.exp(-dt * rate));
  fighter.ax = Math.sin(next); fighter.az = Math.cos(next);
}

function launch(round: Round, fighter: Fighter, dir: Point) {
  fighter.ammo -= 1;
  fighter.fire = fighter.bot ? .8 + Math.random() * .35 : FIRE_GAP;
  fighter.reloadDelay = .35;
  fighter.buffer = 0;
  const speed = SHOT_SPEED * (1 + .15 * fighter.focus);
  round.shots.push({
    owner: fighter, x: fighter.x + dir.x * .6, y: SHOT_HEIGHT, z: fighter.z + dir.z * .6,
    vx: dir.x * speed, vy: 0, vz: dir.z * speed, life: RANGE / SHOT_SPEED,
    damage: (fighter.bot ? BOT_DAMAGE : SHOT_DAMAGE) * (1 + .3 * fighter.focus),
  });
}

export function stepRound(round: Round, inputs: ReadonlyMap<string, Input>, dt: number) {
  round.time += dt;
  if (round.time < 0) return;
  for (const fighter of round.fighters) {
    fighter.hit = Math.max(0, fighter.hit - dt);
    fighter.fire = Math.max(0, fighter.fire - dt);
    fighter.dash = Math.max(0, fighter.dash - dt);
    fighter.dashCooldown = Math.max(0, fighter.dashCooldown - dt);
    fighter.buffer = Math.max(0, fighter.buffer - dt);
    fighter.reloadDelay = Math.max(0, fighter.reloadDelay - dt);
    if (fighter.hp <= 0) continue;
    fighter.energy = Math.min(100, fighter.energy + dt * 4.5);
    const input = fighter.bot ? botInput(round, fighter) : inputs.get(fighter.id);
    fighter.focus += (Number(!!input?.focus) - fighter.focus) * (1 - Math.exp(-dt * 12));

    const move = input ? (input.world ? input.move : toWorld(fighter, input.move)) : zero;
    const aim = input?.aim ? (input.world ? input.aim : toWorld(fighter, input.aim)) : undefined;
    const aimLength = aim ? Math.hypot(aim.x, aim.z) : 0;
    fighter.aiming = aimLength > AIM_DEAD;
    if (fighter.aiming && aim) turn(fighter, aim, 100, dt);
    else if (Math.hypot(move.x, move.z) > .2) turn(fighter, move, 14, dt);

    if (input?.dash && fighter.dashCooldown <= 0) { fighter.dash = .2; fighter.dashCooldown = 1.4; }
    moveFighter(fighter, move, dt);

    // Ammo: three bars, each refilling after a short pause since the last shot.
    if (fighter.ammo < AMMO_MAX && fighter.reloadDelay <= 0) fighter.ammo = Math.min(AMMO_MAX, fighter.ammo + dt / RELOAD_SECONDS);
    if (input?.fire || input?.quick) fighter.buffer = .25; // a press just before the gun is ready still counts
    if (fighter.buffer > 0 && fighter.fire <= 0 && fighter.ammo >= 1) {
      let dir: Point = { x: fighter.ax, z: fighter.az };
      if (!fighter.bot) {
        const enemy = pickTarget(round, fighter, input?.quick ? null : dir);
        if (enemy) dir = leadAt(fighter, enemy);
      }
      if (input?.quick) turn(fighter, dir, 100, dt);
      launch(round, fighter, dir);
    }
    if (input?.super && fighter.energy >= 100) {
      fighter.energy = 0;
      round.bursts.push({ x: fighter.x, z: fighter.z, kind: 'super', life: .55, team: fighter.team });
      for (const enemy of round.fighters) {
        const gap = Math.hypot(enemy.x - fighter.x, enemy.z - fighter.z);
        if (enemy.team !== fighter.team && enemy.hp > 0 && gap <= SUPER_RADIUS) {
          damage(round, enemy, 55);
          const away = gap > .01 ? { x: (enemy.x - fighter.x) / gap, z: (enemy.z - fighter.z) / gap } : { x: 0, z: 1 };
          for (let i = 0; i < 6; i++) shove(enemy, away.x * .4, away.z * .4);
        }
      }
    }
    if (round.time > 24 && Math.hypot(fighter.x, fighter.z) > safeRadius(round.time)) damage(round, fighter, 27 * dt);
  }

  // Brawlers are solid: no walking through each other.
  for (let i = 0; i < round.fighters.length; i++) {
    for (let j = i + 1; j < round.fighters.length; j++) {
      const a = round.fighters[i], b = round.fighters[j];
      if (a.hp <= 0 || b.hp <= 0) continue;
      const dx = b.x - a.x, dz = b.z - a.z, gap = Math.hypot(dx, dz);
      if (gap >= 1.02 || gap < .001) continue;
      const push = (1.02 - gap) / 2;
      shove(a, -dx / gap * push, -dz / gap * push);
      shove(b, dx / gap * push, dz / gap * push);
    }
  }

  for (let i = round.shots.length - 1; i >= 0; i--) {
    const shot = round.shots[i];
    shot.life -= dt;
    // Substeps keep fast bolts from crossing a fighter or wall between frames.
    const steps = Math.max(1, Math.ceil(SHOT_SPEED * dt / .3));
    for (let j = 0; j < steps && shot.life > 0; j++) {
      shot.x += shot.vx * dt / steps;
      shot.z += shot.vz * dt / steps;
      if (Math.abs(shot.x) > LIMIT + .32 || Math.abs(shot.z) > LIMIT + .32 || blocked(shot.x, shot.z)) { shot.life = 0; break; }
      const hit = enemyAt(round, shot.owner.team, shot);
      if (hit) { damage(round, hit, shot.damage, shot.owner); shot.life = 0; }
    }
    if (shot.life <= 0) round.shots.splice(i, 1);
  }
  for (const burst of round.bursts) burst.life -= dt;
  round.bursts = round.bursts.filter(burst => burst.life > 0);
}

// undefined means play continues, null is a draw.
export function roundWinner(round: Round): Team | null | undefined {
  if (round.time < 0) return;
  const alive = TEAM_NAMES.map((_, team) => round.fighters.filter(fighter => fighter.team === team && fighter.hp > 0));
  if (!alive[0].length || !alive[1].length) return alive[0].length ? 0 : alive[1].length ? 1 : null;
  if (round.time < ROUND_SECONDS) return;
  if (alive[0].length !== alive[1].length) return alive[0].length > alive[1].length ? 0 : 1;
  const [tide, ember] = alive.map(team => team.reduce((hp, fighter) => hp + Math.ceil(fighter.hp), 0));
  return tide === ember ? null : tide > ember ? 0 : 1;
}

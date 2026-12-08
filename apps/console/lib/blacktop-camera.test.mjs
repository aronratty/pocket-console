import test from 'node:test';
import assert from 'node:assert/strict';
import { broadcastTarget, cameraMove, damp, dampBearing } from './blacktop-camera.ts';
import { createMatch } from './blacktop.ts';

test('screen up attacks the same half-court hoop on offense and defense across possession', () => {
  for (const possession of [0, 1]) {
    const match = createMatch(possession);
    for (const x of [-6, 0, 6]) {
      match.players[possession].x = x;
      const view = broadcastTarget(match);
      for (const side of [0, 1]) {
        const up = cameraMove({ x: 0, z: -1 }, view.yaw);
        assert.ok(up.z < 0, `P${side} still moves north`);
        assert.ok(Math.abs(Math.hypot(up.x, up.z) - 1) < 1e-10);
      }
    }
  }
});

test('camera mapping follows intermediate swing and caps diagonal speed', () => {
  for (const angle of [-.6, -.2, 0, .2, .6]) {
    const right = cameraMove({ x: 1, z: 0 }, angle);
    const up = cameraMove({ x: 0, z: -1 }, angle);
    assert.ok(Math.abs(right.x * up.x + right.z * up.z) < 1e-10);
    assert.ok(Math.abs(Math.hypot(...Object.values(cameraMove({ x: 1, z: 1 }, angle))) - 1) < 1e-10);
  }
});

test('possession spring settles in roughly 0.8 seconds without a cut or overshoot', () => {
  for (const fps of [30, 60, 120]) {
    let state = { value: -1, velocity: 0 };
    for (let frame = 0; frame < fps * .8; frame++) {
      const next = damp(state.value, state.velocity, 1, 1 / fps);
      assert.ok(next.value >= state.value && next.value <= 1);
      assert.ok(next.value - state.value < .18);
      state = next;
    }
    assert.ok(state.value > .95);
  }
});


test('offensive up follows the hoop from sidelines and behind the baseline', () => {
  for (const side of [0,1]) for (const [x,z] of [[-6,2],[6,-5],[0,-6.2],[4,5]]) {
    const match = createMatch(side); Object.assign(match.players[side], {x,z});
    const move = cameraMove({x:0,z:-1}, broadcastTarget(match).yaw);
    const toward = {x:-x,z:-5.34-z};
    const alignment = (move.x*toward.x+move.z*toward.z)/Math.hypot(toward.x,toward.z);
    assert.ok(alignment > .999, `side ${side} at ${x}/${z} attacks the basket`);
  }
});


test('camera crossing the rear baseline takes the short angular path', () => {
  const start = Math.PI - .03, target = -Math.PI + .03;
  let state = {value:start, velocity:0};
  for (let frame=0;frame<60;frame++) state=dampBearing(state.value,state.velocity,target,1/60);
  assert.ok(state.value > start && state.value < start + .061);
});

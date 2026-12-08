import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInput } from './input.ts';
import { createGestures } from './gestures.ts';
const W = 800;
function rig() {
  let t = 0; const input = createInput(() => t); const feedback = [];
  const g = createGestures(input, (side, label) => feedback.push(`${side}:${label}`));
  return { g, input, feedback, at(ms) { t = ms; g.tick(t); }, buttons: () => input.frame().buttons, frame: () => input.frame() };
}
test('dragging the left thumb moves, and keeps moving past the hold time without triggering zoom', () => {
  const r = rig(); r.at(0); r.g.down(1, 100, 200, 0, W); r.g.move(1, 160, 200); r.at(600);
  const f = r.frame(); assert.deepEqual(f.buttons, []); assert.ok(f.leftStick.x > .8);
  r.at(900); r.g.move(1, 100, 140); assert.ok(r.frame().leftStick.y < -.8);
});
test('dragging the right thumb looks around', () => {
  const r = rig(); r.at(0); r.g.down(1, 600, 200, 0, W); r.g.move(1, 600, 270); assert.ok(r.frame().rightStick.y > .9); assert.deepEqual(r.frame().leftStick, { x: 0, y: 0 });
  r.g.up(1, 100); assert.deepEqual(r.frame().rightStick, { x: 0, y: 0 });
});
test('holding the left thumb still zooms until release, and the thumb may then slide', () => {
  const r = rig(); r.g.down(1, 100, 200, 0, W); r.at(349); assert.deepEqual(r.buttons(), []);
  r.at(350); assert.deepEqual(r.buttons(), ['ZOOM']); r.g.move(1, 150, 200); assert.ok(r.frame().leftStick.x > .6);
  r.g.up(1, 800); assert.deepEqual(r.buttons(), []);
});
test('a quick left tap fires UTILITY once and does not move', () => {
  const r = rig(); r.g.down(1, 100, 200, 0, W); r.g.move(1, 104, 202); r.g.up(1, 120);
  assert.deepEqual(r.frame().leftStick, { x: 0, y: 0 }); assert.deepEqual(r.buttons(), ['UTILITY']); r.at(500); assert.deepEqual(r.buttons(), []);
});
test('double tap on the right shoots; a single tap does not; slow taps do not', () => {
  let r = rig(); r.g.down(1, 600, 200, 0, W); r.g.up(1, 80); assert.deepEqual(r.buttons(), []);
  r.g.down(2, 600, 200, 200, W); r.g.up(2, 260); assert.deepEqual(r.buttons(), ['SHOOT']);
  r = rig(); r.g.down(1, 600, 200, 0, W); r.g.up(1, 80); r.g.down(2, 600, 200, 900, W); r.g.up(2, 960); assert.deepEqual(r.buttons(), []);
  r = rig(); r.g.down(1, 600, 200, 0, W); r.g.up(1, 80); r.g.down(2, 600, 200, 150, W); r.g.up(2, 230); r.g.down(3, 600, 200, 300, W); r.g.up(3, 360);
  assert.deepEqual(r.frame().buttons, ['SHOOT'], 'a third tap must not chain into a second shot');
});
test('holding the right thumb triggers SUPER until release', () => {
  const r = rig(); r.g.down(1, 600, 200, 0, W); r.at(400); assert.deepEqual(r.buttons(), ['SUPER']); r.g.up(1, 900); assert.deepEqual(r.buttons(), []);
});
test('pressing both thumbs together is DUAL and suppresses zoom, super and taps', () => {
  const r = rig(); r.g.down(1, 100, 200, 0, W); r.g.down(2, 600, 200, 60, W);
  assert.deepEqual(r.buttons(), [], 'not yet: waiting to see whether the thumbs move'); r.at(100); assert.deepEqual(r.buttons(), []); r.at(150);
  assert.deepEqual(r.buttons(), ['DUAL']); r.at(700); assert.deepEqual(r.buttons(), ['DUAL']);
  r.g.up(1, 800); assert.deepEqual(r.buttons(), ['DUAL'], 'still down on one side'); r.g.up(2, 820); r.at(1000);
  assert.deepEqual(r.buttons(), []); r.g.down(3, 600, 200, 1100, W); r.g.up(3, 1150); r.g.down(4, 600, 200, 1200, W); r.g.up(4, 1250); assert.deepEqual(r.buttons(), ['SHOOT']);
});
test('a very quick two-thumb tap still reports DUAL for the pulse duration', () => {
  const r = rig(); r.g.down(1, 100, 200, 0, W); r.g.down(2, 600, 200, 10, W); r.g.up(1, 30); r.g.up(2, 35); assert.deepEqual(r.buttons(), ['DUAL']);
});
test('a right tap while the left thumb is already moving is just a tap, not DUAL', () => {
  const r = rig(); r.g.down(1, 100, 200, 0, W); r.g.move(1, 170, 200); r.g.down(2, 600, 200, 50, W); r.g.up(2, 90);
  assert.deepEqual(r.buttons(), []); assert.ok(r.frame().leftStick.x > .9);
});
test('extra fingers on an occupied side are ignored; cancel releases everything', () => {
  const r = rig(); assert.equal(r.g.down(1, 100, 200, 0, W), true); assert.equal(r.g.down(2, 110, 210, 5, W), false);
  r.at(400); assert.deepEqual(r.buttons(), ['ZOOM']); r.g.cancel(); assert.deepEqual(r.buttons(), []);
});
test('starting to move both thumbs together is play, not DUAL', () => {
  const r = rig(); r.g.down(1, 100, 200, 0, W); r.g.down(2, 600, 200, 20, W); r.g.move(1, 170, 200); r.g.move(2, 600, 130); r.at(200); r.at(700);
  const f = r.frame(); assert.deepEqual(f.buttons, []); assert.ok(f.leftStick.x > .9 && f.rightStick.y < -.9);
});
test('after DUAL, either thumb may still steer without ending it early', () => {
  const r = rig(); r.g.down(1, 100, 200, 0, W); r.g.down(2, 600, 200, 20, W); r.at(150); r.g.move(1, 170, 200);
  const f = r.frame(); assert.deepEqual(f.buttons, ['DUAL']); assert.ok(f.leftStick.x > .9);
});

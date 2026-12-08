import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInput, normalizeStick, PULSE_MS } from './input.ts';
test('diagonal stick travel stays inside the unit circle', () => { const value = normalizeStick(100, -100, 50); assert.ok(Math.abs(Math.hypot(value.x, value.y) - 1) < 1e-10); assert.ok(value.x > 0 && value.y < 0); });
test('center dead zone suppresses accidental movement', () => { assert.deepEqual(normalizeStick(1, 1, 50), { x: 0, y: 0 }); });
test('both sticks and held buttons coexist; reset releases everything; sequence always increases', () => {
  const input = createInput(() => 0); input.setLeft({ x: .8, y: -.2 }); input.setRight({ x: -.5, y: .5 }); input.setHeld('ZOOM', true);
  const first = input.frame(); assert.deepEqual(first.buttons, ['ZOOM']); assert.equal(first.leftStick.x, .8); assert.equal(first.rightStick.y, .5);
  input.reset(); const second = input.frame(); assert.deepEqual(second.buttons, []); assert.deepEqual(second.leftStick, { x: 0, y: 0 }); assert.deepEqual(second.rightStick, { x: 0, y: 0 }); assert.ok(second.sequence > first.sequence);
  assert.equal(first.leftStick.x, .8, 'sent frames are snapshots');
});
test('a pulse is reported for long enough that the console cannot miss it, then disappears', () => {
  let t = 1000; const input = createInput(() => t); input.pulse('SHOOT');
  assert.deepEqual(input.frame().buttons, ['SHOOT']); t += PULSE_MS - 1; assert.deepEqual(input.frame().buttons, ['SHOOT']);
  t += 1; assert.deepEqual(input.frame().buttons, []);
});
test('buttons keep a stable order and never repeat', () => {
  const input = createInput(() => 0); input.setHeld('SUPER', true); input.pulse('SUPER'); input.pulse('UTILITY'); input.setHeld('ZOOM', true);
  assert.deepEqual(input.frame().buttons, ['UTILITY', 'ZOOM', 'SUPER']);
});

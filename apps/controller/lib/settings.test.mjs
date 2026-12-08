import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitize, defaultSettings, applySettings, fields } from './settings.ts';
import { gestureConfig, defaultGestureConfig } from './gestures.ts';
test('missing, junk and null settings fall back to the defaults', () => {
  for (const raw of [undefined, null, 'x', 5, [], {}, { holdMs: 'fast', haptics: 'yes' }, { holdMs: NaN }]) assert.deepEqual(sanitize(raw), defaultSettings);
});
test('values are clamped to the slider range and snapped to its step', () => {
  const s = sanitize({ holdMs: 9999, tapMs: -5, doubleTapMs: 333, stickRadius: 63, dualConfirmMs: 101, haptics: false });
  assert.equal(s.holdMs, 700); assert.equal(s.tapMs, 100); assert.equal(s.doubleTapMs, 330); assert.equal(s.stickRadius, 64); assert.equal(s.dualConfirmMs, 100); assert.equal(s.haptics, false);
});
test('every default sits inside its own slider range', () => {
  for (const f of fields) { assert.ok(defaultSettings[f.key] >= f.min && defaultSettings[f.key] <= f.max, f.key); assert.equal(sanitize({ [f.key]: defaultSettings[f.key] })[f.key], defaultSettings[f.key], `${f.key} default is on a step`); }
});
test('applying settings changes the live gesture config, and defaults stay untouched', () => {
  applySettings({ ...defaultSettings, holdMs: 500, stickRadius: 80 });
  assert.equal(gestureConfig.holdMs, 500); assert.equal(gestureConfig.stickRadius, 80); assert.equal(defaultGestureConfig.holdMs, 350);
  applySettings(defaultSettings); assert.deepEqual({ ...gestureConfig }, { ...defaultGestureConfig });
});

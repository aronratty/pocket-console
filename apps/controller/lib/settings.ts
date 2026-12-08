import { defaultGestureConfig, gestureConfig, type GestureConfig } from './gestures.ts';

// What a player can tune on the phone. Timings come from gestures.ts; haptics is phone-only.
export type Settings = Pick<GestureConfig, 'holdMs' | 'tapMs' | 'doubleTapMs' | 'dualConfirmMs' | 'stickRadius'> & { haptics: boolean };
export type Field = Exclude<keyof Settings, 'haptics'>;
export const fields: { key: Field; label: string; hint: string; min: number; max: number; step: number; unit: string }[] = [
  { key: 'holdMs', label: 'Hold time', hint: 'How long to rest your left thumb before zoom starts', min: 200, max: 700, step: 25, unit: 'ms' },
  { key: 'tapMs', label: 'Tap length', hint: 'Longest touch that still counts as a tap', min: 100, max: 350, step: 10, unit: 'ms' },
  { key: 'doubleTapMs', label: 'Double-tap window', hint: 'Time allowed between the two taps that shoot', min: 150, max: 500, step: 10, unit: 'ms' },
  { key: 'dualConfirmMs', label: 'Both-thumbs delay', hint: 'How long both thumbs must rest together', min: 40, max: 250, step: 10, unit: 'ms' },
  { key: 'stickRadius', label: 'Stick size', hint: 'How far a thumb travels for full speed', min: 40, max: 110, step: 2, unit: 'px' },
];
export const defaultSettings: Settings = { holdMs: defaultGestureConfig.holdMs, tapMs: defaultGestureConfig.tapMs, doubleTapMs: defaultGestureConfig.doubleTapMs, dualConfirmMs: defaultGestureConfig.dualConfirmMs, stickRadius: defaultGestureConfig.stickRadius, haptics: true };
const storageKey = 'pocket-controller-settings-v1';

// Anything stored or typed is clamped to the slider range, so a bad value can never break the gestures.
export function sanitize(raw: unknown): Settings {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const result: Settings = { ...defaultSettings };
  for (const f of fields) {
    const value = input[f.key];
    if (typeof value === 'number' && Number.isFinite(value)) result[f.key] = Math.min(f.max, Math.max(f.min, Math.round(value / f.step) * f.step));
  }
  if (typeof input.haptics === 'boolean') result.haptics = input.haptics;
  return result;
}
export function loadSettings(): Settings { try { return sanitize(JSON.parse(localStorage.getItem(storageKey) || 'null')); } catch { return { ...defaultSettings }; } }
export function saveSettings(settings: Settings) { try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch { /* settings still apply for this session */ } }
export function applySettings(settings: Settings) { Object.assign(gestureConfig, { holdMs: settings.holdMs, tapMs: settings.tapMs, doubleTapMs: settings.doubleTapMs, dualConfirmMs: settings.dualConfirmMs, stickRadius: settings.stickRadius }); }

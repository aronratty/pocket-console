// Console-side settings. Gesture timings are tuned on the phone itself; this is only what the console owns.
export type Settings = { cursorSpeed: number };
export const cursorSpeeds = { min: 0.5, max: 2, step: 0.25 };
export const defaultSettings: Settings = { cursorSpeed: 1 };
const storageKey = 'pocket-console-settings-v1';
export function sanitize(raw: unknown): Settings {
  const value = (raw as { cursorSpeed?: unknown } | null)?.cursorSpeed;
  if (typeof value !== 'number' || !Number.isFinite(value)) return { ...defaultSettings };
  const snapped = Math.round(value / cursorSpeeds.step) * cursorSpeeds.step;
  return { cursorSpeed: Math.min(cursorSpeeds.max, Math.max(cursorSpeeds.min, snapped)) };
}
export function loadSettings(): Settings { try { return sanitize(JSON.parse(localStorage.getItem(storageKey) || 'null')); } catch { return { ...defaultSettings }; } }
export function saveSettings(settings: Settings) { try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch { /* applies for this session only */ } }

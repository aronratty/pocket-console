// One master switch for menu cues and game audio. Never start a context before a trusted gesture.
let context: AudioContext | null = null;
let enabled = false;
export function soundContext() { return context; }
export function soundOn() { return enabled; }
export function setSound(on: boolean) {
  enabled = on;
  try { localStorage.setItem('pocket-console-sound', on ? 'on' : 'off'); } catch { /* session only */ }
  window.dispatchEvent(new Event('pocket-sound'));
}
export async function unlockSound() {
  try { context ??= new AudioContext(); await context.resume(); } catch { /* Browser policy keeps audio silent. */ }
}
export function systemCue(kind: 'focus' | 'select' | 'back' | 'boot') {
  if (!enabled || context?.state !== 'running') return;
  const audio = context;
  const notes = kind === 'boot' ? [262, 392, 523, 784] : kind === 'focus' ? [620] : kind === 'back' ? [440, 330] : [523, 784];
  notes.forEach((frequency, i) => {
    const oscillator = audio.createOscillator(), gain = audio.createGain(), at = audio.currentTime + i * .075;
    oscillator.type = 'sine'; oscillator.frequency.setValueAtTime(frequency, at);
    gain.gain.setValueAtTime(.0001, at); gain.gain.exponentialRampToValueAtTime(kind === 'focus' ? .018 : .045, at + .008);
    gain.gain.exponentialRampToValueAtTime(.0001, at + .16);
    oscillator.connect(gain).connect(audio.destination); oscillator.start(at); oscillator.stop(at + .18);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
  });
}

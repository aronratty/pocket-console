'use client';
import { defaultSettings, fields, type Settings } from '../lib/settings';

export function SettingsPanel({ settings, onChange, onClose }: { settings: Settings; onChange: (next: Settings) => void; onClose: () => void }) {
  return <section className="settings" role="dialog" aria-modal="true" aria-label="Controller settings">
    <header className="settings-head">
      <h2>Controller settings</h2>
      <div className="settings-actions">
        <button onClick={() => onChange(defaultSettings)}>Reset</button>
        <button className="primary" onClick={onClose}>Done</button>
      </div>
    </header>
    <div className="settings-list">
      {fields.map(f => <label key={f.key} className="setting">
        <span className="setting-top">{f.label}<output>{settings[f.key]} {f.unit}</output></span>
        <input type="range" min={f.min} max={f.max} step={f.step} value={settings[f.key]} onChange={e => onChange({ ...settings, [f.key]: Number(e.target.value) })} />
        <small>{f.hint}</small>
      </label>)}
      <label className="setting setting-toggle"><span><span className="setting-top">Vibration</span><small>A short buzz when a gesture fires (Android)</small></span>
        <input type="checkbox" checked={settings.haptics} onChange={e => onChange({ ...settings, haptics: e.target.checked })} /></label>
    </div>
  </section>;
}

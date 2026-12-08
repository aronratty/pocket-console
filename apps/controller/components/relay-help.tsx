import type { UnreachableAdvice } from '@gaming/protocol';

// Shown when the page loaded but the relay cannot be reached. Plain words and a short checklist; the app keeps retrying.
export function RelayHelp({ advice, overlay = false }: { advice: UnreachableAdvice; overlay?: boolean }) {
  return <section className={`relay-help${overlay ? ' overlay' : ''}`} role="alert" data-testid="relay-help">
    <h2>{advice.title}</h2>
    {advice.host && <p>Trying to reach <code>{advice.host}</code>. Still retrying in the background.</p>}
    <ol>{advice.steps.map(step => <li key={step}>{step}</li>)}</ol>
  </section>;
}

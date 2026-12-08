'use client';
import { useEffect, useRef, useState } from 'react';

const games = [
  { title: 'Blacktop 1v1', genre: 'POCKET SPORTS', description: 'The lights are on. The court is yours.', detail: 'One-on-one basketball · Shared screen · 1–2 players', className: 'blacktop', word: 'BLACK\nTOP', number: '01' },
  { title: 'Circuit Clash', genre: 'POCKET ARCADE', description: 'Small island. Big rivalries.', detail: 'Twin-stick knockout · Split-screen · 1–4 players', className: 'clash', word: 'CIRCUIT\nCLASH', number: '02' },
  { title: 'Range Zero', genre: 'POCKET LAB', description: 'Find your focus. Take your shot.', detail: 'Target practice · Split-screen · 1–4 phones', className: 'range', word: 'RANGE\nZERO', number: '03' },
];
export function GameLibrary({ onBlacktop, onKnockout, onRange, onFocusGame }: {
  onBlacktop: () => void; onKnockout: () => void; onRange: () => void; onFocusGame: (index: number) => void;
}) {
  const [active, setActive] = useState(0);
  const rail = useRef<HTMLDivElement>(null);
  const focusRef = useRef(onFocusGame); focusRef.current = onFocusGame;
  const callbacks = [onBlacktop, onKnockout, onRange];
  useEffect(() => {
    focusRef.current(active);
  }, [active]);
  function centerCard(index: number) {
    const element = rail.current, card = element?.children[index] as HTMLElement | undefined;
    if (element && card) element.scrollTo({left: card.offsetLeft - element.offsetLeft - parseFloat(getComputedStyle(element).paddingLeft), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  }
  useEffect(() => {
    const focus = (event: Event) => {
      const target = (event as CustomEvent<HTMLElement>).detail;
      const card = target?.closest<HTMLElement>('[data-game-index]');
      if (card) setActive(Number(card.dataset.gameIndex));
    };
    window.addEventListener('pocket-focus', focus);
    return () => window.removeEventListener('pocket-focus', focus);
  }, []);
  return <section className="games-section" aria-label="Games">
    <div className="games-heading"><span className="eyebrow">PLAY SOMETHING GREAT</span><span className="library-count">YOUR COLLECTION / 03</span></div>
    <div className="games-rail library-carousel" data-edge-scroll ref={rail}>
      {games.map((game, index) => <button key={game.title} data-target data-game-index={index} className={`cover-tile cover-${game.className}${active === index ? ' is-focused' : ''}`} aria-label={`Select ${game.title}`} aria-pressed={active === index}
        onFocus={() => { setActive(index); centerCard(index); }} onPointerMove={() => setActive(index)} onClick={() => { if (active === index) callbacks[index](); else setActive(index); }}>
        <span className="cover-edition">{game.genre} <i>{game.number}</i></span>
        <span className={`cover-illustration ${game.className}-art`} aria-hidden="true">{index === 0 ? <><span className="blacktop-art-court"/><span className="blacktop-art-rim"/><span className="blacktop-art-ball"/></> : index === 1 ? <><span className="clash-track"/><span className="clash-bot clash-bot-tide"><i/><b/><em/></span><span className="clash-bot clash-bot-ember"><i/><b/><em/></span><span className="clash-spark"/></> : <><span className="art-grid"/><span className="art-orb orb-one"/><span className="art-orb orb-two"/></>}</span>
        <strong>{game.word.split('\n').map(word => <span key={word}>{word}</span>)}</strong>
        <span className="cover-footer">POCKET ORIGINALS <i>LOCAL PLAY</i></span>
      </button>)}
    </div>
    <div className="library-detail" key={active}>
      <div><span className="eyebrow">{games[active].detail}</span><h1>{games[active].title}</h1><p>{games[active].description}</p></div>
      <button data-target className="os-play" onClick={callbacks[active]} aria-label={`Play ${games[active].title}`}><span aria-hidden="true">▷</span> Play</button>
    </div>
  </section>;
}

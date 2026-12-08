'use client';
// Development-only reproducible visual fixtures. Uses the actual renderers and rules, with seeded inputs.
import { useEffect, useRef, useState } from 'react';
import { createCourt } from '../lib/blacktop-court';
import { createArena } from '../lib/knockout-arena';
import { createMatch, stepMatch, shotWindow } from '../lib/blacktop';
import { createRoster, createRound, stepRound } from '../lib/knockout';

const cases = ['Broadcast', 'Possession swing', 'Wide separation', 'Shot meter', 'Made shot', 'Block', 'Steal', 'Clash 1P', 'Clash 4P', 'Clash Super'] as const;
type Case = typeof cases[number];
const idle = { move: { x: 0, z: 0 } };
export function PresentationLab() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [fixture, setFixture] = useState<Case>('Broadcast');
  const [details, setDetails] = useState('');
  const [benchmark, setBenchmark] = useState('');
  const action = useRef<(() => void) | null>(null);
  useEffect(() => {
    const board = canvas.current!;
    let disposed = false, frame = 0, timer: ReturnType<typeof setTimeout> | undefined;
    setBenchmark('');
    const match = createMatch(); match.check = 0;
    const clash = fixture.startsWith('Clash');
    const court = clash ? null : createCourt(board), arena = clash ? createArena(board) : null;
    const seats = createRoster(Array.from({ length: fixture === 'Clash 1P' ? 1 : 4 }, (_, i) => ({controllerId:`lab-${i}`, playerSlot:i+1})), 'bots');
    const round = createRound(seats, 1); round.time = 2;
    round.fighters.forEach((p,i) => { p.z = p.team ? -3 : 3; p.x = ((i % 4) - 1.5) * 2.3; p.energy = 100; });
    const ids = seats.filter(s => !s.bot).map(s => s.id);
    let seed = 13;
    const random = () => ((seed = seed * 16807 % 2147483647) / 2147483647);
    if (fixture === 'Wide separation') { match.players[0].x = -6.7; match.players[0].z = 5.9; match.players[1].x = 6.7; match.players[1].z = -5.8; }
    if (['Shot meter', 'Made shot', 'Block'].includes(fixture)) {
      match.players[0].z = -2.5; match.players[1].x = 5;
      stepMatch(match, [{...idle, action:true}, idle], 1/60, random);
      const center = shotWindow(match, match.players[0]).center;
      while (match.shooting !== null && match.shooting < center - .02) stepMatch(match, [idle,idle], 1/60, random);
      if (fixture !== 'Shot meter') stepMatch(match, [{...idle, action:true}, idle], 1/60, random);
      if (fixture === 'Block') {
        match.players[1].x = -.7; match.players[1].z = -2.9;
        stepMatch(match, [idle, {...idle, action:true}], 1/60, () => 0);
      }
    }
    if (fixture === 'Steal') {
      match.players[1].x = -.05; match.players[1].z = 1.2;
      stepMatch(match, [idle, {...idle, action:true}], 1/60, () => 0);
    }
    if (fixture === 'Clash Super') stepRound(round, new Map([['lab-0', {...idle, super:true}]]), 1/60);
    let elapsed = 0, completed = false;
    function render() {
      if (disposed) return;
      elapsed += 1/60;
      if (court) {
        if (fixture === 'Possession swing' && elapsed > 1) {
          match.possession = 1; match.ball = {kind:'held',side:1}; match.players[1].x = 2.5;
        }
        if (fixture === 'Made shot' && match.score[0] === 0) stepMatch(match, [idle,idle], 1/60, random);
        court.render(match, 1/60);
        const visible = match.players.map(p => court.project(p.x, 2, p.z).visible);
        const hoop = court.project(0, 3.8, -5.34).visible;
        if (elapsed > 2 && !completed) { completed = true; setDetails(`Possession ${match.possession} · Score ${match.score.join(':')} · ${match.notice} · players in frame ${visible.join('/')} · hoop ${hoop}`); }
      } else arena!.render(round, ids);
      timer = setTimeout(render, 16);
    }
    action.current = () => {
      cancelAnimationFrame(frame); if (timer) clearTimeout(timer);
      const samples: number[] = [];
      function sample() {
        if (disposed) return;
        const start = performance.now();
        if (arena) { stepRound(round, new Map(), 1/60); arena.render(round, ids); arena.finish(); }
        else { court!.render(match, 1/60); court!.finish(); }
        samples.push(performance.now() - start);
        if (samples.length < 120) timer = setTimeout(sample, 0);
        else {
          const measured = samples.slice(20).sort((a,b) => a-b);
          const stats = arena?.stats() ?? court!.stats();
          const report = `${fixture}: ${board.clientWidth}×${board.clientHeight}; 100 samples after 20 warmups; render+GPU sync median ${measured[50].toFixed(2)}ms, p95 ${measured[95].toFixed(2)}ms; ${stats.calls} draw calls; ${stats.triangles} triangles; ${stats.gpu}`;
          setBenchmark(report); timer = setTimeout(render, 16);
        }
      }
      sample();
    };
    timer = setTimeout(render, 16);
    return () => { disposed = true; cancelAnimationFrame(frame); if (timer) clearTimeout(timer); action.current = null; court?.dispose(); arena?.dispose(); };
  }, [fixture]);
  return <main style={{position:'fixed',inset:0,background:'#0e1a22'}}>
    <canvas ref={canvas} style={{width:'100%',height:'100%',display:'block'}} />
    <nav aria-label="Visual fixtures" style={{position:'absolute',left:15,top:15,right:15,display:'flex',gap:6,flexWrap:'wrap'}}>{cases.map(name => <button key={name} data-target className="chip" onClick={() => { setDetails(''); setFixture(name); }}>{name}</button>)}<button data-target className="chip" onClick={() => action.current?.()}>Measure render cost</button></nav>
    <div style={{position:'absolute',bottom:15,left:15,right:15,background:'#071018e8',padding:12,font:'12px monospace'}}><output data-testid="fixture-result">{fixture} · {details}</output><p data-testid="benchmark-result">{benchmark || 'Development fixtures · GPU-synchronized render cost, not a requestAnimationFrame FPS claim.'}</p></div>
  </main>;
}

'use client';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { playerColors } from '../lib/mapping';
import type { ConsoleState } from '../lib/use-console';

type Target = { group: THREE.Group; hp: number; phase: number; baseX: number; baseZ: number };
type Player = { id: string; slot: number; position: THREE.Vector3; yaw: number; pitch: number; score: number; dash: number; super: number; zoom: number; hitUntil: number; connected: boolean };
const targetCount = 10;
const arenaSize = 34;

export function Game({ state, onExit, paused }: { state: ConsoleState; onExit: () => void; paused: boolean }) {
  const pausedRef = useRef(paused); pausedRef.current = paused;
  const exitRef = useRef(onExit); exitRef.current = onExit;
  const host = useRef<HTMLDivElement>(null);
  const live = useRef(state.controllers); live.current = state.controllers;
  const [scores, setScores] = useState<{ slot: number; score: number; connected: boolean; hit: boolean }[]>([]);
  const [failed, setFailed] = useState(false);
  const scoresRef = useRef(0);

  useEffect(() => {
    const root = host.current;
    if (!root) return;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false }); }
    catch { setFailed(true); return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setScissorTest(true);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.domElement.className = 'arena-canvas';
    root.prepend(renderer.domElement);

    const scene = new THREE.Scene(); scene.background = new THREE.Color('#111813');
    scene.fog = new THREE.Fog('#111813', 24, 68);
    const world = new THREE.Group(); scene.add(world);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(arenaSize, arenaSize), new THREE.MeshStandardMaterial({ color: '#29352e', roughness: .88 }));
    floor.rotation.x = -Math.PI/2; floor.position.y = -.04; world.add(floor);
    const grid = new THREE.GridHelper(arenaSize, 34, '#789072', '#435345'); grid.position.y = -.025; world.add(grid);
    scene.add(new THREE.HemisphereLight('#c4e3d0', '#263029', 2.2));
    const sun = new THREE.DirectionalLight('#f4ffe5', 3.3); sun.position.set(-8, 18, 7); scene.add(sun);
    const cyan = new THREE.PointLight('#81d9eb', 42, 22); cyan.position.set(-11, 5, -11); scene.add(cyan);
    const lime = new THREE.PointLight('#d6fb70', 35, 20); lime.position.set(12, 5, 12); scene.add(lime);
    const wallMat = new THREE.MeshStandardMaterial({ color: '#39443d', roughness: .7 });
    function block(x:number,y:number,z:number,w:number,h:number,d:number,material=wallMat){const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);m.position.set(x,y,z);world.add(m);return m;}
    // A compact tactical practice yard, with clear lanes and waist-high cover.
    block(0,1,-arenaSize/2,arenaSize,2,.7); block(0,1,arenaSize/2,arenaSize,2,.7); block(-arenaSize/2,1,0,.7,2,arenaSize); block(arenaSize/2,1,0,.7,2,arenaSize);
    for(const [x,z] of [[-8,-7],[0,-10],[8,-6],[-10,2],[7,3],[-4,9],[10,10],[0,3]] as [number,number][]) block(x,.72,z,2.8,1.45,1.5);
    const trimMat=new THREE.MeshStandardMaterial({color:'#a8ce78',emissive:'#506d35',emissiveIntensity:1.4,roughness:.4});
    for(const [x,z] of [[-16,-16],[16,-16],[-16,16],[16,16]] as [number,number][]) { const p=new THREE.Mesh(new THREE.BoxGeometry(.18,4,.18),trimMat);p.position.set(x,2,z);world.add(p); }

    const targets:Target[]=[];
    const targetGeo=new THREE.IcosahedronGeometry(.68,1);
    const targetMat=new THREE.MeshStandardMaterial({color:'#ff9e74',emissive:'#8b3d27',emissiveIntensity:1.2,roughness:.32,metalness:.22});
    const targetCoreMat=new THREE.MeshStandardMaterial({color:'#f6e8c8',emissive:'#df8b5e',emissiveIntensity:2.1});
    for(let i=0;i<targetCount;i++){
      const g=new THREE.Group(), shell=new THREE.Mesh(targetGeo,targetMat), core=new THREE.Mesh(new THREE.SphereGeometry(.22,16,12),targetCoreMat);
      g.add(shell,core); shell.userData.target=g; core.userData.target=g; world.add(g);
      const angle=i/targetCount*Math.PI*2, radius=8+(i%3)*2;
      targets.push({group:g,hp:1,phase:i*1.7,baseX:Math.cos(angle)*radius,baseZ:Math.sin(angle)*radius});
    }
    const raycaster=new THREE.Raycaster(); raycaster.far=45;
    const players=new Map<string,Player>(), cameras=new Map<string,THREE.PerspectiveCamera>();
    const tracerMat=new THREE.LineBasicMaterial({color:'#efffa9',transparent:true,opacity:.95});
    const tracers:{line:THREE.Line;expires:number}[]=[];
    const clock=new THREE.Clock(); let animation=0,lastScoreUpdate=0,disposed=false;

    function playerFor(c:{controllerId:string;playerSlot:number;connected:boolean}){
      let p=players.get(c.controllerId);
      if(!p){const spawns=[[-12,12],[12,12],[-12,-12],[12,-12]];const at=spawns[(c.playerSlot-1)%4];p={id:c.controllerId,slot:c.playerSlot,position:new THREE.Vector3(at[0],0,at[1]),yaw:c.playerSlot<=2?0:Math.PI,pitch:0,score:0,dash:0,super:0,zoom:0,hitUntil:0,connected:c.connected};players.set(c.controllerId,p);const camera=new THREE.PerspectiveCamera(68,1,.1,100);cameras.set(c.controllerId,camera);}
      p.connected=c.connected;return p;
    }
    function shoot(p:Player,now:number){
      const cam=cameras.get(p.id);if(!cam)return;
      cam.rotation.order='YXZ';cam.rotation.set(p.pitch,p.yaw,0);cam.position.set(p.position.x,1.58,p.position.z);cam.updateMatrixWorld();
      const direction=new THREE.Vector3(0,0,-1).applyQuaternion(cam.quaternion).normalize();
      raycaster.set(cam.position,direction);
      const hits=raycaster.intersectObjects(targets.flatMap(t=>t.group.children),false);
      if(hits.length){const targetGroup=hits[0].object.userData.target as THREE.Group;const target=targets.find(t=>t.group===targetGroup);if(target){target.hp=0;p.score+=1;p.hitUntil=now+220;}}
      const end=hits[0]?.point??cam.position.clone().add(direction.multiplyScalar(32));
      const geometry=new THREE.BufferGeometry().setFromPoints([cam.position.clone().add(new THREE.Vector3(0,-.12,0)),end]);const line=new THREE.Line(geometry,tracerMat);scene.add(line);tracers.push({line,expires:now+90});
    }
    function resize(){const r=root!.getBoundingClientRect();renderer.setSize(Math.max(1,r.width),Math.max(1,r.height),false);}
    const observer=new ResizeObserver(resize);observer.observe(root);resize();
    function loop(){if(disposed)return;animation=requestAnimationFrame(loop);const dt=Math.min(clock.getDelta(),.04),now=performance.now(),controllers=live.current.filter(c=>c.connected).slice(0,4);
      if(pausedRef.current)return;
      const active=new Set(controllers.map(c=>c.controllerId));for(const id of players.keys())if(!active.has(id)){players.delete(id);cameras.delete(id);}
      for(const c of controllers){const p=playerFor(c),frame=state.inputs.current.get(c.controllerId),fresh=!!frame&&now-frame.receivedAt<320,input=fresh?frame:null;
        const left=input?.leftStick??{x:0,y:0},right=input?.rightStick??{x:0,y:0},buttons=input?.buttons??[];
        const zooming=buttons.includes('ZOOM');p.zoom+=(Number(zooming)-p.zoom)*Math.min(1,dt*10);p.super=buttons.includes('SUPER')?1:Math.max(0,p.super-dt*2.5);
        p.yaw-=right.x*dt*3.8*(p.zoom?.52:1);p.pitch=Math.max(-1.1,Math.min(1.1,p.pitch-right.y*dt*3.2*(p.zoom?.55:1)));
        const forward=new THREE.Vector3(-Math.sin(p.yaw),0,-Math.cos(p.yaw)),side=new THREE.Vector3(Math.cos(p.yaw),0,-Math.sin(p.yaw));
        const speed=8*(1-p.zoom*.3)*(p.dash>0?2.1:1);p.position.addScaledVector(forward,-left.y*speed*dt);p.position.addScaledVector(side,left.x*speed*dt);p.dash=Math.max(0,p.dash-dt);
        p.position.x=THREE.MathUtils.clamp(p.position.x,-15.8,15.8);p.position.z=THREE.MathUtils.clamp(p.position.z,-15.8,15.8);
        if(buttons.includes('DUAL')&&p.super===0)p.super=.35;
      }
      for(const press of state.presses.current.splice(0)){if(press.button==='DUAL'&&live.current.some(c=>c.controllerId===press.controllerId&&c.isPrimary)){exitRef.current();return;}const p=players.get(press.controllerId);if(!p)continue;if(press.button==='SHOOT')shoot(p,now);if(press.button==='UTILITY')p.dash=.18;if(press.button==='SUPER'){p.super=1;for(const t of targets)if(Math.hypot(t.group.position.x-p.position.x,t.group.position.z-p.position.z)<5)t.hp=0;}}
      for(const t of targets){t.phase+=dt*1.7;if(t.hp<=0){t.hp=1;t.baseX=(Math.random()-.5)*25;t.baseZ=(Math.random()-.5)*25;}t.group.position.set(t.baseX+Math.sin(t.phase)*.8,.9+Math.sin(t.phase*1.5)*.3,t.baseZ);t.group.rotation.y+=dt*.8;}
      for(let i=tracers.length-1;i>=0;i--)if(now>tracers[i].expires){scene.remove(tracers[i].line);tracers[i].line.geometry.dispose();tracers.splice(i,1);}
      const width=root!.clientWidth,height=root!.clientHeight,n=controllers.length,cols=n<=1?1:2,rows=n<=2?1:2,cellW=Math.floor(width/cols),cellH=Math.floor(height/rows);
      renderer.setScissorTest(false);renderer.setClearColor('#0b100d',1);renderer.clear(true,true,true);renderer.setScissorTest(true);
      controllers.forEach((c,index)=>{const col=index%cols,row=Math.floor(index/cols),x=col*cellW,y=height-(row+1)*cellH,w=index%cols===cols-1?width-x:cellW,h=row===rows-1?height-row*cellH:cellH;const cam=cameras.get(c.controllerId),p=players.get(c.controllerId);if(!cam||!p)return;
        cam.aspect=w/Math.max(1,h);cam.fov=68-p.zoom*18;cam.rotation.order='YXZ';cam.rotation.set(p.pitch,p.yaw,0);cam.position.set(p.position.x,1.58,p.position.z);cam.updateProjectionMatrix();cam.updateMatrixWorld();renderer.setViewport(x,y,w,h);renderer.setScissor(x,y,w,h);renderer.render(scene,cam);
      });
      if(now-lastScoreUpdate>100){lastScoreUpdate=now;setScores(controllers.map(c=>({slot:c.playerSlot,score:players.get(c.controllerId)?.score??0,connected:c.connected,hit:now<(players.get(c.controllerId)?.hitUntil??0)})));}
    }
    loop();
    return()=>{disposed=true;cancelAnimationFrame(animation);observer.disconnect();renderer.dispose();renderer.domElement.remove();world.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();const m=o.material;if(Array.isArray(m))m.forEach(x=>x.dispose());else m.dispose();}});for(const t of tracers){t.line.geometry.dispose();} };
  },[state.inputs,state.presses]);

  return <section className="game shooter-game" aria-label="Split-screen 3D tactical shooting game">
    <div className="game-topbar"><div><span className="game-kicker">POCKET TACTICS</span><strong>Range Zero <i>3D</i></strong></div><span className="game-mode">{scores.length||1} PLAYER{scores.length===1?'':'S'} · TRAINING</span><button className="game-exit" data-target onClick={onExit}>Quick menu <kbd>Esc</kbd></button></div>
    <div className={`split-screen players-${Math.max(1,scores.length)}`} ref={host}>
      {failed&&<div className="game-fallback">This browser could not start 3D graphics. Try another browser with WebGL enabled.</div>}
      {scores.map((p,i)=><div className="viewport-hud" key={p.slot} style={{left:`${(i%2)*50}%`,top:`${Math.floor(i/2)*50}%`,width:scores.length===1?'100%':'50%',height:scores.length<=2?'100%':'50%'}}><span className="view-player" style={{'--pcolor':playerColors[p.slot-1]} as React.CSSProperties}>P{p.slot}</span><span className="view-score">TARGETS <b>{p.score.toString().padStart(2,'0')}</b></span>{!p.connected&&<span className="view-away">RECONNECTING</span>}<span className={`crosshair ${p.hit?'hit':''}`}>＋</span><span className="weapon-art" aria-hidden="true"><i/><b/><em/></span></div>)}
    </div>
    <div className="game-bottom"><span>LEFT <b>MOVE</b> · RIGHT <b>AIM</b> · TAP <b>FIRE</b> · DOUBLE TAP <b>SUPER</b> · LEFT HOLD <b>ZOOM</b></span><div className="score-strip">{scores.map(p=><span key={p.slot} style={{'--pcolor':playerColors[p.slot-1]} as React.CSSProperties}>P{p.slot} <b>{p.score}</b></span>)}</div></div>
  </section>;
}

import * as THREE from 'three';
import { ballPosition, COURT, TEAMS, type Match } from './blacktop';
import { broadcastTarget, cameraMove, damp, dampBearing } from './blacktop-camera';

function paintFloor() {
  const tile = document.createElement('canvas');
  tile.width = 1024;
  tile.height = 1024;
  const context = tile.getContext('2d')!;
  const width = COURT.halfWidth * 2, depth = COURT.halfCourt - COURT.baseline;
  const sx = tile.width / width, sz = tile.height / depth;
  context.scale(sx, sz);
  context.translate(COURT.halfWidth, -COURT.baseline);
  const gradient = context.createLinearGradient(0, COURT.baseline, 0, COURT.halfCourt);
  gradient.addColorStop(0, '#d8a86b');
  gradient.addColorStop(1, '#bb854d');
  context.fillStyle = gradient;
  context.fillRect(-COURT.halfWidth, COURT.baseline, width, depth);
  // Deterministic plank grain, baked once; no external assets or per-frame texture work.
  for (let row = 0; row < 72; row++) {
    const z = COURT.baseline + row * depth / 72;
    for (let col = 0; col < 8; col++) {
      const x = -COURT.halfWidth + col * 2.1 - (row % 2) * 1.05;
      context.fillStyle = `rgba(${row % 3 ? '255,235,185' : '82,43,20'},${.045 + (row * 13 + col * 7) % 9 / 160})`;
      context.fillRect(x, z, 2.09, depth / 72 - .008);
      context.fillStyle = '#704d2525'; context.fillRect(x, z + .055, 1.8, .008);
    }
  }
  context.fillStyle = '#173e47';
  context.fillRect(-COURT.halfWidth, COURT.baseline, width, .55);
  context.fillRect(-COURT.halfWidth, COURT.halfCourt - .55, width, .55);
  context.fillStyle = '#244e58';
  context.fillRect(-2.25, COURT.baseline, 4.5, 4.05);
  context.fillStyle = '#315b61';
  context.beginPath();
  context.arc(0, -2.7, 1.6, 0, Math.PI);
  context.fill();
  context.strokeStyle = '#f8e0ad';
  context.lineWidth = .062;
  context.beginPath();
  context.rect(-COURT.halfWidth + .055, COURT.baseline + .06, width - .11, depth - .12);
  context.moveTo(-2.25, COURT.baseline);
  context.lineTo(-2.25, -2.7);
  context.lineTo(2.25, -2.7);
  context.lineTo(2.25, COURT.baseline);
  context.moveTo(1.6, -2.7);
  context.arc(0, -2.7, 1.6, 0, 2 * Math.PI);
  context.moveTo(1.62, COURT.halfCourt);
  context.arc(0, COURT.halfCourt, 1.62, 0, Math.PI, true);
  context.moveTo(COURT.arc, COURT.hoopZ);
  context.arc(0, COURT.hoopZ, COURT.arc, 0, Math.PI);
  context.moveTo(-COURT.arc, COURT.hoopZ);
  context.lineTo(-COURT.arc, COURT.baseline);
  context.moveTo(COURT.arc, COURT.hoopZ);
  context.lineTo(COURT.arc, COURT.baseline);
  context.stroke();
  context.fillStyle = '#173e47';
  context.textAlign = 'center';
  context.font = '700 .75px system-ui';
  context.fillText('B L A C K T O P', 0, 4.48);
  context.font = '900 1.5px system-ui'; context.fillText('PC', 0, 2.9);
  context.font = '600 .2px system-ui'; context.fillText('POCKET ARENA  /  ONE ON ONE', 0, 5.5);
  const texture = new THREE.CanvasTexture(tile);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export function createCourt(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.55));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0c1520');
  scene.fog = new THREE.FogExp2('#0c1520', .024);
  const camera = new THREE.PerspectiveCamera(47, 1, .1, 100);
  scene.add(new THREE.HemisphereLight('#ffe4d5', '#293748', 1.45));
  const light = new THREE.DirectionalLight('#ffcd9e', 2.65);
  light.position.set(-6, 14, 6);
  scene.add(light);

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const textures: THREE.Texture[] = [];
  const instances: THREE.InstancedMesh[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  function shape<T extends THREE.BufferGeometry>(geometry: T) { geometries.push(geometry); return geometry; }
  function paint(color: string, emissive = false) {
    const material = emissive ? new THREE.MeshBasicMaterial({ color }) : new THREE.MeshStandardMaterial({ color, roughness: .76 });
    materials.push(material);
    return material;
  }
  const box = shape(new THREE.BoxGeometry());
  const sphere = shape(new THREE.SphereGeometry(1, 20, 14));
  const cylinder = shape(new THREE.CylinderGeometry(1, 1, 1, 16));
  const disk = shape(new THREE.CircleGeometry(1, 36));
  disk.rotateX(-Math.PI / 2);
  const torus = shape(new THREE.TorusGeometry(1, .075, 10, 36));
  const thinRing = shape(new THREE.RingGeometry(.89, 1, 48));
  thinRing.rotateX(-Math.PI / 2);
  function mesh(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number) {
    const result = new THREE.Mesh(geometry, material);
    result.position.set(x, y, z);
    result.scale.set(sx, sy, sz);
    parent.add(result);
    return result;
  }

  const graphite = paint('#202545'), rail = paint('#746886'), cream = paint('#fff4d6', true), sunset = paint('#ff986d', true);
  const courtTexture = paintFloor();
  const courtMaterial = new THREE.MeshStandardMaterial({ map: courtTexture, roughness: .24, metalness: .18 });
  materials.push(courtMaterial);
  const court = mesh(scene, shape(new THREE.PlaneGeometry(COURT.halfWidth * 2, COURT.halfCourt - COURT.baseline)), courtMaterial, 0, .005, (COURT.halfCourt + COURT.baseline) / 2, 1, 1, 1);
  court.rotation.x = -Math.PI / 2;
  mesh(scene, box, graphite, 0, -.33, 0, 19.5, .61, 17.1);
  mesh(scene, box, rail, 0, -.65, 0, 18.8, .1, 16.45);
  // Arena bowl: six rising terraces, 1,536 spectators in two instanced draw calls.
  const seatPaint = paint('#1d2e40'), aisle = paint('#39444f');
  const crowdPaint = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  materials.push(crowdPaint);
  const crowd = new THREE.InstancedMesh(shape(new THREE.CapsuleGeometry(.16, .32, 2, 5)), crowdPaint, 1536);
  const heads = new THREE.InstancedMesh(shape(new THREE.IcosahedronGeometry(.13, 0)), paint('#c19375'), 1536);
  const dummy = new THREE.Object3D();
  let spectator = 0;
  for (let tier = 0; tier < 6; tier++) {
    const radius = 12 + tier * 1.35, y = .5 + tier * .95;
    for (const side of [-1, 1]) {
      mesh(scene, box, seatPaint, side * radius, y - .5, 0, 1.35, 1, radius * 2);
      mesh(scene, box, seatPaint, 0, y - .5, side * radius, radius * 2, 1, 1.35);
      mesh(scene, box, aisle, side * radius, y + .08, 0, .08, .06, radius * 2);
    }
    for (let edge = 0; edge < 4; edge++) for (let n = 0; n < 64; n++) {
      const along = (n / 63 * 2 - 1) * (radius - .65);
      dummy.position.set(edge < 2 ? along : (edge === 2 ? radius : -radius), y + .45,
        edge < 2 ? (edge === 0 ? radius : -radius) : along);
      dummy.rotation.set(0, edge * Math.PI / 2, 0); dummy.scale.set(1, .85 + n % 3 * .1, 1); dummy.updateMatrix();
      crowd.setMatrixAt(spectator, dummy.matrix);
      crowd.setColorAt(spectator, new THREE.Color(n % 12 < 7 ? (edge % 2 ? '#56ac9f' : '#d6b566') : ['#647689', '#9d756d', '#3b4359'][n % 3]));
      dummy.position.y += .44; dummy.scale.setScalar(1); dummy.updateMatrix(); heads.setMatrixAt(spectator++, dummy.matrix);
    }
  }
  instances.push(crowd, heads); scene.add(crowd, heads);
  // Animate the crowd on the GPU: one uniform, no 1,536-object update loop.
  const crowdTime = { value: 0 };
  for (const material of [crowdPaint, heads.material]) material.onBeforeCompile = shader => {
    shader.uniforms.crowdTime = crowdTime;
    shader.vertexShader = 'uniform float crowdTime;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed.y += sin(crowdTime * 2.0 + instanceMatrix[3].x * 1.7 + instanceMatrix[3].z) * 0.035;');
  };
  // Sideline furniture stays outside the playable bounds.
  for (const side of [-1, 1]) {
    mesh(scene, box, graphite, side * 8.6, .55, -.8, .7, .18, 5.5);
    for (let i = 0; i < 5; i++) mesh(scene, box, seatPaint, side * 8.9, .95, -3 + i, .15, .65, .7);
    mesh(scene, box, graphite, side * 8.9, .65, 4.1, .8, 1.3, 2.6);
    mesh(scene, box, cream, side * 8.47, .8, 4.1, .025, .3, 2.4);
    for (const z of [-6.9, 6.9]) {
      mesh(scene, sphere, graphite, side * 7.9, 1.3, z, .2, .2, .2);
      mesh(scene, cylinder, graphite, side * 7.9, .72, z, .17, .8, .17);
      mesh(scene, box, graphite, side * 7.65, 1.2, z, .45, .26, .45);
    }
  }
  // Warm overhead fixtures and translucent beams, without additional shadow maps.
  const beam = new THREE.MeshBasicMaterial({ color: '#d2e9ee', transparent: true, opacity: .018, depthWrite: false, side: THREE.DoubleSide });
  materials.push(beam);
  for (const x of [-7, 7]) for (const z of [-5, 5]) {
    mesh(scene, box, graphite, x, 11.5, z, 3.2, .22, .6);
    mesh(scene, box, cream, x, 11.35, z, 2.8, .05, .45);
    mesh(scene, shape(new THREE.ConeGeometry(3, 10, 16, 1, true)), beam, x, 6.3, z, 1, 1, 1);
  }
  // A tiny procedural environment supplies broad, soft highlights in polished wood.
  const envCanvas = document.createElement('canvas'); envCanvas.width = 256; envCanvas.height = 128;
  const ec = envCanvas.getContext('2d')!; ec.fillStyle = '#23313d'; ec.fillRect(0, 0, 256, 128);
  ec.fillStyle = '#f7e5c0'; for (let i = 0; i < 4; i++) ec.fillRect(i * 64 + 12, 24, 34, 12);
  const environment = new THREE.CanvasTexture(envCanvas); environment.mapping = THREE.EquirectangularReflectionMapping;
  environment.colorSpace = THREE.SRGBColorSpace; scene.environment = environment; textures.push(environment);
  const scoreboard = document.createElement('canvas'); scoreboard.width = 512; scoreboard.height = 256;
  const scoreboardTexture = new THREE.CanvasTexture(scoreboard); scoreboardTexture.colorSpace = THREE.SRGBColorSpace; textures.push(scoreboardTexture);
  const scoreboardPaint = new THREE.MeshBasicMaterial({ map: scoreboardTexture }); materials.push(scoreboardPaint);
  const jumbo = new THREE.Group(); jumbo.position.set(0, 8.5, -2); scene.add(jumbo);
  mesh(jumbo, box, graphite, 0, 0, 0, 4.5, 2.5, 3);
  const screen = shape(new THREE.PlaneGeometry(4.25, 2.12));
  mesh(jumbo, screen, scoreboardPaint, 0, 0, 1.51, 1, 1, 1);
  mesh(jumbo, screen, scoreboardPaint, 0, 0, -1.51, 1, 1, 1).rotation.y = Math.PI;
  mesh(scene, cylinder, graphite, 0, 11, -2, .08, 3, .08);
  type ReplayFrame = { players: {x: number; z: number}[]; ball: ReturnType<typeof ballPosition> };
  const history: ReplayFrame[] = [];
  let replayFrames: ReplayFrame[] = [], replayLeft = 0, historyAt = -1, boardEvent = -1, boardKey = '';
  function recordHighlight(match: Match, dt: number) {
    if (match.time < historyAt) { history.length = 0; historyAt = -1; replayLeft = 0; boardEvent = -1; }
    replayLeft = Math.max(0, replayLeft - dt);
    if (match.time - historyAt > .08) {
      historyAt = match.time; history.push({ players: match.players.map(p => ({x:p.x,z:p.z})), ball: ballPosition(match) });
      if (history.length > 40) history.shift();
    }
    if (match.eventId !== boardEvent) {
      boardEvent = match.eventId;
      if (match.event === 'swish') { replayFrames = [...history]; replayLeft = reducedMotion ? 0 : 3; }
    }
  }
  function updateScoreboard(match: Match) {
    const moment = replayLeft > 0;
    const key = `${match.score}/${Math.ceil(match.clock)}/${moment}/${Math.floor(match.time * (moment ? 12 : 2))}`;
    if (key === boardKey) return; boardKey = key;
    const c = scoreboard.getContext('2d')!;
    c.fillStyle = '#09151d'; c.fillRect(0, 0, 512, 256); c.textAlign = 'center';
    c.fillStyle = '#76e5ca'; c.font = '700 20px system-ui'; c.fillText(moment ? '' : 'POCKET ARENA  /  LIVE', 256, 38);
    if (moment && replayFrames.length) {
      c.fillStyle = '#183d42'; c.fillRect(100, 55, 312, 155);
      c.strokeStyle = '#b9d3bc'; c.lineWidth = 2; c.strokeRect(110, 60, 292, 145);
      c.beginPath(); c.arc(256, 75, 95, 0, Math.PI); c.stroke();
      const frame = replayFrames[Math.min(replayFrames.length - 1, Math.floor((3 - replayLeft) / 3 * replayFrames.length))];
      frame.players.forEach((p, i) => { c.fillStyle = TEAMS[i].color; c.beginPath(); c.arc(256 + p.x * 19, 135 + p.z * 10, 8, 0, Math.PI * 2); c.fill(); });
      c.fillStyle = '#ff8b42'; c.beginPath(); c.arc(256 + frame.ball.x * 19, 135 + frame.ball.z * 10 - frame.ball.y * 3, 4, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#fff4da'; c.font = '700 17px system-ui'; c.fillText(`REPLAY  /  ${match.score[0]} : ${match.score[1]}`, 256, 32);
      c.font = '600 13px system-ui'; c.fillText(`PLAYER OF THE GAME · ${match.score[0] >= match.score[1] ? 'GOLD 01' : 'MINT 02'}`, 256, 236);
      scoreboardTexture.needsUpdate = true; return;
    }
    c.font = '900 80px system-ui'; c.fillStyle = '#fff4da'; c.fillText(`${match.score[0]}  :  ${match.score[1]}`, 256, 136);
    c.font = '700 26px monospace'; c.fillStyle = '#ffd065'; c.fillText(`GLD     ${String(Math.ceil(match.clock)).padStart(2, '0')}     MNT`, 256, 197);
    c.font = '600 15px system-ui'; c.fillText('BLACKTOP 1V1  •  FIRST TO ELEVEN', 256, 235);
    scoreboardTexture.needsUpdate = true;
  }

  const postX = 0, boardZ = COURT.hoopZ - .58;
  mesh(scene, cylinder, graphite, postX, 1.7, boardZ - .48, .12, 3.4, .12);
  mesh(scene, box, paint('#244e58'), 0, .8, boardZ - .48, .7, 1.6, .6);
  mesh(scene, box, graphite, 0, 4.35, boardZ, .95, .55, .18);
  mesh(scene, shape(new THREE.PlaneGeometry(.9, .45)), scoreboardPaint, 0, 4.35, boardZ + .1, 1, 1, 1);
  mesh(scene, box, graphite, 0, 3.32, boardZ - .27, .14, .18, .67);
  mesh(scene, box, graphite, 0, 3.54, boardZ, 1.91, 1.11, .14);
  mesh(scene, box, cream, 0, 3.54, boardZ + .08, 1.8, 1.0, .028);
  const boardMark = paint('#8b4967', true);
  for (const side of [-1, 1]) {
    mesh(scene, box, boardMark, side * .29, 3.34, boardZ + .1, .032, .45, .015);
    mesh(scene, box, boardMark, 0, 3.34 + side * .212, boardZ + .1, .59, .03, .015);
  }
  const rim = mesh(scene, torus, paint('#ff7449', true), 0, COURT.rimY, COURT.hoopZ, .34, .34, .34);
  rim.rotation.x = Math.PI / 2;
  mesh(scene, box, graphite, 0, COURT.rimY, COURT.hoopZ - .39, .16, .08, .15);
  const netPoints = new Float32Array(12 * 12);
  const netShape = shape(new THREE.BufferGeometry());
  netShape.setAttribute('position', new THREE.BufferAttribute(netPoints, 3));
  const netMaterial = new THREE.LineBasicMaterial({ color: '#fff0ca', transparent: true, opacity: .84 });
  materials.push(netMaterial);
  const net = new THREE.LineSegments(netShape, netMaterial);
  net.position.set(0, COURT.rimY - .025, COURT.hoopZ);
  net.frustumCulled = false;
  scene.add(net);
  function animateNet(strength: number) {
    let index = 0;
    for (let i = 0; i < 12; i++) {
      const angle = 2 * Math.PI * i / 12;
      for (const twist of [-.24, .24]) {
        netPoints.set([
          Math.cos(angle) * .32, 0, Math.sin(angle) * .32,
          Math.cos(angle + twist) * (.196 + strength * .05), -.43 - strength * .1,
          Math.sin(angle + twist) * (.196 + strength * .05) + strength * .12,
        ], index);
        index += 6;
      }
    }
    netShape.attributes.position.needsUpdate = true;
  }

  const contact = new THREE.MeshBasicMaterial({ color: '#15192d', transparent: true, opacity: .44, depthWrite: false });
  materials.push(contact);
  const skins = ['#b16c50', '#815345'].map(color => paint(color));
  const hair = paint('#2e2342'), shoe = paint('#f4edd7'), jersey = TEAMS.map(team => paint(team.color));
  const names = ['01', '02'];
  const models = TEAMS.map((team, side) => {
    const root = new THREE.Group(), rig = new THREE.Group();
    scene.add(root);
    root.add(rig);
    mesh(root, disk, contact, 0, .021, 0, .58, 1, .42);
    const indicator = mesh(root, thinRing, paint(team.color, true), 0, .024, 0, .65, 1, .65);
    const skin = skins[side], shirt = jersey[side];
    mesh(rig, sphere, shirt, 0, 1.19, 0, .28, .43, .19);
    mesh(rig, box, graphite, 0, .79, 0, .48, .28, .28);
    mesh(rig, sphere, skin, 0, 1.81, 0, .193, .225, .19);
    mesh(rig, sphere, hair, 0, 1.93, -.024, .198, .145, .185);
    mesh(rig, box, shirt, 0, 1.86, .16, .31, .045, .06);
    for (const side of [-1, 1]) mesh(rig, sphere, graphite, side * .081, 1.81, .178, .024, .022, .012);
    const legs = [-1, 1].map(sign => {
      const leg = new THREE.Group();
      leg.position.set(sign * .145, .83, 0);
      rig.add(leg);
      mesh(leg, box, graphite, 0, -.18, 0, .20, .42, .22);
      mesh(leg, sphere, skin, 0, -.51, 0, .09, .23, .09);
      mesh(leg, sphere, shoe, 0, -.77, .072, .135, .075, .191);
      return leg;
    });
    const arms = [-1, 1].map(sign => {
      const arm = new THREE.Group();
      arm.position.set(sign * .29, 1.46, 0);
      rig.add(arm);
      mesh(arm, sphere, skin, 0, -.23, .015, .085, .345, .085);
      mesh(arm, sphere, shirt, 0, -.035, 0, .10, .12, .105);
      return arm;
    });
    const label = document.createElement('canvas');
    label.width = 128; label.height = 96;
    const context = label.getContext('2d')!;
    context.font = '900 78px system-ui'; context.textAlign = 'center'; context.textBaseline = 'middle'; context.fillStyle = '#28334d';
    context.fillText(names[side], 64, 51);
    const texture = new THREE.CanvasTexture(label);
    texture.colorSpace = THREE.SRGBColorSpace;
    const number = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    materials.push(number);
    const numberPlane = shape(new THREE.PlaneGeometry(.43, .32));
    mesh(rig, numberPlane, number, 0, 1.19, .193, 1, 1, 1);
    mesh(rig, numberPlane, number, 0, 1.19, -.193, 1, 1, 1).rotation.y = Math.PI;
    return { root, rig, legs, arms, indicator, texture };
  });

  let lastShotSide = 0, expression = 0, expressionKind = '';
  const handTarget = new THREE.Vector3(), shoulder = new THREE.Vector3();
  const basketball = new THREE.Group();
  scene.add(basketball);
  mesh(basketball, sphere, paint('#e97e41'), 0, 0, 0, .235, .235, .235);
  const seam = paint('#61373f');
  const seamShape = shape(new THREE.TorusGeometry(.234, .009, 6, 48));
  for (const angle of [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4]) mesh(basketball, seamShape, seam, 0, 0, 0, 1, 1, 1).rotation.y = angle;
  mesh(basketball, seamShape, seam, 0, 0, 0, 1, 1, 1).rotation.x = Math.PI / 2;
  const ballShadow = mesh(scene, disk, contact, 0, .026, 0, .23, 1, .21);
  let previousEvent = 0, netMotion = 0, width = 0, height = 0;

  let focusX = 0, focusZ = -1, yaw = 0, vx = 0, vz = 0, vyaw = 0, initialized = false;
  let cameraDistance = 9, distanceVelocity = 0, distanceReady = false;
  let cinematic = 0, cinematicKind = '', presentationTime = 0;
  const target = new THREE.Vector3(), probe = new THREE.Vector3();
  function project(x: number, y: number, z: number) {
    probe.set(x, y, z).project(camera);
    return { x: (probe.x + 1) * 50, y: (1 - probe.y) * 50, visible: probe.z < 1 && Math.abs(probe.x) < 1 && Math.abs(probe.y) < 1 };
  }
  return {
    finish() { renderer.getContext().finish(); },
    stats() {
      const gl = renderer.getContext(), extension = gl.getExtension('WEBGL_debug_renderer_info');
      return { ...renderer.info.render, gpu: extension ? String(gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)) : 'GPU identity unavailable' };
    },
    move(stick: { x: number; z: number }) { return cameraMove(stick, yaw); },
    project,
    skip() { cinematic = 0; replayLeft = 0; },
    render(match: Match, dt: number, intro = 0) {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      if (w !== width || h !== height) {
        width = w; height = h;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      }
      presentationTime += dt;
      crowdTime.value = reducedMotion ? 0 : presentationTime;
      recordHighlight(match, dt); updateScoreboard(match);
      const desired = broadcastTarget(match);
      if (!initialized) { focusX = desired.x; focusZ = desired.z; yaw = desired.yaw; initialized = true; }
      const dx = damp(focusX, vx, desired.x, dt), dz = damp(focusZ, vz, desired.z, dt), dyaw = dampBearing(yaw, vyaw, desired.yaw, dt);
      focusX = dx.value; vx = dx.velocity; focusZ = dz.value; vz = dz.velocity; yaw = dyaw.value; vyaw = dyaw.velocity;
      if (match.eventId !== previousEvent) {
        cinematic = reducedMotion ? 0 : match.event === 'swish' ? .7 : match.event === 'steal' ? .3 : 0;
        cinematicKind = match.event ?? '';
      }
      cinematic = Math.max(0, cinematic - dt);
      const punch = cinematicKind === 'swish' ? cinematic * 1.6 : -cinematic * 1.1;
      target.set(focusX, 1.3, focusZ);
      const baseDistance = 8.8 + punch - (match.shooting !== null && !reducedMotion ? .45 : 0);
      // Continuous frustum fit avoids discrete dolly steps as players cross a framing threshold.
      const points = [...match.players.map(p => [p.x, 2.5, p.z]), ...match.players.map(p => [p.x, 0, p.z]), [0, 4.7, COURT.hoopZ]];
      const positionCamera = (distance: number) => {
        camera.position.set(focusX + Math.sin(yaw) * distance, 4.1, focusZ + Math.cos(yaw) * distance);
        camera.lookAt(target); camera.updateMatrixWorld();
      };
      const fits = () => points.every(p => {
        probe.set(p[0], p[1], p[2]).project(camera);
        return Math.abs(probe.x) < .88 && Math.abs(probe.y) < .83 && probe.z < 1;
      });
      positionCamera(baseDistance);
      let required = baseDistance;
      if (!fits()) {
        let near = baseDistance, far = 40;
        for (let attempt = 0; attempt < 12; attempt++) {
          const middle = (near + far) / 2; positionCamera(middle);
          if (fits()) far = middle; else near = middle;
        }
        required = far;
      }
      if (!distanceReady) { cameraDistance = required; distanceReady = true; }
      const dolly = damp(cameraDistance, distanceVelocity, required, dt);
      // The reserved frame margin absorbs spring lag. Teleported check-ball resets still stay visible.
      cameraDistance = Math.max(required - .65, dolly.value); distanceVelocity = dolly.velocity;
      positionCamera(cameraDistance);
      if (intro > 0 && !reducedMotion) {
        const t = Math.min(1, intro / 3.2);
        camera.position.lerp(new THREE.Vector3(14, 12, 18), t * t); camera.lookAt(target);
      }
      camera.updateMatrixWorld();

      if (match.ball.kind === 'flight') lastShotSide = match.ball.shot.side;
      if (match.eventId !== previousEvent && (match.event === 'swish' || match.event === 'rim')) { expression = 1.1; expressionKind = match.event; }
      expression = Math.max(0, expression - dt);
      for (const player of match.players) {
        const { root, rig, arms, legs, indicator } = models[player.side];
        const handler = match.ball.kind === 'held' && match.ball.side === player.side;
        const charging = handler && match.shooting !== null;
        // Rise into the shot while the meter fills, then hang in the air after the release.
        const rise = charging ? Math.sin(Math.PI * Math.min(1, (match.shooting ?? 0) / .9)) * .3 : 0;
        const jump = player.jump > 0 ? Math.sin(Math.PI * Math.min(1, player.jump / .43)) * .62 : rise;
        const stride = Math.sin(match.time * 14 + player.side * 2) * Math.min(.72, player.speed / 7.5);
        root.position.set(player.x, 0, player.z);
        rig.position.y = Math.abs(stride) * .09 + jump;
        rig.rotation.y = player.yaw;
        rig.rotation.x = player.boost > 0 ? .13 : handler && !charging ? Math.min(.12, player.speed * .016) : 0;
        const retreating = handler && (player.vx * -player.x + player.vz * (COURT.hoopZ - player.z)) < -1;
        if (retreating && !charging) rig.rotation.x = -.13;
        legs[0].rotation.x = stride;
        legs[1].rotation.x = -stride;
        arms[0].rotation.x = charging || player.jump > 0 ? -2.18 : -stride * .64;
        arms[1].rotation.x = charging || player.jump > 0 ? -2.04 : .38 + stride * .4;
        if (handler && !charging && player.jump <= 0) {
          // The dribbling arm pumps with the ball; the other arm guards it.
          const bounce = Math.pow(Math.abs(Math.cos(Math.PI * player.dribble)), .82);
          const dribbling = player.hand >= 0 ? 1 : 0;
          arms[dribbling].rotation.x = -.25 - bounce * .75;
          arms[1 - dribbling].rotation.x = -.5 - stride * .3;
          arms[1 - dribbling].rotation.z = (dribbling ? 1 : -1) * -.1;
        } else { arms[0].rotation.z = 0; arms[1].rotation.z = 0; }
        if (handler && !charging && player.jump <= 0) {
          // Aim the dribbling arm at the ball's world position; never animate a second fake ball.
          const point = ballPosition(match);
          root.updateMatrixWorld(true);
          handTarget.set(point.x, Math.max(.7, point.y + .14), point.z);
          rig.worldToLocal(handTarget);
          const arm = arms[player.hand >= 0 ? 1 : 0];
          shoulder.copy(handTarget).sub(arm.position);
          arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), shoulder.normalize());
        }
        if (expression > 0 && player.side === lastShotSide) {
          arms[0].rotation.x = expressionKind === 'swish' ? -2.8 : -.8;
          arms[1].rotation.x = expressionKind === 'swish' ? -2.8 : -.8;
          rig.rotation.x = expressionKind === 'rim' ? .22 : 0;
        }
        if (player.boost > 0) rig.rotation.z = Math.sin(player.boost * 18) * .09;
        else rig.rotation.z *= Math.exp(-dt * 14);
        indicator.scale.setScalar(handler ? .64 : .52);
      }

      const point = ballPosition(match);
      basketball.position.set(point.x, point.y, point.z);
      basketball.rotation.set(match.time * 3.4, match.time * 2.8, match.time * 1.2);
      ballShadow.position.set(point.x, .027, point.z);
      ballShadow.scale.set(.21 + point.y * .05, 1, .19 + point.y * .05);
      if (previousEvent !== match.eventId) {
        if (match.event === 'swish' || match.event === 'rim') netMotion = 1;
        previousEvent = match.eventId;
      }
      animateNet(Math.max(0, Math.sin(match.time * 22) * netMotion));
      netMotion = Math.max(0, netMotion - dt * 2.1);
      renderer.render(scene, camera);
    },
    dispose() {
      courtTexture.dispose();
      textures.forEach(texture => texture.dispose());
      instances.forEach(mesh => mesh.dispose());
      models.forEach(model => model.texture.dispose());
      materials.forEach(material => material.dispose());
      geometries.forEach(geometry => geometry.dispose());
      renderer.dispose();
    },
  };
}

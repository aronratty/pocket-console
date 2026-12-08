import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { AMMO_MAX, COVER, LIMIT, RANGE, safeRadius, SUPER_RADIUS, TEAM_COLORS, topView, type Fighter, type Round } from './knockout';

// Look: bright, chunky and cartoonish. Flat saturated colour, a thick dark outline around every shape,
// big heads, and a fixed angled camera. Each shape gets an inverted, slightly larger copy as its outline.
const INK = '#161a2b';
const SKINS = ['#ffcf9c', '#e9a870', '#c98458', '#ffe0bd'];

export function createArena(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
  renderer.info.autoReset = false;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#2f7fd1');
  scene.add(new THREE.HemisphereLight('#ffffff', '#9fd7a0', 2.6));
  const sunlight = new THREE.DirectionalLight('#fff3d1', 1.5);
  sunlight.position.set(-6, 12, 8);
  scene.add(sunlight);

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const instances: THREE.InstancedMesh[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  function geometry<T extends THREE.BufferGeometry>(value: T) { geometries.push(value); return value; }
  function material(color: string, glow = false, extra: Partial<THREE.MeshBasicMaterialParameters> = {}) {
    const value = glow ? new THREE.MeshBasicMaterial({ color, ...extra }) : new THREE.MeshLambertMaterial({ color, ...extra });
    materials.push(value);
    return value;
  }
  const box = geometry(new THREE.BoxGeometry());
  const sphere = geometry(new THREE.SphereGeometry(1, 12, 8));
  const cylinder = geometry(new THREE.CylinderGeometry(1, 1, 1, 12));
  const cone = geometry(new THREE.ConeGeometry(1, 1, 16));
  const disc = geometry(new THREE.CircleGeometry(1, 40));
  disc.rotateX(-Math.PI / 2);
  const ring = geometry(new THREE.RingGeometry(.86, 1, 64));
  ring.rotateX(-Math.PI / 2);
  const gasRing = geometry(new THREE.RingGeometry(1, 70, 96, 1));
  gasRing.rotateX(-Math.PI / 2);
  const ink = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
  materials.push(ink);

  function piece(parent: THREE.Object3D, shape: THREE.BufferGeometry, paint: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number) {
    const mesh = new THREE.Mesh(shape, paint);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    parent.add(mesh);
    return mesh;
  }
  // A shape with its thick cartoon outline. The returned mesh is the coloured one.
  function solid(parent: THREE.Object3D, shape: THREE.BufferGeometry, paint: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number, line = .05) {
    const hull = piece(parent, shape, ink, x, y, z, sx + line * 2, sy + line * 2, sz + line * 2);
    hull.renderOrder = -1;
    return piece(parent, shape, paint, x, y, z, sx, sy, sz);
  }

  function crateTexture() {
    const face = document.createElement('canvas');
    face.width = face.height = 128;
    const c = face.getContext('2d')!;
    c.fillStyle = '#d9954a'; c.fillRect(0, 0, 128, 128);
    c.fillStyle = '#c4803a';
    for (let y = 0; y < 128; y += 32) c.fillRect(0, y + 29, 128, 4);
    c.strokeStyle = '#8f5726'; c.lineWidth = 11; c.strokeRect(5, 5, 118, 118);
    c.lineWidth = 9; c.beginPath(); c.moveTo(12, 12); c.lineTo(116, 116); c.moveTo(116, 12); c.lineTo(12, 116); c.stroke();
    c.fillStyle = '#82502d'; c.beginPath(); c.moveTo(0, 8); c.lineTo(14, 0); c.lineTo(5, 22); c.fill();
    c.fillStyle = '#ffd89a';
    for (const [x, y] of [[14, 14], [114, 14], [14, 114], [114, 114]]) { c.beginPath(); c.arc(x, y, 4, 0, 7); c.fill(); }
    const texture = new THREE.CanvasTexture(face);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    textures.push(texture);
    return texture;
  }

  const grassA = material('#86e05a'), grassB = material('#74d04c'), dirt = material('#5fae3e');
  const crateWood = new THREE.MeshLambertMaterial({ map: crateTexture() });
  materials.push(crateWood);
  const crateTop = material('#ffc66d'), stone = material('#9aa9c9'), stoneTop = material('#c7d3ee'), stoneDark = material('#7886a8');
  const bushA = material('#35c04f'), bushB = material('#27a443'), bushLight = material('#62df6a');
  const white = material('#ffffff', true), gold = material('#ffd23f', true), pink = material('#ff6fb0', true);
  const gas = material('#9b4dff', true, { transparent: true, opacity: .34, depthWrite: false });
  const gasEdge = material('#d9b3ff', true);
  const teamPaint = TEAM_COLORS.map(color => material(color));
  const teamGlow = TEAM_COLORS.map(color => material(color, true));
  const teamDark = TEAM_COLORS.map(color => material(new THREE.Color(color).multiplyScalar(.62).getStyle()));
  const guide = material('#ffffff', true, { transparent: true, opacity: .78, depthWrite: false });
  const shadow = new THREE.MeshBasicMaterial({ color: '#12301a', opacity: .3, transparent: true, depthWrite: false });
  materials.push(shadow);

  // Island with a checkered lawn.
  const edge = LIMIT + 1.2;
  solid(scene, box, dirt, 0, -.9, 0, edge * 2 + 1.2, 1.6, edge * 2 + 1.2, .12);
  const tile = 1.5, count = Math.round(edge * 2 / tile);
  const lawn = [grassA, grassB].map(paint => new THREE.InstancedMesh(box, paint, count * count));
  const used = [0, 0];
  const matrix = new THREE.Matrix4();
  for (let iz = 0; iz < count; iz++) {
    for (let ix = 0; ix < count; ix++) {
      const parity = (ix + iz) % 2;
      matrix.makeScale(tile, .2, tile).setPosition(-edge + tile * (ix + .5), -.1, -edge + tile * (iz + .5));
      lawn[parity].setMatrixAt(used[parity]++, matrix);
    }
  }
  lawn.forEach((mesh, index) => { mesh.count = used[index]; scene.add(mesh); });

  // Decorative grass/flowers are instanced and stay sparse around combat lanes.
  const tufts = new THREE.InstancedMesh(cone, bushA, 180);
  const petals = new THREE.InstancedMesh(sphere, pink, 60);
  const decor = new THREE.Object3D();
  for (let i = 0; i < 180; i++) {
    const x = Math.sin(i * 93.7) * 12.2, z = Math.cos(i * 47.3) * 12.2;
    decor.position.set(x, .1, z); decor.scale.set(.08, .24 + i % 3 * .06, .08); decor.rotation.z = Math.sin(i) * .25; decor.updateMatrix(); tufts.setMatrixAt(i, decor.matrix);
    if (i < 60) { decor.position.y = .26; decor.scale.set(.12, .06, .12); decor.updateMatrix(); petals.setMatrixAt(i, decor.matrix); }
  }
  scene.add(tufts, petals); instances.push(tufts, petals);
  const water = material('#3aa5cc', true);
  piece(scene, box, water, 0, -1.8, 0, 100, .1, 100);
  const ripples = new THREE.InstancedMesh(ring, material('#9aece5', true, { transparent: true, opacity: .2 }), 44);
  for (let i = 0; i < 44; i++) {
    const angle = i * 2.4, radius = 21 + i % 7 * 2;
    decor.position.set(Math.cos(angle) * radius, -1.72, Math.sin(angle) * radius);
    decor.scale.set(1.2, 1, .4); decor.rotation.set(0, angle, 0); decor.updateMatrix(); ripples.setMatrixAt(i, decor.matrix);
  }
  scene.add(ripples); instances.push(ripples);
  // Wooden fence around the island.
  const fenceWood = material('#aa6a3d'), fenceTop = material('#e2b16b');
  for (const side of [-1, 1]) {
    solid(scene, box, fenceWood, 0, .42, side * edge, edge * 2 + .9, .84, .8, .06);
    solid(scene, box, fenceWood, side * edge, .42, 0, .8, .84, edge * 2 + .9, .06);
    piece(scene, box, fenceTop, 0, .88, side * edge, edge * 2 + .5, .12, .6);
    piece(scene, box, fenceTop, side * edge, .88, 0, .6, .12, edge * 2 + .5);
    for (let post = -10; post <= 10; post += 5) {
      solid(scene, box, fenceWood, post, .75, side * edge, .95, 1.5, .95, .06);
      solid(scene, box, fenceWood, side * edge, .75, post, .95, 1.5, .95, .06);
    }
  }

  // Crates for every cover block, stacked on a one-unit grid.
  for (const cover of COVER) {
    const nx = Math.max(1, Math.round(cover.w)), nz = Math.max(1, Math.round(cover.d));
    const sx = cover.w / nx, sz = cover.d / nz;
    piece(scene, disc, shadow, cover.x + .25, .012, cover.z + .3, cover.w * .66, 1, cover.d * .66);
    for (let ix = 0; ix < nx; ix++) {
      for (let iz = 0; iz < nz; iz++) {
        const x = cover.x - cover.w / 2 + sx * (ix + .5), z = cover.z - cover.d / 2 + sz * (iz + .5);
        solid(scene, box, crateWood, x, .7, z, sx - .04, 1.4, sz - .04, .07);
        piece(scene, box, crateTop, x, 1.41, z, sx - .1, .06, sz - .1);
      }
    }
  }

  // Bushes: round, bouncy and purely for looks, so nobody can hide or be blocked by them.
  const bushSpots = [[-11, -9], [-12, -6.5], [11, 9], [12, 6.5], [-11, 10.5], [11, -10.5], [-1.5, 11.3], [1.8, -11.3], [-9, 2], [9, -2]];
  const bushes: { group: THREE.Group; phase: number }[] = [];
  bushSpots.forEach(([x, z], index) => {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    scene.add(group);
    solid(group, sphere, bushA, 0, .55, 0, .75, .62, .75, .06);
    solid(group, sphere, bushB, .55, .42, .2, .5, .46, .5, .05);
    solid(group, sphere, bushLight, -.5, .46, -.15, .52, .5, .52, .05);
    piece(group, sphere, bushLight, -.1, .95, .1, .2, .1, .2);
    bushes.push({ group, phase: index * 1.7 });
  });
  for (const side of [-1, 1]) {
    for (const z of [-10, 10]) {
      solid(scene, sphere, stone, side * 11.7, .3, z, .6, .45, .5);
      solid(scene, cylinder, fenceWood, side * 12.3, .5, z + 1.5, .4, 1, .4);
      piece(scene, cylinder, stoneDark, side * 12.3, .65, z + 1.5, .42, .08, .42);
      piece(scene, cylinder, white, side * 10.4, .18, z, .09, .36, .09);
      solid(scene, sphere, pink, side * 10.4, .38, z, .3, .15, .3, .025);
    }
  }
  // Spawn pads.
  const pads: THREE.Mesh[] = [];
  const padFill: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    padFill.push(piece(scene, disc, shadow, 0, .015, side * 9.7, 4.2, 1, 1.55));
    pads.push(piece(scene, ring, teamGlow[side > 0 ? 0 : 1], 0, .02, side * 9.7, 4.2, 1, 1.6));
  }
  piece(scene, ring, white, 0, .018, 0, 3.4, 1, 3.4).material = guide;

  const staticBatches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  scene.updateMatrixWorld(true);
  for (const child of [...scene.children]) {
    if (!(child instanceof THREE.Mesh) || child instanceof THREE.InstancedMesh || pads.includes(child) || padFill.includes(child)) continue;
    const paint = child.material as THREE.Material;
    const transformed = child.geometry.clone().applyMatrix4(child.matrixWorld);
    const list = staticBatches.get(paint) ?? []; list.push(transformed); staticBatches.set(paint, list);
    scene.remove(child);
  }
  for (const [paint, parts] of staticBatches) {
    const merged = mergeGeometries(parts);
    parts.forEach(part => part.dispose());
    if (merged) scene.add(new THREE.Mesh(geometry(merged), paint));
  }

  function makeFighter(fighter: Fighter) {
    const root = new THREE.Group();
    const rig = new THREE.Group();
    root.add(rig);
    scene.add(root);
    const skin = material(SKINS[(fighter.slot - 1) % SKINS.length]);
    const outfit = teamPaint[fighter.team], trim = teamDark[fighter.team], glow = teamGlow[fighter.team];
    const navy = material('#2c3a6b'), boot = material('#3a2f57');
    piece(root, disc, shadow, 0, .014, 0, .75, 1, .62);
    const selfRing = piece(root, ring, white, 0, .03, 0, .95, 1, .95);
    const teamRing = piece(root, ring, glow, 0, .028, 0, .8, 1, .8);
    const ready = piece(root, ring, gold, 0, .032, 0, 1.15, 1, 1.15);
    // legs and boots
    const legs = [-1, 1].map(side => {
      const leg = new THREE.Group();
      leg.position.set(side * .24, .42, 0);
      rig.add(leg);
      solid(leg, cylinder, navy, 0, -.05, 0, .17, .36, .17, .045);
      solid(leg, sphere, boot, 0, -.26, .08, .21, .15, .29, .045);
      return leg;
    });
    // chunky torso
    solid(rig, sphere, outfit, 0, .92, 0, .52, .5, .42);
    piece(rig, sphere, trim, 0, .78, .2, .4, .22, .3);
    piece(rig, sphere, white, 0, 1.02, .39, .15, .13, .06);
    // head: the star of the show
    solid(rig, sphere, skin, 0, 1.68, 0, .55, .5, .5);
    const eyes: THREE.Mesh[] = [];
    for (const side of [-1, 1]) {
      eyes.push(solid(rig, sphere, material('#ffffff', true), side * .2, 1.7, .43, .15, .19, .1, .03));
      eyes.push(piece(rig, sphere, material('#1a1d2c', true), side * .2, 1.68, .51, .075, .1, .05));
      piece(rig, sphere, material('#ffffff', true), side * .17, 1.73, .55, .028, .035, .02);
      piece(rig, sphere, pink, side * .35, 1.52, .38, .09, .06, .04).material = material('#ff9a8f', true);
    }
    piece(rig, sphere, material('#7a2d3b', true), 0, 1.48, .5, .12, .045, .05);
    // Four readable silhouettes, plus an antenna that distinguishes bot rivals.
    switch ((fighter.slot - 1) % 4) {
      case 0:
        solid(rig, sphere, outfit, 0, 1.99, -.02, .54, .3, .53, .06);
        solid(rig, box, trim, 0, 1.87, .46, .6, .09, .38, .05); break;
      case 1:
        for (let i = -1; i <= 1; i++) solid(rig, cone, gold, i * .19, 2.17, 0, .19, .65 - Math.abs(i) * .12, .25, .04);
        break;
      case 2:
        solid(rig, cylinder, trim, 0, 2.05, 0, .48, .5, .48, .06);
        solid(rig, cylinder, outfit, 0, 1.86, 0, .72, .09, .72, .04); break;
      case 3:
        solid(rig, sphere, trim, 0, 1.98, -.1, .57, .4, .5, .05);
        for (const side of [-1, 1]) solid(rig, sphere, gold, side * .56, 1.8, 0, .16, .27, .18, .05);
    }
    if (fighter.bot) {
      piece(rig, cylinder, white, 0, 2.42, 0, .025, .4, .025);
      solid(rig, sphere, pink, 0, 2.65, 0, .13, .13, .13, .03);
    }
    // arms; the left hand carries the blaster
    const hands = [-1, 1].map(side => {
      const arm = new THREE.Group();
      arm.position.set(side * .62, 1.08, 0);
      rig.add(arm);
      solid(arm, sphere, outfit, 0, 0, 0, .17, .22, .17, .04);
      solid(arm, sphere, material('#ffffff'), 0, -.22, .05, .17, .17, .17, .04);
      return arm;
    });
    const blaster = new THREE.Group();
    blaster.position.set(-.62, .9, .35);
    rig.add(blaster);
    solid(blaster, box, material('#4b5a8c'), 0, 0, .24, .26, .26, .62, .05);
    solid(blaster, cylinder, gold, 0, 0, .64, .11, .2, .11, .03).rotation.x = Math.PI / 2;
    const muzzle = piece(blaster, sphere, gold, 0, 0, .8, .22, .22, .26);
    // overhead tag: health on top, ammo pips beneath
    const tag = new THREE.Group();
    tag.position.set(0, 3.25, 0);
    root.add(tag);
    piece(tag, box, ink, 0, 0, 0, 1.38, .3, .04);
    const healthBack = piece(tag, box, material('#3b3f5e', true), 0, 0, .026, 1.24, .17, .02);
    const healthFill = piece(tag, box, glow, 0, 0, .05, 1.24, .17, .02);
    const ammo = new THREE.Group();
    ammo.position.set(0, -.3, 0);
    tag.add(ammo);
    const pips = Array.from({ length: AMMO_MAX }, (_, i) => {
      const x = (i - (AMMO_MAX - 1) / 2) * .48;
      piece(ammo, box, ink, x, 0, 0, .44, .2, .04);
      piece(ammo, box, material('#3b3f5e', true), x, 0, .026, .36, .12, .02);
      return piece(ammo, box, material('#ffa31a', true), x - .18, 0, .05, .36, .12, .02);
    });
    const flash = piece(rig, sphere, white, 0, 1.2, 0, .9, 1.25, .8);
    (flash.material as THREE.Material) = material('#ffffff', true, { transparent: true, opacity: .62, depthWrite: false });
    flash.visible = false;
    const damageCanvas = document.createElement('canvas'); damageCanvas.width = 128; damageCanvas.height = 64;
    const damageTexture = new THREE.CanvasTexture(damageCanvas); textures.push(damageTexture);
    const damageMaterial = new THREE.SpriteMaterial({ map: damageTexture, transparent: true, depthTest: false }); materials.push(damageMaterial);
    const damage = new THREE.Sprite(damageMaterial); damage.scale.set(1.8, .9, 1); root.add(damage);
    return { eyes, damage, damageCanvas, damageTexture, damageMaterial, previousHp: 100, damageAt: -10, defeatedAt: -10, root, rig, legs, hands, selfRing, teamRing, ready, muzzle, blaster, tag, healthFill, healthBack, ammo, pips, flash };
  }

  const fighters = new Map<string, ReturnType<typeof makeFighter>>();
  const bolts: THREE.Group[] = [];
  const starShape = new THREE.Shape();
  for (let i = 0; i < 10; i++) { const angle = i * Math.PI / 5, r = i % 2 ? .45 : 1; const x = Math.cos(angle) * r, y = Math.sin(angle) * r; if (!i) starShape.moveTo(x, y); else starShape.lineTo(x, y); }
  starShape.closePath(); const star = geometry(new THREE.ShapeGeometry(starShape));
  const bursts: THREE.Mesh[] = [];
  const burstSparks: THREE.Mesh[][] = [];
  const danger = piece(scene, gasRing, gas, 0, .05, 0, 14, 1, 14);
  const dangerEdge = piece(scene, ring, gasEdge, 0, .055, 0, 14, 1, 14);
  const aim = new THREE.Group();
  scene.add(aim);
  const aimEdge = material('#161a2b', true, { transparent: true, opacity: .28, depthWrite: false });
  piece(aim, box, aimEdge, 0, .045, -RANGE / 2 - .3, .56, .01, RANGE);
  piece(aim, box, guide, 0, .05, -RANGE / 2 - .3, .36, .012, RANGE);
  const aimTip = piece(aim, cone, guide, 0, .052, -RANGE - .75, .7, .9, .7);
  aimTip.rotation.x = -Math.PI / 2;
  aim.visible = false;
  const camera = new THREE.PerspectiveCamera(38, 1, .5, 120);
  let width = 0, height = 0;

  function bolt(index: number) {
    if (bolts[index]) return bolts[index];
    const group = new THREE.Group();
    const trail = piece(group, sphere, white, 0, 0, -.5, .2, .2, .7);
    const core = piece(group, sphere, white, 0, 0, 0, .27, .27, .27);
    const halo = piece(group, sphere, white, 0, 0, 0, .4, .4, .4);
    halo.material = material('#ffffff', true, { transparent: true, opacity: .35, depthWrite: false });
    trail.userData.trail = true; core.userData.core = true;
    scene.add(group);
    bolts[index] = group;
    return group;
  }

  let effectTime = 0;
  function prepare(round: Round) {
    ripples.position.y = reducedMotion ? 0 : Math.sin(round.time * 1.5) * .04;
    pads[0].material = teamGlow[round.tideSouth ? 1 : 0];
    pads[1].material = teamGlow[round.tideSouth ? 0 : 1];
    for (const { group, phase } of bushes) group.scale.set(1 + Math.sin(round.time * 2 + phase) * .015, 1 + Math.cos(round.time * 2.4 + phase) * .03, 1);
    for (const fighter of round.fighters) {
      let model = fighters.get(fighter.id);
      if (!model) { model = makeFighter(fighter); fighters.set(fighter.id, model); }
      if (fighter.hp < model.previousHp) {
        model.damageAt = effectTime;
        const c = model.damageCanvas.getContext('2d')!; c.clearRect(0, 0, 128, 64);
        c.font = 'italic 900 46px system-ui'; c.textAlign = 'center'; c.lineWidth = 7; c.strokeStyle = INK; c.fillStyle = '#fff4aa';
        const text = fighter.hp === 0 ? 'KO!' : `−${Math.round(model.previousHp - fighter.hp)}`;
        c.strokeText(text, 64, 49); c.fillText(text, 64, 49); model.damageTexture.needsUpdate = true;
        if (fighter.hp === 0) model.defeatedAt = effectTime;
      }
      model.previousHp = fighter.hp;
      const defeat = Math.max(0, effectTime - model.defeatedAt);
      model.root.visible = fighter.hp > 0 || defeat < .65;
      model.tag.visible = fighter.hp > 0;
      const damageAge = effectTime - model.damageAt;
      model.damage.visible = damageAge >= 0 && damageAge < .8;
      model.damage.position.set(0, 3.6 + damageAge * 1.4, 0);
      model.damageMaterial.opacity = Math.max(0, 1 - damageAge / .8);
      const blink = !reducedMotion && ((round.time + fighter.slot * .7) % 3.8 + 3.8) % 3.8 < .1;
      model.eyes.forEach((eye, index) => { eye.scale.y = blink ? .025 : index % 2 ? .1 : .19; });
      model.root.position.set(fighter.x, 0, fighter.z);
      const run = Math.min(fighter.speed / 7, 1);
      const stride = Math.sin(round.time * 20 + fighter.slot * 1.3) * run * .55;
      const hop = Math.abs(Math.sin(round.time * 10 + fighter.slot)) * run * .13;
      const idle = Math.sin(round.time * 3.2 + fighter.slot) * .025 * (1 - run);
      model.rig.position.y = hop + idle;
      model.rig.rotation.y = Math.atan2(fighter.ax, fighter.az);
      model.rig.rotation.x = run * .12; // lean into the run
      const recoil = Math.max(0, fighter.fire - .15) * 1.1;
      const pop = fighter.hp <= 0 ? Math.max(.01, 1 - defeat / .65) : 1;
      model.rig.scale.set((1.12 + fighter.hit * .5 - hop * .15) * pop, (1.04 - fighter.hit * .3 + hop * .25) * pop, (1.12 + fighter.hit * .4) * pop);
      if (fighter.hp <= 0) { model.rig.rotation.y += defeat * 14; model.rig.position.y += Math.sin(defeat * 4) * 1.5; }
      model.legs[0].rotation.x = stride; model.legs[1].rotation.x = -stride;
      model.hands[1].rotation.x = -stride * .8;
      model.hands[0].rotation.x = -.35 + stride * .2;
      model.blaster.position.z = .35 - recoil * .18;
      model.blaster.rotation.x = -.05 - recoil * .3;
      model.flash.visible = fighter.hit > 0;
      model.ready.visible = fighter.energy >= 100;
      model.ready.rotation.y = round.time * 3;
      model.ready.scale.setScalar(1.1 + Math.sin(round.time * 8) * .06);
      model.muzzle.visible = fighter.fire > .12;
      const health = fighter.hp / 100;
      model.healthFill.scale.x = Math.max(.001, 1.24 * health);
      model.healthFill.position.x = (health - 1) * .62;
      const whole = Math.floor(fighter.ammo);
      model.pips.forEach((pip, i) => {
        const fill = Math.max(0, Math.min(1, fighter.ammo - i));
        pip.scale.x = Math.max(.001, .36 * fill);
        pip.position.x = (i - (AMMO_MAX - 1) / 2) * .48 - .18 * (1 - fill);
        pip.visible = fill > 0 || i <= whole;
      });
    }
    danger.visible = dangerEdge.visible = round.time >= 24;
    const radius = safeRadius(round.time);
    danger.scale.set(radius, 1, radius);
    dangerEdge.scale.set(radius, 1, radius);
    for (let i = 0; i < round.shots.length; i++) {
      const shot = round.shots[i];
      const group = bolt(i);
      group.visible = true;
      group.position.set(shot.x, shot.y, shot.z);
      group.lookAt(shot.x + shot.vx, shot.y + shot.vy, shot.z + shot.vz);
      group.children.forEach(child => {
        if (child.userData.trail) (child as THREE.Mesh).material = teamGlow[shot.owner.team];
      });
    }
    for (let i = round.shots.length; i < bolts.length; i++) bolts[i].visible = false;
    for (let i = 0; i < round.bursts.length; i++) {
      const burst = round.bursts[i];
      const effect = bursts[i] ?? (bursts[i] = piece(scene, ring, white, 0, .06, 0, 1, 1, 1));
      effect.visible = true;
      effect.material = burst.kind === 'hit' ? white : burst.kind === 'super' ? gold : teamGlow[burst.team];
      effect.position.set(burst.x, .08 + burst.life * .07, burst.z);
      const progress = 1 - burst.life / .55;
      const size = .4 + progress * (burst.kind === 'super' ? SUPER_RADIUS - .4 : burst.kind === 'ko' ? 2.1 : .7);
      effect.scale.set(size, 1, size);
      const sparks = burstSparks[i] ?? (burstSparks[i] = Array.from({ length: 6 }, () => piece(scene, star, white, 0, 0, 0, .1, .1, .1)));
      sparks.forEach((spark, n) => {
        const angle = n / sparks.length * Math.PI * 2 + i;
        const reach = (burst.kind === 'super' ? 1.2 : .4) + progress * (burst.kind === 'super' ? 3 : 1.15);
        spark.visible = burst.kind !== 'super' || progress < .85;
        spark.material = burst.kind === 'hit' ? white : burst.kind === 'super' ? gold : teamGlow[burst.team];
        spark.position.set(burst.x + Math.cos(angle) * reach, .6 + progress * (burst.kind === 'ko' ? 1.6 : .5), burst.z + Math.sin(angle) * reach);
        spark.rotation.set(-.6, 0, round.time * 8 + n);
        spark.scale.setScalar(.14 * (1 - progress * .6) * (burst.kind === 'ko' ? 1.6 : 1));
      });
    }
    for (let i = round.bursts.length; i < bursts.length; i++) {
      bursts[i].visible = false;
      burstSparks[i]?.forEach(spark => { spark.visible = false; });
    }
  }

  function render(round: Round, ids: string[], dt = 1 / 60) {
    effectTime += dt;
    const nextWidth = canvas.clientWidth, nextHeight = canvas.clientHeight;
    if (!nextWidth || !nextHeight) return;
    if (width !== nextWidth || height !== nextHeight) {
      width = nextWidth;
      height = nextHeight;
      renderer.setSize(width, height, false);
    }
    renderer.info.reset();
    prepare(round);
    renderer.setScissorTest(false);
    renderer.clear();
    renderer.setScissorTest(true);
    const halfWidth = Math.floor(width / 2), halfHeight = Math.floor(height / 2);
    ids.forEach((id, index) => {
      const wide = ids.length === 1 || (ids.length === 3 && index === 2);
      const x = wide || index % 2 === 0 ? 0 : halfWidth;
      const y = ids.length > 2 && index < 2 ? halfHeight : 0;
      const w = wide ? width : index % 2 ? width - halfWidth : halfWidth;
      const h = ids.length <= 2 ? height : y ? height - halfHeight : halfHeight;
      const fighter = round.fighters.find(item => item.id === id);
      if (!fighter) return;
      const focus = fighter.hp > 0 ? fighter : round.fighters.find(item => item.hp > 0 && item.team === fighter.team) ?? fighter;
      const view = topView(focus, w / Math.max(1, h));
      camera.aspect = w / Math.max(1, h);
      const superLife = Math.max(0, ...round.bursts.filter(b => b.kind === 'super').map(b => b.life));
      camera.fov = view.fov - (reducedMotion ? 0 : superLife * 3);
      camera.position.set(view.position.x, view.position.y, view.position.z);
      if (!reducedMotion) camera.position.x += Math.sin(round.time * 70) * superLife * .22;
      camera.lookAt(view.target.x, view.target.y, view.target.z);
      camera.updateProjectionMatrix();
      for (const [fighterId, model] of fighters) {
        model.tag.quaternion.copy(camera.quaternion);
        model.ammo.visible = fighterId === focus.id;
        model.selfRing.visible = fighterId === focus.id;
        model.teamRing.visible = fighterId !== focus.id;
      }
      for (const sparks of burstSparks) sparks.forEach((spark, n) => { spark.quaternion.copy(camera.quaternion); spark.rotateZ(round.time * 8 + n); });
      // Brawl-style aim guide, only for the player looking through this camera.
      aim.visible = focus.hp > 0 && (focus.aiming || focus.id === 'keyboard');
      if (aim.visible) {
        aim.position.set(focus.x, 0, focus.z);
        aim.rotation.y = Math.atan2(-focus.ax, -focus.az);
      }
      renderer.setViewport(x, y, w, h);
      renderer.setScissor(x, y, w, h);
      renderer.render(scene, camera);
    });
  }

  return {
    finish() { renderer.getContext().finish(); },
    stats() {
      const gl = renderer.getContext(), extension = gl.getExtension('WEBGL_debug_renderer_info');
      return { ...renderer.info.render, gpu: extension ? String(gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)) : 'GPU identity unavailable' };
    },
    render,
    dispose() {
      geometries.forEach(item => item.dispose());
      materials.forEach(item => item.dispose());
      textures.forEach(item => item.dispose());
      lawn.forEach(item => item.dispose());
      instances.forEach(item => item.dispose());
      renderer.dispose();
    },
  };
}

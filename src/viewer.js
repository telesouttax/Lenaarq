// Generic 3D viewer: turns a Lenaarq project (walls, openings, rooms, roofs, stairs)
// into a navigable model with orbit + walk modes, section cut, night lighting and
// an automatic cinematic tour that can be recorded to a video file.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

/* ---------------- textures ---------------- */
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const hsl = (h, s, l, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;
function noise(g, w, h, amt, seed) { const r = rng(seed), img = g.getImageData(0, 0, w, h), d = img.data; for (let i = 0; i < d.length; i += 4) { const n = (r() - .5) * amt; d[i] += n; d[i + 1] += n; d[i + 2] += n; } g.putImageData(img, 0, 0); }
function planks(g, w, h, { hue, sat, light, rows, seed, grain = .18, seam = .45 }) {
  const r = rng(seed), bh = h / rows;
  for (let i = 0; i < rows; i++) {
    let x = 0;
    while (x < w) {
      const len = w * (.35 + r() * .65), L = light + (r() - .5) * 9, H = hue + (r() - .5) * 5;
      g.fillStyle = hsl(H, sat, L); g.fillRect(x, i * bh, len, bh);
      for (let k = 0; k < 16; k++) {
        const y = i * bh + r() * bh, amp = 1 + r() * 3, f = .005 + r() * .02, ph = r() * 6;
        g.strokeStyle = hsl(H, sat, L - 12 - r() * 10, grain * (.4 + r())); g.lineWidth = .6 + r() * 1.6; g.beginPath();
        for (let xx = x; xx <= x + len; xx += 6) g.lineTo(xx, y + Math.sin(xx * f + ph) * amp);
        g.stroke();
      }
      g.fillStyle = `rgba(20,10,5,${seam})`; g.fillRect(x + len - 1.5, i * bh, 1.5, bh); x += len;
    }
    g.fillStyle = `rgba(20,10,5,${seam})`; g.fillRect(0, i * bh, w, 2);
  }
}
function grid(g, w, h, n, m, base, grout, jitter, seed) {
  const r = rng(seed); g.fillStyle = grout; g.fillRect(0, 0, w, h); const sx = w / n, sy = h / m;
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { g.fillStyle = base(r()); g.fillRect(i * sx + 2, j * sy + 2, sx - 4, sy - 4); }
  noise(g, w, h, jitter, seed + 1);
}
const TEXDEFS = {
  madeira_ripada: { size: 512, tile: 1.6, draw: (g, w, h) => planks(g, w, h, { hue: 27, sat: 52, light: 40, rows: 8, seed: 3 }) },
  madeira_clara: { size: 256, tile: 1, draw: (g, w, h) => planks(g, w, h, { hue: 34, sat: 45, light: 66, rows: 4, seed: 11, seam: .12 }) },
  piso_madeira: { size: 512, tile: 2, draw: (g, w, h) => planks(g, w, h, { hue: 24, sat: 38, light: 28, rows: 10, seed: 5, grain: .25 }) },
  deck_madeira: { size: 256, tile: 1, draw: (g, w, h) => planks(g, w, h, { hue: 28, sat: 30, light: 48, rows: 7, seed: 19, seam: .5 }) },
  cobertura_madeira: { size: 512, tile: 2.5, draw: (g, w, h) => planks(g, w, h, { hue: 20, sat: 38, light: 29, rows: 5, seed: 9, seam: .15, grain: .12 }) },
  reboco_branco: { size: 256, tile: 1.5, draw: (g, w, h) => { g.fillStyle = '#ecebe6'; g.fillRect(0, 0, w, h); noise(g, w, h, 8, 2); } },
  reboco_claro: { size: 256, tile: 1.5, draw: (g, w, h) => { g.fillStyle = '#d9d7d1'; g.fillRect(0, 0, w, h); noise(g, w, h, 10, 2); } },
  concreto: { size: 256, tile: 1.5, draw: (g, w, h) => { g.fillStyle = '#9d9d99'; g.fillRect(0, 0, w, h); noise(g, w, h, 26, 6); } },
  laje_concreto: { size: 256, tile: 1.5, draw: (g, w, h) => { g.fillStyle = '#8f908c'; g.fillRect(0, 0, w, h); noise(g, w, h, 22, 7); } },
  granito_preto: { size: 256, tile: .8, draw: (g, w, h) => { g.fillStyle = '#141414'; g.fillRect(0, 0, w, h); const r = rng(7); for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${r() < .5 ? '200,200,200' : '90,90,90'},${r() * .35})`; const s = r() * 2.2; g.fillRect(r() * w, r() * h, s, s); } } },
  ceramica_branca: { size: 256, tile: 1, draw: (g, w, h) => grid(g, w, h, 5, 5, v => hsl(200, 6, 91 + v * 5), '#b9bcbe', 4, 8) },
  porcelanato: { size: 256, tile: 1.2, draw: (g, w, h) => grid(g, w, h, 2, 2, v => hsl(35, 10, 80 + v * 6), '#a9a49c', 10, 12) },
  tijolo: { size: 256, tile: .9, draw: (g, w, h) => { g.fillStyle = '#c9c0b0'; g.fillRect(0, 0, w, h); const r = rng(13), rows = 12, bh = h / rows; for (let i = 0; i < rows; i++) for (let x = (i % 2) * -32; x < w; x += 64) { g.fillStyle = hsl(14 + r() * 8, 45 + r() * 15, 38 + r() * 12); g.fillRect(x + 2, i * bh + 2, 60, bh - 4); } noise(g, w, h, 18, 3); } },
  pedra_filete: { size: 512, tile: 1, draw: (g, w, h) => { g.fillStyle = '#3d3026'; g.fillRect(0, 0, w, h); const r = rng(21); let y = 0; while (y < h) { const rh = 18 + r() * 26; let x = -r() * 60; while (x < w) { const len = 40 + r() * 110, L = 38 + r() * 26, H = 28 + r() * 14; g.fillStyle = hsl(H, 28 + r() * 15, L); g.fillRect(x + 2, y + 2, len - 3, rh - 3); x += len; } y += rh; } noise(g, w, h, 26, 4); } },
  telha_ceramica: { size: 256, tile: 1, draw: (g, w, h) => { const r = rng(31); for (let i = 0; i < 8; i++) for (let j = 0; j < 6; j++) { const gr = g.createLinearGradient(j * w / 6, 0, (j + 1) * w / 6, 0); const L = 36 + r() * 8; gr.addColorStop(0, hsl(14, 55, L - 8)); gr.addColorStop(.5, hsl(14, 55, L + 6)); gr.addColorStop(1, hsl(14, 55, L - 8)); g.fillStyle = gr; g.fillRect(j * w / 6, i * h / 8, w / 6, h / 8 - 2); } } },
  metal_escuro: { size: 128, tile: 1, draw: (g, w, h) => { for (let x = 0; x < w; x++) { const v = 40 + 18 * Math.abs(Math.sin(x / w * Math.PI * 8)); g.fillStyle = `rgb(${v},${v + 2},${v + 4})`; g.fillRect(x, 0, 1, h); } } },
  grama: { size: 512, tile: 3, draw: (g, w, h) => { g.fillStyle = '#5d7a35'; g.fillRect(0, 0, w, h); const r = rng(31); for (let i = 0; i < 9000; i++) { g.fillStyle = hsl(80 + r() * 25, 35 + r() * 25, 22 + r() * 22, .55); g.fillRect(r() * w, r() * h, 1.5, 3 + r() * 4); } } },
};

/* ---------------- viewer ---------------- */
const CSS = `
.lv{position:relative;width:100%;height:100%;overflow:hidden;background:#dfe9ef;font-family:Inter,system-ui,sans-serif;touch-action:none;user-select:none;-webkit-user-select:none}
.lv canvas{display:block}
.lv-labels{position:absolute;inset:0;pointer-events:none}
.lv-lbl{background:rgba(250,248,238,.92);color:#2f3a14;border:1px solid rgba(70,80,30,.25);border-radius:8px;padding:3px 8px;text-align:center;white-space:nowrap;font-size:11.5px;line-height:1.25}
.lv-lbl b{display:block;font-weight:600}.lv-lbl span{color:#5d6450;font-size:10.5px}
.lv-joy{position:absolute;left:20px;bottom:56px;width:112px;height:112px;border-radius:50%;background:rgba(255,255,255,.18);border:2px solid rgba(255,255,255,.6);touch-action:none}
.lv-joy i{position:absolute;left:50%;top:50%;width:48px;height:48px;margin:-24px 0 0 -24px;border-radius:50%;background:rgba(255,255,255,.88);box-shadow:0 2px 8px rgba(0,0,0,.25)}
.lv-hint{position:absolute;left:50%;bottom:12px;transform:translateX(-50%);background:rgba(250,248,238,.9);color:#2f3a14;border-radius:999px;padding:6px 14px;font-size:12px;white-space:nowrap;max-width:calc(100% - 24px);overflow:hidden;text-overflow:ellipsis;pointer-events:none}
.lv-cap{position:absolute;left:50%;bottom:26px;transform:translateX(-50%);background:rgba(250,248,238,.94);color:#2f3a14;border-radius:12px;padding:10px 18px;text-align:center;pointer-events:none;opacity:0;transition:opacity .4s}
.lv-cap small{display:block;font-size:10px;letter-spacing:.18em;text-transform:uppercase;color:#6b7b2c}.lv-cap b{display:block;font-family:Spectral,Georgia,serif;font-size:22px}
.lv-fade{position:absolute;inset:0;background:#0b0d08;opacity:0;pointer-events:none;transition:opacity .35s}
[hidden]{display:none!important}`;

export function createViewer(container, project, opts = {}) {
  if (!document.getElementById('lv-css')) { const s = document.createElement('style'); s.id = 'lv-css'; s.textContent = CSS; document.head.appendChild(s); }
  const root = document.createElement('div'); root.className = 'lv'; container.appendChild(root);
  const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true, preserveDrawingBuffer: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.localClippingEnabled = true;
  root.appendChild(renderer.domElement);
  const labelRenderer = new CSS2DRenderer(); labelRenderer.domElement.className = 'lv-labels'; root.appendChild(labelRenderer.domElement);
  const joyEl = Object.assign(document.createElement('div'), { className: 'lv-joy', hidden: true, innerHTML: '<i></i>' }); root.appendChild(joyEl);
  const hintEl = Object.assign(document.createElement('div'), { className: 'lv-hint' }); root.appendChild(hintEl);
  const capEl = Object.assign(document.createElement('div'), { className: 'lv-cap', innerHTML: '<small></small><b></b>' }); root.appendChild(capEl);
  const fadeEl = Object.assign(document.createElement('div'), { className: 'lv-fade' }); root.appendChild(fadeEl);
  if (opts.hint === false) hintEl.hidden = true;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), .04).texture;
  const camera = new THREE.PerspectiveCamera(55, 1, .05, 900); camera.rotation.order = 'YXZ';

  /* textures/materials cache */
  const texCache = {}, matCache = {}, houseMats = new Set(), allMats = new Set();
  function tex(id) {
    if (texCache[id]) return texCache[id];
    const d = TEXDEFS[id] || TEXDEFS.reboco_branco, c = document.createElement('canvas'); c.width = c.height = d.size;
    d.draw(c.getContext('2d'), d.size, d.size);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = renderer.capabilities.getMaxAnisotropy(); t.repeat.set(1 / d.tile, 1 / d.tile);
    return (texCache[id] = t);
  }
  function mat(params, house = true) { const m = new THREE.MeshStandardMaterial({ envMapIntensity: .55, roughness: .8, ...params }); m.clipShadows = true; allMats.add(m); if (house) houseMats.add(m); return m; }
  const surf = id => matCache[id] || (matCache[id] = mat({ map: tex(id), roughness: id.includes('ceramica') || id === 'porcelanato' ? .3 : .85 }));
  const M = {
    poche: mat({ color: 0x2a2a28, roughness: .9 }),
    frame: mat({ color: 0x1b1b1b, roughness: .35, metalness: .4 }),
    glass: mat({ color: 0x24333b, metalness: .95, roughness: .04, transparent: true, opacity: .42, depthWrite: false, envMapIntensity: 1.4 }),
    door: mat({ map: tex('madeira_clara'), roughness: .6 }),
    dark: mat({ map: tex('granito_preto'), color: 0xdddddd, roughness: .5 }),
    plaster: mat({ map: tex('reboco_branco'), roughness: .95 }),
    stairs: mat({ map: tex('concreto'), color: 0x777777, roughness: .85 }),
    lamp: mat({ color: 0xfff4dc, emissive: 0xffd9a0, emissiveIntensity: .4 }),
  };

  /* lights + sky + ground */
  const hemi = new THREE.HemisphereLight(0xd6e8ff, 0x6b7a4a, .7); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.8); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -.0004; sun.shadow.normalBias = .03; scene.add(sun, sun.target);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(0x6ea6d6) }, bottom: { value: new THREE.Color(0xe4edf0) } },
    vertexShader: 'varying vec3 vP; void main(){ vP=(modelMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ float h=normalize(vP-cameraPosition).y; gl_FragColor=vec4(mix(bottom,top,pow(max(h,0.),.6)),1.); }',
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), skyMat); scene.add(sky);
  scene.fog = new THREE.Fog(0xe4edf0, 70, 280);

  const groups = {};
  const resetGroups = () => {
    for (const k of Object.keys(groups)) { scene.remove(groups[k]); groups[k].traverse(o => { if (o.geometry) o.geometry.dispose(); }); }
    for (const k of ['house', 'roof', 'labels', 'site', 'trees', 'ceil']) { groups[k] = new THREE.Group(); scene.add(groups[k]); }
  };

  /* geometry helpers */
  function setUV(geo) {
    const p = geo.attributes.position, n = geo.attributes.normal, uv = geo.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
      if (ax > .5) uv.setXY(i, z, y); else if (ay > .5) uv.setXY(i, x, z); else uv.setXY(i, x, y);
    }
    uv.needsUpdate = true;
  }
  function boxIn(parent, x0, y0, z0, x1, y1, z1, m, { cast = true, receive = true } = {}) {
    const g = new THREE.BoxGeometry(Math.max(.001, x1 - x0), Math.max(.001, y1 - y0), Math.max(.001, z1 - z0));
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); setUV(g);
    const mesh = new THREE.Mesh(g, m); mesh.castShadow = cast; mesh.receiveShadow = receive; parent.add(mesh); return mesh;
  }
  function shapeGeo(pts) { const s = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z))); return s; }
  function flatPoly(parent, pts, y, m, faceDown = false) {
    const g = new THREE.ShapeGeometry(shapeGeo(pts)); g.rotateX(-Math.PI / 2);
    const p = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i), p.getZ(i));
    if (faceDown) { g.scale(1, -1, 1); g.computeVertexNormals(); }
    const mesh = new THREE.Mesh(g, m); mesh.position.y = y; mesh.receiveShadow = true; parent.add(mesh); return mesh;
  }
  const pip = (x, z, pts) => { let ins = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, zi] = pts[i], [xj, zj] = pts[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins; } return ins; };
  const area = pts => { let a = 0; for (let i = 0; i < pts.length; i++) { const [x1, z1] = pts[i], [x2, z2] = pts[(i + 1) % pts.length]; a += x1 * z2 - x2 * z1; } return Math.abs(a) / 2; };
  const centroid = pts => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];

  /* state built from the project */
  let P, colliders, surfaces, doors, roomsInfo, labelObjs, interiorLights, bounds, entry, cutFloor = -1;

  function build(project) {
    P = structuredClone(project);
    resetGroups(); colliders = []; surfaces = []; doors = []; roomsInfo = []; labelObjs = []; interiorLights?.forEach(l => scene.remove(l)); interiorLights = [];
    const D = P.defaults || {};
    let bx0 = Infinity, bz0 = Infinity, bx1 = -Infinity, bz1 = -Infinity, top = 3;
    const grow = (x, z) => { bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); bz0 = Math.min(bz0, z); bz1 = Math.max(bz1, z); };

    P.floors.forEach((F, fi) => {
      const fg = new THREE.Group(); fg.userData.floor = fi; groups.house.add(fg);
      const E = F.elevation || 0;
      // rooms: slab + floor finish + ceiling + label + light
      for (const R of F.rooms) {
        if (!R.pts || R.pts.length < 3) continue;
        R.pts.forEach(q => grow(...q));
        if (E > .05) {
          const ex = new THREE.ExtrudeGeometry(shapeGeo(R.pts), { depth: .25, bevelEnabled: false }); ex.rotateX(-Math.PI / 2);
          const slab = new THREE.Mesh(ex, [M.plaster, M.dark]); slab.position.y = E - .25; slab.castShadow = true; slab.receiveShadow = true; fg.add(slab);
        }
        flatPoly(fg, R.pts, E + .004, surf(R.floor || D.floorMaterial || 'porcelanato'));
        surfaces.push({ pts: R.pts, h: E });
        const ch = R.ceiling || null;
        if (ch) { const c = flatPoly(groups.ceil, R.pts, E + ch, M.plaster, true); c.userData.floor = fi; }
        const [cx, cz] = centroid(R.pts), a = area(R.pts);
        roomsInfo.push({ name: R.name, floor: fi, pts: R.pts, cx, cz, elevation: E, area: a, height: ch || F.height });
        const d = document.createElement('div'); d.className = 'lv-lbl'; d.innerHTML = `<b>${escapeHtml(R.name)}</b><span>${a.toFixed(2).replace('.', ',')} m²</span>`;
        const o = new CSS2DObject(d); o.position.set(cx, E + 1.4, cz); o.userData.floor = fi; groups.labels.add(o); labelObjs.push(o);
        const L = new THREE.PointLight(0xffd7a8, 0, 9, 2); L.position.set(cx, E + Math.min(ch || F.height, 3) - .35, cz); scene.add(L); interiorLights.push(L);
        const shade = new THREE.Mesh(new THREE.CylinderGeometry(.07, .16, .18, 16), M.lamp); shade.position.copy(L.position).add(new THREE.Vector3(0, .12, 0)); fg.add(shade);
      }
      // walls
      for (const Wd of F.walls) {
        const ax = Wd.a[0], az = Wd.a[1], bx = Wd.b[0], bz = Wd.b[1], L = Math.hypot(bx - ax, bz - az);
        if (L < .05) continue;
        grow(ax, az); grow(bx, bz);
        const t = Wd.t || D.wallThickness || .15, h = Wd.h || F.height, ang = Math.atan2(bz - az, bx - ax);
        top = Math.max(top, E + h);
        const g = new THREE.Group(); g.position.set(ax, E, az); g.rotation.y = -ang; fg.add(g);
        // which side is outside? local +z side = left of a->b in plan
        const nx = -(bz - az) / L, nz = (bx - ax) / L, mx = (ax + bx) / 2, mz = (az + bz) / 2, off = t / 2 + .2;
        const inRoom = (x, z) => F.rooms.some(r => r.pts?.length > 2 && pip(x, z, r.pts));
        const posIn = inRoom(mx + nx * off, mz + nz * off), negIn = inRoom(mx - nx * off, mz - nz * off);
        const ext = surf(Wd.ext || D.extMaterial || 'reboco_branco'), int = surf(Wd.int || D.intMaterial || 'reboco_claro');
        const posM = posIn ? int : ext, negM = negIn ? int : ext;
        const mats = [M.poche, M.poche, M.poche, M.poche, posM, negM];
        const e = t / 2; // extend ends so corners close
        const toWorld = (u, v) => [ax + Math.cos(ang) * u - Math.sin(ang) * v, az + Math.sin(ang) * u + Math.cos(ang) * v];
        const segCollider = (u0, u1, y0, y1) => { const [x0, z0] = toWorld(u0, 0), [x1, z1] = toWorld(u1, 0); colliders.push({ x0, z0, x1, z1, r: t / 2, y0: E + y0, y1: E + y1 }); };
        const ops = F.openings.filter(o => o.wall === Wd.id).map(o => ({ ...o, u0: Math.max(0, o.pos - o.w / 2), u1: Math.min(L, o.pos + o.w / 2), y0: o.sill || 0, y1: Math.min(h, (o.sill || 0) + o.h) })).sort((p, q) => p.u0 - q.u0);
        const piece = (u0, u1, y0, y1) => { if (u1 - u0 > .005 && y1 - y0 > .005) { boxIn(g, u0, y0, -t / 2, u1, y1, t / 2, mats); segCollider(u0, u1, y0, y1); } };
        let c = -e;
        for (const o of ops) {
          piece(c, o.u0, 0, h); piece(o.u0, o.u1, 0, o.y0); piece(o.u0, o.u1, o.y1, h); c = o.u1;
          buildOpening(g, o, t, E, toWorld, ang);
          if (o.type === 'janela') segCollider(o.u0, o.u1, o.y0, o.y1);
        }
        piece(c, L + e, 0, h);
      }
      // pilotis under the lowest raised floor
      if (fi === 0 && E > .3 && P.site?.pilotis !== false) {
        const seen = new Set();
        for (const Wd of F.walls) for (const q of [Wd.a, Wd.b]) {
          const k = q.map(v => v.toFixed(1)).join(','); if (seen.has(k)) continue; seen.add(k);
          if (!F.rooms.some(r => r.pts?.length > 2 && (pip(q[0] + .3, q[1] + .3, r.pts) || pip(q[0] - .3, q[1] - .3, r.pts) || pip(q[0] + .3, q[1] - .3, r.pts) || pip(q[0] - .3, q[1] + .3, r.pts)))) continue;
          boxIn(fg, q[0] - .12, 0, q[1] - .12, q[0] + .12, E - .2, q[1] + .12, M.dark);
          colliders.push({ x0: q[0], z0: q[1], x1: q[0], z1: q[1], r: .14, y0: 0, y1: E });
        }
      }
    });

    // roofs
    for (const R of P.roofs || []) {
      const ov = R.overhang || 0, x0 = R.x0 - ov, x1 = R.x1 + ov, z0 = R.z0 - ov, z1 = R.z1 + ov, th = R.thick || .25;
      grow(x0, z0); grow(x1, z1);
      const rm = surf(R.material || D.roofMaterial || 'laje_concreto');
      const sideMats = [M.dark, M.dark, rm, M.plaster, M.dark, M.dark];
      if (R.type === 'plana' || !R.type) { boxIn(groups.roof, x0, R.base, z0, x1, R.base + th, z1, sideMats); top = Math.max(top, R.base + th); continue; }
      const pitch = THREE.MathUtils.degToRad(Math.max(2, Math.min(60, R.pitch || 15)));
      const alongX = R.dir !== 'z', spanFull = alongX ? x1 - x0 : z1 - z0, depth = alongX ? z1 - z0 : x1 - x0;
      const panels = R.type === 'duas_aguas' ? [[0, spanFull / 2, 1], [spanFull / 2, spanFull, -1]] : [[0, spanFull, 1]];
      const rise = Math.tan(pitch) * (R.type === 'duas_aguas' ? spanFull / 2 : spanFull);
      top = Math.max(top, R.base + rise + th);
      for (const [s0, s1, dirS] of panels) {
        const span = s1 - s0, len = span / Math.cos(pitch);
        const pg = new THREE.Group(); groups.roof.add(pg);
        if (alongX) boxIn(pg, -len / 2, 0, -depth / 2, len / 2, th, depth / 2, sideMats);
        else boxIn(pg, -depth / 2, 0, -len / 2, depth / 2, th, len / 2, sideMats);
        // panel rises toward the ridge: dirS=1 rises with +s, -1 falls
        const sMid = s0 + span / 2, yMid = R.base + (dirS > 0 ? Math.tan(pitch) * (sMid - 0) : Math.tan(pitch) * (spanFull - sMid));
        if (alongX) { pg.position.set(x0 + sMid, yMid, (z0 + z1) / 2); pg.rotation.z = dirS * pitch; }
        else { pg.position.set((x0 + x1) / 2, yMid, z0 + sMid); pg.rotation.x = -dirS * pitch; }
      }
      // gable / side infill triangles between wall top and roof
      const gid = 'gable_' + (D.extMaterial || 'reboco_branco'), gm = matCache[gid] || (matCache[gid] = mat({ map: tex(D.extMaterial || 'reboco_branco'), roughness: .85, side: THREE.DoubleSide }));
      const tri = (pts3) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts3.flat(), 3)); g.computeVertexNormals(); g.setAttribute('uv', new THREE.Float32BufferAttribute(pts3.flatMap(p => [p[0] + p[2], p[1]]), 2)); const m = new THREE.Mesh(g, gm); m.castShadow = true; groups.roof.add(m); };
      const ix0 = R.x0, ix1 = R.x1, iz0 = R.z0, iz1 = R.z1, b = R.base;
      if (R.type === 'duas_aguas') {
        if (alongX) { const xm = (ix0 + ix1) / 2, r2 = Math.tan(pitch) * (xm - ix0); for (const z of [iz0, iz1]) tri([[ix0, b, z], [ix1, b, z], [xm, b + r2, z]]); }
        else { const zm = (iz0 + iz1) / 2, r2 = Math.tan(pitch) * (zm - iz0); for (const x of [ix0, ix1]) tri([[x, b, iz0], [x, b, iz1], [x, b + r2, zm]]); }
      } else {
        const r2 = Math.tan(pitch) * (alongX ? ix1 - ix0 : iz1 - iz0);
        if (alongX) for (const z of [iz0, iz1]) tri([[ix0, b, z], [ix1, b, z], [ix1, b + r2, z]]);
        else for (const x of [ix0, ix1]) tri([[x, b, iz0], [x, b, iz1], [x, b + r2, iz1]]);
      }
    }

    // stairs
    for (const S of P.stairs || []) {
      grow(S.x0, S.z0); grow(S.x1, S.z1);
      const rise = S.to - S.from, n = Math.max(2, Math.round(Math.abs(rise) / .18)), along = S.dir.includes('x'), sign = S.dir[0] === '+' ? 1 : -1;
      const len = along ? S.x1 - S.x0 : S.z1 - S.z0, tread = len / n;
      for (let k = 0; k < n; k++) {
        const hTop = S.from + rise * (k + 1) / (n + (S.to > S.from ? 0 : 0)), a0 = sign > 0 ? k * tread : len - (k + 1) * tread, a1 = a0 + tread;
        if (along) boxIn(groups.house, S.x0 + a0, S.from, S.z0, S.x0 + a1, hTop, S.z1, M.stairs);
        else boxIn(groups.house, S.x0, S.from, S.z0 + a0, S.x1, hTop, S.z0 + a1, M.stairs);
      }
      surfaces.push({ stair: S, n });
    }

    if (!isFinite(bx0)) { bx0 = 0; bz0 = 0; bx1 = 10; bz1 = 8; }
    bounds = { x0: bx0, z0: bz0, x1: bx1, z1: bz1, cx: (bx0 + bx1) / 2, cz: (bz0 + bz1) / 2, size: Math.max(bx1 - bx0, bz1 - bz0, 6), top };
    entry = findEntry();

    // site: ground, trees
    const gm = mat({ map: tex('grama'), roughness: 1 }, false);
    const gg = new THREE.PlaneGeometry(800, 800); gg.rotateX(-Math.PI / 2); const gp = gg.attributes.position, guv = gg.attributes.uv; for (let i = 0; i < gp.count; i++) guv.setXY(i, gp.getX(i), gp.getZ(i));
    const ground = new THREE.Mesh(gg, gm); ground.receiveShadow = true; groups.site.add(ground);
    if (P.site?.trees !== false) plantTrees();

    const s = bounds.size;
    sun.position.set(bounds.cx + s * 1.4, s * 2.4, bounds.cz + s * 1.8); sun.target.position.set(bounds.cx, 1, bounds.cz);
    Object.assign(sun.shadow.camera, { left: -s * 1.6, right: s * 1.6, top: s * 1.6, bottom: -s * 1.6, near: 1, far: s * 8 }); sun.shadow.camera.updateProjectionMatrix();
    applyToggles();
  }

  function buildOpening(g, o, t, E, toWorld, ang) {
    const f = .05, th = .07, z0 = -th / 2, z1 = th / 2, { u0, u1, y0, y1 } = o, w = u1 - u0;
    if (o.type === 'vao') return;
    // frame
    boxIn(g, u0, y1 - f, z0, u1, y1, z1, M.frame); boxIn(g, u0, y0, z0, u0 + f, y1, z1, M.frame); boxIn(g, u1 - f, y0, z0, u1, y1, z1, M.frame);
    if (o.type === 'janela') {
      boxIn(g, u0, y0, z0, u1, y0 + f, z1, M.frame);
      const leaves = Math.max(1, Math.round(w / .9));
      for (let i = 1; i < leaves; i++) { const u = u0 + w * i / leaves; boxIn(g, u - .022, y0, z0, u + .022, y1, z1, M.frame); }
      boxIn(g, u0 + f, y0 + f, -.006, u1 - f, y1 - f, .006, M.glass, { cast: false, receive: false });
      return;
    }
    const [cx, cz] = toWorld((u0 + u1) / 2, 0);
    if (o.type === 'porta_vidro') {
      const n = w > 1.6 ? 4 : 2, lw = (w - 2 * f) / n, parts = [];
      for (let i = 0; i < n; i++) {
        const leaf = new THREE.Group(); g.add(leaf);
        boxIn(leaf, 0, 0, -.02, lw + .02, y1 - y0 - f, .02, M.frame);
        const glass = boxIn(leaf, .04, .04, -.005, lw - .02, y1 - y0 - f - .04, .005, M.glass, { cast: false }); glass.renderOrder = 1;
        const moving = n === 2 ? i === 1 : (i === 1 || i === 2);
        const x = u0 + f + lw * i; leaf.position.set(x, y0, moving ? -.03 : .03);
        if (moving) parts.push({ obj: leaf, closed: x, open: x + (n === 2 ? -lw * .96 : (i === 1 ? -lw * .96 : lw * .96)) });
      }
      doors.push({ type: 'slide', parts, cx, cz, y: E, t: 0 });
      return;
    }
    // swing door, hinge at u0
    const pivot = new THREE.Group(); pivot.position.set(u0 + f, y0, 0); g.add(pivot);
    const lw = w - 2 * f; boxIn(pivot, 0, 0, -.02, lw, y1 - y0 - f, .02, M.door);
    const hd = new THREE.Mesh(new THREE.BoxGeometry(.12, .02, .1), M.frame); hd.position.set(lw - .1, 1.0, 0); pivot.add(hd);
    doors.push({ type: 'swing', pivot, cx, cz, y: E, t: 0 });
  }

  function plantTrees() {
    const R = rng(77), leaf = [0x4f7f36, 0x5f8f3c, 0x3f6b2e, 0x6f9a45].map(c => mat({ color: c, roughness: .95, flatShading: true }, false)), bark = mat({ color: 0x5a4636, roughness: 1 }, false);
    const n = 14, s = bounds.size;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + R() * .4, d = s * .9 + 5 + R() * s * .9;
      const x = bounds.cx + Math.cos(a) * d, z = bounds.cz + Math.sin(a) * d;
      if (z > bounds.cz + s * .35) continue; // keep the front (bottom of the plan) open for the camera
      if (entry && Math.hypot(x - entry.outside[0], z - entry.outside[1]) < 6) continue;
      const r = 2 + R() * 2, h = 2.2 + r * .9, gr = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(.12 + r * .03, .22 + r * .05, h, 8), bark); trunk.position.y = h / 2; trunk.castShadow = true; gr.add(trunk);
      for (let k = 0; k < 6; k++) { const sz = r * (.38 + R() * .3), aa = R() * 6.28, dd = R() * r * .55; const m = new THREE.Mesh(new THREE.IcosahedronGeometry(sz, 1), leaf[k % 4]); m.position.set(Math.cos(aa) * dd, h + r * .3 + R() * r * .5, Math.sin(aa) * dd); m.scale.y = .8; m.castShadow = true; gr.add(m); }
      gr.position.set(x, 0, z); groups.trees.add(gr);
    }
  }

  function findEntry() {
    // a door on an outer wall: step outside along its normal
    for (const [fi, F] of P.floors.entries()) {
      for (const o of F.openings) {
        if (!['porta', 'porta_vidro', 'vao'].includes(o.type)) continue;
        const Wd = F.walls.find(w => w.id === o.wall); if (!Wd) continue;
        const L = Math.hypot(Wd.b[0] - Wd.a[0], Wd.b[1] - Wd.a[1]), ux = (Wd.b[0] - Wd.a[0]) / L, uz = (Wd.b[1] - Wd.a[1]) / L;
        const px = Wd.a[0] + ux * o.pos, pz = Wd.a[1] + uz * o.pos, nx = -uz, nz = ux;
        for (const sgn of [1, -1]) {
          const ox = px + nx * sgn * 4, oz = pz + nz * sgn * 4;
          if (!F.rooms.some(r => r.pts?.length > 2 && pip(ox, oz, r.pts))) return { floor: fi, door: [px, pz], outside: [ox, oz], yaw: Math.atan2(-(px - ox), -(pz - oz)) };
        }
      }
    }
    return { floor: 0, door: [bounds?.cx || 0, bounds?.z1 || 0], outside: [bounds?.cx || 0, (bounds?.z1 || 0) + 6], yaw: 0 };
  }

  /* ---------- walk physics ---------- */
  const RAD = .22, EYE = 1.6;
  function surfaceHeights(x, z) {
    const hs = [0];
    for (const s of surfaces) {
      if (s.pts) { if (pip(x, z, s.pts)) hs.push(s.h); continue; }
      const S = s.stair; if (x < S.x0 || x > S.x1 || z < S.z0 || z > S.z1) continue;
      const along = S.dir.includes('x'), sign = S.dir[0] === '+' ? 1 : -1, len = along ? S.x1 - S.x0 : S.z1 - S.z0;
      let f = along ? (x - S.x0) / len : (z - S.z0) / len; if (sign < 0) f = 1 - f;
      const k = Math.min(s.n - 1, Math.floor(f * s.n)); hs.push(S.from + (S.to - S.from) * (k + 1) / s.n);
    }
    return hs;
  }
  function groundAt(x, z, feet) {
    let best = 0;
    for (const [dx, dz] of [[0, 0], [RAD, 0], [-RAD, 0], [0, RAD], [0, -RAD]]) for (const h of surfaceHeights(x + dx, z + dz)) if (h <= feet + .42 && h > best) best = h;
    return best;
  }
  function blocked(x, z, feet) {
    const b0 = feet + .3, b1 = feet + 1.75;
    for (const c of colliders) {
      if (c.y1 <= b0 || c.y0 >= b1) continue;
      const dx = c.x1 - c.x0, dz = c.z1 - c.z0, L2 = dx * dx + dz * dz;
      const t = L2 ? Math.max(0, Math.min(1, ((x - c.x0) * dx + (z - c.z0) * dz) / L2)) : 0;
      if (Math.hypot(x - (c.x0 + dx * t), z - (c.z0 + dz * t)) < c.r + RAD) return true;
    }
    return Math.abs(x - bounds.cx) > 120 || Math.abs(z - bounds.cz) > 120;
  }
  const player = { x: 0, z: 0, feet: 0, vy: 0, yaw: 0, pitch: -.05 };

  /* ---------- controls ---------- */
  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enableDamping = true; orbit.dampingFactor = .08; orbit.minDistance = 1.5; orbit.maxDistance = 200; orbit.maxPolarAngle = Math.PI * .495;
  let mode = 'orbit', show = { roof: true, labels: true, trees: true, night: false, cut: false }, anim = null;
  const keys = {};
  const onKey = (e, v) => { if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return; keys[e.code] = v; };
  const kd = e => onKey(e, true), ku = e => onKey(e, false);
  addEventListener('keydown', kd); addEventListener('keyup', ku);
  let look = null;
  renderer.domElement.addEventListener('pointerdown', e => { if (mode !== 'walk') return; look = { id: e.pointerId, x: e.clientX, y: e.clientY }; renderer.domElement.setPointerCapture(e.pointerId); });
  renderer.domElement.addEventListener('pointermove', e => { if (!look || e.pointerId !== look.id) return; const s = e.pointerType === 'touch' ? .006 : .0045; player.yaw -= (e.clientX - look.x) * s; player.pitch = Math.max(-1.35, Math.min(1.35, player.pitch - (e.clientY - look.y) * s)); look.x = e.clientX; look.y = e.clientY; });
  const endLook = e => { if (look && e.pointerId === look.id) look = null; };
  renderer.domElement.addEventListener('pointerup', endLook); renderer.domElement.addEventListener('pointercancel', endLook);
  const joy = { x: 0, y: 0, id: null }, knob = joyEl.firstChild;
  const moveJoy = e => { const r = joyEl.getBoundingClientRect(); let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2); const m = Math.hypot(dx, dy), max = r.width / 2 - 10; if (m > max) { dx *= max / m; dy *= max / m; } joy.x = dx / max; joy.y = dy / max; knob.style.transform = `translate(${dx}px,${dy}px)`; };
  joyEl.addEventListener('pointerdown', e => { joy.id = e.pointerId; joyEl.setPointerCapture(e.pointerId); moveJoy(e); });
  joyEl.addEventListener('pointermove', e => { if (e.pointerId === joy.id) moveJoy(e); });
  const endJoy = e => { if (e.pointerId !== joy.id) return; joy.id = null; joy.x = joy.y = 0; knob.style.transform = ''; };
  joyEl.addEventListener('pointerup', endJoy); joyEl.addEventListener('pointercancel', endJoy);
  const touch = matchMedia('(pointer: coarse)').matches;

  function setHint() {
    hintEl.textContent = mode === 'orbit'
      ? (touch ? '1 dedo gira · 2 dedos aproximam e movem' : 'Arraste para girar · roda do mouse aproxima · botão direito move')
      : (touch ? 'Joystick para andar · arraste a tela para olhar' : 'W A S D ou setas para andar · arraste para olhar · Shift corre');
  }
  function viewFor(name) {
    const b = bounds, d = b.size * 1.55 + 6, cy = Math.min(b.top * .5, 3), t = [b.cx, cy, b.cz];
    switch (name) {
      case 'oeste': return [[b.cx, cy + .6, b.z1 + d], t];       // front = +z (bottom of the plan)
      case 'leste': return [[b.cx, cy + .6, b.z0 - d], t];
      case 'sul': return [[b.x1 + d, cy + .6, b.cz], t];
      case 'norte': return [[b.x0 - d, cy + .6, b.cz], t];
      case 'planta': return [[b.cx, b.size * 1.9 + 6, b.cz + .05], [b.cx, 0, b.cz]];
      default: return [[b.cx - d * .42, b.top + d * .28, b.z1 + d * .55], [b.cx, cy, b.cz]];
    }
  }
  function flyTo(name, dur = .9) { const [p, t] = viewFor(name); anim = { p0: camera.position.clone(), t0: orbit.target.clone(), p1: new THREE.Vector3(...p), t1: new THREE.Vector3(...t), k: 0, dur }; }
  function setMode(m) {
    mode = m; orbit.enabled = m === 'orbit'; joyEl.hidden = m !== 'walk'; anim = null;
    if (m === 'orbit') { const [p, t] = viewFor('persp'); camera.position.set(...p); orbit.target.set(...t); }
    else walkTo(entry.outside[0], entry.outside[1], entry.yaw);
    applyToggles(); setHint(); opts.onChange?.(api);
  }
  function walkTo(x, z, yaw, feet) { player.x = x; player.z = z; player.feet = feet ?? groundAt(x, z, 99); player.vy = 0; player.yaw = yaw; player.pitch = -.08; }
  function roomViewpoint(r) {
    // stand near the room edge closest to its centroid-to-vertex diagonal, look across
    const far = r.pts.reduce((a, p) => (Math.hypot(p[0] - r.cx, p[1] - r.cz) > Math.hypot(a[0] - r.cx, a[1] - r.cz) ? p : a), r.pts[0]);
    let x = r.cx + (far[0] - r.cx) * .55, z = r.cz + (far[1] - r.cz) * .55;
    if (!pip(x, z, r.pts)) { x = r.cx; z = r.cz; }
    const yaw = Math.atan2(-(r.cx - x) * 2 - (r.cx - far[0]) * .3, -(r.cz - z) * 2 - (r.cz - far[1]) * .3);
    return { x, z, yaw: isFinite(yaw) ? yaw : 0, feet: r.elevation };
  }
  function enterRoom(i) {
    const r = roomsInfo[i]; if (!r) return;
    if (show.cut) setToggle('cut', false);
    if (mode !== 'walk') { mode = 'walk'; orbit.enabled = false; joyEl.hidden = false; setHint(); }
    const v = roomViewpoint(r); walkTo(v.x, v.z, v.yaw, v.feet); applyToggles(); opts.onChange?.(api);
  }

  const cutPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 3);
  function applyToggles() {
    const floors = P.floors.length, cf = cutFloor < 0 ? floors - 1 : cutFloor;
    cutPlane.constant = (P.floors[cf]?.elevation || 0) + 1.5;
    for (const m of houseMats) { m.clippingPlanes = show.cut ? [cutPlane] : null; m.needsUpdate = true; }
    groups.roof.visible = show.roof && !show.cut;
    groups.ceil.visible = show.roof && !show.cut;
    groups.house.children.forEach(g => { g.visible = !show.cut || (g.userData.floor ?? 0) <= cf; });
    groups.trees.visible = show.trees;
    const lv = show.labels && mode === 'orbit';
    labelObjs.forEach(o => { o.visible = lv && (!show.cut || o.userData.floor === cf || (!show.cut && true)); });
    groups.labels.visible = lv;
    hemi.intensity = show.night ? .08 : .7; sun.intensity = show.night ? .25 : 2.8; sun.color.set(show.night ? 0x9fb4ff : 0xfff1dc);
    skyMat.uniforms.top.value.set(show.night ? 0x070d1f : 0x6ea6d6); skyMat.uniforms.bottom.value.set(show.night ? 0x1d2840 : 0xe4edf0); scene.fog.color.set(show.night ? 0x1d2840 : 0xe4edf0);
    for (const m of allMats) m.envMapIntensity = show.night ? .06 : (m === M.glass ? 1.4 : .55);
    M.lamp.emissiveIntensity = show.night ? 3 : .4;
    interiorLights.forEach(L => (L.intensity = show.night ? 14 : 0));
  }
  function setToggle(k, v) { show[k] = v; applyToggles(); opts.onChange?.(api); }

  /* ---------- loop ---------- */
  const clock = new THREE.Clock(), fwd = new THREE.Vector3(), right = new THREE.Vector3();
  let director = null, running = true;
  function updateWalk(dt) {
    let mx = 0, mz = 0;
    if (keys.KeyW || keys.ArrowUp) mz += 1; if (keys.KeyS || keys.ArrowDown) mz -= 1; if (keys.KeyD) mx += 1; if (keys.KeyA) mx -= 1;
    if (keys.ArrowLeft) player.yaw += 1.8 * dt; if (keys.ArrowRight) player.yaw -= 1.8 * dt;
    mx += joy.x; mz -= joy.y; const len = Math.hypot(mx, mz); if (len > 1) { mx /= len; mz /= len; }
    const sp = (keys.ShiftLeft || keys.ShiftRight ? 3.4 : 1.7) * dt;
    fwd.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw)); right.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
    const dx = (fwd.x * mz + right.x * mx) * sp, dz = (fwd.z * mz + right.z * mx) * sp;
    if (dx && !blocked(player.x + dx, player.z, player.feet) && groundAt(player.x + dx, player.z, player.feet) - player.feet < .42) player.x += dx;
    if (dz && !blocked(player.x, player.z + dz, player.feet) && groundAt(player.x, player.z + dz, player.feet) - player.feet < .42) player.z += dz;
    const g = groundAt(player.x, player.z, player.feet);
    if (g > player.feet) { player.feet = Math.min(g, player.feet + dt * 2.4); player.vy = 0; }
    else { player.vy -= 9.8 * dt; player.feet = Math.max(g, player.feet + player.vy * dt); if (player.feet === g) player.vy = 0; }
    camera.position.set(player.x, player.feet + EYE, player.z); camera.rotation.set(player.pitch, player.yaw, 0);
  }
  function updateDoors(dt) {
    for (const d of doors) {
      const near = Math.hypot(camera.position.x - d.cx, camera.position.z - d.cz) < 1.9 && Math.abs(camera.position.y - d.y - 1.5) < 2;
      d.t += ((near || show.cut ? 1 : 0) - d.t) * Math.min(1, dt * 4);
      if (d.type === 'slide') d.parts.forEach(p => (p.obj.position.x = p.closed + (p.open - p.closed) * d.t));
      else d.pivot.rotation.y = d.t * Math.PI / 2 * .95;
    }
  }
  function frame() {
    if (!running) return;
    const raw = clock.getDelta(), dt = Math.min(.05, raw);
    if (director) director(raw);
    else if (mode === 'walk') updateWalk(dt);
    else {
      if (anim) { anim.k = Math.min(1, anim.k + Math.min(raw, .2) / anim.dur); const e = anim.k < .5 ? 2 * anim.k * anim.k : 1 - Math.pow(-2 * anim.k + 2, 2) / 2; camera.position.lerpVectors(anim.p0, anim.p1, e); orbit.target.lerpVectors(anim.t0, anim.t1, e); if (anim.k >= 1) anim = null; }
      orbit.update();
    }
    sky.position.copy(camera.position); updateDoors(dt);
    renderer.render(scene, camera); labelRenderer.render(scene, camera);
    if (recorder) recorder.capture();
    requestAnimationFrame(frame);
  }
  function resize() {
    if (recorder) return;
    const w = root.clientWidth || 300, h = root.clientHeight || 200;
    renderer.setSize(w, h); labelRenderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize); ro.observe(root);

  /* ---------- cinematic tour + recording ---------- */
  let recorder = null;
  function caption(eyebrow, title) {
    capEl.querySelector('small').textContent = eyebrow; capEl.querySelector('b').textContent = title; capEl.style.opacity = title ? 1 : 0;
  }
  function buildTour() {
    const b = bounds, d = b.size * 1.4 + 6, cy = Math.min(b.top * .45, 2.8), shots = [];
    const orbitShot = (dur, az0, az1, r0, r1, h0, h1, ty, cap, setup) => shots.push({ dur, cap, setup, cam: k => { const az = az0 + (az1 - az0) * k, r = r0 + (r1 - r0) * k, h = h0 + (h1 - h0) * k; return [[b.cx + r * Math.sin(az), h, b.cz + r * Math.cos(az)], [b.cx, ty, b.cz]]; } });
    const sm = k => k * k * (3 - 2 * k);
    orbitShot(7, -1.0, -.35, d * 1.5, d * 1.1, b.top + d * .5, b.top + d * .25, cy, ['', P.name], () => { show.roof = true; show.cut = false; show.trees = true; show.labels = false; show.night = false; });
    orbitShot(4.5, -.15, .2, d, d, cy + .6, cy + .6, cy, ['Vistas', 'Fachada Oeste'], () => { show.trees = false; });
    orbitShot(4.5, Math.PI / 2 - .2, Math.PI / 2 + .2, d, d, cy + .6, cy + .6, cy, ['Vistas', 'Fachada Sul']);
    orbitShot(4.5, Math.PI - .2, Math.PI + .2, d, d, cy + .6, cy + .6, cy, ['Vistas', 'Fachada Leste']);
    orbitShot(4.5, 1.5 * Math.PI - .2, 1.5 * Math.PI + .2, d, d, cy + .6, cy + .6, cy, ['Vistas', 'Fachada Norte']);
    orbitShot(6, -.6, .4, d * 1.05, .5, b.top + d * .3, b.size * 1.7 + 5, cy, ['Planta', 'Planta em corte'], () => { show.trees = true; show.cut = true; show.labels = true; });
    orbitShot(5, .4, 1.4, .5, d * .9, b.size * 1.7 + 5, b.top + d * .3, 1.2, ['Exibir', 'Telhado removido'], () => { show.cut = false; show.roof = false; });
    orbitShot(5, .3, -.2, d, d * .85, cy + 1.5, cy + .8, cy, ['Exibir', 'Noite'], () => { show.roof = true; show.labels = false; show.night = true; });
    // walk: from outside to each room
    const e = entry, rooms = roomsInfo.slice(0, 8);
    shots.push({ dur: 5, cap: ['Caminhar', 'Chegada'], setup: () => { show.night = false; }, walk: k => { const s = sm(k); const x = e.outside[0] + (e.door[0] - e.outside[0]) * s * .8, z = e.outside[1] + (e.door[1] - e.outside[1]) * s * .8; return { x, z, yaw: e.yaw, pitch: -.05 }; } });
    for (const r of rooms) {
      const v = roomViewpoint(r);
      shots.push({ dur: 3.8, cap: ['Ambientes', r.name], fadeIn: true, walk: k => ({ x: v.x, z: v.z, feet: r.elevation, yaw: v.yaw + (sm(k) - .5) * 1.1, pitch: -.06 }) });
    }
    orbitShot(7, .3, -.5, d * .9, d * 1.8, cy + .5, b.top + d * .6, cy, ['', P.name], () => { show.trees = true; show.roof = true; show.cut = false; }, true);
    shots[shots.length - 1].fadeIn = true; shots[shots.length - 1].end = true;
    return shots;
  }
  function playTour({ onProgress, onDone } = {}) {
    const shots = buildTour(), total = shots.reduce((s, x) => s + x.dur, 0); let i = -1, t = 0, elapsed = 0;
    const saved = { ...show }, savedMode = mode;
    orbit.enabled = false; joyEl.hidden = true; hintEl.hidden = true;
    const start = idx => {
      i = idx; t = 0; const s = shots[i];
      s.setup?.(); mode = s.walk ? 'walk' : 'orbit'; applyToggles(); caption(...(s.cap || ['', '']));
      if (s.fadeIn) { fadeEl.style.transition = 'none'; fadeEl.style.opacity = 1; requestAnimationFrame(() => { fadeEl.style.transition = 'opacity .5s'; fadeEl.style.opacity = 0; }); }
    };
    start(0);
    director = raw => {
      const s = shots[i]; t += Math.min(raw, .1); elapsed += Math.min(raw, .1);
      const k = Math.min(1, t / s.dur);
      if (s.walk) { const w = s.walk(k); const feet = w.feet ?? groundAt(w.x, w.z, 99); camera.position.set(w.x, feet + EYE, w.z); camera.rotation.set(w.pitch, w.yaw, 0); }
      else { const [p, tg] = s.cam(k * k * (3 - 2 * k) * .35 + k * .65); camera.position.set(...p); camera.lookAt(...tg); }
      if (s.end && k > .75) fadeEl.style.opacity = (k - .75) * 4;
      onProgress?.(elapsed / total);
      if (k >= 1) {
        if (i + 1 < shots.length) start(i + 1);
        else { director = null; Object.assign(show, saved); fadeEl.style.opacity = 0; caption('', ''); hintEl.hidden = opts.hint === false; mode = savedMode; setMode(savedMode); onDone?.(); }
      }
    };
    return total;
  }
  function stopTour() { if (director) { director = null; fadeEl.style.opacity = 0; caption('', ''); hintEl.hidden = opts.hint === false; setMode('orbit'); } }

  async function recordVideo({ width = 1280, height = 720, fps = 30, onProgress } = {}) {
    // composite WebGL canvas + captions into a 2D canvas, record it
    const comp = document.createElement('canvas'); comp.width = width; comp.height = height; const cx = comp.getContext('2d');
    const prev = { w: root.clientWidth, h: root.clientHeight };
    renderer.setPixelRatio(1); renderer.setSize(width, height, false); camera.aspect = width / height; camera.updateProjectionMatrix();
    const types = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
    const mimeType = types.find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
    if (!mimeType) throw new Error('Este navegador não grava vídeo. Use o Chrome ou o Edge no computador.');
    const stream = comp.captureStream(fps), rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 10_000_000 }), chunks = [];
    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    const done = new Promise(res => (rec.onstop = res));
    recorder = {
      capture() {
        cx.drawImage(renderer.domElement, 0, 0, width, height);
        const capOp = parseFloat(getComputedStyle(capEl).opacity) || 0, title = capEl.querySelector('b').textContent, eb = capEl.querySelector('small').textContent;
        if (capOp > .02 && title) {
          cx.save(); cx.globalAlpha = capOp; cx.font = `600 ${Math.round(height * .036)}px Spectral, Georgia, serif`; const tw = cx.measureText(title).width;
          const bw = Math.max(tw, 200) + 56, bh = height * .115, bx = (width - bw) / 2, by = height - bh - height * .05;
          cx.fillStyle = 'rgba(250,248,238,.94)'; cx.beginPath(); cx.roundRect(bx, by, bw, bh, 14); cx.fill();
          cx.textAlign = 'center'; cx.fillStyle = '#6b7b2c'; cx.font = `600 ${Math.round(height * .016)}px Inter, sans-serif`; if (eb) cx.fillText(eb.toUpperCase().split('').join(' '), width / 2, by + bh * .36);
          cx.fillStyle = '#2f3a14'; cx.font = `600 ${Math.round(height * .036)}px Spectral, Georgia, serif`; cx.fillText(title, width / 2, by + bh * (eb ? .78 : .62)); cx.restore();
        }
        const fo = parseFloat(getComputedStyle(fadeEl).opacity) || 0; if (fo > .01) { cx.fillStyle = `rgba(11,13,8,${fo})`; cx.fillRect(0, 0, width, height); }
      },
    };
    rec.start(500);
    await new Promise(res => playTour({ onProgress, onDone: res }));
    rec.stop(); await done; recorder = null;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); resize();
    return new Blob(chunks, { type: mimeType.split(';')[0] });
  }

  /* ---------- public API ---------- */
  const api = {
    get mode() { return mode; }, get toggles() { return { ...show }; }, get rooms() { return roomsInfo.map(r => ({ name: r.name, area: r.area, floor: r.floor })); },
    get floors() { return P.floors.map(f => f.name); }, get cutFloor() { return cutFloor; },
    setMode, setToggle, flyTo, enterRoom, playTour, stopTour, recordVideo,
    setCutFloor(i) { cutFloor = i; applyToggles(); },
    update(project) { build(project); },
    screenshot() { renderer.render(scene, camera); return renderer.domElement.toDataURL('image/jpeg', .85); },
    dispose() { running = false; ro.disconnect(); removeEventListener('keydown', kd); removeEventListener('keyup', ku); orbit.dispose(); renderer.dispose(); root.remove(); },
  };
  build(project);
  resize(); setMode('orbit'); setHint(); frame();
  return api;
}

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

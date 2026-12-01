// Project data model. Units are metres. Plan coordinates: x to the right, z downward
// (same as on paper). Y is up in 3D. One project = one folder in storage.

export const uid = (p = 'id') => `${p}_${Math.random().toString(36).slice(2, 9)}`;

export const MATERIALS = {
  // walls
  reboco_branco: { label: 'Reboco branco', use: ['parede'] },
  reboco_claro: { label: 'Reboco cinza claro', use: ['parede'] },
  madeira_ripada: { label: 'Madeira ripada', use: ['parede'] },
  madeira_clara: { label: 'Madeira clara', use: ['parede', 'piso'] },
  pedra_filete: { label: 'Pedra filete', use: ['parede'] },
  tijolo: { label: 'Tijolo aparente', use: ['parede'] },
  concreto: { label: 'Concreto aparente', use: ['parede', 'piso'] },
  granito_preto: { label: 'Granito preto', use: ['parede'] },
  ceramica_branca: { label: 'Cerâmica branca', use: ['parede', 'piso'] },
  // floors
  piso_madeira: { label: 'Piso de madeira', use: ['piso'] },
  porcelanato: { label: 'Porcelanato claro', use: ['piso'] },
  deck_madeira: { label: 'Deck de madeira', use: ['piso'] },
  // roofs
  telha_ceramica: { label: 'Telha cerâmica', use: ['cobertura'] },
  cobertura_madeira: { label: 'Cobertura em madeira', use: ['cobertura'] },
  laje_concreto: { label: 'Laje de concreto', use: ['cobertura'] },
  metal_escuro: { label: 'Telha metálica escura', use: ['cobertura'] },
};
export const materialsFor = use => Object.entries(MATERIALS).filter(([, m]) => m.use.includes(use)).map(([id, m]) => ({ id, label: m.label }));

export const OPENING_TYPES = {
  porta: { label: 'Porta', w: 0.8, h: 2.1, sill: 0 },
  porta_vidro: { label: 'Porta de vidro', w: 2.0, h: 2.3, sill: 0 },
  janela: { label: 'Janela', w: 1.5, h: 1.2, sill: 1.0 },
  vao: { label: 'Vão livre', w: 1.2, h: 2.4, sill: 0 },
};

export function newFloor(name = 'Térreo', elevation = 0, height = 2.8) {
  return { id: uid('pav'), name, elevation, height, walls: [], openings: [], rooms: [] };
}

export function newProject(name = 'Novo projeto') {
  const now = new Date().toISOString();
  return {
    version: 1,
    id: uid('proj'),
    name,
    client: '',
    notes: '',
    createdAt: now,
    updatedAt: now,
    scale: '1/50',
    defaults: { wallThickness: 0.15, extMaterial: 'reboco_branco', intMaterial: 'reboco_claro', floorMaterial: 'porcelanato', roofMaterial: 'laje_concreto' },
    site: { trees: true, pilotis: true },
    files: [],      // {id, name, mime, size, kind}
    underlays: {},  // floorId -> {fileId, name, x, z, mpp (metres per pixel), opacity}
    floors: [newFloor()],
    roofs: [],      // {id,x0,z0,x1,z1,base,thick,overhang,type,pitch,dir,material}
    stairs: [],     // {id,x0,z0,x1,z1,from,to,dir}
    outputs: {},    // {modelFileId, videoFileId}
  };
}

/* ---------- geometry ---------- */
export function polygonArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const [x1, z1] = pts[i], [x2, z2] = pts[(i + 1) % pts.length]; a += x1 * z2 - x2 * z1; }
  return Math.abs(a) / 2;
}
export function polygonCentroid(pts) {
  let x = 0, z = 0, a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, z1] = pts[i], [x2, z2] = pts[(i + 1) % pts.length], f = x1 * z2 - x2 * z1;
    a += f; x += (x1 + x2) * f; z += (z1 + z2) * f;
  }
  if (Math.abs(a) < 1e-9) { const n = pts.length || 1; return [pts.reduce((s, p) => s + p[0], 0) / n, pts.reduce((s, p) => s + p[1], 0) / n]; }
  return [x / (3 * a), z / (3 * a)];
}
export function pointInPolygon(x, z, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
export const wallLength = w => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
export function projectOnWall(w, x, z) {
  const dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1], L2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - w.a[0]) * dx + (z - w.a[1]) * dz) / L2));
  const px = w.a[0] + dx * t, pz = w.a[1] + dz * t;
  return { t, along: t * Math.sqrt(L2), dist: Math.hypot(x - px, z - pz), x: px, z: pz };
}
export function projectBounds(p) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  const add = (x, z) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); };
  for (const f of p.floors) { for (const w of f.walls) { add(...w.a); add(...w.b); } for (const r of f.rooms) r.pts.forEach(q => add(...q)); }
  for (const r of p.roofs) { add(r.x0, r.z0); add(r.x1, r.z1); }
  for (const s of p.stairs) { add(s.x0, s.z0); add(s.x1, s.z1); }
  if (!isFinite(x0)) return { x0: 0, z0: 0, x1: 10, z1: 8 };
  return { x0, z0, x1, z1 };
}
export function topOfProject(p) {
  let top = 3;
  for (const f of p.floors) { top = Math.max(top, f.elevation + f.height); for (const w of f.walls) top = Math.max(top, f.elevation + (w.h || f.height)); }
  for (const r of p.roofs) top = Math.max(top, r.base + (r.thick || .2));
  return top;
}

/* ---------- AI draft -> project ---------- */
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : (typeof v === 'string' && isFinite(parseFloat(v.replace(',', '.'))) ? parseFloat(v.replace(',', '.')) : d));
const pt = (v, d = [0, 0]) => (Array.isArray(v) && v.length >= 2 ? [num(v[0], d[0]), num(v[1], d[1])] : d);
const mat = (id, use, d) => (MATERIALS[id] && MATERIALS[id].use.includes(use) ? id : d);

export function draftToProject(draft, base) {
  const p = structuredClone(base);
  const m = draft.materiais || {};
  p.defaults.extMaterial = mat(m.paredeExterna, 'parede', p.defaults.extMaterial);
  p.defaults.intMaterial = mat(m.paredeInterna, 'parede', p.defaults.intMaterial);
  p.defaults.floorMaterial = mat(m.piso, 'piso', p.defaults.floorMaterial);
  p.defaults.roofMaterial = mat(m.cobertura, 'cobertura', p.defaults.roofMaterial);
  if (draft.nome && (!p.name || p.name === 'Novo projeto')) p.name = String(draft.nome).slice(0, 120);
  if (draft.escalaDetectada) p.scale = String(draft.escalaDetectada).slice(0, 20);

  const floors = (draft.pavimentos || []).map((f, i) => {
    const floor = newFloor(f.nome || (i === 0 ? 'Térreo' : `Pavimento ${i + 1}`), num(f.nivel, i * 3), num(f.peDireito, 2.8));
    floor.walls = (f.paredes || []).map(w => ({
      id: uid('par'), a: pt(w.a), b: pt(w.b), t: Math.max(.05, num(w.espessura, p.defaults.wallThickness)),
      h: w.altura != null ? num(w.altura, null) : null,
      ext: mat(w.externa, 'parede', null), int: mat(w.interna, 'parede', null),
    })).filter(w => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) > .05);
    floor.openings = (f.aberturas || []).map(o => {
      const wall = floor.walls[num(o.parede, -1)];
      if (!wall) return null;
      const type = OPENING_TYPES[o.tipo] ? o.tipo : 'janela', d = OPENING_TYPES[type];
      return { id: uid('abe'), wall: wall.id, type, pos: num(o.centro, wallLength(wall) / 2), w: num(o.largura, d.w), h: num(o.altura, d.h), sill: num(o.peitoril, d.sill) };
    }).filter(Boolean);
    floor.rooms = (f.ambientes || []).map(r => ({
      id: uid('amb'), name: String(r.nome || 'Ambiente').slice(0, 60), pts: (r.pontos || []).map(q => pt(q)), floor: mat(r.piso, 'piso', null), ceiling: null,
    })).filter(r => r.pts.length >= 3);
    return floor;
  });
  if (floors.length) p.floors = floors;
  p.roofs = (draft.coberturas || []).map(r => ({
    id: uid('cob'), x0: Math.min(num(r.x0, 0), num(r.x1, 1)), z0: Math.min(num(r.z0, 0), num(r.z1, 1)), x1: Math.max(num(r.x0, 0), num(r.x1, 1)), z1: Math.max(num(r.z0, 0), num(r.z1, 1)),
    base: num(r.nivel, 3), thick: num(r.espessura, .25), overhang: 0, type: ['plana', 'uma_agua', 'duas_aguas'].includes(r.tipo) ? r.tipo : 'plana',
    pitch: num(r.inclinacao, r.tipo === 'plana' ? 1 : 15), dir: r.sentido === 'z' ? 'z' : 'x', material: mat(r.material, 'cobertura', null),
  }));
  p.stairs = (draft.escadas || []).map(s => ({
    id: uid('esc'), x0: Math.min(num(s.x0, 0), num(s.x1, 1)), z0: Math.min(num(s.z0, 0), num(s.z1, 1)), x1: Math.max(num(s.x0, 0), num(s.x1, 1)), z1: Math.max(num(s.z0, 0), num(s.z1, 1)),
    from: num(s.de, 0), to: num(s.ate, 1), dir: ['+x', '-x', '+z', '-z'].includes(s.sentido) ? s.sentido : '-z',
  }));
  return p;
}

/* Sample project: Residencial Âmago (simplified from the drawings). */
export function sampleAmago() {
  const p = newProject('Residencial Âmago (exemplo)');
  p.client = 'Helena Carvalho e Maria Eduarda Rodrigues';
  p.defaults = { wallThickness: .2, extMaterial: 'madeira_ripada', intMaterial: 'reboco_claro', floorMaterial: 'piso_madeira', roofMaterial: 'cobertura_madeira' };
  const f = p.floors[0]; f.elevation = 1.0; f.height = 4.2; f.name = 'Térreo';
  const W = (a, b, extra = {}) => { const w = { id: uid('par'), a, b, t: .2, h: null, ext: null, int: null, ...extra }; f.walls.push(w); return w; };
  const n = W([0.1, 0.1], [6.3, 0.1]);                 // leste alto
  const n2 = W([6.3, 0.1], [9.15, 0.1], { h: 2.7 });    // leste baixo
  const s = W([9.15, 0.1], [9.15, 6.3], { h: 2.7 });    // sul
  const o2 = W([9.15, 6.3], [6.3, 6.3], { h: 2.7 });    // oeste baixo
  const o1 = W([6.3, 6.3], [3.27, 6.3]);                // oeste banho
  const w1 = W([0.1, 6.3], [0.1, 0.1]);                 // norte
  const div = W([6.39, 0.1], [6.39, 6.3], { h: 2.7 });  // divisa volume baixo
  const eq = W([6.39, 3.22], [9.15, 3.22], { h: 2.7, t: .15 });
  const sv = W([0.1, 5.02], [3.27, 5.02], { int: null, ext: 'pedra_filete' }); // sala | varanda
  const cb = W([3.27, 5.02], [6.3, 5.02], { h: 2.7, t: .15 });
  const bv = W([3.27, 5.02], [3.27, 6.3], { h: 2.7, ext: 'pedra_filete' });
  const O = (wall, type, pos, w, h, sill) => f.openings.push({ id: uid('abe'), wall: wall.id, type, pos, w, h, sill });
  O(n, 'janela', 1.6, 2.6, 1.14, 1.06);
  O(s, 'janela', 4.6, 2.4, 1.1, 1.0);
  O(o1, 'janela', 1.15, 2.33, 2.3, .1);
  O(o2, 'janela', .9, 2.17, 2.3, .1);
  O(sv, 'porta_vidro', 1.57, 2.45, 2.3, 0);
  O(cb, 'porta', 2.25, .76, 2.1, 0);
  O(div, 'porta', 2.45, .7, 2.1, 0);
  O(div, 'porta', 3.75, .8, 2.1, 0);
  const R = (name, pts, floor = null, ceiling = null) => f.rooms.push({ id: uid('amb'), name, pts, floor, ceiling });
  R('Cozinha', [[.2, .2], [4.3, .2], [4.3, 2.7], [.2, 2.7]]);
  R('Sala de Estar', [[.2, 2.7], [3.5, 2.7], [3.5, 4.92], [.2, 4.92]]);
  R('Lavanderia', [[4.3, .2], [6.29, .2], [6.29, 2.5], [4.3, 2.5]]);
  R('Área de Circulação', [[3.5, 2.5], [6.29, 2.5], [6.29, 4.92], [3.5, 4.92]]);
  R('Banheiro', [[3.37, 5.1], [6.29, 5.1], [6.29, 6.2], [3.37, 6.2]], 'ceramica_branca', 2.7);
  R('Escritório', [[6.48, .2], [9.05, .2], [9.05, 3.14], [6.48, 3.14]], null, 2.7);
  R('Quarto', [[6.48, 3.3], [9.05, 3.3], [9.05, 6.2], [6.48, 6.2]], null, 2.7);
  R('Varanda', [[.2, 5.12], [3.17, 5.12], [3.17, 6.4], [.2, 6.4]], 'deck_madeira', 2.7);
  p.roofs = [
    { id: uid('cob'), x0: 0, z0: 0, x1: 6.48, z1: 6.4, base: 5.2, thick: .3, overhang: .35, type: 'plana', pitch: 1, dir: 'x', material: null },
    { id: uid('cob'), x0: 6.48, z0: 0, x1: 9.25, z1: 6.4, base: 3.7, thick: .3, overhang: .35, type: 'plana', pitch: 1, dir: 'x', material: null },
  ];
  p.stairs = [{ id: uid('esc'), x0: .2, z0: 6.4, x1: 3.0, z1: 7.76, from: 0, to: 1.0, dir: '-z' }];
  // The front wall over the porch is open below 3.7 m: model it as a tall opening.
  const porch = W([0.1, 6.3], [3.27, 6.3]);
  O(porch, 'vao', 1.58, 3.0, 2.7, 0);
  return p;
}

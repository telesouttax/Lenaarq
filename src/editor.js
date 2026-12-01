// 2D plan editor (SVG). Draws walls, openings, rooms, roofs and stairs over a
// calibrated drawing (underlay). Coordinates are metres; x right, z down.
import { uid, MATERIALS, materialsFor, OPENING_TYPES, polygonArea, polygonCentroid, projectOnWall, wallLength, newFloor, projectBounds } from './model.js';

const TOOLS = [
  ['select', 'Selecionar', 'V'], ['wall', 'Parede', 'P'], ['porta', 'Porta', 'O'], ['janela', 'Janela', 'J'], ['porta_vidro', 'Porta de vidro', 'G'], ['vao', 'Vão', ''],
  ['room', 'Cômodo', 'C'], ['roof', 'Cobertura', 'T'], ['stairs', 'Escada', 'E'], ['measure', 'Medir', 'M'], ['calibrate', 'Calibrar escala', ''], ['underlay', 'Mover planta', ''],
];
const HELP = {
  select: 'Clique para selecionar. Arraste as bolinhas para ajustar. Delete apaga. Arraste o fundo para mover a vista.',
  wall: 'Clique ponto a ponto para desenhar paredes. Enter ou duplo clique termina. Segure Alt para desenhar fora do esquadro.',
  porta: 'Clique sobre uma parede para colocar a porta.', janela: 'Clique sobre uma parede para colocar a janela.',
  porta_vidro: 'Clique sobre uma parede para colocar a porta de vidro.', vao: 'Clique sobre uma parede para abrir um vão livre.',
  room: 'Clique nos cantos internos do cômodo. Clique no primeiro ponto ou Enter para fechar.',
  roof: 'Arraste um retângulo para criar a cobertura daquele volume.', stairs: 'Arraste um retângulo para a escada. Depois ajuste níveis e sentido.',
  measure: 'Clique em dois pontos para medir.', calibrate: 'Clique nas duas pontas de uma cota conhecida da planta de fundo e digite a medida real.',
  underlay: 'Arraste para alinhar a planta de fundo com o desenho.',
};
const fmt = (v, d = 2) => (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ',');
const parse = v => parseFloat(String(v).replace(',', '.'));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function createEditor(host, { getProject, commit, resolveFile, onPickUnderlay }) {
  host.innerHTML = `
  <div class="ed">
    <div class="ed-tools" role="toolbar" aria-label="Ferramentas">${TOOLS.map(([id, label, key]) => `<button data-tool="${id}" title="${label}${key ? ' (' + key + ')' : ''}">${label}</button>`).join('')}
      <span class="ed-sp"></span><button data-act="undo" title="Desfazer (Ctrl+Z)">Desfazer</button><button data-act="redo" title="Refazer (Ctrl+Y)">Refazer</button><button data-act="fit" title="Enquadrar">Enquadrar</button>
      <label class="ed-snap"><input type="checkbox" id="edSnap" checked> Ímã</label></div>
    <div class="ed-floors"></div>
    <div class="ed-main"><div class="ed-canvas"><svg></svg><div class="ed-help"></div><div class="ed-coord"></div></div><aside class="ed-panel"></aside></div>
  </div>`;
  const svg = host.querySelector('svg'), canvas = host.querySelector('.ed-canvas'), panel = host.querySelector('.ed-panel'), floorsEl = host.querySelector('.ed-floors');
  const helpEl = host.querySelector('.ed-help'), coordEl = host.querySelector('.ed-coord');
  let fi = 0, tool = 'select', sel = null, view = { s: 40, ox: 60, oy: 60 }, draft = null, drag = null, hover = null, underlayUrl = {}, measure = null, calib = null;
  const P = () => getProject(), F = () => P().floors[Math.min(fi, P().floors.length - 1)];
  const toScreen = (x, z) => [x * view.s + view.ox, z * view.s + view.oy];
  const toWorld = (sx, sy) => [(sx - view.ox) / view.s, (sy - view.oy) / view.s];
  const snapOn = () => host.querySelector('#edSnap').checked;

  /* history */
  const undo = [], redo = [];
  function change(fn, keepRedo = false) {
    const p = structuredClone(P()); undo.push(JSON.stringify(P())); if (undo.length > 80) undo.shift(); if (!keepRedo) redo.length = 0;
    fn(p); p.updatedAt = new Date().toISOString(); commit(p); render();
  }
  function doUndo() { if (!undo.length) return; redo.push(JSON.stringify(P())); commit(JSON.parse(undo.pop())); sel = null; render(); }
  function doRedo() { if (!redo.length) return; undo.push(JSON.stringify(P())); commit(JSON.parse(redo.pop())); sel = null; render(); }

  /* snapping */
  function snapPoint(x, z, from, free) {
    const tol = 10 / view.s;
    if (snapOn()) {
      let best = null, bd = tol;
      for (const w of F().walls) for (const q of [w.a, w.b]) { const d = Math.hypot(q[0] - x, q[1] - z); if (d < bd) { bd = d; best = q; } }
      for (const r of F().rooms) for (const q of r.pts) { const d = Math.hypot(q[0] - x, q[1] - z); if (d < bd) { bd = d; best = q; } }
      if (best) return [...best];
    }
    if (from && !free) { if (Math.abs(x - from[0]) > Math.abs(z - from[1])) z = from[1]; else x = from[0]; }
    if (snapOn()) { const st = view.s > 60 ? .05 : .1; x = Math.round(x / st) * st; z = Math.round(z / st) * st; if (from && !free) { if (z !== from[1] && Math.abs(z - from[1]) < st) z = from[1]; } }
    return [+x.toFixed(3), +z.toFixed(3)];
  }

  /* hit testing */
  function hit(x, z) {
    const tol = 8 / view.s, f = F();
    if (sel) for (const h of handles()) if (Math.hypot(h.x - x, h.z - z) < tol * 1.3) return { kind: 'handle', h };
    for (const o of f.openings) { const w = f.walls.find(w => w.id === o.wall); if (!w) continue; const pr = projectOnWall(w, x, z); if (pr.dist < Math.max(tol, w.t / 2 + tol * .3) && Math.abs(pr.along - o.pos) < o.w / 2) return { kind: 'opening', id: o.id }; }
    for (const w of f.walls) { const pr = projectOnWall(w, x, z); if (pr.dist < Math.max(tol, w.t / 2)) return { kind: 'wall', id: w.id }; }
    for (const s of P().stairs) if (x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1) return { kind: 'stairs', id: s.id };
    for (const r of P().roofs) { const e = tol; if (x > r.x0 - e && x < r.x1 + e && z > r.z0 - e && z < r.z1 + e && (Math.abs(x - r.x0) < e || Math.abs(x - r.x1) < e || Math.abs(z - r.z0) < e || Math.abs(z - r.z1) < e)) return { kind: 'roof', id: r.id }; }
    for (const r of f.rooms) if (inPoly(x, z, r.pts)) return { kind: 'room', id: r.id };
    return null;
  }
  const inPoly = (x, z, pts) => { let ins = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, zi] = pts[i], [xj, zj] = pts[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins; } return ins; };
  function selected() {
    if (!sel) return null; const p = P(), f = F();
    const list = { wall: f.walls, opening: f.openings, room: f.rooms, roof: p.roofs, stairs: p.stairs }[sel.kind];
    return list?.find(o => o.id === sel.id) || null;
  }
  function handles() {
    const o = selected(); if (!o) return [];
    if (sel.kind === 'wall') return [{ x: o.a[0], z: o.a[1], k: 'a' }, { x: o.b[0], z: o.b[1], k: 'b' }];
    if (sel.kind === 'room') return o.pts.map((q, i) => ({ x: q[0], z: q[1], k: i }));
    if (sel.kind === 'roof' || sel.kind === 'stairs') return [{ x: o.x0, z: o.z0, k: '00' }, { x: o.x1, z: o.z0, k: '10' }, { x: o.x1, z: o.z1, k: '11' }, { x: o.x0, z: o.z1, k: '01' }];
    return [];
  }

  /* rendering */
  async function ensureUnderlay() {
    const u = P().underlays?.[F().id]; if (!u?.fileId || underlayUrl[u.fileId]) return;
    underlayUrl[u.fileId] = 'loading';
    try { underlayUrl[u.fileId] = await resolveFile(u.fileId); render(); } catch { underlayUrl[u.fileId] = null; }
  }
  function render() {
    const p = P(), f = F(), W = canvas.clientWidth, H = canvas.clientHeight, s = view.s;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('width', W); svg.setAttribute('height', H);
    let out = '';
    // underlay
    const u = p.underlays?.[f.id];
    if (u?.fileId) {
      ensureUnderlay(); const url = underlayUrl[u.fileId];
      if (url && url !== 'loading') { const [sx, sy] = toScreen(u.x, u.z); out += `<image href="${url}" x="${sx}" y="${sy}" width="${u.w * u.mpp * s}" height="${u.h * u.mpp * s}" opacity="${u.opacity ?? .55}" preserveAspectRatio="none"/>`; }
    }
    // grid
    const [wx0, wz0] = toWorld(0, 0), [wx1, wz1] = toWorld(W, H), step = s < 15 ? 5 : 1;
    for (let x = Math.floor(wx0 / step) * step; x <= wx1; x += step) { const [sx] = toScreen(x, 0); out += `<line class="g${x % 5 === 0 ? ' gm' : ''}" x1="${sx}" y1="0" x2="${sx}" y2="${H}"/>`; }
    for (let z = Math.floor(wz0 / step) * step; z <= wz1; z += step) { const [, sy] = toScreen(0, z); out += `<line class="g${z % 5 === 0 ? ' gm' : ''}" x1="0" y1="${sy}" x2="${W}" y2="${sy}"/>`; }
    // other floors faint
    p.floors.forEach((o, i) => { if (i !== fi) for (const w of o.walls) { const [a1, a2] = toScreen(...w.a), [b1, b2] = toScreen(...w.b); out += `<line class="ghost" x1="${a1}" y1="${a2}" x2="${b1}" y2="${b2}" stroke-width="${Math.max(1, w.t * s)}"/>`; } });
    // rooms
    for (const r of f.rooms) {
      const pts = r.pts.map(q => toScreen(...q).join(',')).join(' '), [cx, cz] = polygonCentroid(r.pts), [sx, sy] = toScreen(cx, cz), on = sel?.id === r.id;
      out += `<polygon class="room${on ? ' on' : ''}" points="${pts}"/><text class="rl" x="${sx}" y="${sy}">${esc(r.name)}</text><text class="ra" x="${sx}" y="${sy + 14}">${fmt(polygonArea(r.pts))} m²</text>`;
    }
    // roofs + stairs
    for (const r of p.roofs) { const [x0, y0] = toScreen(r.x0, r.z0), [x1, y1] = toScreen(r.x1, r.z1); out += `<rect class="roof${sel?.id === r.id ? ' on' : ''}" x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}"/><text class="tl" x="${x0 + 4}" y="${y0 + 13}">Cobertura +${fmt(r.base)}</text>`; }
    for (const st of p.stairs) {
      const [x0, y0] = toScreen(st.x0, st.z0), [x1, y1] = toScreen(st.x1, st.z1), along = st.dir.includes('x'), n = Math.max(2, Math.round(Math.abs(st.to - st.from) / .18));
      out += `<rect class="stair${sel?.id === st.id ? ' on' : ''}" x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}"/>`;
      for (let k = 1; k < n; k++) { if (along) { const xx = x0 + (x1 - x0) * k / n; out += `<line class="sl" x1="${xx}" y1="${y0}" x2="${xx}" y2="${y1}"/>`; } else { const yy = y0 + (y1 - y0) * k / n; out += `<line class="sl" x1="${x0}" y1="${yy}" x2="${x1}" y2="${yy}"/>`; } }
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, ar = { '+x': [-1, 0], '-x': [1, 0], '+z': [0, -1], '-z': [0, 1] }[st.dir] || [0, 1], L = Math.min(Math.abs(x1 - x0), Math.abs(y1 - y0)) * .35;
      out += `<line class="sa" x1="${cx + ar[0] * L}" y1="${cy + ar[1] * L}" x2="${cx - ar[0] * L}" y2="${cy - ar[1] * L}" marker-end="url(#arr)"/>`;
    }
    // walls
    for (const w of f.walls) {
      const [a1, a2] = toScreen(...w.a), [b1, b2] = toScreen(...w.b);
      out += `<line class="wall${sel?.id === w.id ? ' on' : ''}${hover?.id === w.id ? ' hv' : ''}" x1="${a1}" y1="${a2}" x2="${b1}" y2="${b2}" stroke-width="${Math.max(2, w.t * s)}"/>`;
    }
    // openings
    for (const o of f.openings) {
      const w = f.walls.find(w => w.id === o.wall); if (!w) continue;
      const L = wallLength(w), ux = (w.b[0] - w.a[0]) / L, uz = (w.b[1] - w.a[1]) / L;
      const p0 = [w.a[0] + ux * (o.pos - o.w / 2), w.a[1] + uz * (o.pos - o.w / 2)], p1 = [w.a[0] + ux * (o.pos + o.w / 2), w.a[1] + uz * (o.pos + o.w / 2)];
      const [x0, y0] = toScreen(...p0), [x1, y1] = toScreen(...p1), on = sel?.id === o.id;
      out += `<line class="op-gap" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke-width="${Math.max(2, w.t * s) + 1}"/>`;
      if (o.type === 'porta') { const nx = -uz, nz = ux, r = o.w * s, [ex, ey] = toScreen(p0[0] + nx * o.w, p0[1] + nz * o.w); out += `<line class="op${on ? ' on' : ''}" x1="${x0}" y1="${y0}" x2="${ex}" y2="${ey}"/><path class="op-arc" d="M${ex},${ey} A${r},${r} 0 0 1 ${x1},${y1}"/>`; }
      else out += `<line class="op ${o.type}${on ? ' on' : ''}" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}"/>`;
    }
    // drafts
    if (draft?.pts?.length) {
      const pts = [...draft.pts, draft.cursor].filter(Boolean).map(q => toScreen(...q).join(',')).join(' ');
      out += draft.kind === 'room' ? `<polygon class="draft-room" points="${pts}"/>` : `<polyline class="draft" points="${pts}"/>`;
      if (draft.cursor && draft.pts.length) { const last = draft.pts[draft.pts.length - 1], L = Math.hypot(draft.cursor[0] - last[0], draft.cursor[1] - last[1]), [sx, sy] = toScreen(...draft.cursor); out += `<text class="dim" x="${sx + 10}" y="${sy - 8}">${fmt(L)} m</text>`; }
    }
    if (draft?.rect) { const [x0, y0] = toScreen(Math.min(draft.rect[0], draft.rect[2]), Math.min(draft.rect[1], draft.rect[3])), [x1, y1] = toScreen(Math.max(draft.rect[0], draft.rect[2]), Math.max(draft.rect[1], draft.rect[3])); out += `<rect class="draft-rect" x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}"/><text class="dim" x="${x1 + 6}" y="${y1}">${fmt(Math.abs(draft.rect[2] - draft.rect[0]))} × ${fmt(Math.abs(draft.rect[3] - draft.rect[1]))} m</text>`; }
    for (const m of [measure, calib]) if (m?.a) { const [x0, y0] = toScreen(...m.a), [x1, y1] = toScreen(...(m.b || m.cursor || m.a)); out += `<line class="meas" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}"/><circle class="mp" cx="${x0}" cy="${y0}" r="4"/><circle class="mp" cx="${x1}" cy="${y1}" r="4"/>`; if (m === measure) out += `<text class="dim" x="${(x0 + x1) / 2 + 8}" y="${(y0 + y1) / 2 - 8}">${fmt(Math.hypot(...[0, 1].map(i => (m.b || m.cursor || m.a)[i] - m.a[i])))} m</text>`; }
    for (const h of handles()) { const [sx, sy] = toScreen(h.x, h.z); out += `<circle class="hd" cx="${sx}" cy="${sy}" r="6"/>`; }
    svg.innerHTML = `<defs><marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" class="am"/></marker></defs>` + out;
    renderFloors(); renderPanel();
  }

  /* floors bar */
  function renderFloors() {
    const p = P();
    floorsEl.innerHTML = p.floors.map((f, i) => `<button data-floor="${i}" class="${i === fi ? 'on' : ''}">${esc(f.name)} <small>+${fmt(f.elevation)}</small></button>`).join('') + `<button data-act="addFloor">+ Pavimento</button>`;
  }

  /* properties panel */
  const sel3 = (name, use, val, allowEmpty = true) => `<select name="${name}">${allowEmpty ? `<option value="">(padrão do projeto)</option>` : ''}${materialsFor(use).map(m => `<option value="${m.id}" ${m.id === val ? 'selected' : ''}>${m.label}</option>`).join('')}</select>`;
  const field = (label, html) => `<label class="pf"><span>${label}</span>${html}</label>`;
  const numIn = (name, v, extra = '') => `<input name="${name}" inputmode="decimal" value="${v == null ? '' : fmt(v, 3)}" ${extra}>`;
  function renderPanel() {
    if (document.activeElement && panel.contains(document.activeElement)) return; // do not wipe a field being typed
    const o = selected(), p = P(), f = F();
    let h = '';
    if (calib?.b) {
      h = `<h3>Calibrar escala</h3><p class="note">Qual é a medida real entre os dois pontos?</p>${field('Medida real (m)', '<input name="calibLen" inputmode="decimal" autofocus>')}<div class="pr"><button data-act="applyCalib" class="primary">Aplicar escala</button><button data-act="cancelCalib">Cancelar</button></div>`;
    } else if (!o) {
      const u = p.underlays?.[f.id];
      h = `<h3>Pavimento</h3>${field('Nome', `<input name="fName" value="${esc(f.name)}">`)}${field('Nível do piso (m)', numIn('fElev', f.elevation))}${field('Pé-direito (m)', numIn('fHeight', f.height))}
        ${p.floors.length > 1 ? '<button data-act="delFloor" class="danger">Apagar pavimento</button>' : ''}
        <h3>Planta de fundo</h3>${u?.fileId ? `<p class="note">${esc(u.name || 'imagem')} · ${fmt(1 / u.mpp, 1)} px/m</p>${field('Transparência', `<input type="range" name="uOpacity" min="0.1" max="1" step="0.05" value="${u.opacity ?? .55}">`)}<div class="pr"><button data-tool="calibrate">Calibrar</button><button data-tool="underlay">Mover</button><button data-act="delUnderlay">Remover</button></div>` : '<p class="note">Use uma planta enviada como fundo para desenhar por cima.</p>'}
        <button data-act="pickUnderlay">${u?.fileId ? 'Trocar planta de fundo' : 'Escolher planta de fundo'}</button>
        <h3>Padrões do projeto</h3>${field('Espessura das paredes (m)', numIn('dT', p.defaults.wallThickness))}${field('Parede externa', sel3('dExt', 'parede', p.defaults.extMaterial, false))}${field('Parede interna', sel3('dInt', 'parede', p.defaults.intMaterial, false))}${field('Piso', sel3('dFloor', 'piso', p.defaults.floorMaterial, false))}${field('Cobertura', sel3('dRoof', 'cobertura', p.defaults.roofMaterial, false))}
        <label class="pf chk"><input type="checkbox" name="sPil" ${p.site.pilotis !== false ? 'checked' : ''}> Pilotis quando o piso é elevado</label>
        <label class="pf chk"><input type="checkbox" name="sTrees" ${p.site.trees !== false ? 'checked' : ''}> Árvores no terreno</label>`;
    } else if (sel.kind === 'wall') {
      h = `<h3>Parede</h3>${field('Comprimento (m)', numIn('wLen', wallLength(o)))}${field('Espessura (m)', numIn('wT', o.t))}${field('Altura (m) — vazio = pé-direito', numIn('wH', o.h))}${field('Material externo', sel3('wExt', 'parede', o.ext))}${field('Material interno', sel3('wInt', 'parede', o.int))}<p class="note">O lado externo é detectado sozinho pelos cômodos desenhados.</p><button data-act="del" class="danger">Apagar parede</button>`;
    } else if (sel.kind === 'opening') {
      h = `<h3>${OPENING_TYPES[o.type]?.label || 'Abertura'}</h3>${field('Tipo', `<select name="oType">${Object.entries(OPENING_TYPES).map(([k, v]) => `<option value="${k}" ${k === o.type ? 'selected' : ''}>${v.label}</option>`).join('')}</select>`)}${field('Largura (m)', numIn('oW', o.w))}${field('Altura (m)', numIn('oH', o.h))}${field('Peitoril (m)', numIn('oS', o.sill))}${field('Distância do início da parede até o centro (m)', numIn('oPos', o.pos))}<button data-act="del" class="danger">Apagar abertura</button>`;
    } else if (sel.kind === 'room') {
      h = `<h3>Cômodo</h3>${field('Nome', `<input name="rName" value="${esc(o.name)}">`)}<p class="note">Área: ${fmt(polygonArea(o.pts))} m²</p>${field('Piso', sel3('rFloor', 'piso', o.floor))}${field('Forro (altura em m) — vazio = sem forro', numIn('rCeil', o.ceiling))}<button data-act="del" class="danger">Apagar cômodo</button>`;
    } else if (sel.kind === 'roof') {
      h = `<h3>Cobertura</h3>${field('Tipo', `<select name="cType">${[['plana', 'Laje / plana'], ['uma_agua', 'Uma água'], ['duas_aguas', 'Duas águas']].map(([k, l]) => `<option value="${k}" ${k === o.type ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Nível da base (m)', numIn('cBase', o.base))}${field('Espessura (m)', numIn('cTh', o.thick))}${field('Beiral (m)', numIn('cOv', o.overhang))}${o.type !== 'plana' ? field('Inclinação (graus)', numIn('cPitch', o.pitch)) + field('Caimento ao longo de', `<select name="cDir"><option value="x" ${o.dir === 'x' ? 'selected' : ''}>Largura (x)</option><option value="z" ${o.dir === 'z' ? 'selected' : ''}>Profundidade (z)</option></select>`) : ''}${field('Material', sel3('cMat', 'cobertura', o.material))}<button data-act="del" class="danger">Apagar cobertura</button>`;
    } else if (sel.kind === 'stairs') {
      h = `<h3>Escada</h3>${field('Nível de saída (m)', numIn('eFrom', o.from))}${field('Nível de chegada (m)', numIn('eTo', o.to))}${field('Sobe em direção a', `<select name="eDir">${[['-z', 'cima da planta'], ['+z', 'baixo da planta'], ['+x', 'direita'], ['-x', 'esquerda']].map(([k, l]) => `<option value="${k}" ${k === o.dir ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}<p class="note">${Math.max(2, Math.round(Math.abs(o.to - o.from) / .18))} degraus</p><button data-act="del" class="danger">Apagar escada</button>`;
    }
    panel.innerHTML = h;
  }
  panel.addEventListener('change', e => onField(e.target));
  panel.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.name === 'calibLen') { e.preventDefault(); applyCalib(); } });
  function onField(el) {
    const n = el.name, v = el.type === 'checkbox' ? el.checked : el.value, num = parse(v);
    const blurAndRender = () => { el.blur(); render(); };
    change(p => {
      const f = p.floors[fi], find = (list, id) => list.find(x => x.id === id);
      const o = sel && { wall: f.walls, opening: f.openings, room: f.rooms, roof: p.roofs, stairs: p.stairs }[sel.kind] && find({ wall: f.walls, opening: f.openings, room: f.rooms, roof: p.roofs, stairs: p.stairs }[sel.kind], sel.id);
      const setNum = (obj, k, allowNull = false) => { if (v === '' && allowNull) obj[k] = null; else if (isFinite(num)) obj[k] = num; };
      switch (n) {
        case 'fName': f.name = v || f.name; break; case 'fElev': setNum(f, 'elevation'); break; case 'fHeight': setNum(f, 'height'); break;
        case 'uOpacity': p.underlays[f.id].opacity = num; break;
        case 'dT': setNum(p.defaults, 'wallThickness'); break; case 'dExt': p.defaults.extMaterial = v; break; case 'dInt': p.defaults.intMaterial = v; break; case 'dFloor': p.defaults.floorMaterial = v; break; case 'dRoof': p.defaults.roofMaterial = v; break;
        case 'sPil': p.site.pilotis = v; break; case 'sTrees': p.site.trees = v; break;
        case 'wLen': if (isFinite(num) && num > .05) { const L = wallLength(o); o.b = [o.a[0] + (o.b[0] - o.a[0]) / L * num, o.a[1] + (o.b[1] - o.a[1]) / L * num].map(x => +x.toFixed(3)); } break;
        case 'wT': setNum(o, 't'); break; case 'wH': setNum(o, 'h', true); break; case 'wExt': o.ext = v || null; break; case 'wInt': o.int = v || null; break;
        case 'oType': o.type = v; break; case 'oW': setNum(o, 'w'); break; case 'oH': setNum(o, 'h'); break; case 'oS': setNum(o, 'sill'); break; case 'oPos': setNum(o, 'pos'); break;
        case 'rName': o.name = v || o.name; break; case 'rFloor': o.floor = v || null; break; case 'rCeil': setNum(o, 'ceiling', true); break;
        case 'cType': o.type = v; if (v !== 'plana' && (!o.pitch || o.pitch < 3)) o.pitch = 20; break; case 'cBase': setNum(o, 'base'); break; case 'cTh': setNum(o, 'thick'); break; case 'cOv': setNum(o, 'overhang'); break; case 'cPitch': setNum(o, 'pitch'); break; case 'cDir': o.dir = v; break; case 'cMat': o.material = v || null; break;
        case 'eFrom': setNum(o, 'from'); break; case 'eTo': setNum(o, 'to'); break; case 'eDir': o.dir = v; break;
      }
    });
    blurAndRender();
  }
  function applyCalib() {
    const len = parse(panel.querySelector('[name=calibLen]')?.value);
    if (!(len > 0) || !calib?.b) return;
    const d = Math.hypot(calib.b[0] - calib.a[0], calib.b[1] - calib.a[1]); if (d < 1e-6) return;
    change(p => { const u = p.underlays[p.floors[fi].id], k = len / d; u.x = calib.a[0] - (calib.a[0] - u.x) * k; u.z = calib.a[1] - (calib.a[1] - u.z) * k; u.mpp *= k; });
    calib = null; setTool('select');
  }

  host.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.tool) return setTool(b.dataset.tool);
    if (b.dataset.floor) { fi = +b.dataset.floor; sel = null; return render(); }
    const a = b.dataset.act;
    if (a === 'undo') doUndo(); else if (a === 'redo') doRedo(); else if (a === 'fit') fit();
    else if (a === 'addFloor') { const p = P(), last = p.floors[p.floors.length - 1]; change(q => q.floors.push(newFloor(`Pavimento ${q.floors.length + 1}`, +(last.elevation + last.height + .3).toFixed(2), 2.8))); fi = P().floors.length - 1; render(); }
    else if (a === 'delFloor') { change(q => { q.floors.splice(fi, 1); }); fi = 0; render(); }
    else if (a === 'del') deleteSel();
    else if (a === 'pickUnderlay') onPickUnderlay?.(F().id);
    else if (a === 'delUnderlay') change(q => { delete q.underlays[q.floors[fi].id]; });
    else if (a === 'applyCalib') applyCalib();
    else if (a === 'cancelCalib') { calib = null; render(); }
  });
  function deleteSel() {
    if (!sel) return; const s = sel; sel = null;
    change(p => {
      const f = p.floors[fi];
      if (s.kind === 'wall') { f.walls = f.walls.filter(w => w.id !== s.id); f.openings = f.openings.filter(o => o.wall !== s.id); }
      if (s.kind === 'opening') f.openings = f.openings.filter(o => o.id !== s.id);
      if (s.kind === 'room') f.rooms = f.rooms.filter(o => o.id !== s.id);
      if (s.kind === 'roof') p.roofs = p.roofs.filter(o => o.id !== s.id);
      if (s.kind === 'stairs') p.stairs = p.stairs.filter(o => o.id !== s.id);
    });
  }
  function setTool(t) {
    tool = t; draft = null; measure = null; if (t !== 'calibrate') calib = null;
    if (t === 'calibrate' || t === 'underlay') { if (!P().underlays?.[F().id]) { tool = 'select'; onPickUnderlay?.(F().id); } }
    host.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === tool));
    helpEl.textContent = HELP[tool] || ''; canvas.dataset.tool = tool; render();
  }
  function fit() {
    const p = P(), b = projectBounds(p), u = p.underlays?.[F().id];
    let x0 = b.x0, z0 = b.z0, x1 = b.x1, z1 = b.z1;
    if (u?.fileId && !F().walls.length) { x0 = u.x; z0 = u.z; x1 = u.x + u.w * u.mpp; z1 = u.z + u.h * u.mpp; }
    const W = canvas.clientWidth, H = canvas.clientHeight, s = Math.min((W - 80) / Math.max(1, x1 - x0), (H - 80) / Math.max(1, z1 - z0));
    view.s = Math.max(5, Math.min(300, s)); view.ox = (W - (x1 - x0) * view.s) / 2 - x0 * view.s; view.oy = (H - (z1 - z0) * view.s) / 2 - z0 * view.s; render();
  }

  /* pointer handling */
  const pointers = new Map(); let pinch = null, lastClick = 0;
  const local = e => { const r = svg.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  svg.addEventListener('pointerdown', e => {
    svg.setPointerCapture(e.pointerId); pointers.set(e.pointerId, local(e));
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), s: view.s, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], ox: view.ox, oy: view.oy }; drag = null; return; }
    const [sx, sy] = local(e), [x, z] = toWorld(sx, sy);
    if (e.button === 1 || e.button === 2) { drag = { pan: true, sx, sy, ox: view.ox, oy: view.oy }; return; }
    const now = performance.now(), dbl = now - lastClick < 300; lastClick = now;
    if (tool === 'select') {
      const h = hit(x, z);
      if (h?.kind === 'handle') { drag = { handle: h.h, before: JSON.stringify(P()) }; return; }
      if (h) {
        sel = { kind: h.kind, id: h.id };
        if (h.kind === 'opening') drag = { moveOpening: h.id, before: JSON.stringify(P()) };
        else if (h.kind === 'roof' || h.kind === 'stairs') drag = { moveRect: h.id, kind: h.kind, start: [x, z], before: JSON.stringify(P()) };
        render(); return;
      }
      sel = null; drag = { pan: true, sx, sy, ox: view.ox, oy: view.oy }; render(); return;
    }
    if (tool === 'wall' || tool === 'room') {
      const from = draft?.pts?.[draft.pts.length - 1], q = snapPoint(x, z, tool === 'wall' ? from : null, e.altKey || tool === 'room');
      if (!draft) { draft = { kind: tool, pts: [q], cursor: q }; return render(); }
      const first = draft.pts[0];
      if (dbl || (draft.pts.length > 2 && Math.hypot(q[0] - first[0], q[1] - first[1]) < 8 / view.s)) { if (!dbl) draft.pts.push(first); finishDraft(); return; }
      if (Math.hypot(q[0] - from[0], q[1] - from[1]) > .01) draft.pts.push(q);
      return render();
    }
    if (['porta', 'janela', 'porta_vidro', 'vao'].includes(tool)) {
      const f = F(); let best = null, bd = .5;
      for (const w of f.walls) { const pr = projectOnWall(w, x, z); if (pr.dist < bd) { bd = pr.dist; best = { w, pr }; } }
      if (!best) return;
      const d = OPENING_TYPES[tool], L = wallLength(best.w), wd = Math.min(d.w, L - .1), pos = Math.max(wd / 2, Math.min(L - wd / 2, snapOn() ? Math.round(best.pr.along / .05) * .05 : best.pr.along));
      const id = uid('abe'); change(p => p.floors[fi].openings.push({ id, wall: best.w.id, type: tool, pos: +pos.toFixed(3), w: wd, h: d.h, sill: d.sill }));
      sel = { kind: 'opening', id }; return render();
    }
    if (tool === 'roof' || tool === 'stairs') { const q = snapPoint(x, z, null, true); draft = { rect: [q[0], q[1], q[0], q[1]] }; return; }
    if (tool === 'measure') { const q = snapPoint(x, z, null, true); if (!measure || measure.b) measure = { a: q }; else measure.b = q; return render(); }
    if (tool === 'calibrate') { const q = [x, z]; if (!calib || calib.b) calib = { a: q }; else { calib.b = q; render(); setTimeout(() => panel.querySelector('[name=calibLen]')?.focus(), 30); } return render(); }
    if (tool === 'underlay') { const u = P().underlays?.[F().id]; if (u) drag = { underlay: true, start: [x, z], ux: u.x, uz: u.z, before: JSON.stringify(P()) }; }
  });
  svg.addEventListener('pointermove', e => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, local(e));
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), s = Math.max(5, Math.min(400, pinch.s * d / pinch.d));
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], wx = (pinch.mid[0] - pinch.ox) / pinch.s, wz = (pinch.mid[1] - pinch.oy) / pinch.s;
      view.s = s; view.ox = mid[0] - wx * s; view.oy = mid[1] - wz * s; return render();
    }
    const [sx, sy] = local(e), [x, z] = toWorld(sx, sy);
    coordEl.textContent = `x ${fmt(x)} · z ${fmt(z)} m`;
    if (drag?.pan) { view.ox = drag.ox + sx - drag.sx; view.oy = drag.oy + sy - drag.sy; return render(); }
    if (drag?.handle) {
      const q = snapPoint(x, z, null, true), h = drag.handle, p = P(), f = p.floors[fi], o = selected();
      if (sel.kind === 'wall') { const old = [...o[h.k]]; for (const w of f.walls) for (const k of ['a', 'b']) if (Math.hypot(w[k][0] - old[0], w[k][1] - old[1]) < 1e-6) w[k] = [...q]; }
      else if (sel.kind === 'room') o.pts[h.k] = q;
      else { if (h.k[0] === '0') o.x0 = q[0]; else o.x1 = q[0]; if (h.k[1] === '0') o.z0 = q[1]; else o.z1 = q[1]; if (o.x0 > o.x1) [o.x0, o.x1] = [o.x1, o.x0]; if (o.z0 > o.z1) [o.z0, o.z1] = [o.z1, o.z0]; }
      h.x = q[0]; h.z = q[1]; commit(p); return render();
    }
    if (drag?.moveOpening) { const p = P(), f = p.floors[fi], o = f.openings.find(o => o.id === drag.moveOpening), w = f.walls.find(w => w.id === o.wall); if (w) { const L = wallLength(w), pr = projectOnWall(w, x, z); o.pos = +Math.max(o.w / 2, Math.min(L - o.w / 2, snapOn() ? Math.round(pr.along / .05) * .05 : pr.along)).toFixed(3); commit(p); render(); } return; }
    if (drag?.moveRect) { const p = P(), o = (drag.kind === 'roof' ? p.roofs : p.stairs).find(o => o.id === drag.moveRect), st = snapOn() ? .05 : .001; const dx = Math.round((x - drag.start[0]) / st) * st, dz = Math.round((z - drag.start[1]) / st) * st; if (dx || dz) { o.x0 += dx; o.x1 += dx; o.z0 += dz; o.z1 += dz; drag.start = [drag.start[0] + dx, drag.start[1] + dz]; commit(p); render(); } return; }
    if (drag?.underlay) { const p = P(), u = p.underlays[F().id]; u.x = drag.ux + x - drag.start[0]; u.z = drag.uz + z - drag.start[1]; drag.start = [x, z]; drag.ux = u.x; drag.uz = u.z; commit(p); return render(); }
    if (draft?.rect) { const q = snapPoint(x, z, null, true); draft.rect[2] = q[0]; draft.rect[3] = q[1]; return render(); }
    if (draft?.pts) { const from = draft.pts[draft.pts.length - 1]; draft.cursor = snapPoint(x, z, draft.kind === 'wall' ? from : null, e.altKey || draft.kind === 'room'); return render(); }
    if (measure?.a && !measure.b) { measure.cursor = snapPoint(x, z, null, true); return render(); }
    if (calib?.a && !calib.b) { calib.cursor = [x, z]; return render(); }
    if (tool === 'select' || ['porta', 'janela', 'porta_vidro', 'vao'].includes(tool)) { const h = hit(x, z); const nh = h?.kind === 'wall' ? h : null; if (nh?.id !== hover?.id) { hover = nh; render(); } }
  });
  const endPointer = e => {
    pointers.delete(e.pointerId); if (pointers.size < 2) pinch = null;
    if (drag?.before && drag.before !== JSON.stringify(P())) { undo.push(drag.before); redo.length = 0; const p = P(); p.updatedAt = new Date().toISOString(); commit(p); }
    drag = null;
    if (draft?.rect) {
      const [a, b, c, d] = draft.rect, x0 = Math.min(a, c), x1 = Math.max(a, c), z0 = Math.min(b, d), z1 = Math.max(b, d); draft = null;
      if (x1 - x0 > .3 && z1 - z0 > .3) {
        const id = uid(tool === 'roof' ? 'cob' : 'esc'), f = F();
        if (tool === 'roof') change(p => p.roofs.push({ id, x0, z0, x1, z1, base: +(f.elevation + f.height).toFixed(2), thick: .25, overhang: .3, type: 'plana', pitch: 1, dir: 'x', material: null }));
        else change(p => p.stairs.push({ id, x0, z0, x1, z1, from: 0, to: f.elevation || 1, dir: (z1 - z0) >= (x1 - x0) ? '-z' : '+x' }));
        sel = { kind: tool === 'roof' ? 'roof' : 'stairs', id }; setTool('select');
      } else render();
    }
  };
  svg.addEventListener('pointerup', endPointer); svg.addEventListener('pointercancel', endPointer);
  svg.addEventListener('contextmenu', e => e.preventDefault());
  svg.addEventListener('wheel', e => {
    e.preventDefault(); const [sx, sy] = local(e), [x, z] = toWorld(sx, sy), k = Math.exp(-e.deltaY * .0015);
    view.s = Math.max(5, Math.min(400, view.s * k)); view.ox = sx - x * view.s; view.oy = sy - z * view.s; render();
  }, { passive: false });

  function finishDraft() {
    const d = draft; draft = null; if (!d) return render();
    if (d.kind === 'wall' && d.pts.length >= 2) {
      const t = P().defaults.wallThickness || .15;
      change(p => { for (let i = 0; i < d.pts.length - 1; i++) if (Math.hypot(d.pts[i + 1][0] - d.pts[i][0], d.pts[i + 1][1] - d.pts[i][1]) > .02) p.floors[fi].walls.push({ id: uid('par'), a: d.pts[i], b: d.pts[i + 1], t, h: null, ext: null, int: null }); });
    } else if (d.kind === 'room' && d.pts.length >= 3) {
      const pts = d.pts[d.pts.length - 1] === d.pts[0] ? d.pts.slice(0, -1) : d.pts, id = uid('amb');
      change(p => p.floors[fi].rooms.push({ id, name: `Ambiente ${p.floors[fi].rooms.length + 1}`, pts, floor: null, ceiling: null }));
      sel = { kind: 'room', id }; setTool('select'); setTimeout(() => { const i = panel.querySelector('[name=rName]'); i?.focus(); i?.select(); }, 30);
    }
    render();
  }

  const onKeyDown = e => {
    if (!host.isConnected) return;
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); doRedo(); return; }
    if (e.key === 'Escape') { if (draft?.pts?.length > 1 && draft.kind === 'wall') finishDraft(); else { draft = null; calib = null; measure = null; sel = null; render(); } return; }
    if (e.key === 'Enter' && draft) { finishDraft(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); deleteSel(); return; }
    const t = TOOLS.find(t => t[2].toLowerCase() === k); if (t && !e.ctrlKey && !e.metaKey) setTool(t[0]);
  };
  addEventListener('keydown', onKeyDown);
  const ro = new ResizeObserver(() => render()); ro.observe(canvas);

  setTool('select'); setTimeout(fit, 30);
  return {
    render, fit, setTool,
    get floorIndex() { return fi; },
    refresh() { underlayUrl = {}; render(); },
    dispose() { removeEventListener('keydown', onKeyDown); ro.disconnect(); },
  };
}

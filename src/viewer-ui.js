// Control panel for the 3D viewer. Used inside the app and in exported HTML files.
export function mountControls(host, api, { extra = '' } = {}) {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  host.innerHTML = `
  <div class="vc">
    <div class="vc-seg" role="group" aria-label="Modo"><button data-mode="orbit">Órbita</button><button data-mode="walk">Caminhar</button></div>
    <section><h4>Vistas</h4><div class="vc-grid">
      <button data-view="persp">Perspectiva</button><button data-view="planta">Planta (topo)</button>
      <button data-view="oeste">Frente (baixo da planta)</button><button data-view="leste">Fundos (cima da planta)</button>
      <button data-view="sul">Lado direito</button><button data-view="norte">Lado esquerdo</button></div></section>
    <section><h4>Entrar nos ambientes</h4><div class="vc-rooms"></div></section>
    <section><h4>Exibir</h4><div class="vc-tog">
      <label><input type="checkbox" data-t="roof"> Telhado</label><label><input type="checkbox" data-t="cut"> Corte</label>
      <label><input type="checkbox" data-t="labels"> Nomes</label><label><input type="checkbox" data-t="trees"> Árvores</label>
      <label><input type="checkbox" data-t="night"> Noite</label></div>
      <div class="vc-floor"></div></section>
    <section><h4>Apresentação</h4><div class="vc-grid"><button data-act="tour">Passeio automático</button>${extra}</div></section>
  </div>`;
  const sync = () => {
    host.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === api.mode));
    const t = api.toggles; host.querySelectorAll('[data-t]').forEach(i => (i.checked = !!t[i.dataset.t]));
    const fl = host.querySelector('.vc-floor');
    fl.innerHTML = api.floors.length > 1 && t.cut ? `<label>Pavimento do corte <select>${api.floors.map((f, i) => `<option value="${i}" ${(api.cutFloor < 0 ? api.floors.length - 1 : api.cutFloor) === i ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select></label>` : '';
  };
  host.querySelector('.vc-rooms').innerHTML = api.rooms.map((r, i) => `<button data-room="${i}"><span>${esc(r.name)}</span><small>${r.area.toFixed(2).replace('.', ',')} m²</small></button>`).join('') || '<p>Nenhum cômodo desenhado.</p>';
  host.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.mode) api.setMode(b.dataset.mode);
    if (b.dataset.view) { if (api.mode !== 'orbit') api.setMode('orbit'); if (b.dataset.view === 'planta') api.setToggle('cut', true); api.flyTo(b.dataset.view); }
    if (b.dataset.room) api.enterRoom(+b.dataset.room);
    if (b.dataset.act === 'tour') api.playTour();
    sync();
  });
  host.addEventListener('change', e => {
    if (e.target.dataset.t) api.setToggle(e.target.dataset.t, e.target.checked);
    if (e.target.tagName === 'SELECT') api.setCutFloor(+e.target.value);
    sync();
  });
  sync();
  return { sync };
}

export const CONTROLS_CSS = `
.vc{display:flex;flex-direction:column;gap:14px;font:13px/1.4 Inter,system-ui,sans-serif;color:var(--ink,#2f3a14)}
.vc h4{margin:0 0 6px;font:600 11px/1 Inter,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--accent,#6b7b2c)}
.vc button{font:inherit;cursor:pointer;border:1px solid var(--line,rgba(70,80,30,.2));background:var(--chip,#ecead9);color:inherit;border-radius:8px;padding:7px 9px;text-align:left}
.vc button:hover{border-color:var(--accent,#6b7b2c)}
.vc-seg{display:flex;gap:4px;padding:4px;border-radius:10px;background:var(--chip,#ecead9)}
.vc-seg button{flex:1;text-align:center;border:0;background:transparent}.vc-seg button.on{background:var(--accent,#6b7b2c);color:var(--accent-fg,#fbfaf3)}
.vc-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.vc-rooms{display:flex;flex-direction:column;gap:5px;max-height:240px;overflow:auto}.vc-rooms button{display:flex;justify-content:space-between;gap:8px}.vc-rooms small{opacity:.7;font-variant-numeric:tabular-nums}
.vc-tog{display:flex;flex-wrap:wrap;gap:6px}.vc-tog label{display:flex;align-items:center;gap:6px;background:var(--chip,#ecead9);border:1px solid var(--line,rgba(70,80,30,.2));border-radius:999px;padding:5px 10px;cursor:pointer}
.vc-floor label{display:flex;flex-direction:column;gap:4px;margin-top:8px}.vc-floor select{font:inherit;padding:6px;border-radius:8px}`;

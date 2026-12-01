import { newProject, sampleAmago, draftToProject, polygonArea } from './model.js';
import { localBackend, driveBackend } from './storage.js';
import { createEditor } from './editor.js';
import { createViewer } from './viewer.js';
import { mountControls, CONTROLS_CSS } from './viewer-ui.js';
import { fileKind, pagesOf, pageCanvas, aiImages, canvasToBlob } from './files.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const KINDS = { planta: 'Planta baixa', corte: 'Corte', fachada: 'Fachada', cobertura: 'Planta de cobertura', implantacao: 'Implantação', foto: 'Foto / maquete', video: 'Vídeo', referencia: 'Referência', outro: 'Outro' };
const mb = n => (n / 1048576).toFixed(n > 1e7 ? 0 : 1).replace('.', ',') + ' MB';
const style = document.createElement('style'); style.textContent = CONTROLS_CSS; document.head.appendChild(style);

const state = { cfg: null, store: localBackend, project: null, pid: null, tab: 'arquivos', saveTimer: null, saving: false, dirty: false, editor: null, viewer: null, blobCache: {}, pages: null, draft: null };
const app = $('#app');

function toast(msg, kind = '') {
  const t = document.createElement('div'); t.className = `toast ${kind}`; t.textContent = msg; t.setAttribute('role', 'status');
  document.body.appendChild(t); setTimeout(() => t.classList.add('out'), 3800); setTimeout(() => t.remove(), 4400);
}

/* ---------- storage + save ---------- */
async function fileUrl(fileId) {
  if (!state.blobCache[fileId]) state.blobCache[fileId] = URL.createObjectURL(await state.store.getFileBlob(fileId));
  return state.blobCache[fileId];
}
async function fileBlob(fileId) { const r = await fetch(await fileUrl(fileId)); return r.blob(); }
function setProject(p) { state.project = p; state.dirty = true; scheduleSave(); }
function scheduleSave() { clearTimeout(state.saveTimer); setStatus('Alterações não salvas'); state.saveTimer = setTimeout(save, 1500); }
async function save() {
  if (!state.pid || state.saving) return; state.saving = true; setStatus('Salvando…');
  try { await state.store.saveProject(state.pid, state.project); state.dirty = false; setStatus(`Salvo em ${state.store.label}`); }
  catch (e) { setStatus('Falha ao salvar'); toast(`Não foi possível salvar: ${e.message}`, 'err'); }
  finally { state.saving = false; if (state.dirty) scheduleSave(); }
}
const setStatus = t => { const el = $('#saveStatus'); if (el) el.textContent = t; };
addEventListener('beforeunload', e => { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });

/* ---------- boot ---------- */
async function boot() {
  try { state.cfg = await (await fetch('/api/config')).json(); } catch { state.cfg = { googleClientId: '', aiProviders: {} }; }
  if (state.cfg.googleClientId) { state.store = driveBackend(state.cfg.googleClientId); try { await state.store.ready(); } catch (e) { toast(e.message, 'err'); state.store = localBackend; } }
  route();
}
addEventListener('hashchange', route);
function route() {
  const id = decodeURIComponent(location.hash.replace(/^#/, '').replace(/^p-/, ''));
  if (location.hash.startsWith('#p-') && id) openProject(id); else home();
}
function teardown() { state.editor?.dispose(); state.editor = null; state.viewer?.dispose(); state.viewer = null; }

/* ---------- home ---------- */
async function home() {
  teardown(); state.project = null; state.pid = null;
  const drive = state.store.kind === 'drive', signed = state.store.signedIn();
  app.innerHTML = `
  <header class="top"><div class="brand"><b>Lenaarq</b><span>Estúdio de maquetes</span></div><div class="top-r">${drive ? (signed ? `<span class="pill ok">Google Drive conectado${state.store.email ? ' · ' + esc(state.store.email) : ''}</span><button class="ghost" id="logout">Sair</button>` : '') : '<span class="pill warn">Salvando só neste navegador</span>'}</div></header>
  <main class="home">
    <section class="hero"><h1>Do desenho à maquete navegável</h1><p>Envie as pranchas do projeto, deixe a IA ler as medidas, ajuste a planta e gere a maquete 3D e o vídeo de apresentação.</p>
      ${drive && !signed ? '<button class="primary big" id="login">Entrar com Google para ver os projetos</button>' : '<div class="row"><button class="primary big" id="new">Novo projeto</button><button class="big" id="sample">Abrir exemplo: Residencial Âmago</button></div>'}
      ${!drive ? '<p class="note">O Google Drive ainda não está configurado. Os projetos ficam salvos apenas neste navegador até a credencial do Google ser adicionada no Vercel.</p>' : ''}
    </section>
    <section><h2>Projetos</h2><div class="plist" id="plist"><p class="note">Carregando…</p></div></section>
  </main>`;
  $('#login')?.addEventListener('click', async () => { try { await state.store.signIn(); home(); } catch (e) { toast(e.message, 'err'); } });
  $('#logout')?.addEventListener('click', () => { state.store.signOut(); home(); });
  $('#new')?.addEventListener('click', () => create(newProject()));
  $('#sample')?.addEventListener('click', () => create(sampleAmago()));
  if (drive && !signed) { $('#plist').innerHTML = '<p class="note">Entre com Google para listar os projetos salvos no Drive.</p>'; return; }
  try {
    const list = await state.store.listProjects();
    $('#plist').innerHTML = list.length ? list.map(p => `<a class="pcard" href="#p-${encodeURIComponent(p.id)}"><b>${esc(p.name)}</b><span>${p.updatedAt ? new Date(p.updatedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : ''}</span></a>`).join('') : '<p class="note">Nenhum projeto ainda. Comece por “Novo projeto” ou abra o exemplo.</p>';
  } catch (e) { $('#plist').innerHTML = `<p class="note err">${esc(e.message)}</p>`; }
}
async function create(p) {
  try { const id = await state.store.createProject(p); location.hash = `p-${encodeURIComponent(id)}`; }
  catch (e) { toast(`Não foi possível criar o projeto: ${e.message}`, 'err'); }
}

/* ---------- project workspace ---------- */
async function openProject(id) {
  teardown();
  if (state.store.kind === 'drive' && !state.store.signedIn()) { try { await state.store.signIn(); } catch { return home(); } }
  if (state.pid !== id) {
    app.innerHTML = '<p class="loading">Abrindo projeto…</p>';
    try { state.project = await state.store.loadProject(id); state.pid = id; state.tab = 'arquivos'; state.blobCache = {}; state.pages = null; state.draft = null; }
    catch (e) { toast(e.message, 'err'); location.hash = ''; return; }
  }
  const p = state.project;
  app.innerHTML = `
  <header class="top"><div class="brand"><a href="#" class="back" aria-label="Voltar aos projetos">←</a><input id="pname" class="pname" value="${esc(p.name)}" aria-label="Nome do projeto"></div>
    <nav class="tabs" role="tablist">${[['arquivos', '1. Arquivos'], ['ia', '2. Ler com IA'], ['planta', '3. Planta'], ['maquete', '4. Maquete 3D']].map(([k, l]) => `<button role="tab" data-tab="${k}" class="${state.tab === k ? 'on' : ''}">${l}</button>`).join('')}</nav>
    <div class="top-r"><span id="saveStatus" class="status">Salvo em ${state.store.label}</span></div></header>
  <main id="ws" class="ws"></main>`;
  $('#pname').addEventListener('change', e => { const v = e.target.value.trim(); if (v) setProject({ ...state.project, name: v }); });
  app.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { state.tab = b.dataset.tab; openProject(id); }));
  ({ arquivos: tabFiles, ia: tabAI, planta: tabPlan, maquete: tabModel })[state.tab]();
}

/* 1. files */
function tabFiles() {
  const p = state.project, ws = $('#ws');
  const total = p.files.reduce((s, f) => s + (f.size || 0), 0);
  ws.innerHTML = `
  <div class="cols">
    <section class="card grow">
      <h2>Arquivos do projeto</h2>
      <label class="drop" id="drop"><input type="file" id="fileIn" multiple hidden accept=".pdf,image/*,video/*,.dwg,.dxf,.skp"><b>Arraste os arquivos aqui ou clique para escolher</b><span>PDF das pranchas, fotos, vídeos da maquete, imagens de referência</span></label>
      <div id="upl"></div>
      <table class="ftable"><thead><tr><th>Arquivo</th><th>Tipo</th><th class="num">Tamanho</th><th></th></tr></thead><tbody>
      ${p.files.map(f => `<tr data-id="${f.id}"><td>${esc(f.name)}</td><td><select data-kind="${f.id}">${Object.entries(KINDS).map(([k, l]) => `<option value="${k}" ${f.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td><td class="num">${mb(f.size || 0)}</td><td class="act"><button class="ghost" data-open="${f.id}">Abrir</button><button class="ghost danger" data-del="${f.id}">Remover</button></td></tr>`).join('') || '<tr><td colspan="4" class="note">Nenhum arquivo enviado.</td></tr>'}
      </tbody></table>
      <p class="note">${p.files.length} arquivo(s) · ${mb(total)} no total</p>
    </section>
    <section class="card side">
      <h2>Dados do projeto</h2>
      <label class="pf"><span>Cliente / autores</span><input id="pClient" value="${esc(p.client)}"></label>
      <label class="pf"><span>Escala das pranchas</span><input id="pScale" value="${esc(p.scale)}" placeholder="1/50"></label>
      <label class="pf"><span>Observações</span><textarea id="pNotes" rows="5">${esc(p.notes)}</textarea></label>
      <button class="danger ghost" id="delProject">Apagar projeto</button>
    </section>
  </div>`;
  const input = $('#fileIn'), drop = $('#drop');
  input.addEventListener('change', () => upload([...input.files]));
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); upload([...e.dataTransfer.files]); });
  ws.querySelectorAll('[data-kind]').forEach(s => s.addEventListener('change', () => setProject({ ...state.project, files: state.project.files.map(f => (f.id === s.dataset.kind ? { ...f, kind: s.value } : f)) })));
  ws.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', async () => { const f = state.project.files.find(f => f.id === b.dataset.open); if (state.store.fileLink(f.id)) window.open(state.store.fileLink(f.id), '_blank'); else window.open(await fileUrl(f.id), '_blank'); }));
  ws.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
    const f = state.project.files.find(f => f.id === b.dataset.del); if (!confirm(`Remover “${f.name}” do projeto?`)) return;
    try { await state.store.deleteFile(f.id); } catch {}
    setProject({ ...state.project, files: state.project.files.filter(x => x.id !== f.id) }); state.pages = null; tabFiles();
  }));
  for (const [id, k] of [['pClient', 'client'], ['pScale', 'scale'], ['pNotes', 'notes']]) $('#' + id).addEventListener('change', e => setProject({ ...state.project, [k]: e.target.value }));
  $('#delProject').addEventListener('click', async () => {
    if (!confirm(`Apagar o projeto “${state.project.name}”? No Google Drive ele vai para a lixeira.`)) return;
    try { await state.store.deleteProject(state.pid); state.dirty = false; location.hash = ''; } catch (e) { toast(e.message, 'err'); }
  });
}
function guessKind(f) {
  const n = f.name.toLowerCase(), k = fileKind(f);
  if (k === 'video') return 'video';
  if (/corte/.test(n)) return 'corte'; if (/fachada|eleva/.test(n)) return 'fachada'; if (/cobertura|telhado/.test(n)) return 'cobertura'; if (/implanta|situa/.test(n)) return 'implantacao';
  if (/planta|baixa|layout/.test(n) || k === 'pdf') return 'planta';
  return k === 'imagem' ? 'foto' : 'outro';
}
async function upload(files) {
  if (!files.length) return;
  const box = $('#upl');
  for (const file of files) {
    const row = document.createElement('div'); row.className = 'uprow'; row.innerHTML = `<span>${esc(file.name)}</span><progress max="1" value="0"></progress>`; box.appendChild(row);
    try {
      const meta = await state.store.uploadFile(state.pid, file, file.name, v => (row.querySelector('progress').value = v));
      state.project = { ...state.project, files: [...state.project.files, { ...meta, kind: guessKind(file) }] };
      state.blobCache[meta.id] = URL.createObjectURL(file);
      row.remove();
    } catch (e) { row.innerHTML = `<span class="err">${esc(file.name)}: ${esc(e.message)}</span>`; }
  }
  state.pages = null; setProject(state.project); tabFiles();
}

/* 2. AI */
async function tabAI() {
  const p = state.project, ws = $('#ws'), prov = state.cfg.aiProviders || {};
  const docs = p.files.filter(f => ['pdf', 'imagem'].includes(fileKind({ type: f.mime, name: f.name })) && f.kind !== 'foto' && f.kind !== 'referencia');
  ws.innerHTML = `
  <div class="cols">
    <section class="card grow"><h2>Escolha as pranchas para a IA ler</h2>
      <p class="note">Marque a planta baixa, os cortes e as fachadas. A IA lê as cotas e monta um rascunho da planta, que você revisa na etapa 3.</p>
      <div id="pages" class="pages">${docs.length ? '<p class="note">Preparando miniaturas…</p>' : '<p class="note">Envie o PDF ou as imagens das pranchas na etapa 1.</p>'}</div></section>
    <section class="card side"><h2>Informações para a leitura</h2>
      <label class="pf"><span>Escala</span><input id="hScale" value="${esc(p.scale)}"></label>
      <label class="pf"><span>Medidas que você já sabe</span><textarea id="hDims" rows="3" placeholder="Ex.: casa 9,25 × 6,40 m; piso a +1,00; cobertura a +5,50"></textarea></label>
      <label class="pf"><span>Observações</span><textarea id="hNotes" rows="3" placeholder="Ex.: volume do quarto é mais baixo; varanda recuada"></textarea></label>
      <label class="pf"><span>IA</span><select id="prov">
        <option value="gemini" ${prov.gemini ? '' : 'disabled'}>Google Gemini (gratuito)${prov.gemini ? '' : ' — não configurado'}</option>
        <option value="claude" ${prov.claude ? '' : 'disabled'}>Claude (pago por uso)${prov.claude ? '' : ' — não configurado'}</option></select></label>
      <button class="primary" id="run" ${prov.gemini || prov.claude ? '' : 'disabled'}>Ler pranchas com IA</button>
      ${prov.gemini || prov.claude ? '' : '<p class="note err">Nenhuma chave de IA configurada no Vercel. Veja o README.</p>'}
      <div id="aiOut"></div></section>
  </div>`;
  if (!prov.gemini && prov.claude) $('#prov').value = 'claude';
  if (state.draft) showDraft(state.draft);
  if (!docs.length) return;
  if (!state.pages) {
    state.pages = [];
    for (const f of docs) {
      try { const pages = await pagesOf(await fileBlob(f.id), fileKind({ type: f.mime, name: f.name })); pages.forEach(pg => state.pages.push({ fileId: f.id, name: f.name, mime: f.mime, page: pg.page, thumb: pg.thumb, kind: f.kind === 'planta' ? 'planta' : f.kind, on: false })); }
      catch (e) { toast(`Não consegui abrir ${f.name}: ${e.message}`, 'err'); }
    }
  }
  if (state.tab !== 'ia') return;
  const pagesEl = $('#pages');
  pagesEl.innerHTML = state.pages.map((pg, i) => `<figure class="pg ${pg.on ? 'on' : ''}" data-i="${i}"><img src="${pg.thumb}" alt="${esc(pg.name)} página ${pg.page}"><figcaption><label><input type="checkbox" ${pg.on ? 'checked' : ''}> ${esc(pg.name.length > 22 ? pg.name.slice(0, 20) + '…' : pg.name)} · p. ${pg.page}</label><select>${['planta', 'corte', 'fachada', 'cobertura', 'implantacao', 'outro'].map(k => `<option value="${k}" ${pg.kind === k ? 'selected' : ''}>${KINDS[k]}</option>`).join('')}</select></figcaption></figure>`).join('');
  pagesEl.querySelectorAll('.pg').forEach(fig => {
    const pg = state.pages[+fig.dataset.i];
    fig.querySelector('input').addEventListener('change', e => { pg.on = e.target.checked; fig.classList.toggle('on', pg.on); });
    fig.querySelector('select').addEventListener('change', e => (pg.kind = e.target.value));
  });
  $('#run').addEventListener('click', runAI);
}
async function runAI() {
  const chosen = state.pages.filter(p => p.on), out = $('#aiOut');
  if (!chosen.length) return toast('Marque ao menos uma prancha.', 'err');
  if (chosen.length > 12) return toast('Escolha no máximo 12 pranchas.', 'err');
  const btn = $('#run'); btn.disabled = true; out.innerHTML = '<p class="note">Preparando as imagens…</p>';
  try {
    const canvases = [];
    for (const pg of chosen) canvases.push({ canvas: await pageCanvas(await fileBlob(pg.fileId), fileKind({ type: pg.mime, name: pg.name }), pg.page, 2000), label: `${pg.name} p.${pg.page}`, kind: KINDS[pg.kind] || pg.kind });
    const images = aiImages(canvases);
    out.innerHTML = '<p class="note">A IA está lendo as pranchas. Isso leva de 30 segundos a alguns minutos…</p>';
    const r = await fetch('/api/analisar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: $('#prov').value, images, hints: { escala: $('#hScale').value, medidas: $('#hDims').value, notas: $('#hNotes').value } }) });
    const body = await r.json().catch(() => ({ error: `O servidor respondeu ${r.status}.` }));
    if (!r.ok) throw new Error(body.error || `Erro ${r.status}`);
    state.draft = body; showDraft(body);
  } catch (e) { out.innerHTML = `<p class="note err">${esc(e.message)}</p>`; }
  finally { btn.disabled = false; }
}
function showDraft(res) {
  const d = res.draft || {}, pav = d.pavimentos || [];
  const count = k => pav.reduce((s, f) => s + (f[k]?.length || 0), 0);
  $('#aiOut').innerHTML = `<div class="draft"><h3>Rascunho lido (${esc(res.provider)}${res.model ? ' · ' + esc(res.model) : ''})</h3>
    <ul><li>${pav.length} pavimento(s): ${pav.map(f => `${esc(f.nome)} +${f.nivel ?? 0}`).join(', ') || '—'}</li><li>${count('paredes')} paredes, ${count('aberturas')} aberturas, ${count('ambientes')} ambientes</li><li>${(d.coberturas || []).length} cobertura(s), ${(d.escadas || []).length} escada(s)</li>${d.escalaDetectada ? `<li>Escala lida: ${esc(d.escalaDetectada)}</li>` : ''}</ul>
    ${(d.observacoes || []).length ? `<h4>Dúvidas da IA</h4><ul class="obs">${d.observacoes.map(o => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}
    <p class="note">Aplicar substitui as paredes, cômodos, coberturas e escadas atuais.</p>
    <button class="primary" id="apply">Aplicar ao projeto e revisar a planta</button></div>`;
  $('#apply').addEventListener('click', () => { setProject(draftToProject(d, state.project)); toast('Rascunho aplicado. Revise e ajuste na planta.'); state.tab = 'planta'; openProject(state.pid); });
}

/* 3. plan editor */
function tabPlan() {
  const ws = $('#ws'); ws.classList.add('full');
  ws.innerHTML = '<div id="edHost" class="edhost"></div>';
  state.editor = createEditor($('#edHost'), {
    getProject: () => state.project,
    commit: p => setProject(p),
    resolveFile: id => fileUrl(id),
    onPickUnderlay: floorId => pickUnderlay(floorId),
  });
}
async function pickUnderlay(floorId) {
  const docs = state.project.files.filter(f => ['pdf', 'imagem'].includes(fileKind({ type: f.mime, name: f.name })));
  if (!docs.length) return toast('Envie primeiro a planta (PDF ou imagem) na etapa 1.', 'err');
  const dlg = document.createElement('dialog'); dlg.className = 'dlg';
  dlg.innerHTML = '<h2>Escolha a planta de fundo</h2><div class="pages" id="upPages"><p class="note">Carregando…</p></div><div class="row"><button id="upCancel">Cancelar</button></div>';
  document.body.appendChild(dlg); dlg.showModal(); $('#upCancel', dlg).onclick = () => dlg.remove();
  const all = [];
  for (const f of docs) { try { (await pagesOf(await fileBlob(f.id), fileKind({ type: f.mime, name: f.name }))).forEach(pg => all.push({ f, ...pg })); } catch {} }
  $('#upPages', dlg).innerHTML = all.map((a, i) => `<figure class="pg" data-i="${i}" tabindex="0"><img src="${a.thumb}" alt=""><figcaption>${esc(a.f.name)} · p. ${a.page}</figcaption></figure>`).join('');
  dlg.querySelectorAll('.pg').forEach(fig => fig.addEventListener('click', async () => {
    const a = all[+fig.dataset.i]; fig.classList.add('on');
    try {
      const c = await pageCanvas(await fileBlob(a.f.id), fileKind({ type: a.f.mime, name: a.f.name }), a.page, 3000), blob = await canvasToBlob(c, 'image/jpeg', .85);
      const floor = state.project.floors.find(f => f.id === floorId), meta = await state.store.uploadFile(state.pid, blob, `fundo-${(floor?.name || 'pavimento').toLowerCase().replace(/\s+/g, '-')}.jpg`);
      state.blobCache[meta.id] = URL.createObjectURL(blob);
      const p = structuredClone(state.project);
      p.underlays = p.underlays || {};
      p.underlays[floorId] = { fileId: meta.id, name: `${a.f.name} p.${a.page}`, x: -1, z: -1, w: c.width, h: c.height, mpp: 25 / c.width, opacity: .55 };
      setProject(p); dlg.remove(); state.editor?.refresh(); state.editor?.fit(); state.editor?.setTool('calibrate');
      toast('Agora clique nas duas pontas de uma cota conhecida para calibrar a escala.');
    } catch (e) { toast(e.message, 'err'); }
  }));
}

/* 4. 3D model */
function tabModel() {
  const ws = $('#ws'); ws.classList.add('full');
  ws.innerHTML = `<div class="mlayout"><div id="v3d" class="v3d"></div><aside class="mside card"><div id="ctl"></div>
    <section class="out"><h4>Salvar e compartilhar</h4><button class="primary" id="rec">Gravar vídeo da apresentação</button><progress id="recP" max="1" value="0" hidden></progress><button id="exp">Baixar maquete (arquivo HTML)</button><p class="note" id="outNote"></p></section></aside></div>`;
  const p = state.project;
  if (!p.floors.some(f => f.walls.length)) { $('#v3d').innerHTML = '<p class="note pad">Desenhe as paredes na etapa 3 (ou use a leitura por IA) para gerar a maquete.</p>'; return; }
  let ctl = null;
  state.viewer = createViewer($('#v3d'), p, { onChange: () => ctl?.sync() });
  ctl = mountControls($('#ctl'), state.viewer);
  const note = $('#outNote');
  const outs = p.outputs || {};
  note.innerHTML = [outs.videoName && `Último vídeo: ${esc(outs.videoName)}`, outs.modelName && `Última maquete: ${esc(outs.modelName)}`].filter(Boolean).join('<br>');
  $('#rec').addEventListener('click', async () => {
    const btn = $('#rec'), bar = $('#recP'); btn.disabled = true; bar.hidden = false; note.textContent = 'Gravando… deixe esta aba aberta e visível.';
    try {
      const blob = await state.viewer.recordVideo({ onProgress: v => (bar.value = v) });
      const ext = blob.type.includes('mp4') ? 'mp4' : 'webm', name = `${slug(p.name)}-apresentacao.${ext}`;
      download(blob, name);
      note.textContent = 'Enviando o vídeo para o armazenamento…';
      const meta = await state.store.uploadFile(state.pid, blob, name);
      const np = structuredClone(state.project); np.files.push({ ...meta, kind: 'video' }); np.outputs = { ...np.outputs, videoFileId: meta.id, videoName: name }; setProject(np);
      note.textContent = `Vídeo salvo: ${name} (${mb(blob.size)}).`;
    } catch (e) { note.textContent = e.message; toast(e.message, 'err'); }
    finally { btn.disabled = false; bar.hidden = true; ctl.sync(); }
  });
  $('#exp').addEventListener('click', async () => {
    try {
      const html = await exportHtml(state.project), blob = new Blob([html], { type: 'text/html' }), name = `${slug(p.name)}-maquete.html`;
      download(blob, name);
      const meta = await state.store.uploadFile(state.pid, blob, name);
      const np = structuredClone(state.project); np.files.push({ ...meta, kind: 'outro' }); np.outputs = { ...np.outputs, modelFileId: meta.id, modelName: name }; setProject(np);
      note.textContent = `Maquete salva: ${name}. Abra o arquivo em qualquer navegador.`;
    } catch (e) { toast(e.message, 'err'); }
  });
}
const slug = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'projeto';
function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); }

async function exportHtml(project) {
  const [viewerSrc, uiSrc] = await Promise.all(['/src/viewer.js', '/src/viewer-ui.js'].map(u => fetch(u).then(r => r.text())));
  const clean = { ...project, files: [], underlays: {} };
  const json = JSON.stringify(clean).replace(/</g, '\\u003c');
  const code = `${viewerSrc}\n${uiSrc}\nconst P=${json};const s=document.createElement('style');s.textContent=CONTROLS_CSS;document.head.appendChild(s);let c=null;const api=createViewer(document.getElementById('v'),P,{onChange:()=>c&&c.sync()});c=mountControls(document.getElementById('c'),api);document.getElementById('t').onclick=()=>document.body.classList.toggle('open');`.replace(/<\/script/gi, '<\\/script');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(project.name)} · Maquete 3D</title>
<style>html,body{margin:0;height:100%;overflow:hidden;font-family:Inter,system-ui,sans-serif;background:#dfe9ef}#v{position:fixed;inset:0}#p{position:fixed;top:12px;right:12px;width:260px;max-height:calc(100% - 24px);overflow:auto;background:rgba(250,248,238,.92);border-radius:12px;padding:14px;box-shadow:0 6px 24px rgba(0,0,0,.15)}#h{position:fixed;top:12px;left:12px;background:rgba(250,248,238,.92);border-radius:12px;padding:10px 14px;font:600 15px Georgia,serif;letter-spacing:.08em;text-transform:uppercase;color:#2f3a14}#t{display:none}@media(max-width:640px){#p{display:none;left:12px;width:auto;top:auto;bottom:12px;max-height:55%}body.open #p{display:block}#t{display:block;position:fixed;top:12px;right:12px;border:0;border-radius:10px;padding:9px 14px;background:#6b7b2c;color:#fff;font:600 13px Inter,sans-serif}}</style>
<script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js","three/addons/":"https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/"}}</script></head>
<body><div id="v"></div><div id="h">${esc(project.name)}</div><button id="t">Menu</button><div id="p"><div id="c"></div></div><script type="module">${code.replace(/^export /gm, '')}</script></body></html>`;
}

boot();

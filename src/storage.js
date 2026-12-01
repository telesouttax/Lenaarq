// Storage backends. "drive" keeps each project in a folder of the user's Google Drive
// (scope drive.file: the app only sees what it created). "local" keeps everything in
// this browser (IndexedDB) and is used until a Google Client ID is configured.

const ROOT_NAME = 'Lenaarq Projetos';
const FOLDER = 'application/vnd.google-apps.folder';

/* ---------------- Local (IndexedDB) ---------------- */
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('lenaarq', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('projects'); r.result.createObjectStore('files'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx(store, mode, fn) {
  const db = await idb();
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode), s = t.objectStore(store); let out;
    Promise.resolve(fn(s)).then(v => { out = v; });
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error);
  });
}
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const localBackend = {
  kind: 'local',
  label: 'Este navegador',
  async ready() { return true; },
  signedIn: () => true,
  async listProjects() {
    const all = await tx('projects', 'readonly', s => req(s.getAll()));
    return all.map(p => ({ id: p.id, name: p.name, updatedAt: p.updatedAt })).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  },
  async createProject(project) { await tx('projects', 'readwrite', s => s.put(project, project.id)); return project.id; },
  async loadProject(id) { return tx('projects', 'readonly', s => req(s.get(id))); },
  async saveProject(id, project) { await tx('projects', 'readwrite', s => s.put(project, id)); },
  async deleteProject(id) {
    const p = await this.loadProject(id);
    await tx('files', 'readwrite', s => (p?.files || []).forEach(f => s.delete(f.id)));
    await tx('projects', 'readwrite', s => s.delete(id));
  },
  async uploadFile(projectId, file, name = file.name, onProgress) {
    const id = `file_${Math.random().toString(36).slice(2, 10)}`;
    await tx('files', 'readwrite', s => s.put({ blob: file, name, mime: file.type, projectId }, id));
    onProgress?.(1);
    return { id, name, mime: file.type || 'application/octet-stream', size: file.size };
  },
  async replaceFile(fileId, blob) { await tx('files', 'readwrite', async s => { const cur = await req(s.get(fileId)); s.put({ ...(cur || {}), blob, mime: blob.type }, fileId); }); },
  async getFileBlob(id) { const f = await tx('files', 'readonly', s => req(s.get(id))); if (!f) throw new Error('Arquivo não encontrado.'); return f.blob; },
  async deleteFile(id) { await tx('files', 'readwrite', s => s.delete(id)); },
  fileLink: () => null,
};

/* ---------------- Google Drive ---------------- */
export function driveBackend(clientId) {
  let token = null, tokenExp = 0, tokenClient = null, rootId = null, email = '';
  const jsonIds = {};

  function loadGis() {
    if (window.google?.accounts?.oauth2) return Promise.resolve();
    return new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
      s.onload = res; s.onerror = () => rej(new Error('Não foi possível carregar o login do Google.')); document.head.appendChild(s);
    });
  }
  function requestToken(prompt) {
    return new Promise((res, rej) => {
      tokenClient.callback = r => {
        if (r.error) return rej(new Error(r.error_description || r.error));
        token = r.access_token; tokenExp = Date.now() + (r.expires_in - 60) * 1000;
        try { sessionStorage.setItem('lenaarq_tok', JSON.stringify({ token, tokenExp })); } catch {}
        res(token);
      };
      tokenClient.error_callback = e => rej(new Error(e?.message || 'Login cancelado.'));
      tokenClient.requestAccessToken({ prompt });
    });
  }
  async function api(path, opts = {}, retry = true) {
    if (!token || Date.now() > tokenExp) await requestToken('');
    const r = await fetch(path.startsWith('http') ? path : `https://www.googleapis.com/drive/v3/${path}`, { ...opts, headers: { Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
    if (r.status === 401 && retry) { token = null; return api(path, opts, false); }
    if (!r.ok) { const b = await r.json().catch(() => ({})); throw new Error(b?.error?.message || `Google Drive respondeu ${r.status}`); }
    return r;
  }
  const q = s => encodeURIComponent(s);
  async function find(query, fields = 'files(id,name,modifiedTime,appProperties,size,mimeType)') {
    const r = await api(`files?q=${q(query)}&fields=${q(fields)}&pageSize=200&spaces=drive`);
    return (await r.json()).files || [];
  }
  async function createFolder(name, parent) {
    const r = await api('files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: FOLDER, parents: parent ? [parent] : undefined, appProperties: { lenaarq: '1' } }) });
    return (await r.json()).id;
  }
  async function root() {
    if (rootId) return rootId;
    const f = await find(`name='${ROOT_NAME}' and mimeType='${FOLDER}' and trashed=false`);
    rootId = f[0]?.id || await createFolder(ROOT_NAME);
    return rootId;
  }
  async function multipart(meta, body, mime, fileId) {
    const boundary = 'lenaarq' + Math.random().toString(36).slice(2);
    const blob = new Blob([`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`, body, `\r\n--${boundary}--`]);
    const url = `https://www.googleapis.com/upload/drive/v3/files${fileId ? '/' + fileId : ''}?uploadType=multipart&fields=id`;
    const r = await api(url, { method: fileId ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body: blob });
    return (await r.json()).id;
  }
  async function resumable(meta, file, onProgress, fileId) {
    const url = `https://www.googleapis.com/upload/drive/v3/files${fileId ? '/' + fileId : ''}?uploadType=resumable&fields=id,size`;
    const start = await api(url, { method: fileId ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': file.type || 'application/octet-stream' }, body: JSON.stringify(meta) });
    const loc = start.headers.get('Location');
    return new Promise((res, rej) => {
      const x = new XMLHttpRequest(); x.open('PUT', loc);
      x.upload.onprogress = e => e.lengthComputable && onProgress?.(e.loaded / e.total);
      x.onload = () => (x.status < 300 ? res(JSON.parse(x.responseText).id) : rej(new Error(`Falha no envio (${x.status}).`)));
      x.onerror = () => rej(new Error('Falha de rede no envio.'));
      x.send(file);
    });
  }

  return {
    kind: 'drive',
    label: 'Google Drive',
    get email() { return email; },
    async ready() {
      await loadGis();
      tokenClient = google.accounts.oauth2.initTokenClient({ client_id: clientId, scope: 'https://www.googleapis.com/auth/drive.file', callback: () => {} });
      try { const t = JSON.parse(sessionStorage.getItem('lenaarq_tok') || 'null'); if (t && t.tokenExp > Date.now()) { token = t.token; tokenExp = t.tokenExp; } } catch {}
      return true;
    },
    signedIn: () => Boolean(token && Date.now() < tokenExp),
    async signIn() {
      await requestToken('consent');
      try { const r = await api('about?fields=user(emailAddress)'); email = (await r.json()).user?.emailAddress || ''; } catch {}
    },
    signOut() { if (token) google.accounts.oauth2.revoke(token, () => {}); token = null; try { sessionStorage.removeItem('lenaarq_tok'); } catch {} },
    async listProjects() {
      const r = await root();
      const folders = await find(`'${r}' in parents and mimeType='${FOLDER}' and trashed=false`);
      return folders.map(f => ({ id: f.id, name: f.name, updatedAt: f.modifiedTime })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    async createProject(project) {
      const folder = await createFolder(project.name, await root());
      jsonIds[folder] = await multipart({ name: 'project.json', parents: [folder], mimeType: 'application/json' }, JSON.stringify(project), 'application/json');
      return folder;
    },
    async loadProject(folder) {
      const f = await find(`'${folder}' in parents and name='project.json' and trashed=false`);
      if (!f[0]) throw new Error('project.json não encontrado nesta pasta.');
      jsonIds[folder] = f[0].id;
      return (await api(`files/${f[0].id}?alt=media`)).json();
    },
    async saveProject(folder, project) {
      if (!jsonIds[folder]) await this.loadProject(folder).catch(() => {});
      jsonIds[folder] = await multipart({ name: 'project.json', mimeType: 'application/json', ...(jsonIds[folder] ? {} : { parents: [folder] }) }, JSON.stringify(project), 'application/json', jsonIds[folder]);
      await api(`files/${folder}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: project.name }) }).catch(() => {});
    },
    async deleteProject(folder) { await api(`files/${folder}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }); },
    async uploadFile(folder, file, name = file.name, onProgress) {
      const id = await resumable({ name, parents: [folder] }, file, onProgress);
      return { id, name, mime: file.type || 'application/octet-stream', size: file.size };
    },
    async replaceFile(fileId, blob) { await resumable({}, blob, null, fileId); },
    async getFileBlob(id) { return (await api(`files/${id}?alt=media`)).blob(); },
    async deleteFile(id) { await api(`files/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }); },
    fileLink: id => `https://drive.google.com/file/d/${id}/view`,
  };
}

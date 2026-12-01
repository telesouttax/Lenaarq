// File helpers: PDF page rendering (pdf.js), image compression for the AI request,
// and file-kind detection.
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs';
const PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
let pdfjs = null;
async function lib() {
  if (!pdfjs) { pdfjs = await import(PDFJS); pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; }
  return pdfjs;
}

export function fileKind(f) {
  const t = f.type || '', n = (f.name || '').toLowerCase();
  if (t === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (t.startsWith('image/')) return 'imagem';
  if (t.startsWith('video/') || /\.(mov|mp4|webm|m4v)$/.test(n)) return 'video';
  if (/\.(dwg|dxf|skp|rvt|ifc)$/.test(n)) return 'cad';
  return 'outro';
}

export async function openPdf(blob) {
  const { getDocument } = await lib();
  return getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
}

export async function renderPdfPage(pdf, pageNo, maxSide = 1800) {
  const page = await pdf.getPage(pageNo), v1 = page.getViewport({ scale: 1 });
  const scale = maxSide / Math.max(v1.width, v1.height), vp = page.getViewport({ scale });
  const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: g, viewport: vp }).promise;
  return c;
}

export function blobToImage(blob) {
  return new Promise((res, rej) => { const url = URL.createObjectURL(blob), img = new Image(); img.onload = () => res(img); img.onerror = () => rej(new Error('Imagem inválida.')); img.src = url; });
}

export function canvasFrom(src, maxSide) {
  const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height, k = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

export const canvasToBlob = (c, type = 'image/jpeg', q = .85) => new Promise(res => c.toBlob(res, type, q));
export const toBase64 = c => c.toDataURL('image/jpeg', .8).split(',')[1];

/* Page thumbnails for a file: one for an image, one per page for a PDF. */
export async function pagesOf(blob, kind, thumbSide = 260) {
  if (kind === 'imagem') { const img = await blobToImage(blob); return [{ page: 1, thumb: canvasFrom(img, thumbSide).toDataURL('image/jpeg', .7) }]; }
  if (kind === 'pdf') {
    const pdf = await openPdf(blob), out = [];
    for (let i = 1; i <= Math.min(pdf.numPages, 40); i++) { const c = await renderPdfPage(pdf, i, thumbSide); out.push({ page: i, thumb: c.toDataURL('image/jpeg', .7) }); }
    return out;
  }
  return [];
}

/* Full-resolution canvas of one page of a file. */
export async function pageCanvas(blob, kind, page = 1, maxSide = 2200) {
  if (kind === 'pdf') return renderPdfPage(await openPdf(blob), page, maxSide);
  return canvasFrom(await blobToImage(blob), maxSide);
}

/* Prepare AI payload: shrink until the request fits the 4.5 MB serverless limit. */
export function aiImages(canvases) {
  for (const [side, q] of [[1600, .8], [1400, .75], [1200, .7], [1000, .65]]) {
    const imgs = canvases.map(({ canvas, label, kind }) => { const c = canvasFrom(canvas, side); return { label, kind, mime: 'image/jpeg', data: c.toDataURL('image/jpeg', q).split(',')[1] }; });
    if (imgs.reduce((s, i) => s + i.data.length, 0) < 4_000_000) return imgs;
  }
  throw new Error('As pranchas são grandes demais para uma análise. Escolha menos páginas.');
}

// Reads architectural drawings (plans, sections, elevations) with an AI model and
// returns a draft project in the Lenaarq JSON format. The browser sends compressed
// page images; the API keys stay on the server (Vercel environment variables).
//
//   GEMINI_API_KEY     -> Google Gemini (free tier from Google AI Studio)  [default]
//   GEMINI_MODEL       -> optional, defaults to gemini-2.5-flash
//   ANTHROPIC_API_KEY  -> Claude (paid per use, console.anthropic.com)       [optional]
//   CLAUDE_MODEL       -> optional, defaults to claude-opus-5-5
import Anthropic from '@anthropic-ai/sdk';

const MATERIAIS = {
  parede: ['reboco_branco', 'reboco_claro', 'madeira_ripada', 'madeira_clara', 'pedra_filete', 'tijolo', 'concreto', 'granito_preto', 'ceramica_branca'],
  piso: ['piso_madeira', 'porcelanato', 'ceramica_branca', 'concreto', 'deck_madeira'],
  cobertura: ['telha_ceramica', 'cobertura_madeira', 'laje_concreto', 'metal_escuro'],
};

const PROMPT = `Você é um arquiteto que lê pranchas de projeto (plantas baixas, cortes, fachadas, planta de cobertura) e transcreve a geometria em números para gerar uma maquete 3D.

Regras de leitura:
- Use as COTAS escritas no desenho (números de medida) como fonte principal. Use a escala gráfica ou a escala indicada (ex.: 1/50) só quando faltar cota.
- Unidade: metros. Origem (0,0) no canto externo superior-esquerdo da planta baixa principal. Eixo x cresce para a direita, eixo z cresce para baixo (como no papel).
- Paredes pelo EIXO (linha central), com espessura. Feche o contorno externo. Inclua paredes internas.
- Aberturas: ligue cada uma à parede pelo índice (posição no array "paredes" do mesmo pavimento). "centro" é a distância do ponto "a" da parede até o centro da abertura.
- Ambientes: polígono pelo lado interno das paredes, com o nome escrito na planta.
- Níveis: leia dos cortes e fachadas (ex.: piso +1,00 sobre pilotis, cobertura +5,50). "nivel" do pavimento é a altura do piso acabado em relação ao terreno (0,00). "peDireito" é a altura livre.
- Coberturas como retângulos em planta (com beiral), "nivel" = altura da base da cobertura. Se houver volumes com alturas diferentes, crie uma cobertura para cada volume e informe "altura" nas paredes daquele volume.
- Escadas externas ou internas como retângulos com nível inicial e final e o sentido de subida.
- Escolha materiais somente destas listas: paredes ${MATERIAIS.parede.join(', ')}; pisos ${MATERIAIS.piso.join(', ')}; coberturas ${MATERIAIS.cobertura.join(', ')}.
- Se algo não estiver claro, faça a melhor estimativa e escreva a dúvida em "observacoes".

Responda SOMENTE com JSON válido neste formato:
{
  "nome": "nome do projeto se houver",
  "escalaDetectada": "ex.: 1/50",
  "observacoes": ["dúvidas e suposições"],
  "materiais": { "paredeExterna": "...", "paredeInterna": "...", "piso": "...", "cobertura": "..." },
  "pavimentos": [
    {
      "nome": "Térreo",
      "nivel": 0,
      "peDireito": 2.7,
      "paredes": [ { "a": [0, 0], "b": [9.25, 0], "espessura": 0.2, "altura": 2.7, "externa": "madeira_ripada", "interna": "reboco_claro" } ],
      "aberturas": [ { "parede": 0, "tipo": "janela", "centro": 1.6, "largura": 2.6, "altura": 1.1, "peitoril": 1.1 } ],
      "ambientes": [ { "nome": "Sala", "pontos": [[0.2, 0.2], [3, 0.2], [3, 4], [0.2, 4]], "piso": "piso_madeira", "areaIndicada": 7.44 } ]
    }
  ],
  "coberturas": [ { "x0": -0.3, "z0": -0.3, "x1": 6.6, "z1": 6.7, "nivel": 5.2, "espessura": 0.3, "tipo": "plana", "inclinacao": 1, "sentido": "x", "material": "cobertura_madeira" } ],
  "escadas": [ { "x0": 0.2, "z0": 6.4, "x1": 3.0, "z1": 7.76, "de": 0, "ate": 1.0, "sentido": "-z" } ]
}
Tipos de abertura: "porta", "janela", "porta_vidro". Tipos de cobertura: "plana", "uma_agua", "duas_aguas". Sentido da escada: direção em que se SOBE ("+x", "-x", "+z", "-z").`;

function buildText(images, hints = {}) {
  const lines = [PROMPT, '', 'Pranchas enviadas (na ordem das imagens):'];
  images.forEach((img, i) => lines.push(`${i + 1}. ${img.label || 'imagem'} — tipo: ${img.kind || 'não informado'}`));
  if (hints.escala) lines.push(`Escala informada pela arquiteta: ${hints.escala}`);
  if (hints.medidas) lines.push(`Medidas conhecidas: ${hints.medidas}`);
  if (hints.notas) lines.push(`Observações da arquiteta: ${hints.notas}`);
  return lines.join('\n');
}

function extractJson(text) {
  if (!text) throw new Error('A IA não devolveu texto.');
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('A IA não devolveu JSON.');
  return JSON.parse(text.slice(start, end + 1));
}

async function withGemini(images, hints) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw Object.assign(new Error('GEMINI_API_KEY não está configurada no Vercel.'), { status: 400 });
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const parts = [{ text: buildText(images, hints) }];
  for (const img of images) parts.push({ inline_data: { mime_type: img.mime, data: img.data } });
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 32768 },
    }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = body?.error?.message || `Gemini respondeu ${r.status}`;
    throw Object.assign(new Error(r.status === 429 ? `Limite gratuito do Gemini atingido. Espere um minuto e tente de novo. (${msg})` : msg), { status: r.status });
  }
  const text = (body?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
  return { model, draft: extractJson(text) };
}

async function withClaude(images, hints) {
  if (!process.env.ANTHROPIC_API_KEY) throw Object.assign(new Error('ANTHROPIC_API_KEY não está configurada no Vercel.'), { status: 400 });
  const model = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
  const client = new Anthropic();
  const content = [];
  for (const img of images) content.push({ type: 'image', source: { type: 'base64', media_type: img.mime, data: img.data } });
  content.push({ type: 'text', text: buildText(images, hints) });
  const stream = client.beta.messages.stream({
    model,
    max_tokens: 64000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'high' },
    messages: [{ role: 'user', content }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') throw Object.assign(new Error('O Claude recusou a análise destas imagens.'), { status: 422 });
  const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
  return { model: msg.model, draft: extractJson(text) };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  try {
    const { provider = 'gemini', images = [], hints = {} } = req.body || {};
    if (!Array.isArray(images) || images.length === 0) return res.status(400).json({ error: 'Envie ao menos uma imagem de prancha.' });
    if (images.length > 12) return res.status(400).json({ error: 'Envie no máximo 12 pranchas por análise.' });
    for (const img of images) {
      if (!/^image\/(png|jpeg|webp)$/.test(img.mime || '') || typeof img.data !== 'string') return res.status(400).json({ error: 'Formato de imagem inválido.' });
    }
    const out = provider === 'claude' ? await withClaude(images, hints) : await withGemini(images, hints);
    res.status(200).json({ ok: true, provider, ...out });
  } catch (err) {
    console.error('analisar:', err);
    const status = err instanceof Anthropic.RateLimitError ? 429 : err instanceof Anthropic.APIError ? 502 : (err.status && err.status < 600 ? err.status : 500);
    res.status(status).json({ error: err.message || 'Falha ao analisar as pranchas.' });
  }
}

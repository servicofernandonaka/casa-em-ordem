'use strict';

/* =========================================================
   Dados fixos
   ========================================================= */

const ROOMS = [
  ['quarto', '🛏️', 'Quarto'], ['sala', '🛋️', 'Sala'], ['cozinha', '🍳', 'Cozinha'],
  ['banheiro', '🚿', 'Banheiro'], ['lavanderia', '🧺', 'Lavanderia'], ['escritorio', '💻', 'Escritório'],
  ['infantil', '🧸', 'Quarto das crianças'], ['armario', '🚪', 'Armário / guarda-roupa'],
  ['garagem', '🚗', 'Garagem / depósito'], ['outro', '📦', 'Outro'],
];
const TIMES = [['15 minutos', '00:15', '15m'], ['30 minutos', '00:30', '30m'], ['1 hora', '01:00', '1h'], ['2 horas', '02:00', '2h'], ['meio dia', '04:00', '4h']];
const STYLES = [
  ['pratico', 'Prático', 'prático e funcional, fácil de manter no dia a dia', 'tool', 'Fácil de manter'],
  ['minimalista', 'Mínimo', 'minimalista, com o mínimo de objetos à vista', 'square', 'Pouco à vista'],
  ['aconchegante', 'Aconchego', 'aconchegante, organizado mas com cara de lar', 'heart', 'Cara de lar'],
];
const GEMINI_URL = 'https://gemini.google.com/app';
const APP_VERSION = '13';

const roomOf = (id) => ROOMS.find((r) => r[0] === id) || ROOMS[ROOMS.length - 1];
const styleOf = (id) => STYLES.find((s) => s[0] === id) || STYLES[0];

/* =========================================================
   Pedidos (prompts) para o Gemini
   ========================================================= */

function planPrompt(a) {
  const { room, notes } = promptCtx(a);
  return `Você é um organizador profissional de casas. Analise a foto anexa.
Ambiente: ${room}. Tempo que tenho para arrumar: ${a.time}. Estilo que quero: ${styleOf(a.style)[2]}.${notes}

Responda em português, EXATAMENTE neste formato, sem tabelas e sem gerar imagem:

DIAGNÓSTICO: (2 ou 3 frases sobre o que mais causa a bagunça)
TAREFAS:
1. [10 min] tarefa curta e concreta, começando com um verbo
2. [5 min] ...
(de 5 a 12 tarefas, na melhor ordem: primeiro lixo e o que não pertence ao ambiente, depois superfícies, depois guardar e organizar, por último limpar. Some no máximo ${a.time}.)
DICA PARA MANTER: (1 frase)`;
}

const promptCtx = (a) => {
  const [, , room] = roomOf(a.room);
  const notes = a.notes?.trim() ? `\nObservações minhas: ${a.notes.trim()}` : '';
  return { room, style: styleOf(a.style)[2], notes };
};
const KEEP_RULES = `Mantenha exatamente o mesmo ângulo da câmera, a mesma iluminação, paredes, piso, janelas e móveis grandes nos mesmos lugares.
Apenas recolha, guarde, alinhe e organize os objetos que já existem. Não adicione móveis novos nem decoração que não exista.
O resultado deve parecer uma foto real tirada do mesmo lugar.`;

// Modo automático: resposta em JSON
function planPromptApi(a) {
  const { room, style, notes } = promptCtx(a);
  return `Você é um organizador profissional de casas. Analise a foto anexa.
Ambiente: ${room}. Tempo que tenho para arrumar: ${a.time}. Estilo que quero: ${style}.${notes}

Responda em português do Brasil.
- diagnosis: 2 ou 3 frases sobre o que mais causa a bagunça.
- tasks: de 5 a 12 etapas na melhor ordem (primeiro lixo e o que não pertence ao ambiente, depois superfícies, depois guardar e organizar, por último limpar). Cada "text" é curto e concreto, começando com um verbo. "min" é o tempo estimado em minutos. A soma deve caber em ${a.time}.
- tip: 1 frase para manter o ambiente arrumado.
Responda apenas com JSON no formato {"diagnosis": "...", "tasks": [{"text": "...", "min": 10}], "tip": "..."}.`;
}

// Uma ida só ao app do Gemini: plano em texto agora, imagem quando a pessoa responder SIM
function combinedPrompt(a) {
  const { room, style, notes } = promptCtx(a);
  return `Você é um organizador profissional de casas. Analise a foto anexa.
Ambiente: ${room}. Tempo que tenho para arrumar: ${a.time}. Estilo que quero: ${style}.${notes}

Vamos em duas partes.

PARTE 1 (agora): responda SÓ com texto, sem gerar imagem, em português, EXATAMENTE neste formato, sem tabelas:

DIAGNÓSTICO: (2 ou 3 frases sobre o que mais causa a bagunça)
TAREFAS:
1. [10 min] tarefa curta e concreta, começando com um verbo
2. [5 min] ...
(de 5 a 12 tarefas, na melhor ordem: primeiro lixo e o que não pertence ao ambiente, depois superfícies, depois guardar e organizar, por último limpar. Some no máximo ${a.time}.)
DICA PARA MANTER: (1 frase)

Termine com a frase: "Responda SIM para eu gerar a imagem do ambiente arrumado."

PARTE 2 (quando eu responder SIM): edite a foto que enviei mostrando o mesmo ambiente depois de arrumado, seguindo o plano.
${KEEP_RULES}`;
}

// Só a imagem (API ou nova conversa no app): pedido completo, com a foto
function imageEditPrompt(a) {
  const { room, style } = promptCtx(a);
  const plan = a.tasks?.length ? `\nSiga este plano de arrumação:\n${a.tasks.map((t) => `- ${t.text}`).join('\n')}\n` : '';
  return `Edite esta foto (${room.toLowerCase()}) mostrando o mesmo ambiente depois de arrumado, num estilo ${style}.${plan}
${KEEP_RULES}`;
}

/* =========================================================
   Leitura da resposta do Gemini
   ========================================================= */

function parsePlan(raw) {
  const text = raw.replace(/\r/g, '').replace(/\*\*|__|`/g, '').replace(/^\s*#+\s*/gm, '');
  const clean = text.replace(/^.*Responda\s+["“]?SIM.*$/gim, '').trim();
  const diagnosis = (clean.match(/DIAGN[ÓO]STICO\s*:?\s*([\s\S]*?)(?=\n\s*TAREFAS|\n\s*\d+\s*[.)]|$)/i)?.[1] || '').trim();
  const tip = (clean.match(/DICA(?:\s+PARA\s+MANTER)?\s*:?\s*([\s\S]*)$/i)?.[1] || '').trim();

  let body = clean;
  const start = body.search(/TAREFAS/i);
  if (start >= 0) body = body.slice(start);
  const end = body.search(/\n\s*DICA/i);
  if (end >= 0) body = body.slice(0, end);

  const tasks = [];
  for (const line of body.split('\n')) {
    const m = line.match(/^\s*(?:\d+\s*[.)\-:]|[-*•]|\[\s?\])\s*(.+)$/);
    if (!m) continue;
    let t = m[1].trim();
    let min = null;
    const lead = t.match(/^[[(]?\s*(\d+(?:[.,]\d+)?)\s*(min(?:utos?)?|h(?:oras?)?)\.?\s*[\])]?\s*[-–—:]?\s*/i);
    if (lead) {
      min = toMinutes(lead[1], lead[2]);
      t = t.slice(lead[0].length);
    } else {
      const tail = t.match(/\s*[[(]\s*(\d+(?:[.,]\d+)?)\s*(min(?:utos?)?|h(?:oras?)?)\.?\s*[\])]\s*\.?$/i);
      if (tail) { min = toMinutes(tail[1], tail[2]); t = t.slice(0, tail.index); }
    }
    t = t.replace(/^[-–—:]\s*/, '').trim();
    if (t.length > 1) tasks.push({ id: uid(), text: t, min, done: false });
  }
  return { diagnosis, tip, tasks };
}
const toMinutes = (n, unit) => {
  const v = parseFloat(n.replace(',', '.'));
  return Math.round(/^h/i.test(unit) ? v * 60 : v);
};

/* =========================================================
   Banco de dados no celular (IndexedDB)
   ========================================================= */

const db = (() => {
  let conn;
  const open = () => (conn ??= new Promise((res, rej) => {
    const r = indexedDB.open('casa-em-ordem', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('arrumacoes', { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const run = async (mode, fn) => {
    const d = await open();
    return new Promise((res, rej) => {
      const tx = d.transaction('arrumacoes', mode);
      const req = fn(tx.objectStore('arrumacoes'));
      tx.oncomplete = () => res(req.result);
      tx.onerror = () => rej(tx.error);
    });
  };
  return {
    all: () => run('readonly', (s) => s.getAll()),
    get: (id) => run('readonly', (s) => s.get(id)),
    put: (o) => run('readwrite', (s) => s.put(o)),
    del: (id) => run('readwrite', (s) => s.delete(id)),
  };
})();

/* =========================================================
   Utilitários
   ========================================================= */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const fmtDate = (t) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '').toUpperCase();
const fmtMin = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? pad(m % 60) : ''}` : `${m}min`);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

let urls = [];
const blobUrl = (b) => { const u = URL.createObjectURL(b); urls.push(u); return u; };
const freeUrls = () => { urls.forEach(URL.revokeObjectURL); urls = []; };

const prefs = (() => {
  let s = {};
  try { s = JSON.parse(localStorage.getItem('ceo-prefs') || '{}'); } catch { /* sem armazenamento */ }
  return {
    get sound() { return s.sound !== false; },
    set sound(v) { s.sound = v; try { localStorage.setItem('ceo-prefs', JSON.stringify(s)); } catch { /* ok */ } },
  };
})();

/* Ícones de linha */
const ICONS = {
  back: '<path d="M15 18l-6-6 6-6"/>',
  sound: '<path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
  mute: '<path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="m22 9-6 6M16 9l6 6"/>',
  power: '<path d="M12 2v9"/><path d="M18.4 6.6a9 9 0 1 1-12.8 0"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/>',
  skip: '<path d="m5 4 10 8-10 8V4zM19 5v14"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
  camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
  spark: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 3v4M17 5h4"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  paste: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/>',
  reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  tool: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>',
  square: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01"/>',
  bolt: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
};
const ic = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;

/* Anel com marcações, como o visor de um ciclo */
function ring(pct = 0, { ticks = 60, stroke = 7 } = {}) {
  const r = 78, c = 2 * Math.PI * r;
  let marks = '';
  for (let i = 0; i < ticks; i++) {
    const a = (i / ticks) * 2 * Math.PI - Math.PI / 2;
    const major = i % 5 === 0;
    const r1 = major ? 88 : 90, r2 = 96;
    const on = i / ticks < pct ? ' on' : '';
    marks += `<line class="tick${major ? ' major' : ''}${on}" data-k="${i / ticks}" x1="${100 + r1 * Math.cos(a)}" y1="${100 + r1 * Math.sin(a)}" x2="${100 + r2 * Math.cos(a)}" y2="${100 + r2 * Math.sin(a)}"/>`;
  }
  return `<svg class="ring" viewBox="0 0 200 200" aria-hidden="true">${marks}
    <circle class="track" cx="100" cy="100" r="${r}" stroke-width="${stroke}"/>
    <circle class="arc${pct <= 0.002 ? ' zero' : ''}" cx="100" cy="100" r="${r}" stroke-width="${stroke}" transform="rotate(-90 100 100)"
      stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct)}" data-c="${c}"/></svg>`;
}
function setRing(root, pct) {
  const arc = $('.arc', root);
  if (!arc) return;
  arc.style.strokeDashoffset = arc.dataset.c * (1 - Math.max(0, Math.min(1, pct)));
  arc.classList.toggle('zero', pct <= 0.002);
  $$('.tick', root).forEach((t) => t.classList.toggle('on', +t.dataset.k < pct));
}
function miniRing(pct) {
  const r = 18, c = 2 * Math.PI * r;
  return `<svg class="ring" viewBox="0 0 46 46"><circle class="track" cx="23" cy="23" r="${r}" stroke-width="4"/>
    <circle class="arc" cx="23" cy="23" r="${r}" stroke-width="4" transform="rotate(-90 23 23)" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct)}"/></svg>`;
}

function countUp(el, to, ms = 1200) {
  if (reduceMotion) { el.textContent = to; return; }
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 3);
    el.textContent = Math.round(to * e);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* =========================================================
   Efeitos: som, vibração, confete
   ========================================================= */

const fx = (() => {
  let ac;
  const ctx = () => {
    if (!ac) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; ac = new AC(); }
    if (ac.state === 'suspended') ac.resume();
    return ac;
  };
  function tone(freq, dur = 0.08, vol = 0.05, type = 'sine', when = 0) {
    if (!prefs.sound) return;
    const a = ctx(); if (!a) return;
    const t = a.currentTime + when;
    const o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }
  const buzz = (p) => { try { navigator.vibrate?.(p); } catch { /* sem vibração */ } };
  return {
    tick() { tone(2400, 0.02, 0.02, 'square'); buzz(3); },
    tap() { tone(1300, 0.05, 0.035); buzz(8); },
    ok() { tone(880, 0.09, 0.05); tone(1320, 0.14, 0.05, 'sine', 0.08); buzz(14); },
    start() { [440, 660, 990].forEach((f, i) => tone(f, 0.16, 0.05, 'sine', i * 0.09)); buzz([10, 40, 30]); },
    done() { [660, 880, 1100, 1320, 1760].forEach((f, i) => tone(f, 0.2, 0.05, 'sine', i * 0.1)); buzz([20, 40, 20, 40, 80]); },
    alarm() { for (let i = 0; i < 4; i++) tone(1000, 0.12, 0.07, 'square', i * 0.22); buzz([200, 100, 200, 100, 300]); },
    del() { tone(320, 0.14, 0.05, 'triangle'); buzz(20); },
  };
})();

function confetti() {
  if (reduceMotion) return;
  const c = document.createElement('canvas');
  c.className = 'confetti';
  document.body.appendChild(c);
  const dpr = devicePixelRatio || 1, W = innerWidth, H = innerHeight;
  c.width = W * dpr; c.height = H * dpr;
  const g = c.getContext('2d'); g.scale(dpr, dpr);
  const colors = ['#3ef0c8', '#ffb547', '#8fb0ff', '#ff7aa8', '#ffffff'];
  const ps = Array.from({ length: 180 }, () => ({
    x: W / 2 + (Math.random() - 0.5) * 60, y: H * 0.42,
    vx: (Math.random() - 0.5) * 16, vy: -Math.random() * 16 - 5,
    s: Math.random() * 7 + 4, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.35,
    c: colors[(Math.random() * colors.length) | 0],
  }));
  const t0 = performance.now(), life = 2800;
  (function frame(t) {
    const el = t - t0;
    g.clearRect(0, 0, W, H);
    for (const p of ps) {
      p.vy += 0.38; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      g.save(); g.translate(p.x, p.y); g.rotate(p.r);
      g.globalAlpha = Math.max(0, 1 - el / life);
      g.fillStyle = p.c; g.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
      g.restore();
    }
    if (el < life) requestAnimationFrame(frame); else c.remove();
  })(t0);
}

/* Toast com ação opcional */
let toastTimer;
function toast(msg, { ms = 3800, action, onAction } = {}) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}`;
  el.hidden = false;
  el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms);
  if (action) el.querySelector('button').onclick = () => { el.hidden = true; onAction?.(); };
}

/* Ondulação ao tocar em botões */
document.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('.btn, .key, .icon-btn');
  if (!b) return;
  const r = b.getBoundingClientRect();
  b.style.setProperty('--rx', `${e.clientX - r.left}px`);
  b.style.setProperty('--ry', `${e.clientY - r.top}px`);
  b.classList.remove('rip'); void b.offsetWidth; b.classList.add('rip');
});

/* Relógio de painel e botão de som (presentes em todas as telas) */
const clockText = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
setInterval(() => $$('[data-clock]').forEach((el) => (el.textContent = clockText())), 15000);
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-sound]');
  if (!b) return;
  prefs.sound = !prefs.sound;
  b.setAttribute('aria-pressed', prefs.sound);
  b.innerHTML = ic(prefs.sound ? 'sound' : 'mute');
  if (prefs.sound) fx.ok();
  toast(prefs.sound ? 'Sons ligados' : 'Sons desligados', { ms: 1500 });
});
const soundBtn = () => `<button class="icon-btn" data-sound aria-pressed="${prefs.sound}" aria-label="Ligar ou desligar sons">${ic(prefs.sound ? 'sound' : 'mute')}</button>`;

/* Imagens */
function loadImage(blob) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('Não consegui abrir essa imagem.'));
    im.src = URL.createObjectURL(blob);
  });
}
async function compress(file, max = 1600) {
  const im = await loadImage(file);
  const s = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
  const w = Math.round(im.naturalWidth * s), h = Math.round(im.naturalHeight * s);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(im, 0, 0, w, h);
  URL.revokeObjectURL(im.src);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
  return { blob, w, h };
}

function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).then(() => true, () => fallbackCopy(text));
  return Promise.resolve(fallbackCopy(text));
}
function fallbackCopy(text) {
  const t = document.createElement('textarea');
  t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
  document.body.appendChild(t); t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* sem suporte */ }
  t.remove();
  return ok;
}

/* =========================================================
   Modo automático: API do Gemini com chave gratuita
   ========================================================= */

// Reserva, caso a lista de modelos da chave não possa ser consultada
const DEFAULT_MODELS = {
  text: 'gemini-3.8-flash, gemini-flash-latest, gemini-3.5-flash-lite, gemini-flash-lite-latest',
  image: 'gemini-2.5-flash-image',
};
const settings = (() => {
  const K = 'ceo-settings';
  let s = {};
  try { s = JSON.parse(localStorage.getItem(K) || '{}'); } catch { /* sem armazenamento */ }
  const persist = () => { try { localStorage.setItem(K, JSON.stringify(s)); } catch { /* ok */ } };
  const list = (v) => v.split(',').map((x) => x.trim()).filter(Boolean);
  return {
    get key() { return s.key || ''; },
    set key(v) { s.key = String(v || '').trim(); s.found = undefined; persist(); },
    get raw() { return { textModel: s.textModel || '', imageModel: s.imageModel || '' }; },
    // Ordem: escolha manual (Avançado) > modelos detectados na chave > reserva fixa
    get textModels() {
      if (s.textModel) return list(s.textModel);
      return [...new Set([...alternate(s.found?.text || []), ...list(DEFAULT_MODELS.text)])].slice(0, 8);
    },
    get imageModels() {
      if (s.imageModel) return list(s.imageModel);
      return [...new Set([...(s.found?.image || []), ...list(DEFAULT_MODELS.image)])];
    },
    get orKey() { return s.orKey || ''; },
    set orKey(v) { s.orKey = String(v || '').trim(); persist(); },
    get orModel() { return s.orModel || 'openrouter/free'; },
    set orModel(v) { s.orModel = String(v || '').trim() || undefined; persist(); },
    get orImage() { return s.orImage || null; },          // { id, name, mods: [...] } escolhido pela pessoa
    set orImage(v) { s.orImage = v || undefined; persist(); },
    get costs() { return s.costs || {}; },                 // custo real da última imagem por modelo (US$)
    setCost(id, usd) { s.costs = { ...(s.costs || {}), [id]: usd }; persist(); },
    get found() { return s.found || null; },
    set found(v) { s.found = v; persist(); },
    setModels(t, i) { s.textModel = t.trim() || undefined; s.imageModel = i.trim() || undefined; persist(); },
  };
})();
const hasKey = () => !!settings.key;            // Gemini: plano (reserva) e imagem
const hasAuto = () => !!(settings.orKey || settings.key); // algum provedor para o plano
const hasImgAuto = () => !!((settings.orKey && settings.orImage) || settings.key); // imagem automática

// Intercala: flash mais novo, lite mais novo, flash seguinte, lite seguinte…
function alternate(names) {
  const stable = names.filter((n) => !/preview|exp/i.test(n));
  const flash = stable.filter((n) => !/lite/.test(n)), lite = stable.filter((n) => /lite/.test(n));
  const out = [];
  for (let i = 0; i < Math.max(flash.length, lite.length); i++) {
    if (flash[i]) out.push(flash[i]);
    if (lite[i]) out.push(lite[i]);
  }
  return [...out, ...names.filter((n) => /preview|exp/i.test(n))];
}

const API = 'https://generativelanguage.googleapis.com/v1beta';
class ApiError extends Error {
  constructor(msg, kind, status) { super(msg); this.kind = kind; this.status = status; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function geminiOnce(path, { body, method = 'POST', key = settings.key, timeout = 45000, job } = {}) {
  if (job?.cancelled) throw new ApiError('Cancelado.', 'cancel');
  const ctrl = new AbortController();
  if (job) job.ctrl = ctrl;
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeout);
  let r;
  try {
    r = await fetch(`${API}/${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch {
    if (job?.cancelled) throw new ApiError('Cancelado.', 'cancel');
    if (timedOut) throw new ApiError(`O Gemini não respondeu em ${Math.round(timeout / 1000)} segundos.`, 'timeout');
    throw new ApiError('Sem conexão com o Gemini. Confira a internet.', 'network');
  } finally {
    clearTimeout(timer);
  }
  const j = await r.json().catch(() => ({}));
  if (r.ok) return j;
  const raw = j.error?.message || '';
  const fail = (msg, kind) => { const e = new ApiError(msg, kind, r.status); e.raw = raw; throw e; };
  if (r.status === 400 && /thinking/i.test(raw)) fail('Este modelo não aceita a configuração de raciocínio.', 'thinking');
  if (r.status === 400 && /api.?key/i.test(raw)) fail('Chave inválida. Confira nas configurações.', 'key');
  if (r.status === 401 || r.status === 403) fail('A chave não tem permissão para isso.', 'key');
  if (r.status === 404) fail('Modelo não disponível para esta chave.', 'model');
  if (r.status === 429) {
    const hard = /limit:\s*0\b|billing|plan\b/i.test(raw);
    fail(hard ? 'A cota gratuita deste modelo acabou ou não existe.' : 'Muitos pedidos por minuto.', hard ? 'noquota' : 'quota');
  }
  if (r.status >= 500) fail('O Gemini está sobrecarregado agora.', 'busy');
  fail(raw || `Erro ${r.status} no Gemini.`, 'other');
}

// Repete quando o servidor está ocupado ou limitou por minuto
async function gemini(path, opts = {}) {
  const waits = opts.last === false ? [1500] : [2000, 5000];
  for (let i = 0; ; i++) {
    try { return await geminiOnce(path, opts); } catch (e) {
      const retry = (e.kind === 'busy' && i < waits.length) || (e.kind === 'quota' && i < 1 && opts.last !== false);
      if (!retry) throw e;
      opts.notify?.(`Gemini ocupado, tentando de novo (${i + 2}/${waits.length + 1})…`);
      await sleep(e.kind === 'quota' ? 8000 : waits[i]);
      if (opts.job?.cancelled) throw new ApiError('Cancelado.', 'cancel');
    }
  }
}

// Tenta os modelos na ordem; passa para o próximo se o atual não existir, estiver ocupado ou sem cota.
async function withModels(models, fn, notify) {
  const log = [];
  const queue = [...models];
  for (let i = 0; i < queue.length; i++) {
    const m = queue[i];
    try {
      if (i > 0) notify?.(`Tentando outro modelo: ${m}…`);
      return await fn(m, i === queue.length - 1);
    } catch (e) {
      log.push(`${m} → ${e.status ? `HTTP ${e.status}` : e.kind}: ${(e.raw || e.message).slice(0, 180)}`);
      // O Google às vezes indica o substituto: "use models/gemini-x"
      const hint = (e.raw || '').match(/use (?:models\/)?(gemini-[\w.-]+)/i)?.[1]?.replace(/[.-]+$/, '');
      if (hint && !queue.includes(hint)) queue.splice(i + 1, 0, hint);
      const canMove = ['model', 'busy', 'quota', 'noquota', 'timeout', 'other', 'thinking', 'network'].includes(e.kind);
      if (!canMove || i === queue.length - 1) {
        const when = new Date().toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        e.detail = `Tentativa de ${when} · app versão ${APP_VERSION}\n${log.join('\n')}`;
        throw e;
      }
    }
  }
  throw new ApiError('Nenhum modelo configurado.', 'model');
}

// Pergunta ao Google quais modelos esta chave pode usar e ordena dos mais novos aos mais antigos
const verOf = (n) => parseFloat(n.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] || '0');
const isPreview = (n) => /preview|exp/i.test(n);
async function discoverModels(key = settings.key) {
  const j = await geminiOnce('models?pageSize=1000', { method: 'GET', key, timeout: 15000 });
  const names = (j.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''));
  const order = (a, b) => isPreview(a) - isPreview(b) || /lite/.test(a) - /lite/.test(b) || verOf(b) - verOf(a);
  const text = names.filter((n) => /^gemini-.*flash/.test(n) && !/image|tts|audio|live|embed|native|thinking/.test(n)).sort(order);
  const image = names.filter((n) => /^gemini-.*image/.test(n)).sort(order);
  return { text, image, at: Date.now() };
}
let discoverFailedAt = 0;
async function ensureModels() {
  const f = settings.found;
  if (f && Date.now() - f.at < 3 * 864e5) return;
  if (Date.now() - discoverFailedAt < 10 * 60e3) return; // falhou há pouco: usa a reserva
  try { settings.found = await discoverModels(); } catch { discoverFailedAt = Date.now(); }
}

// Foto menor para a API: envio mais rápido em redes de celular (o Gemini não precisa de mais que isso)
const apiPhotoCache = new WeakMap();
async function apiPhoto(blob) {
  if (!apiPhotoCache.has(blob)) apiPhotoCache.set(blob, (await compress(blob, 1024)).blob);
  return apiPhotoCache.get(blob);
}

const blobToB64 = (blob) => new Promise((res, rej) => {
  const fr = new FileReader();
  fr.onload = () => res(String(fr.result).split(',')[1]);
  fr.onerror = () => rej(fr.error);
  fr.readAsDataURL(blob);
});

/* ---------- OpenRouter: modelos gratuitos com foto (plano) ---------- */
const OR_API = 'https://openrouter.ai/api/v1';

async function orOnce(path, { body, method = 'POST', key = settings.orKey, timeout = 60000, job } = {}) {
  if (job?.cancelled) throw new ApiError('Cancelado.', 'cancel');
  const ctrl = new AbortController();
  if (job) job.ctrl = ctrl;
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeout);
  let r;
  try {
    r = await fetch(`${OR_API}/${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, 'HTTP-Referer': location.origin, 'X-Title': 'Casa em Ordem' },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch {
    if (job?.cancelled) throw new ApiError('Cancelado.', 'cancel');
    if (timedOut) throw new ApiError(`O OpenRouter não respondeu em ${Math.round(timeout / 1000)} segundos.`, 'timeout');
    throw new ApiError('Sem conexão com o OpenRouter. Confira a internet.', 'network');
  } finally {
    clearTimeout(timer);
  }
  const j = await r.json().catch(() => ({}));
  const err = j.error || (r.ok ? j.choices?.[0]?.error : null);
  if (r.ok && !err) return j;
  const status = r.ok ? err.code || 500 : r.status;
  const raw = err?.metadata?.raw ? `${err.message} · ${String(err.metadata.raw).slice(0, 120)}` : err?.message || '';
  const fail = (msg, kind) => { const e = new ApiError(msg, kind, status); e.raw = raw; throw e; };
  if (status === 401) fail('Chave do OpenRouter inválida. Confira nas configurações.', 'key');
  if (/data policy|privacy/i.test(raw)) fail('Libere os modelos gratuitos na privacidade do OpenRouter (openrouter.ai/settings/privacy).', 'policy');
  if (status === 402) fail('O OpenRouter pediu créditos para este pedido.', 'noquota');
  if (status === 429) fail(/per-day|per day|daily/i.test(raw) ? 'Acabou a cota diária gratuita do OpenRouter.' : 'Muitos pedidos por minuto no OpenRouter.', /per-day|per day|daily/i.test(raw) ? 'noquota' : 'quota');
  if (status === 404) fail('Nenhum modelo gratuito com foto disponível agora.', 'model');
  if (status >= 500) fail('Os modelos gratuitos estão ocupados agora.', 'busy');
  fail(raw || `Erro ${status} no OpenRouter.`, 'other');
}

async function orPlan(a, notify, job) {
  const data = await blobToB64(await apiPhoto(a.before));
  const body = {
    model: settings.orModel,
    messages: [{ role: 'user', content: [
      { type: 'text', text: planPromptApi(a) },
      { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${data}` } },
    ] }],
    temperature: 0.4,
  };
  for (let i = 0; ; i++) {
    try {
      const j = await orOnce('chat/completions', { body, job, timeout: 60000 });
      let text = j.choices?.[0]?.message?.content;
      if (Array.isArray(text)) text = text.map((p) => p.text || '').join('');
      return toPlan(String(text || ''), j.model);
    } catch (e) {
      const again = i < 1 && (e.kind === 'busy' || e.kind === 'quota' || e.kind === 'other');
      if (!again || job?.cancelled) throw e;
      notify?.('Modelo gratuito ocupado, tentando outro…');
      await sleep(e.kind === 'quota' ? 6000 : 1500);
    }
  }
}

/* Converte a resposta (JSON, às vezes dentro de ```json, ou texto livre) em plano */
function toPlan(text, model) {
  let out = null;
  const clean = text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '');
  try { out = JSON.parse(clean); } catch {
    const a = clean.indexOf('{'), b = clean.lastIndexOf('}');
    if (a >= 0 && b > a) { try { out = JSON.parse(clean.slice(a, b + 1)); } catch { /* texto livre */ } }
  }
  if (!out) {
    const p = parsePlan(text);
    if (p.tasks.length) return { ...p, by: model };
    throw new ApiError('Resposta inesperada do modelo. Tente de novo.', 'other');
  }
  const tasks = (out.tasks || []).filter((t) => t?.text).map((t) => ({
    id: uid(), text: String(t.text).trim(), done: false,
    min: Number.isFinite(+t.min) && +t.min > 0 ? Math.round(+t.min) : null,
  }));
  if (!tasks.length) throw new ApiError('O modelo não devolveu etapas. Tente de novo.', 'other');
  return { diagnosis: String(out.diagnosis || '').trim(), tip: String(out.tip || '').trim(), tasks, by: model };
}

/* Plano: OpenRouter primeiro, Gemini como reserva */
const stampNow = () => `Tentativa de ${new Date().toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · app versão ${APP_VERSION}`;
async function apiPlan(a, notify, job) {
  const lines = [];
  if (settings.orKey) {
    try {
      notify?.('Lendo o ambiente com modelos gratuitos (OpenRouter)…');
      return await orPlan(a, notify, job);
    } catch (e) {
      if (e.kind === 'cancel') throw e;
      lines.push(`OpenRouter (${settings.orModel}) → ${e.status ? `HTTP ${e.status}` : e.kind}: ${(e.raw || e.message).slice(0, 200)}`);
      if (!settings.key) { e.detail = `${stampNow()}\n${lines.join('\n')}`; throw e; }
      notify?.('OpenRouter indisponível, tentando o Gemini…');
    }
  }
  try {
    return await geminiPlan(a, notify, job);
  } catch (e) {
    if (lines.length && e.kind !== 'cancel') {
      e.detail = `${stampNow()}\n${lines.join('\n')}\n${(e.detail || '').split('\n').slice(1).join('\n')}`;
    }
    throw e;
  }
}

// Tenta o pedido completo e, se o modelo recusar um parâmetro (HTTP 400), versões mais simples
async function withVariants(m, variants, call) {
  for (let v = 0; v < variants.length; v++) {
    try { return await call(variants[v]); } catch (e) {
      if (e.status === 400 && e.kind !== 'key' && v < variants.length - 1) continue;
      throw e;
    }
  }
}

async function geminiPlan(a, notify, job) {
  await ensureModels();
  const data = await blobToB64(await apiPhoto(a.before));
  const base = (cfg) => ({
    contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data } }, { text: planPromptApi(a) }] }],
    generationConfig: { temperature: 0.4, ...cfg },
  });
  const schema = {
    type: 'OBJECT',
    properties: {
      diagnosis: { type: 'STRING' },
      tasks: { type: 'ARRAY', items: { type: 'OBJECT', properties: { text: { type: 'STRING' }, min: { type: 'INTEGER' } }, required: ['text', 'min'] } },
      tip: { type: 'STRING' },
    },
    required: ['diagnosis', 'tasks', 'tip'],
  };
  // Raciocínio curto deixa a resposta rápida; a geração 2.x usa "budget", a 3.x usa "level"
  const think = (m) => (/gemini-2\./.test(m) ? { thinkingBudget: 0 } : { thinkingLevel: 'low' });
  const variants = (m) => [
    base({ thinkingConfig: think(m), responseMimeType: 'application/json', responseSchema: schema }),
    base({ responseMimeType: 'application/json', responseSchema: schema }),
    base({ responseMimeType: 'application/json' }),
    base({}),
  ];
  const j = await withModels(settings.textModels,
    (m, last) => withVariants(m, variants(m), (body) => gemini(`models/${m}:generateContent`, { body, notify, job, last, timeout: 45000 })), notify);
  if (j.promptFeedback?.blockReason) throw new ApiError('O Gemini recusou analisar esta foto.', 'blocked');
  const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  return toPlan(text, 'gemini');
}

async function geminiImage(a, notify, job) {
  await ensureModels();
  const data = await blobToB64(await apiPhoto(a.before));
  const body = (mods) => ({
    contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data } }, { text: imageEditPrompt(a) }] }],
    generationConfig: { responseModalities: mods },
  });
  const j = await withModels(settings.imageModels,
    (m, last) => withVariants(m, [body(['TEXT', 'IMAGE']), body(['IMAGE'])], (b) => gemini(`models/${m}:generateContent`, { body: b, notify, job, last, timeout: 90000 })), notify);
  const part = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part) throw new ApiError('O Gemini não devolveu imagem desta vez.', 'noimage');
  const raw = await (await fetch(`data:${part.inlineData.mimeType || 'image/png'};base64,${part.inlineData.data}`)).blob();
  return (await compress(raw)).blob;
}

/* Lista de modelos de imagem do OpenRouter que aceitam foto, com estimativa de preço */
const usd = (v) => {
  const n = Number(v) || 0;
  return n < 0.01 ? `US$ ${n.toFixed(4).replace('.', ',')}` : `US$ ${n.toFixed(3).replace('.', ',')}`;
};
function estimateImageCost(m) {
  // Estimativa grosseira: preço por pedido + ~1.300 tokens de imagem de saída (o padrão das imagens 1024 px)
  const p = m.pricing || {}, n = (x) => Number(x) || 0;
  const perToken = n(p.image_output) || n(p.completion);
  const est = n(p.request) + perToken * 1300 + n(p.image);
  return est > 0 ? est : null;
}
async function listImageModels() {
  const j = await orOnce('models?output_modalities=image', { method: 'GET', timeout: 20000 });
  return (j.data || [])
    .filter((m) => (m.architecture?.input_modalities || []).includes('image') && (m.architecture?.output_modalities || []).includes('image'))
    .map((m) => ({ id: m.id, name: m.name || m.id, mods: m.architecture.output_modalities, est: estimateImageCost(m), free: /:free$/.test(m.id) }))
    .sort((a, b) => (a.est ?? 99) - (b.est ?? 99));
}

async function orImage(a, notify, job) {
  const pick = settings.orImage;
  const data = await blobToB64(await apiPhoto(a.before));
  const body = (mods) => ({
    model: pick.id,
    messages: [{ role: 'user', content: [
      { type: 'text', text: imageEditPrompt(a) },
      { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${data}` } },
    ] }],
    modalities: mods,
    usage: { include: true },
  });
  const withText = (pick.mods || []).includes('text');
  const tries = withText ? [['image', 'text'], ['image']] : [['image'], ['image', 'text']];
  let j;
  for (let v = 0; v < tries.length; v++) {
    try { j = await orOnce('chat/completions', { body: body(tries[v]), job, timeout: 120000 }); break; } catch (e) {
      if (e.status === 400 && v < tries.length - 1) continue;
      throw e;
    }
  }
  const msg = j.choices?.[0]?.message || {};
  const parts = Array.isArray(msg.content) ? msg.content : [];
  const url = msg.images?.[0]?.image_url?.url || parts.find((x) => x.type === 'image_url')?.image_url?.url;
  if (!url) throw new ApiError('O modelo não devolveu imagem desta vez.', 'noimage');
  const raw = await (await fetch(url)).blob();
  const cost = Number(j.usage?.cost);
  if (Number.isFinite(cost)) settings.setCost(pick.id, cost);
  return { blob: (await compress(raw)).blob, cost: Number.isFinite(cost) ? cost : null, by: pick.name };
}

async function apiImage(a, notify, job) {
  const lines = [];
  if (settings.orKey && settings.orImage) {
    try {
      notify?.(`Gerando com ${settings.orImage.name}…`);
      return await orImage(a, notify, job);
    } catch (e) {
      if (e.kind === 'cancel') throw e;
      if (e.status === 402) e.message = 'Sem créditos no OpenRouter. Adicione em openrouter.ai/settings/credits.';
      lines.push(`OpenRouter (${settings.orImage.id}) → ${e.status ? `HTTP ${e.status}` : e.kind}: ${(e.raw || e.message).slice(0, 200)}`);
      if (!settings.key) { e.detail = `${stampNow()}\n${lines.join('\n')}`; throw e; }
      notify?.('OpenRouter não gerou, tentando o Gemini…');
    }
  }
  try {
    return { blob: await geminiImage(a, notify, job), cost: null, by: 'Gemini' };
  } catch (e) {
    if (lines.length && e.kind !== 'cancel') e.detail = `${stampNow()}\n${lines.join('\n')}\n${(e.detail || '').split('\n').slice(1).join('\n')}`;
    throw e;
  }
}

/* Fila de trabalhos em segundo plano: { stage: 'plan' | 'image', t0 } por ciclo */
const jobs = new Map();
function refreshIfOn(id) {
  if (location.hash !== `#a/${id}`) return;
  const y = scrollY;
  render().then(() => scrollTo(0, y));
}
async function runAuto(id, { plan = true, image = true } = {}) {
  if (jobs.has(id) || !hasAuto()) return;
  const patch = async (p) => { const r = await db.get(id); if (!r) return null; Object.assign(r, p); await db.put(r); return r; };
  try {
    let rec = await db.get(id);
    if (!rec) return;
    if (plan) {
      const job = { stage: 'plan', t0: Date.now(), note: '' };
      jobs.set(id, job);
      refreshIfOn(id);
      try {
        rec = await patch({ ...(await apiPlan(rec, (n) => (job.note = n), job)), planError: null, planErrorDetail: null, sentPlan: true });
        fx.ok();
      } catch (e) {
        if (e.kind === 'cancel') { await patch({ planError: null }); toast('Análise cancelada.'); return; }
        await patch({ planError: e.message, planErrorKind: e.kind, planErrorDetail: e.detail || null });
        fx.del();
        return;
      }
    }
    if (image && rec && !rec.after && hasImgAuto()) {
      const job = { stage: 'image', t0: Date.now(), note: '' };
      jobs.set(id, job);
      refreshIfOn(id);
      try {
        const out = await apiImage(rec, (n) => {
          job.note = n;
          const el = document.querySelector('.gen-overlay .led');
          if (el) el.textContent = n.toUpperCase();
        }, job);
        await patch({ after: out.blob, afterBy: out.by, afterCost: out.cost, imageError: null, imageErrorDetail: null });
        renderDetail.demoed?.delete(id);
        fx.done();
        toast(`Prévia pronta${out.cost != null ? ` · custou ${usd(out.cost)}` : ''}! Arraste a linha para comparar.`, { ms: 5000 });
      } catch (e) {
        if (e.kind === 'cancel') toast('Geração da imagem cancelada.');
        else await patch({ imageError: e.message, imageErrorDetail: e.detail || null });
      }
    }
  } finally {
    jobs.delete(id);
    refreshIfOn(id);
  }
}

function cancelJob(id) {
  const job = jobs.get(id);
  if (!job) return;
  job.cancelled = true;
  job.ctrl?.abort();
}

/* Envia foto + pedido para o app do Gemini (compartilhar, ou copiar e abrir) */
async function shareToGemini(blob, name, text) {
  copyText(text); // sem await: o compartilhamento precisa acontecer logo após o toque
  const file = new File([blob], name, { type: 'image/jpeg' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text });
      toast('Escolha o Gemini. Se o pedido não aparecer, toque no campo e cole.', { ms: 6000 });
      return 'shared';
    } catch (err) {
      if (err.name === 'AbortError') return 'abort';
    }
  }
  const link = document.createElement('a');
  const u = URL.createObjectURL(file);
  link.href = u; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(u), 4000);
  window.open(GEMINI_URL, '_blank');
  toast('Pedido copiado e foto salva. No Gemini, anexe a foto e cole o pedido.', { ms: 7000 });
  return 'fallback';
}

/* =========================================================
   Navegação
   ========================================================= */

const app = $('#app');

async function render() {
  freeUrls();
  app.onclick = app.onchange = app.oninput = null;
  const hash = location.hash.slice(1);
  try {
    if (hash === 'nova') renderNew();
    else if (hash === 'config') renderConfig();
    else if (hash.startsWith('a/')) await renderDetail(hash.slice(2));
    else await renderHome();
    $$('.reveal', app).forEach((el, i) => el.style.setProperty('--d', i));
  } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="panel" style="margin-top:40px;text-align:center"><p>Algo deu errado: ${esc(e.message)}</p><br><a class="btn" href="#">Voltar ao início</a></div>`;
  }
}

function navigate() {
  app.classList.add('enter');
  clearTimeout(navigate.t);
  navigate.t = setTimeout(() => app.classList.remove('enter'), 1600);
  const run = async () => { await render(); window.scrollTo(0, 0); };
  if (document.startViewTransition && !reduceMotion) {
    const vt = document.startViewTransition(run);
    vt.ready.catch(() => {}); vt.finished.catch(() => {}); // transição abortada não é erro
  } else run();
}
window.addEventListener('hashchange', navigate);

/* =========================================================
   Tela: Painel (início)
   ========================================================= */

async function renderHome() {
  const items = (await db.all()).sort((a, b) => b.createdAt - a.createdAt);
  const all = items.flatMap((a) => a.tasks);
  const total = all.length, done = all.filter((t) => t.done).length;
  const pct = total ? done / total : 0;
  const leftMin = all.reduce((s, t) => s + (t.done ? 0 : t.min || 0), 0);
  const resume = items.find((a) => !a.tasks.length || a.tasks.some((t) => !t.done));

  let continueCard = '';
  if (resume) {
    const [, emo, rname] = roomOf(resume.room);
    const n = resume.tasks.length, d = resume.tasks.filter((t) => t.done).length;
    const next = resume.tasks.find((t) => !t.done);
    const sub = jobs.has(resume.id) ? 'Analisando a foto…' : n ? `Etapa ${d + 1} de ${n} · ${next.text}` : 'Falta consultar o Gemini';
    continueCard = `<a class="panel continue reveal" href="#a/${resume.id}">
      <img src="${blobUrl(resume.before)}" alt="">
      <div><span class="label">Continuar</span><strong><span aria-hidden="true">${emo}</span> ${esc(rname)}</strong><small>${esc(sub)}</small></div>
      <span class="go">${ic('chevron')}</span></a>`;
  }

  const cards = items.map((a) => {
    const [, icon, name] = roomOf(a.room);
    const n = a.tasks.length, d = a.tasks.filter((t) => t.done).length;
    const state = jobs.has(a.id) ? 'novo' : !n ? 'novo' : d === n ? 'ok' : 'ativo';
    const label = jobs.has(a.id) ? 'ANALISANDO…' : { novo: hasAuto() ? 'AGUARDANDO ANÁLISE' : 'AGUARDANDO GEMINI', ativo: 'EM ANDAMENTO', ok: 'CONCLUÍDO' }[state];
    const p = n ? d / n : 0;
    return `<a class="cycle-card" href="#a/${a.id}">
      <div class="cc-img"><img src="${blobUrl(a.after || a.before)}" alt="" loading="lazy"><span class="cc-status s-${state}">${label}</span></div>
      <div class="cc-body">
        <div><div class="cc-title"><span aria-hidden="true">${icon}</span> ${esc(name)}</div><div class="cc-meta">${fmtDate(a.createdAt)}${n ? ` · ${d}/${n} ETAPAS` : ''}</div></div>
        <div class="mini-ring">${miniRing(p)}<b>${Math.round(p * 100)}</b></div>
      </div>
    </a>`;
  }).join('');

  const boot = [
    ['Capture', 'Fotografe o cômodo bagunçado'],
    ['Programe', 'Escolha cômodo, tempo e modo'],
    ['Consulte o Gemini', 'Ele cria o plano e a imagem do depois'],
    ['Execute o ciclo', 'Etapa por etapa, com timer de foco'],
  ].map(([t, s], k) => `<div class="panel boot-step reveal"><span class="n" style="--k:${k}">0${k + 1}</span><div><strong>${t}</strong><small>${s}</small></div></div>`).join('');

  app.innerHTML = `
    <header class="statusbar reveal">
      <a class="logo" href="#"><img src="icons/icon-192.png" alt=""><span>CASA<b>EM ORDEM</b></span></a>
      <div class="sb-right"><span class="led small" data-clock>${clockText()}</span>${soundBtn()}<a class="icon-btn" href="#config" aria-label="Configurações">${ic('gear')}</a></div>
    </header>
    <section class="hero reveal ${resume ? 'compact' : ''}">
      <div class="dial" id="homeDial">${ring(0)}
        <div class="dial-center"><div class="led big" id="homePct">${total ? 0 : '--'}</div><div class="unit">% DA CASA EM ORDEM</div></div>
      </div>
      <div class="readouts">
        <div class="readout"><span class="led">${pad(items.length)}</span><small>CICLOS</small></div>
        <div class="readout"><span class="led">${pad(total - done)}</span><small>ETAPAS</small></div>
        <div class="readout"><span class="led">${leftMin ? fmtMin(leftMin) : '--'}</span><small>RESTANTE</small></div>
      </div>
    </section>
    ${continueCard}
    ${hasAuto() ? '' : `<a class="panel auto-banner reveal" href="#config"><span class="bolt">${ic('bolt')}</span><div><strong>Ative o modo automático</strong><small>Com uma chave grátis (OpenRouter ou Gemini), o plano sai em segundos.</small></div>${ic('chevron')}</a>`}
    <a class="btn ${resume ? '' : 'primary glow'} xl reveal" href="#nova">${ic('power')} Iniciar novo ciclo</a>
    ${items.length
      ? `<div class="sec-head reveal"><h2>Seus ciclos</h2><span class="chip-led">${((n) => `${n} ${n === 1 ? 'ATIVO' : 'ATIVOS'}`)(items.filter((a) => a.tasks.some((t) => !t.done)).length)}</span></div>
         <div class="carousel reveal">${cards}</div>`
      : `<div class="boot">${boot}</div>`}`;

  requestAnimationFrame(() => setRing($('#homeDial'), pct));
  if (total) countUp($('#homePct'), Math.round(pct * 100));

  // Inclinação 3D dos cartões ao passar o mouse
  $$('.cycle-card').forEach((card) => {
    card.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const r = card.getBoundingClientRect();
      card.style.setProperty('--ty', `${((e.clientX - r.left) / r.width - 0.5) * 10}deg`);
      card.style.setProperty('--tx', `${((e.clientY - r.top) / r.height - 0.5) * -10}deg`);
    });
    card.addEventListener('pointerleave', () => { card.style.removeProperty('--tx'); card.style.removeProperty('--ty'); });
  });
}

/* =========================================================
   Tela: Programar novo ciclo
   ========================================================= */

function renderNew() {
  const state = { photo: null, room: 0, time: 1, style: 'pratico', rot: 0 };

  app.innerHTML = `
    <header class="topbar reveal">
      <a class="icon-btn" href="#" aria-label="Voltar">${ic('back')}</a>
      <h1><span>Programar ciclo<span class="sub">NOVO PROGRAMA</span></span></h1>
      ${soundBtn()}
    </header>

    <section class="panel viewfinder reveal">
      <label class="vf-area" id="vf">
        <input class="sr-file" type="file" id="photo" accept="image/*">
        <span class="corner tl"></span><span class="corner tr"></span><span class="corner bl"></span><span class="corner br"></span>
        <span class="vf-empty"><span class="cam">${ic('camera')}</span><strong>Capturar cômodo</strong><small>Foto inteira, de um canto, com boa luz</small></span>
      </label>
      <div class="vf-status"><span class="dot" id="vfDot"></span><span class="led small" id="vfStatus">SEM IMAGEM</span></div>
    </section>

    <section class="panel reveal">
      <div class="panel-head"><span class="label">Ambiente</span><span class="led" id="roomLed">${ROOMS[0][2].toUpperCase()}</span></div>
      <div class="knob" id="knob" role="slider" tabindex="0" aria-label="Cômodo" aria-valuemin="0" aria-valuemax="${ROOMS.length - 1}" aria-valuenow="0" aria-valuetext="${ROOMS[0][2]}">
        ${ROOMS.map(([, emo, n], i) => `<button type="button" class="knob-opt${i === 0 ? ' on' : ''}" data-i="${i}" style="--a:${i * 36}deg" aria-label="${esc(n)}" tabindex="-1">${emo}</button>`).join('')}
        <div class="knob-dial" id="dial"></div>
        <div class="knob-face"><span id="knobEmoji">${ROOMS[0][1]}</span></div>
      </div>
      <p class="hint">Gire o seletor ou toque num ícone</p>
    </section>

    <section class="panel reveal">
      <div class="panel-head"><span class="label">Tempo disponível</span><span class="led" id="timeLed">${TIMES[1][1]}</span></div>
      <div class="slider">
        <input type="range" id="time" min="0" max="${TIMES.length - 1}" step="1" value="1" aria-label="Tempo disponível" aria-valuetext="${TIMES[1][0]}" style="--p:25%">
        <div class="notches">${TIMES.map((t, i) => `<span class="${i === 1 ? 'on' : ''}">${t[2]}</span>`).join('')}</div>
      </div>
    </section>

    <section class="panel reveal">
      <div class="panel-head"><span class="label">Modo</span></div>
      <div class="modes" role="radiogroup" aria-label="Estilo">
        ${STYLES.map(([id, n, , emo, sub], i) => `<button type="button" class="mode" role="radio" aria-checked="${i === 0}" data-style="${id}"><span class="mode-led"></span><span class="mode-ic">${ic(emo)}</span><strong>${n}</strong><small>${sub}</small></button>`).join('')}
      </div>
    </section>

    <details class="panel notes reveal">
      <summary><span class="label">Observações <span style="letter-spacing:0;text-transform:none;font-weight:400">· opcional</span></span></summary>
      <textarea id="notes" placeholder="Ex.: as roupas se acumulam na cadeira; não posso comprar móveis; tenho criança pequena"></textarea>
    </details>

    <div class="start reveal">
      <button class="power" id="start" disabled aria-label="Iniciar ciclo">
        <svg class="pring" viewBox="0 0 100 100"><circle class="bg" cx="50" cy="50" r="47"/><circle class="fg" cx="50" cy="50" r="47" pathLength="100"/></svg>
        ${ic('power')}
      </button>
      <p class="hint" id="startHint">Capture uma foto para liberar</p>
    </div>`;

  /* --- Foto --- */
  const vf = $('#vf'), dot = $('#vfDot'), vfStatus = $('#vfStatus'), startBtn = $('#start'), hint = $('#startHint');
  $('#photo').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    dot.className = 'dot busy'; vfStatus.textContent = 'PROCESSANDO…';
    try {
      state.photo = await compress(file);
      $$('img, .vf-empty', vf).forEach((n) => n.remove());
      vf.insertAdjacentHTML('beforeend', `<img src="${blobUrl(state.photo.blob)}" alt="Foto do cômodo">`);
      vf.classList.remove('scanning'); void vf.offsetWidth; vf.classList.add('scanning');
      fx.tap();
      setTimeout(() => {
        dot.className = 'dot on';
        vfStatus.textContent = `IMAGEM PRONTA · ${state.photo.w}×${state.photo.h}`;
        startBtn.disabled = false;
        hint.textContent = 'Toque para iniciar';
        fx.ok();
      }, reduceMotion ? 0 : 1500);
    } catch (err) {
      dot.className = 'dot'; vfStatus.textContent = 'ERRO NA IMAGEM';
      toast(err.message);
    }
  });

  /* --- Seletor giratório --- */
  const knob = $('#knob'), dial = $('#dial'), N = ROOMS.length, STEP = 360 / N;
  const setRoom = (i, silent) => {
    i = ((i % N) + N) % N;
    if (i === state.room && silent !== 'force') return;
    state.room = i;
    $$('.knob-opt', knob).forEach((o, k) => o.classList.toggle('on', k === i));
    $('#roomLed').textContent = ROOMS[i][2].toUpperCase();
    const em = $('#knobEmoji');
    em.textContent = ROOMS[i][1];
    em.classList.remove('pop'); void em.offsetWidth; em.classList.add('pop');
    knob.setAttribute('aria-valuenow', i);
    knob.setAttribute('aria-valuetext', ROOMS[i][2]);
    if (!silent) fx.tick();
  };
  const applyRot = () => dial.style.setProperty('--rot', `${state.rot}deg`);
  const angleOf = (e) => {
    const r = knob.getBoundingClientRect();
    return (Math.atan2(e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2))) * 180) / Math.PI;
  };
  let dragging = false;
  dial.addEventListener('pointerdown', (e) => {
    dragging = true; knob.classList.add('dragging'); dial.setPointerCapture(e.pointerId);
  });
  dial.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    let a = angleOf(e);
    while (a - state.rot > 180) a -= 360;
    while (a - state.rot < -180) a += 360;
    state.rot = a; applyRot();
    setRoom(Math.round(a / STEP));
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false; knob.classList.remove('dragging');
    state.rot = Math.round(state.rot / STEP) * STEP; applyRot();
  };
  dial.addEventListener('pointerup', endDrag);
  dial.addEventListener('pointercancel', endDrag);
  const turnTo = (i) => {
    const d = ((((i - state.room) % N) + N + N / 2) % N) - N / 2;
    state.rot += d * STEP; applyRot(); setRoom(i);
  };
  $$('.knob-opt', knob).forEach((o) => o.addEventListener('click', () => turnTo(+o.dataset.i)));
  knob.addEventListener('keydown', (e) => {
    if (['ArrowRight', 'ArrowUp'].includes(e.key)) { e.preventDefault(); turnTo(state.room + 1); }
    if (['ArrowLeft', 'ArrowDown'].includes(e.key)) { e.preventDefault(); turnTo(state.room - 1); }
  });

  /* --- Tempo --- */
  const time = $('#time');
  time.addEventListener('input', () => {
    const i = +time.value;
    state.time = i;
    time.style.setProperty('--p', `${(i / (TIMES.length - 1)) * 100}%`);
    time.setAttribute('aria-valuetext', TIMES[i][0]);
    $('#timeLed').textContent = TIMES[i][1];
    $$('.notches span').forEach((s, k) => s.classList.toggle('on', k === i));
    fx.tick();
  });

  /* --- Modo --- */
  $$('.mode').forEach((m) => m.addEventListener('click', () => {
    state.style = m.dataset.style;
    $$('.mode').forEach((x) => x.setAttribute('aria-checked', x === m));
    fx.tap();
  }));

  /* --- Iniciar: segurar o botão --- */
  let holdTimer;
  const launch = async () => {
    if (!state.photo || launch.busy) return;
    launch.busy = true;
    clearTimeout(holdTimer);
    const a = {
      id: uid(), createdAt: Date.now(),
      room: ROOMS[state.room][0], time: TIMES[state.time][0], style: state.style, notes: $('#notes').value,
      before: state.photo.blob, w: state.photo.w, h: state.photo.h, after: null,
      diagnosis: '', tip: '', tasks: [], sentPlan: false, sentImage: false,
    };
    await db.put(a);
    navigator.storage?.persist?.();
    if (hasAuto()) runAuto(a.id);
    fx.start();
    startBtn.classList.add('launch');
    setTimeout(() => (location.hash = `a/${a.id}`), reduceMotion ? 0 : 450);
  };
  const cancelHold = () => {
    if (!startBtn.classList.contains('holding') || launch.busy) return;
    clearTimeout(holdTimer);
    startBtn.classList.remove('holding');
    hint.textContent = 'Cancelado. Toque para iniciar';
    fx.tap();
  };
  startBtn.addEventListener('pointerdown', (e) => {
    if (startBtn.disabled) return;
    e.preventDefault();
    if (startBtn.classList.contains('holding')) return cancelHold(); // segundo toque cancela
    startBtn.classList.add('holding');
    hint.textContent = 'Iniciando… toque de novo para cancelar';
    fx.tick();
    holdTimer = setTimeout(launch, 800);
  });
  startBtn.addEventListener('pointercancel', cancelHold);
  startBtn.addEventListener('click', (e) => { if (e.detail === 0) launch(); }); // teclado / leitor de tela
  startBtn.addEventListener('contextmenu', (e) => e.preventDefault());
}

/* =========================================================
   Tela: Configurações
   ========================================================= */

function renderConfig() {
  const m = settings.raw;
  const keyPanel = (k, { title, on, desc, steps, value, note = '' }) => `
    <section class="panel reveal">
      <div class="panel-head"><span class="label">${title}</span>
        <span class="chip-led ${on ? '' : 'off'}">${on ? 'ATIVO' : 'DESLIGADO'}</span></div>
      <p>${desc}</p>
      <ol class="howto">${steps.map((x) => `<li>${x}</li>`).join('')}</ol>
      ${note}
      <div class="key-field">
        <input id="key-${k}" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Cole a chave aqui" value="${esc(value)}" aria-label="${title}">
        <button class="icon-btn" data-act="eye" data-k="${k}" aria-label="Mostrar ou esconder a chave">${ic('eye')}</button>
      </div>
      <div class="row" style="margin-top:12px">
        <button class="btn" data-act="paste-key" data-k="${k}">${ic('paste')} Colar</button>
        <button class="btn primary" data-act="save-key" data-k="${k}">${ic('check')} Testar e salvar</button>
      </div>
      ${on ? `<button class="btn ghost danger block" data-act="remove-key" data-k="${k}" style="margin-top:8px">${ic('trash')} Remover chave deste aparelho</button>` : ''}
    </section>`;

  app.innerHTML = `
    <header class="topbar reveal">
      <a class="icon-btn" href="#" aria-label="Voltar">${ic('back')}</a>
      <h1><span>Configurações<span class="sub">MODO AUTOMÁTICO</span></span></h1>
      ${soundBtn()}
    </header>

    <section class="panel reveal order">
      <span class="label">Como o app monta o plano</span>
      <ol class="flow">
        <li class="${settings.orKey ? 'on' : ''}"><span><b>OpenRouter</b> · modelos gratuitos, tenta primeiro</span></li>
        <li class="${settings.key ? 'on' : ''}"><span><b>Gemini</b> · reserva do plano e imagem do depois</span></li>
        <li class="${settings.orImage ? 'on' : ''}"><span><b>Imagem pelo OpenRouter</b> · modelo pago escolhido por você</span></li>
        <li class="on"><span><b>App do Gemini</b> · sempre disponível, um passo só</span></li>
      </ol>
    </section>

    ${keyPanel('or', {
      title: '1 · Chave do OpenRouter',
      on: !!settings.orKey,
      desc: 'Usa modelos gratuitos de vários fornecedores para ler a foto e montar o programa. Cota gratuita de cerca de 50 análises por dia.',
      steps: [
        'Abra <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener">openrouter.ai/settings/keys</a> e entre (dá para usar a conta Google).',
        'Toque em <b>Create Key</b>. Não precisa de cartão.',
        'Copie a chave (começa com <b>sk-or-</b>) e cole aqui embaixo.',
      ],
      note: '<p class="hint" style="text-align:left;margin:-4px 0 12px">Se aparecer erro de "privacidade", libere os modelos gratuitos em <a href="https://openrouter.ai/settings/privacy" target="_blank" rel="noopener">openrouter.ai/settings/privacy</a>.</p>',
      value: settings.orKey,
    })}

    ${keyPanel('gm', {
      title: '2 · Chave do Gemini',
      on: hasKey(),
      desc: 'Reserva para o plano e única forma automática de gerar a imagem do depois (quando a cota gratuita do Google permite).',
      steps: [
        'Abra <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> e entre com sua conta Google.',
        'Toque em <b>Create API key</b>. Não precisa de cartão.',
        'Copie a chave e cole aqui embaixo.',
      ],
      value: settings.key,
    })}

    <section class="panel reveal" id="imgPanel">
      <div class="panel-head"><span class="label">3 · Imagem do depois (OpenRouter)</span>
        <span class="chip-led ${settings.orImage ? '' : 'off'}">${settings.orImage ? 'ATIVO' : 'DESLIGADO'}</span></div>
      <p>Escolha um modelo pago do OpenRouter para gerar a imagem do depois aqui mesmo. Precisa de créditos na sua conta (US$ 5 a 10 duram centenas de imagens nos modelos baratos).</p>
      <ol class="howto">
        <li>Adicione créditos em <a href="https://openrouter.ai/settings/credits" target="_blank" rel="noopener">openrouter.ai/settings/credits</a>.</li>
        <li>Toque em <b>Buscar modelos</b> e escolha um. Os preços são estimativas; o custo real de cada imagem aparece depois de gerar.</li>
      </ol>
      ${settings.orImage ? `<p class="current-pick">Escolhido: <b>${esc(settings.orImage.name)}</b>${settings.costs[settings.orImage.id] != null ? ` · última imagem custou <b>${usd(settings.costs[settings.orImage.id])}</b>` : ''}</p>` : ''}
      <div class="row"><button class="btn" data-act="list-img" ${settings.orKey ? '' : 'disabled'}>${ic('image')} Buscar modelos</button>
        ${settings.orImage ? `<button class="btn ghost danger" data-act="clear-img">Não usar</button>` : ''}</div>
      ${settings.orKey ? '' : '<p class="hint" style="text-align:left;margin-top:8px">Salve a chave do OpenRouter primeiro.</p>'}
      <div id="imgList"></div>
    </section>

    <section class="panel reveal">
      <span class="label">Bom saber</span>
      <ul class="facts">
        <li>As chaves ficam salvas só neste aparelho. Cada pessoa da família cola as suas, ou as mesmas, dividindo a cota diária gratuita.</li>
        <li>Nos planos gratuitos, os fornecedores podem guardar o que é enviado (as fotos) para melhorar os produtos deles.</li>
        <li>Se nenhuma chave conseguir, o app oferece fazer pelo app do Gemini, em um passo só.</li>
      </ul>
    </section>

    <p class="hint reveal" style="margin-top:18px">Casa em Ordem · versão ${APP_VERSION}</p>

    <details class="panel notes reveal">
      <summary><span class="label">Avançado</span></summary>
      <label class="fld">Modelo do OpenRouter<input id="mOr" value="${esc(settings.orModel)}" autocapitalize="off" spellcheck="false"></label>
      <p class="hint" style="text-align:left;margin-top:6px">Padrão: <b>openrouter/free</b> (escolhe sozinho um modelo gratuito que aceita foto).</p>
      <p class="muted-p" style="margin-top:16px;font-size:.88rem">Gemini: o app pergunta ao Google quais modelos a sua chave pode usar e escolhe os mais novos sozinho. Só preencha abaixo se quiser forçar outros.</p>
      ${settings.found ? `<p class="hint" style="text-align:left;margin-top:8px">Detectados · texto: ${esc(settings.found.text.slice(0, 4).join(', ') || 'nenhum')}<br>imagem: ${esc(settings.found.image.slice(0, 3).join(', ') || 'nenhum')}</p>` : ''}
      <label class="fld">Gemini · texto (opcional)<input id="mText" value="${esc(m.textModel)}" placeholder="automático" autocapitalize="off" spellcheck="false"></label>
      <label class="fld">Gemini · imagem (opcional)<input id="mImage" value="${esc(m.imageModel)}" placeholder="automático" autocapitalize="off" spellcheck="false"></label>
      <p class="hint" style="text-align:left;margin-top:8px">Separe alternativas por vírgula: o app tenta na ordem.</p>
      <div class="row" style="margin-top:12px"><button class="btn" data-act="reset-models">Automático</button><button class="btn" data-act="save-models">Salvar modelos</button></div>
    </details>`;

  app.onclick = async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const k = btn.dataset.k;
    const input = k ? $(`#key-${k}`) : null;
    switch (btn.dataset.act) {
      case 'eye': input.type = input.type === 'password' ? 'text' : 'password'; return;
      case 'paste-key':
        try { input.value = (await navigator.clipboard.readText()).trim(); fx.tap(); }
        catch { input.focus(); toast('Toque e segure no campo e escolha "Colar".'); }
        return;
      case 'save-key': {
        const v = input.value.trim();
        if (!v) return toast('Cole a chave primeiro.');
        btn.disabled = true;
        btn.innerHTML = `<span class="dot busy"></span> Testando…`;
        try {
          if (k === 'or') {
            await orOnce('key', { method: 'GET', key: v, timeout: 15000 });
            settings.orKey = v;
          } else {
            let found = null;
            try { found = await discoverModels(v); } catch (err) { if (err.kind === 'key') throw err; }
            settings.key = v;
            if (found) settings.found = found;
          }
          fx.done();
          toast(`Chave ${k === 'or' ? 'do OpenRouter' : 'do Gemini'} válida!`, { ms: 4000 });
          render();
        } catch (err) {
          fx.del();
          toast(err.kind === 'key' ? 'Chave inválida. Confira se copiou inteira.' : err.message, { ms: 5000 });
          btn.disabled = false;
          btn.innerHTML = `${ic('check')} Testar e salvar`;
        }
        return;
      }
      case 'remove-key':
        if (!confirm('Remover esta chave deste aparelho?')) return;
        if (k === 'or') settings.orKey = ''; else settings.key = '';
        fx.del();
        render();
        return;
      case 'list-img': {
        btn.disabled = true;
        btn.innerHTML = `<span class="dot busy"></span> Buscando…`;
        try {
          const list = await listImageModels();
          const box = $('#imgList');
          if (!list.length) { box.innerHTML = '<p class="hint" style="text-align:left;margin-top:10px">Nenhum modelo de imagem que aceite foto foi encontrado.</p>'; return; }
          const cur = settings.orImage?.id;
          box.innerHTML = `<p class="hint" style="text-align:left;margin:14px 0 8px">${list.length} modelos aceitam foto · do mais barato ao mais caro</p>
            <div class="img-models" role="radiogroup" aria-label="Modelo de imagem">
            ${list.map((m, i) => `<button type="button" class="img-model" role="radio" aria-checked="${m.id === cur}" data-i="${i}">
              <span class="mode-led"></span>
              <strong>${esc(m.name)}</strong>
              <small>${m.free ? 'grátis' : m.est != null ? `~${usd(m.est)} por imagem (estimativa)` : 'preço: veja no site'}${settings.costs[m.id] != null ? ` · real: ${usd(settings.costs[m.id])}` : ''}${/gemini.*image|nano.?banana/i.test(m.id + m.name) ? ' · mais fiel ao cômodo' : ''}</small>
              <code>${esc(m.id)}</code>
            </button>`).join('')}</div>`;
          box.querySelectorAll('.img-model').forEach((b) => b.addEventListener('click', () => {
            const m = list[+b.dataset.i];
            settings.orImage = { id: m.id, name: m.name, mods: m.mods };
            fx.ok();
            toast(`Imagem do depois: ${m.name}`);
            render();
          }));
        } catch (err) {
          toast(err.message, { ms: 5000 });
        } finally {
          btn.disabled = false;
          btn.innerHTML = `${ic('image')} Buscar modelos`;
        }
        return;
      }
      case 'clear-img':
        settings.orImage = null;
        fx.tap();
        render();
        return;
      case 'reset-models':
        settings.setModels('', '');
        settings.orModel = '';
        settings.found = undefined;
        if (hasKey()) { try { settings.found = await discoverModels(); } catch { /* usa a reserva */ } }
        toast('Modelos automáticos restaurados.');
        render();
        return;
      case 'save-models':
        settings.setModels($('#mText').value, $('#mImage').value);
        settings.orModel = $('#mOr').value;
        fx.ok();
        toast('Modelos salvos.');
        return;
    }
  };
}

/* =========================================================
   Tela: Ciclo (detalhe)
   ========================================================= */

let focusTimer = null; // { aid, tid, end, dur, iv }

function stopFocus() {
  if (focusTimer) clearInterval(focusTimer.iv);
  focusTimer = null;
  keepAwake(false);
}

/* Mantém a tela ligada durante o foco, onde o navegador permitir */
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* sem suporte ou negado */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && focusTimer) { keepAwake(true); tickFocus(); }
});

async function renderDetail(id) {
  const a = await db.get(id);
  if (!a) { location.hash = ''; return; }
  const [, icon, name] = roomOf(a.room);
  const hasPlan = a.tasks.length > 0;
  const total = a.tasks.length, done = a.tasks.filter((t) => t.done).length;
  const leftMin = a.tasks.reduce((s, t) => s + (t.done ? 0 : t.min || 0), 0);
  const current = a.tasks.find((t) => !t.done);
  const curIdx = current ? a.tasks.indexOf(current) : -1;
  const timing = focusTimer && focusTimer.aid === a.id && current && focusTimer.tid === current.id;
  const job = jobs.get(a.id);
  const auto = hasAuto() && !a.manual;
  if (focusTimer && !timing && focusTimer.aid === a.id) stopFocus();

  /* Visor da foto / antes e depois */
  const viewer = a.after
    ? `<div class="viewer compare reveal" style="aspect-ratio:${a.w}/${a.h}">
         <img src="${blobUrl(a.before)}" alt="Antes">
         <div class="after" style="clip-path:inset(0 0 0 50%)"><img src="${blobUrl(a.after)}" alt="Depois"></div>
         <div class="handle" style="left:50%"></div>
         <span class="badge">ANTES</span><span class="badge r">DEPOIS</span>
         <input type="range" min="0" max="100" value="50" step="0.1" aria-label="Comparar antes e depois">
       </div>`
    : `<div class="viewer reveal ${job ? 'working' : ''}"><img src="${blobUrl(a.before)}" alt="Foto do cômodo"><span class="badge">ANTES</span>
         ${job?.stage === 'image' ? `<div class="gen-overlay"><span class="dot busy"></span><span class="led small">GERANDO A PRÉVIA DO DEPOIS…</span><button class="ov-cancel" data-act="cancel-job" aria-label="Cancelar geração da imagem">${ic('back')} Cancelar</button></div>` : ''}
         ${hasPlan && !job ? `<button class="btn primary cta" data-act="${hasImgAuto() && !a.imageError ? 'gen-image' : 'goto-preview'}">${ic('spark')} Ver como vai ficar</button>` : ''}</div>`;

  /* Assistente Gemini */
  const pipeHead = `<div class="pipe-head"><span class="gem">${ic('spark')}</span><div><span class="label">Assistente</span><h2>Gemini</h2></div>
    <span class="chip-led ${hasAuto() ? '' : 'off'}" style="margin-left:auto">${hasAuto() ? 'AUTOMÁTICO' : 'PELO APP'}</span></div>`;
  const busy = job ? 'disabled' : '';

  // Sem plano, modo app: uma ida só ao Gemini
  const active = !a.sentPlan ? 1 : 2;
  const stage = (n, isDone, title, desc, body) => `
    <div class="stage ${isDone ? 'done' : ''} ${active === n ? 'active' : ''}" id="stage${n}">
      <span class="node">${isDone ? ic('check') : n}</span>
      <div><h3>${title}</h3><div class="desc">${desc}</div>${body}</div>
    </div>`;
  const manualStages = `
    ${stage(1, a.sentPlan, 'Enviar ao Gemini',
      'Envia a foto com o pedido já copiado: no Gemini, cole e envie. Ele responde com o plano em texto.',
      `<div class="actions"><button class="btn primary" data-act="send-combined">${ic('send')} Enviar foto ao Gemini</button></div>
       <details class="prompt"><summary>Ver o pedido</summary><pre>${esc(combinedPrompt(a))}</pre></details>`)}
    ${stage(2, false, 'Ainda no Gemini, depois volte',
      `<ol class="mini-steps"><li>Toque em <b>Copiar</b> embaixo do plano.</li><li>Responda <b>SIM</b>: ele gera a imagem arrumada. Salve a imagem.</li><li>Volte aqui, cole o texto, escolha a imagem e carregue.</li></ol>`,
      `<div class="actions">
         <textarea id="answer" placeholder="Cole aqui o texto do Gemini"></textarea>
         <div class="row"><button class="btn" data-act="paste">${ic('paste')} Colar texto</button>
           <label class="btn" id="resultPick">${ic('image')} <span>Imagem</span><input class="sr-file" type="file" accept="image/*" id="resultImg"></label></div>
         <button class="btn primary" data-act="load-result">${ic('check')} Carregar resultado</button>
       </div>`)}
    ${hasAuto() ? `<button class="btn ghost block" data-act="auto-plan" style="margin-top:8px">${ic('bolt')} Voltar ao modo automático</button>` : ''}`;

  // Sem plano, modo automático
  const autoSetup = `
    ${a.planError ? `<p class="warn">${ic('alert')}<span>${esc(a.planError)}${['busy', 'quota', 'noquota', 'timeout', 'network', 'model'].includes(a.planErrorKind) ? ' Tentei de novo e com outros modelos, sem sucesso. Aguarde um pouco e tente outra vez, ou faça pelo app do Gemini.' : ''}</span></p>
      ${a.planErrorDetail ? `<details class="prompt"><summary>Detalhes técnicos</summary><pre>${esc(a.planErrorDetail)}</pre></details>` : ''}` : '<p class="muted-p">Esta foto ainda não foi analisada.</p>'}
    <div class="actions"><button class="btn primary" data-act="auto-plan">${ic('bolt')} ${a.planError ? 'Tentar de novo' : 'Analisar agora'}</button>
      <button class="btn" data-act="go-manual">${ic('send')} Fazer pelo app Gemini</button></div>`;

  // Processando
  const processing = `
    <section class="panel console processing reveal" id="console">
      <div class="dial spin">${ring(0.3)}
        <div class="dial-center"><div class="led big" id="elapsed">00</div><div class="unit">SEGUNDOS</div></div></div>
      <div class="now"><span class="label">Modo automático</span><h2 class="now-task">Analisando o ambiente…</h2></div>
      <ul class="proc-steps">
        <li class="ok">${ic('check')} Foto enviada ao Gemini</li>
        <li class="run"><span class="dot busy"></span> <span id="procNote">Lendo o ambiente e montando o programa</span></li>
        <li><span class="dot"></span> Gerar a prévia do depois</li>
      </ul>
      <p class="hint slow" id="slowHint" hidden>Está demorando? O Gemini gratuito às vezes fica congestionado. Você pode cancelar e fazer pelo app do Gemini.</p>
      <div class="row" style="margin-top:14px"><button class="btn" data-act="cancel-job">${ic('back')} Cancelar</button></div>
    </section>`;

  // Com plano: ferramentas
  const tools = `
    <div class="tool" id="stage3">
      <h3>${a.after ? 'Imagem do depois' : 'Ver como vai ficar'}</h3>
      ${a.imageError
        ? `<p class="warn">${ic('alert')}<span>Não deu para gerar a imagem automaticamente: ${esc(a.imageError)} Você pode fazer pelo app do Gemini, em um passo só.</span></p>
           ${a.imageErrorDetail ? `<details class="prompt"><summary>Detalhes técnicos</summary><pre>${esc(a.imageErrorDetail)}</pre></details>` : ''}`
        : `<p>${hasImgAuto() ? `Gere a imagem aqui mesmo${settings.orKey && settings.orImage ? ` (${esc(settings.orImage.name)}${settings.costs[settings.orImage.id] != null ? `, última custou ${usd(settings.costs[settings.orImage.id])}` : ''})` : ''} ou pelo app do Gemini.` : 'Envie a foto ao Gemini, salve a imagem gerada e escolha-a aqui. Para gerar aqui mesmo, escolha um modelo de imagem nas Configurações.'}</p>`}
      ${a.after && a.afterBy ? `<p class="hint" style="text-align:left;margin-top:6px">Imagem atual: ${esc(a.afterBy)}${a.afterCost != null ? ` · ${usd(a.afterCost)}` : ''}</p>` : ''}
      <div class="actions">
        ${hasImgAuto() ? `<button class="btn ${a.imageError || a.after ? '' : 'primary'}" data-act="gen-image" ${busy}>${ic('bolt')} ${a.after ? 'Gerar outra' : 'Gerar automaticamente'}</button>` : ''}
        <button class="btn ${(!hasImgAuto() || a.imageError) && !a.after ? 'primary' : ''}" data-act="send-image-app">${ic('send')} Gerar no app Gemini</button>
        <label class="btn">${ic('image')} ${a.after ? 'Trocar' : 'Escolher'} imagem do depois<input class="sr-file" type="file" accept="image/*" id="afterFile"></label>
      </div>
      <details class="prompt"><summary>Ver o pedido</summary><pre>${esc(imageEditPrompt(a))}</pre></details>
    </div>
    <div class="tool">
      <h3>Refazer o programa</h3>
      <p>Troca as etapas atuais por um plano novo.</p>
      <div class="actions">
        ${hasAuto() ? `<button class="btn" data-act="auto-plan" ${busy}>${ic('reset')} Analisar de novo</button>` : ''}
        <textarea id="answer" placeholder="Ou cole aqui uma resposta do Gemini"></textarea>
        <div class="row"><button class="btn" data-act="paste">${ic('paste')} Colar</button><button class="btn" data-act="parse">Carregar</button></div>
      </div>
    </div>`;

  /* Console do ciclo */
  let consoleHtml = '';
  if (job?.stage === 'plan') {
    consoleHtml = processing;
  } else if (hasPlan && current) {
    const pct = done / total;
    consoleHtml = `
      <section class="panel console reveal ${timing ? 'timing' : ''}" id="console">
        <div class="dial" id="cDial">${ring(timing ? 0 : pct)}
          <div class="dial-center">
            <div class="led big" id="cLed">${timing ? '--:--' : leftMin ? leftMin : `${done}/${total}`}</div>
            <div class="unit" id="cUnit">${timing ? 'FOCO' : leftMin ? 'MIN RESTANTES' : 'ETAPAS'}</div>
          </div>
        </div>
        <div class="now">
          <span class="label">Etapa ${pad(curIdx + 1)} de ${pad(total)}</span>
          <h2 class="now-task" id="nowTask">${esc(current.text)}</h2>
          ${current.min ? `<span class="chip-led">${fmtMin(current.min)}</span>` : ''}
        </div>
        <div class="console-keys">
          <button class="key ${timing ? 'on' : ''}" data-act="focus" aria-pressed="${!!timing}">${ic('timer')}<span>${timing ? 'Parar' : 'Foco'}</span></button>
          <button class="btn primary xl" data-act="complete">${ic('check')} Concluir etapa</button>
          <button class="key" data-act="skip">${ic('skip')}<span>Pular</span></button>
        </div>
      </section>`;
  } else if (hasPlan) {
    consoleHtml = `
      <section class="panel console reveal">
        <div class="done-state">
          <div class="big-check">${ic('check')}</div>
          <span class="label">Ciclo concluído</span>
          <h2 style="margin-top:6px">${esc(name)} em ordem!</h2>
          <p class="hint" style="margin-top:8px">${total} etapas finalizadas</p>
        </div>
        <div class="row" style="margin-top:16px"><button class="btn" data-act="reset">${ic('reset')} Repetir ciclo</button><a class="btn primary" href="#nova">${ic('power')} Novo ciclo</a></div>
      </section>`;
  }

  const program = hasPlan ? `
    ${a.diagnosis || a.tip ? `<section class="panel reading reveal"><span class="label">Leitura do ambiente${a.by ? ` · via ${esc(a.by.replace(/:free$/, ''))}` : ''}</span>
      ${a.diagnosis ? `<p>${esc(a.diagnosis)}</p>` : ''}${a.tip ? `<p class="tip"><b>Para manter:</b> ${esc(a.tip)}</p>` : ''}</section>` : ''}
    <div class="sec-head reveal"><h2>Programa</h2><span class="chip-led">${done}/${total}</span></div>
    <p class="hint reveal" style="text-align:left;margin:-4px 2px 10px">Deslize → para concluir · ← para remover</p>
    <ol class="program reveal">
      ${a.tasks.map((t, i) => `
        <li class="prog ${t.done ? 'done' : ''} ${current && t.id === current.id ? 'current' : ''}" data-id="${t.id}">
          <div class="prog-bg"><span class="bg-ok">${ic('check')}</span><span class="bg-del">${ic('trash')}</span></div>
          <div class="prog-face">
            <button class="prog-check" data-toggle="${t.id}" aria-pressed="${t.done}" aria-label="${t.done ? 'Desmarcar' : 'Concluir'}: ${esc(t.text)}"><span class="box">${ic('check')}</span></button>
            <span class="prog-num">${pad(i + 1)}</span>
            <span class="prog-text">${esc(t.text)}</span>
            ${t.min ? `<span class="prog-min">${fmtMin(t.min)}</span>` : '<span></span>'}
          </div>
        </li>`).join('')}
    </ol>
    <form class="add-task reveal" id="addTask"><input name="t" placeholder="Adicionar etapa" autocomplete="off" aria-label="Nova etapa"><button class="btn" aria-label="Adicionar">${ic('plus')}</button></form>
    <details class="panel gem-box reveal" id="gemBox" style="margin-top:22px" ${a.after || job ? '' : 'open'}><summary>${pipeHead}</summary>${tools}</details>` : '';

  app.innerHTML = `
    <header class="topbar reveal">
      <a class="icon-btn" href="#" aria-label="Voltar">${ic('back')}</a>
      <h1><span><span aria-hidden="true">${icon}</span> ${esc(name)}<span class="sub">${fmtDate(a.createdAt)} · ${esc(a.time.toUpperCase())}</span></span></h1>
      ${soundBtn()}
    </header>
    ${viewer}
    ${job?.stage === 'plan' ? consoleHtml
      : hasPlan ? consoleHtml + program
      : `<section class="panel pipeline reveal">${pipeHead}${auto ? autoSetup : manualStages}</section>`}
    <div style="margin-top:30px;text-align:center"><button class="btn ghost danger" data-act="delete">${ic('trash')} Excluir ciclo</button></div>`;

  if (hasPlan && current && !timing && job?.stage !== 'plan') requestAnimationFrame(() => setRing($('#cDial'), done / total));
  if (job?.stage === 'plan') {
    const tickElapsed = () => {
      const el = $('#elapsed');
      if (!el || !jobs.has(a.id)) return clearInterval(iv);
      el.textContent = pad(Math.floor((Date.now() - job.t0) / 1000));
      if (job.note && $('#procNote')) $('#procNote').textContent = job.note;
      if (Date.now() - job.t0 > 25000 && $('#slowHint')) $('#slowHint').hidden = false;
    };
    const iv = setInterval(tickElapsed, 500);
    tickElapsed();
  }
  if (timing) tickFocus();

  /* --- Comparador antes/depois --- */
  const cmp = $('.compare input[type=range]');
  if (cmp) {
    const setCmp = (v) => {
      const after = $('.compare .after'), handle = $('.compare .handle');
      if (!after || !handle) return false; // saiu da tela no meio da animação
      after.style.clipPath = `inset(0 0 0 ${v}%)`;
      handle.style.left = `${v}%`;
      return true;
    };
    cmp.addEventListener('input', () => setCmp(cmp.value));
    if (!reduceMotion && !renderDetail.demoed?.has(a.id)) {
      (renderDetail.demoed ??= new Set()).add(a.id);
      const keys = [[0, 50], [700, 82], [1500, 18], [2200, 50]];
      const t0 = performance.now();
      const step = (t) => {
        const el = t - t0;
        const k = keys.findIndex(([ms]) => ms > el);
        if (k === -1) { setCmp(50); cmp.value = 50; return; }
        const [m0, v0] = keys[k - 1], [m1, v1] = keys[k];
        const p = (el - m0) / (m1 - m0), e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        const v = v0 + (v1 - v0) * e;
        if (!setCmp(v)) return;
        cmp.value = v;
        requestAnimationFrame(step);
      };
      setTimeout(() => requestAnimationFrame(step), 500);
    }
  }

  /* --- Salvar e redesenhar --- */
  const save = async (patch) => {
    Object.assign(a, patch);
    const fresh = (await db.get(a.id)) || a;
    Object.assign(fresh, patch);
    await db.put(fresh);
    const y = scrollY;
    await render();
    scrollTo(0, y);
  };

  const setDone = async (tid, val) => {
    const t = a.tasks.find((x) => x.id === tid);
    if (!t) return;
    if (focusTimer?.tid === tid) stopFocus();
    t.done = val;
    const all = a.tasks.every((x) => x.done);
    if (val) all ? fx.done() : fx.ok(); else fx.tap();
    await save({ tasks: a.tasks });
    if (val && all) { confetti(); toast('Ciclo concluído! Cômodo em ordem 🎉', { ms: 5000 }); }
    else if (val) {
      $(`.prog[data-id="${tid}"]`)?.classList.add('flash');
      $('#nowTask')?.classList.add('swap');
    }
  };

  const removeTask = async (tid) => {
    const i = a.tasks.findIndex((x) => x.id === tid);
    if (i < 0) return;
    const [removed] = a.tasks.splice(i, 1);
    if (focusTimer?.tid === tid) stopFocus();
    fx.del();
    await save({ tasks: a.tasks });
    toast('Etapa removida', {
      ms: 5000, action: 'Desfazer',
      onAction: async () => {
        const fresh = await db.get(a.id);
        fresh.tasks.splice(i, 0, removed);
        await db.put(fresh);
        render();
      },
    });
  };

  /* --- Demonstra o gesto de deslizar uma única vez --- */
  let nudged = false;
  try { nudged = localStorage.getItem('ceo-nudged') === '1'; } catch { /* ok */ }
  const firstOpen = $('.prog:not(.done)');
  if (!nudged && firstOpen && !reduceMotion) {
    firstOpen.classList.add('nudge');
    try { localStorage.setItem('ceo-nudged', '1'); } catch { /* ok */ }
  }

  /* --- Gestos de deslizar nas etapas --- */
  $$('.prog').forEach((li) => {
    const face = $('.prog-face', li);
    let x0 = 0, y0 = 0, dx = 0, mode = null, armed = false;
    face.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      x0 = e.clientX; y0 = e.clientY; dx = 0; mode = 'pending'; armed = false;
    });
    face.addEventListener('pointermove', (e) => {
      if (!mode) return;
      const mx = e.clientX - x0, my = e.clientY - y0;
      if (mode === 'pending') {
        if (Math.abs(mx) > 10 && Math.abs(mx) > Math.abs(my)) { mode = 'swipe'; li.classList.add('dragging'); face.setPointerCapture(e.pointerId); }
        else if (Math.abs(my) > 10) { mode = null; return; }
        else return;
      }
      dx = mx;
      li.dataset.dir = dx > 0 ? 'r' : 'l';
      face.style.setProperty('--dx', `${dx}px`);
      const nowArmed = Math.abs(dx) > 90;
      if (nowArmed !== armed) { armed = nowArmed; li.toggleAttribute('data-armed', armed); if (armed) fx.tick(); }
    });
    const end = () => {
      if (mode !== 'swipe') { mode = null; return; }
      mode = null; li.classList.remove('dragging');
      if (armed && dx > 0) {
        face.style.setProperty('--dx', '110%');
        const t = a.tasks.find((x) => x.id === li.dataset.id);
        setTimeout(() => setDone(li.dataset.id, !t.done), 180);
      } else if (armed && dx < 0) {
        face.style.setProperty('--dx', '-110%');
        setTimeout(() => removeTask(li.dataset.id), 180);
      } else {
        face.style.setProperty('--dx', '0px');
      }
    };
    face.addEventListener('pointerup', end);
    face.addEventListener('pointercancel', end);
  });

  const photoFile = new File([a.before], `${a.room}.jpg`, { type: 'image/jpeg' });

  /* --- Ações --- */
  app.onclick = async (e) => {
    const tog = e.target.closest('[data-toggle]');
    if (tog) { const t = a.tasks.find((x) => x.id === tog.dataset.toggle); return setDone(t.id, !t.done); }
    const btn = e.target.closest('[data-act]');
    if (!btn) return;

    switch (btn.dataset.act) {
      case 'complete': return current && setDone(current.id, true);
      case 'goto-preview': {
        const box = $('#gemBox');
        if (box) box.open = true;
        renderDetail.picked = null;
        fx.tap();
        $('#stage3')?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
        return;
      }
      case 'skip': {
        if (!current || total < 2) return;
        a.tasks.splice(curIdx, 1); a.tasks.push(current);
        if (focusTimer?.tid === current.id) stopFocus();
        fx.tick();
        await save({ tasks: a.tasks });
        $('#nowTask')?.classList.add('swap');
        return;
      }
      case 'focus': {
        if (timing) { stopFocus(); fx.tap(); return save({}); }
        stopFocus();
        const dur = (current.min || 10) * 60000;
        focusTimer = { aid: a.id, tid: current.id, dur, end: Date.now() + dur, iv: setInterval(tickFocus, 250) };
        keepAwake(true);
        fx.start();
        toast(`Foco de ${fmtMin(current.min || 10)} iniciado. Deixe o app aberto para ouvir o alarme.`, { ms: 4000 });
        return save({});
      }
      case 'reset': {
        a.tasks.forEach((t) => (t.done = false));
        fx.start();
        return save({ tasks: a.tasks });
      }
      case 'send-combined': {
        const r = await shareToGemini(a.before, `${a.room}.jpg`, combinedPrompt(a));
        if (r !== 'abort') await save({ sentPlan: true });
        return;
      }
      case 'send-image-app': {
        await shareToGemini(a.before, `${a.room}.jpg`, imageEditPrompt(a));
        return;
      }
      case 'gen-image': {
        if (!hasImgAuto()) return (location.hash = 'config');
        fx.start();
        runAuto(a.id, { plan: false, image: true });
        window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
        return;
      }
      case 'auto-plan': {
        if (!hasAuto()) return (location.hash = 'config');
        stopFocus();
        fx.start();
        await save({ manual: false, planError: null });
        runAuto(a.id, { plan: true, image: !a.after });
        return;
      }
      case 'cancel-job': {
        cancelJob(a.id);
        fx.tap();
        return;
      }
      case 'go-manual': {
        fx.tap();
        return save({ manual: true });
      }
      case 'load-result': {
        const raw = $('#answer').value.trim();
        const img = renderDetail.picked;
        if (!raw && !img) return toast('Cole o texto e/ou escolha a imagem do Gemini.');
        const patch = {};
        if (raw) {
          const plan = parsePlan(raw);
          if (plan.tasks.length) Object.assign(patch, plan, { sentPlan: true });
          else if (!img) return toast('Não encontrei etapas numeradas. Confira se copiou o texto inteiro.', { ms: 5000 });
          else toast('Imagem salva, mas não encontrei etapas no texto.', { ms: 5000 });
        }
        if (img) { patch.after = img; renderDetail.demoed?.delete(a.id); }
        renderDetail.picked = null;
        fx.start();
        await save(patch);
        if (patch.tasks) toast(`Programa carregado: ${patch.tasks.length} etapas${img ? ' + imagem do depois' : ''}`);
        window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
        return;
      }
      case 'paste': {
        try {
          const txt = await navigator.clipboard.readText();
          if (txt) { $('#answer').value = txt; fx.tap(); } else toast('A área de transferência está vazia.');
        } catch { toast('Toque e segure no campo de texto e escolha "Colar".'); $('#answer').focus(); }
        return;
      }
      case 'parse': {
        const raw = $('#answer').value.trim();
        if (!raw) return toast('Cole a resposta do Gemini primeiro.');
        const plan = parsePlan(raw);
        if (!plan.tasks.length) return toast('Não encontrei etapas numeradas. Confira se colou a resposta inteira.', { ms: 5000 });
        stopFocus();
        fx.start();
        await save({ ...plan, sentPlan: true });
        toast(`Programa carregado: ${plan.tasks.length} etapas`);
        $('#console')?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
        return;
      }
      case 'delete': {
        if (!confirm('Excluir este ciclo e as fotos dele?')) return;
        if (focusTimer?.aid === a.id) stopFocus();
        fx.del();
        await db.del(a.id);
        location.hash = '';
        return;
      }
    }
  };

  renderDetail.picked = null;
  app.onchange = async (e) => {
    if (e.target.id === 'resultImg' && e.target.files[0]) {
      try {
        renderDetail.picked = (await compress(e.target.files[0])).blob;
        const lbl = $('#resultPick');
        lbl.classList.add('picked');
        lbl.querySelector('span').textContent = 'Imagem ✓';
        fx.tap();
      } catch (err) { toast(err.message); }
      return;
    }
    if (e.target.id === 'afterFile' && e.target.files[0]) {
      try {
        const { blob } = await compress(e.target.files[0]);
        renderDetail.demoed?.delete(a.id);
        fx.ok();
        await save({ after: blob, afterBy: null, afterCost: null });
        window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
        toast('Arraste a linha para comparar o antes e o depois.');
      } catch (err) { toast(err.message); }
    }
  };

  $('#addTask')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = e.target.t.value.trim();
    if (!text) return;
    fx.tap();
    save({ tasks: [...a.tasks, { id: uid(), text, min: null, done: false }] });
  });
}

/* Atualiza o visor durante o modo foco */
function tickFocus() {
  if (!focusTimer) return;
  const left = Math.max(0, focusTimer.end - Date.now());
  const led = $('#cLed'), dialEl = $('#cDial');
  if (led && $('#console.timing')) {
    const s = Math.ceil(left / 1000);
    led.textContent = `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
    setRing(dialEl, 1 - left / focusTimer.dur);
  }
  if (left <= 0) {
    const { aid, tid } = focusTimer;
    stopFocus();
    fx.alarm();
    toast('⏰ Tempo! Terminou esta etapa?', {
      ms: 10000, action: 'Concluir',
      onAction: async () => {
        const rec = await db.get(aid);
        const t = rec?.tasks.find((x) => x.id === tid);
        if (t) { t.done = true; await db.put(rec); fx.ok(); render(); }
      },
    });
    if (location.hash === `#a/${aid}`) render();
  }
}

/* =========================================================
   Início
   ========================================================= */

navigate();
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  // Quando uma versão nova assume, recarrega uma vez para usá-la
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then((reg) => reg.update())
    .catch(() => {});
}

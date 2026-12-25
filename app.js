// The page around the model: views, sliders, names, the card of a chosen piece, the download.
import { VIEWS, LABELS, RULER, describe } from './content.js';
import { createEngine, download } from './engine.js';

const $ = id => document.getElementById(id), stage = $('stage'), canvas = $('view'), calm = matchMedia('(prefers-reduced-motion: reduce)'), phone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820;
const MODEL = { url: 'parthenon.glb', size: 7500260 };
const now = { view: VIEWS[0].id, hour: VIEWS[0].hour, cut: 0, apart: 0, names: false, paint: false, person: false };
let engine = null, ready = false, chosen = null, hintId = 0;

// ---- strip of views -----------------------------------------------------------------------
for (const v of VIEWS) { const a = document.createElement('a'), i = document.createElement('img'); a.href = '#' + v.id; a.dataset.id = v.id; i.src = `thumbs/${v.id}.jpg`; i.alt = ''; i.loading = 'lazy'; i.width = 116; i.height = 72; a.append(i, v.name); $('strip').append(a); }
$('strip').addEventListener('click', e => { const a = e.target.closest('a'); if (!a) return; e.preventDefault(); if (location.hash.slice(1) !== a.dataset.id) history.replaceState(null, '', '#' + a.dataset.id); show(a.dataset.id); });
$('strip').addEventListener('keydown', e => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; const all = [...$('strip').children], n = all[all.indexOf(document.activeElement) + d]; if (n) { e.preventDefault(); n.focus(); } });
$('strip').addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); $('strip').scrollLeft += e.deltaY; } }, { passive: false });
addEventListener('hashchange', () => { const id = location.hash.slice(1); if (VIEWS.some(v => v.id === id)) show(id); });

function tell(v) {
  $('info').children[0].textContent = v.title; $('info').children[1].textContent = v.text;
  for (const a of $('strip').children) { const on = a.dataset.id === v.id; a.setAttribute('aria-current', on); if (on) { const s = $('strip'), x = a.offsetLeft - s.offsetLeft - (s.clientWidth - a.offsetWidth) / 2; s.scrollTo({ left: x, behavior: calm.matches || !ready ? 'auto' : 'smooth' }); } }
}
function show(id, instant = false) {
  const v = VIEWS.find(q => q.id === id) || VIEWS[0]; now.view = v.id; tell(v); forget(); if (!engine) return;
  engine.go(v, instant || calm.matches); glide({ hour: v.hour, cut: v.cut || 0, apart: v.apart || 0 }, instant || calm.matches ? 0 : 1500);
}

// ---- sliders and switches --------------------------------------------------------------------
const clock = h => { const m = Math.round(h * 60 / 5) * 5; return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; }, metres = m => m.toLocaleString('el-GR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' μ.';
function paint() {
  for (const [id, val, lo, hi, text] of [['hour', now.hour, 7, 20, clock(now.hour)], ['cut', now.cut, 0, 1, now.cut > 0.995 ? 'στον άξονα' : now.cut > 0 ? metres(17.3 * (1 - now.cut)) + ' από τον άξονα' : 'κλειστή'], ['apart', now.apart, 0, 1, now.apart > 0 ? 'στέγη στα +' + metres(26.5 * now.apart) : 'κλειστός']]) { const el = $(id); if (document.activeElement !== el || Math.abs(el.value - val) > 0.01) el.value = val; el.style.setProperty('--p', (val - lo) / (hi - lo) * 100 + '%'); el.setAttribute('aria-valuetext', text); $(id + '-out').textContent = text; }
  for (const k of ['names', 'paint', 'person']) $('t-' + k).setAttribute('aria-pressed', now[k]);
}
let glideId = 0;
function glide(to, ms) { // moves light, section and layers together with the camera
  cancelAnimationFrame(glideId); const from = { hour: now.hour, cut: now.cut, apart: now.apart }, t0 = performance.now(), step = t => { const k = ms ? Math.min(1, Math.max(0, (t - t0) / ms)) : 1, e = k * k * (3 - 2 * k); for (const q of Object.keys(to)) set(q, from[q] + (to[q] - from[q]) * e); paint(); if (k < 1) glideId = requestAnimationFrame(step); }; step(t0);
}
function set(key, v) { if (key === 'cut' && v < 0.004) v = 0; if (now[key] === v && engine?.applied?.[key] === v) return; now[key] = v; if (!engine) return; (engine.applied ||= {})[key] = v; if (key === 'hour') engine.setHour(v); if (key === 'cut') engine.setCut(v); if (key === 'apart') engine.setApart(v); }
for (const k of ['hour', 'cut', 'apart']) $(k).addEventListener('input', e => {
  cancelAnimationFrame(glideId); const v = +e.target.value, first = k !== 'hour' && now[k] === 0 && v > 0; forget(); set(k, v); paint();
  if (first && engine) { const view = VIEWS.find(q => q.id === (k === 'cut' ? 'tomi' : 'se-meri')); if (now.view !== view.id) { now.view = view.id; tell(view); engine.go(view, calm.matches); } }
});
$('controls').addEventListener('submit', e => e.preventDefault());
$('t-names').onclick = () => { now.names = !now.names; paint(); labels(); };
$('t-paint').onclick = () => { now.paint = !now.paint; paint(); engine?.setPaint(now.paint ? 1 : 0); };
$('t-person').onclick = () => { now.person = !now.person; paint(); engine?.setPerson(now.person); };

// ---- names drawn on the model ------------------------------------------------------------------
const NS = 'http://www.w3.org/2000/svg', svg = $('names').querySelector('svg'), pool = [], rule = document.createElementNS(NS, 'path'); svg.append(rule);
const widths = new Map(), widthOf = (el, text) => { const key = (innerWidth <= 480) + text; if (!widths.has(key)) { const w = el.offsetWidth; if (!w || document.fonts.status !== 'loaded') return w || 80; widths.set(key, w); } return widths.get(key); };
function labels() {
  const [W, H] = ready ? engine.size : [1, 1], k = Math.min(1, Math.max(0.42, W / 1000)), still = ready && !engine.moving, list = [], add = (text, p, dx, dy) => { if (p.front && p.x > 0 && p.y > 0 && p.x < W && p.y < H) list.push({ text, p, x: p.x + dx * k, y: p.y + dy * k }); };
  if (still && now.names) for (const [text, at, off, layer = 0, small = 1] of LABELS[now.view] || []) if (W >= 560 || small) add(text, engine.project(at, layer), off[0], off[1]);
  const r = still && !now.apart && RULER[now.view], ends = r ? [r.from, r.to, r.foot, r.top].map(q => engine.project(q)) : [], drawn = r && ends.every(q => q.front); rule.style.display = drawn ? '' : 'none';
  if (drawn) { const [a, b, f, t] = ends; rule.setAttribute('d', `M${a.x},${a.y}L${b.x},${b.y}M${f.x - 7},${f.y}h14M${f.x},${f.y}V${t.y}M${t.x - 7},${t.y}h14`); add(r.line, { x: (a.x * 3 + b.x) / 4, y: (a.y * 3 + b.y) / 4, front: true }, 120, 74); add(r.rise, t, -150, -34); }
  list.forEach((q, n) => { q.el = pool[n] ||= make(); if (q.el.s.textContent !== q.text) q.el.s.textContent = q.text; q.w = widthOf(q.el.s, q.text); q.h = 23; }); spread(list, W, H);
  for (const { el, p, x, y, w, h } of list) { el.s.style.transform = `translate(${x - w / 2}px,${y - h / 2}px)`; el.s.style.visibility = 'visible'; for (const [c, v] of [['x1', p.x], ['y1', p.y], ['x2', x], ['y2', y]]) el.l.setAttribute(c, v); el.c.setAttribute('cx', p.x); el.c.setAttribute('cy', p.y); el.l.style.display = el.c.style.display = ''; }
  for (const el of pool.slice(list.length)) { el.s.style.visibility = 'hidden'; el.l.style.display = el.c.style.display = 'none'; }
}
function spread(list, W, H) { // keeps the names off each other, off the edges and off the buttons
  for (let turn = 0, moved = true; moved && turn < 40; turn++) {
    moved = false;
    for (const a of list) { const { x, y } = a; a.y = Math.min(H - 8 - a.h / 2, Math.max(8 + a.h / 2, y)); const right = a.y + a.h / 2 > H - 156 ? W - 64 : W - 8; a.x = Math.min(right - a.w / 2, Math.max(8 + a.w / 2, x)); moved ||= Math.abs(a.x - x) + Math.abs(a.y - y) > 0.5; }
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { const a = list[i], b = list[j], dx = b.x - a.x, dy = b.y - a.y, ox = (a.w + b.w) / 2 + 6 - Math.abs(dx), oy = (a.h + b.h) / 2 + 6 - Math.abs(dy); if (ox <= 0 || oy <= 0) continue; moved = true; if (oy <= ox) { const s = (dy < 0 ? -0.5 : 0.5) * (oy + 0.5); a.y -= s; b.y += s; } else { const s = (dx < 0 ? -0.5 : 0.5) * (ox + 0.5); a.x -= s; b.x += s; } }
  }
}
function make() { const s = document.createElement('span'), l = document.createElementNS(NS, 'line'), c = document.createElementNS(NS, 'circle'); c.setAttribute('r', 3); svg.append(l, c); $('names').append(s); return { s, l, c }; }

// ---- touching a piece --------------------------------------------------------------------------------
let down = null;
canvas.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
for (const type of ['pointerdown', 'keydown']) $('app').addEventListener(type, () => { clearTimeout(hintId); $('hint').classList.remove('show'); });
canvas.addEventListener('pointerup', e => { if (!down || !ready) return; const still = Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6 && performance.now() - down.t < 450; down = null; if (still) ask(e); });
canvas.addEventListener('dblclick', () => { if (chosen) closer(); });
function ask(e) {
  const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, hit = engine.pick(x, y); if (!hit) return forget();
  chosen = hit; engine.setMark(hit); const d = describe(hit), t = $('tip'); t.children[1].textContent = d.title; t.children[2].textContent = d.text; t.hidden = false;
  const w = t.offsetWidth, h = t.offsetHeight, W = r.width, H = r.height; t.style.transform = W < 560 ? `translate(${(W - w) / 2}px,${H - h - 10}px)` : `translate(${Math.round(x + 24 + w < W - 8 ? x + 24 : Math.max(8, x - 24 - w))}px,${Math.round(Math.min(H - h - 10, Math.max(10, y - h / 2)))}px)`; $('tools').style.visibility = W < 560 ? 'hidden' : '';
}
function forget() { if (chosen) engine?.setMark(null); chosen = null; $('tip').hidden = true; $('tools').style.visibility = ''; }
function closer() { const h = chosen; forget(); if (h) engine.approach(h.point, Math.max(1.6, Math.min(h.distance * 0.42, h.b.C[4 * h.i + 3] * 4.2))); }
$('tip-shut').onclick = forget; $('tip-near').onclick = closer;
$('zoom-in').onclick = () => engine?.nudge(0, 0, 0.8); $('zoom-out').onclick = () => engine?.nudge(0, 0, 1.25);
$('wide').onclick = () => { const on = $('app').classList.toggle('wide'); $('wide').setAttribute('aria-pressed', on); };
canvas.addEventListener('keydown', e => { const k = { ArrowLeft: [-0.09, 0], ArrowRight: [0.09, 0], ArrowUp: [0, -0.06], ArrowDown: [0, 0.06], '+': [0, 0, 0.88], '=': [0, 0, 0.88], '-': [0, 0, 1.14] }[e.key]; if (e.key === 'Escape') forget(); if (k && engine) { e.preventDefault(); engine.nudge(...k); } });

// ---- start -------------------------------------------------------------------------------------------------
const wait = t => { $('wait-text').textContent = t; };
async function start(kept) {
  if (kept?.view) Object.assign(now, kept); const wanted = location.hash.slice(1); if (!kept?.view && VIEWS.some(v => v.id === wanted)) now.view = wanted; const v = VIEWS.find(q => q.id === now.view) || VIEWS[0]; if (!kept?.view) { now.hour = v.hour; now.cut = v.cut || 0; now.apart = v.apart || 0; } tell(v); paint();
  try { engine = createEngine(canvas, { phone, onFrame: labels }); } catch { wait('Αυτός ο browser δεν μπορεί να δείξει 3D γραφικά. Δοκίμασε άλλον browser ή συσκευή.'); $('wait-bar').hidden = true; return; }
  const fit = () => engine.resize(stage.clientWidth, stage.clientHeight), ro = new ResizeObserver(fit); ro.observe(stage); fit();
  try {
    const [bytes, texture] = await Promise.all([download(MODEL.url, MODEL.size, p => { $('wait-bar').value = p * 0.94; wait(`Φορτώνει το μοντέλο, ${Math.round(p * 100)}%`); }), fetch('marmaro.jpg').then(r => r.blob()).then(b => createImageBitmap(b))]);
    wait('Στήνεται ο ναός'); await new Promise(r => setTimeout(r, 30)); await engine.load(bytes, texture);
  } catch (e) { console.error(e); wait('Το μοντέλο δεν φορτώθηκε. Έλεγξε τη σύνδεση και άνοιξε ξανά τη σελίδα.'); $('wait-bar').hidden = true; return; }
  ready = true; engine.go(kept?.eye ? { ...v, eye: kept.eye, look: kept.look } : v, true); for (const k of ['hour', 'cut', 'apart']) { const x = now[k]; now[k] = NaN; set(k, x); } engine.setPaint(now.paint ? 1 : 0); engine.setPerson(now.person); paint(); $('wait-bar').value = 1; stage.classList.add('on'); hintId = setTimeout(() => { $('hint').classList.add('show'); hintId = setTimeout(() => $('hint').classList.remove('show'), 8000); }, 700); $('poster').alt = ''; window.parthenon = { engine, now, show, set, paint, labels };
}
start();

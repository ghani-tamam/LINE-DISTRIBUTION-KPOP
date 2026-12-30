'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const canvas = $('#stage'), ctx = canvas.getContext('2d');
const KEY = 'ldm.saved.v2', DRAFT = 'ldm.draft.v3';
const PALETTE = ['#ff4d94','#00e5ff','#ffdd00','#00ff66','#ff8a00','#2f8bff','#ff4444','#adff2f','#2ee6c5','#ffffff'];
const FONTS = {
  modern:'Outfit,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif',
  rounded:'ui-rounded,"SF Pro Rounded",Nunito,"Trebuchet MS",sans-serif',
  serif:'Georgia,"Times New Roman",serif',
  mono:'ui-monospace,Menlo,Consolas,monospace',
  condensed:'"Arial Narrow","Roboto Condensed","Avenir Next Condensed",sans-serif-condensed,sans-serif'
};
const uid = () => Math.random().toString(36).slice(2, 9);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = t => { const d = Math.round(t * 10) / 10, m = Math.floor(d / 60); return m + ':' + (d - m * 60).toFixed(1).padStart(4, '0'); };

/* ---------- State ---------- */
function blankProject() {
  return {
    title:'', artist:'', duration:60,
    titleColor:'#adff2f', textColor:'#ffffff', glowColor:'#adff2f', glow:true,
    sort:true, hideUnsung:false, hideMic:false, hidePct:false, adlib:true,
    fontScale:1, elemScale:1, aspect:'9:16', chart:'donut', font:'modern',
    bg1:'#000000', bg2:'#000000', border:'#8a8a8a',
    logo:'', logoPos:'tr', logoSize:.13, cols:'1', verdict:true, result:true, avatarShape:'circle', ring:true, videoBg:true, dim:.5, borderOn:true,
    members:[], segments:[]
  };
}

/* Validasi data dari file/localStorage supaya proyek rusak tidak membuat error */
function sanitize(raw) {
  if (!raw || !Array.isArray(raw.members) || !Array.isArray(raw.segments)) throw new Error('Format proyek tidak dikenali');
  const d = blankProject(), p = {};
  const color = (v, f) => /^#[0-9a-f]{6}$/i.test(v) ? v : f;
  const num = (v, f, a, b) => Number.isFinite(+v) ? clamp(+v, a, b) : f;
  for (const k of ['title','artist']) p[k] = String(raw[k] ?? d[k]).slice(0, 80);
  for (const k of ['titleColor','textColor','glowColor','bg1','bg2','border']) p[k] = color(raw[k], d[k]);
  for (const k of ['glow','sort','hideUnsung','hideMic','hidePct','adlib','ring','videoBg','borderOn','verdict','result']) p[k] = typeof raw[k] === 'boolean' ? raw[k] : d[k];
  p.duration = num(raw.duration, 60, 1, 3600);
  p.fontScale = num(raw.fontScale, 1, .7, 1.4);
  p.elemScale = num(raw.elemScale, 1, .6, 1.3);
  p.aspect = raw.aspect === '16:9' ? '16:9' : '9:16';
  p.chart = ['donut','bar','ring','list'].includes(raw.chart) ? raw.chart : 'donut';
  p.font = Object.hasOwn(FONTS, raw.font) ? raw.font : 'modern';
  p.logo = /^data:image\//i.test(String(raw.logo || '')) ? String(raw.logo) : '';
  p.logoPos = ['tl','tr','donut','mark'].includes(raw.logoPos) ? raw.logoPos : 'tr';
  p.logoSize = num(raw.logoSize, .13, .07, .3);
  p.cols = ['auto','1','2'].includes(raw.cols) ? raw.cols : '1';
  p.avatarShape = raw.avatarShape === 'square' ? 'square' : 'circle';
  p.dim = num(raw.dim, .5, 0, .9);
  const seen = new Set();
  p.members = raw.members.slice(0, 16).map((m, i) => {
    let id = /^[\w-]{1,20}$/.test(m?.id) && m.id !== 'all' && !seen.has(m.id) ? m.id : uid();
    seen.add(id);
    const pic = v => /^(data:image\/|https?:\/\/)/i.test(String(v || '')) ? String(v) : '';
    const c = color(m?.color, PALETTE[i % PALETTE.length]);
    return { id, name:String(m?.name ?? '').slice(0, 30), role:String(m?.role ?? '').slice(0, 30),
             color:c, glow:color(m?.glow, c), avatar:pic(m?.avatar), avatar2:pic(m?.avatar2) };
  });
  p.segments = raw.segments.slice(0, 2000).filter(s => s && (s.m === 'all' || seen.has(s.m))).map(s => {
    const start = num(s.start, 0, 0, 3600);
    return { id:uid(), m:s.m, start, end:num(s.end, start + 1, start, 3600),
             label:['','lead','adlib','all'].includes(s.label) ? s.label : '' };
  });
  return p;
}

const store = {
  get(k) { try { const v = localStorage.getItem(k); return v ? sanitize(JSON.parse(v)) : null; } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } }
};
let P = store.get(DRAFT) || blankProject();
let selected = null;
let draftTimer;

function saveDraft() { clearTimeout(draftTimer); draftTimer = setTimeout(() => store.set(DRAFT, P), 500); }
function changed() { saveDraft(); renderChips(); renderTimeline(); renderSegList(); }

let toastTimer;
function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), 2600);
}

/* ---------- Audio & jam ---------- */
const audio = document.createElement('video'); // satu elemen untuk audio maupun video
audio.preload = 'auto'; audio.playsInline = true;
audio.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:0;top:0';
document.body.appendChild(audio);
let media = null, hasAudio = false, audioUrl = '', vTime = 0, vPlaying = false, vLast = 0;

const now = () => hasAudio ? audio.currentTime : vTime;
const duration = () => hasAudio && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : P.duration;
const playing = () => hasAudio ? !audio.paused : vPlaying;

async function play() {
  hideResult();
  if (now() >= duration() - .05) seek(0);
  if (hasAudio) {
    try { if (actx) await actx.resume(); await audio.play(); }
    catch { toast('Audio tidak bisa diputar'); }
  } else { vPlaying = true; vLast = performance.now(); }
}
function pause() { if (hasAudio) audio.pause(); vPlaying = false; }
function seek(t) {
  t = clamp(t, 0, duration());
  if (hasAudio) { try { audio.currentTime = t; } catch {} }
  vTime = t;
}
function stop() { releaseAll(); pause(); seek(0); if (recorder) stopRecording(); }

function setAudio(blob, label) {
  releaseAll(); pause();
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  media = { blob, label };
  audioUrl = URL.createObjectURL(blob);
  audio.src = audioUrl; hasAudio = true; vTime = 0;
  $('#audioName').textContent = label;
}
function clearAudio() {
  media = null;
  pause(); audio.removeAttribute('src'); audio.load(); hasAudio = false; vTime = 0;
  $('#audioName').textContent = 'Belum ada audio. Timeline tetap bisa diputar tanpa suara.';
}
audio.addEventListener('loadedmetadata', () => {
  if (Number.isFinite(audio.duration) && audio.duration > 0) { P.duration = audio.duration; changed(); }
  if (audio.videoWidth) { audio.currentTime = .001; toast('Video dipakai sebagai latar ✓'); }
});
audio.addEventListener('error', () => { if (hasAudio) { clearAudio(); toast('File tidak bisa diputar di browser ini. Coba MP4 (H.264) atau MP3.'); } });

/* ---------- Perhitungan distribusi ---------- */
function compute(t) {
  const segs = P.segments.filter(s => P.adlib || s.label !== 'adlib');
  const rows = P.members.map((m, index) => {
    const mine = segs.filter(s => s.m === m.id || s.m === 'all' || s.label === 'all').sort((a, b) => a.start - b.start);
    let secs = 0, covered = 0, active = null;
    for (const s of mine) {
      const end = Math.min(s.end, t);
      if (end > Math.max(s.start, covered)) { secs += end - Math.max(s.start, covered); covered = end; }
      if (t >= s.start && t < s.end) active = s;
    }
    return { m, index, secs, active };
  });
  const total = rows.reduce((a, r) => a + r.secs, 0);
  rows.forEach(r => r.pct = total ? r.secs / total * 100 : 0);
  return rows;
}

/* ---------- Gambar stage ---------- */
const images = new Map();
function getImage(src) {
  if (!src) return null;
  let e = images.get(src);
  if (!e) {
    const img = new Image();
    e = { img, ok:false }; images.set(src, e);
    if (/^https?:/i.test(src)) img.crossOrigin = 'anonymous'; // wajib agar PNG/video tetap bisa diekspor
    img.onload = () => { e.ok = true; renderMembers(); };
    img.onerror = () => toast('Gambar gagal dimuat (server mungkin menolak CORS). Coba upload file.');
    img.src = src;
  }
  return e.ok ? e.img : null;
}

const anim = new Map(); // posisi halus per member
const ease = (key, target, k) => {
  const cur = anim.has(key) ? anim.get(key) : target;
  const next = cur + (target - cur) * k; anim.set(key, next); return next;
};
const font = (size, weight = 700) => `${weight} ${Math.round(size)}px ${FONTS[P.font]}`;
function text(str, x, y, { size = 30, weight = 700, color = P.textColor, align = 'left', max, glow } = {}) {
  ctx.font = font(size, weight);
  if (max) {
    const w = ctx.measureText(str).width;
    if (w > max) { size = Math.max(size * .65, size * max / w); ctx.font = font(size, weight); }
    if (ctx.measureText(str).width > max) {
      const chars = [...str];
      while (chars.length && ctx.measureText(chars.join('') + '…').width > max) chars.pop();
      str = chars.join('') + '…';
    }
  }
  ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillStyle = color;
  if (glow) { ctx.shadowColor = glow; ctx.shadowBlur = 24; }
  ctx.fillText(str, x, y);
  ctx.shadowBlur = 0;
}
function box(x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath(); ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function shape(x, y, r) {
  if (P.avatarShape === 'square') box(x - r, y - r, r * 2, r * 2, r * .28);
  else { ctx.beginPath(); ctx.arc(x, y, r, 0, 7); }
}
function avatar(m, x, y, r, active, pulse) {
  const off = active ? r * .14 + pulse * 4 : r * .09;
  ctx.save(); ctx.globalAlpha = active ? 1 : .6;
  if (active) { ctx.shadowColor = m.glow || m.color; ctx.shadowBlur = 30; }
  shape(x + off, y + off, r + 7); ctx.fillStyle = m.color; ctx.fill(); ctx.restore();
  shape(x, y, r + 5); ctx.strokeStyle = '#3a3a3a'; ctx.lineWidth = 8; ctx.stroke();
  if (active && P.ring) {
    shape(x, y, r + 8 + pulse * 3); ctx.strokeStyle = m.color; ctx.lineWidth = 7;
    ctx.shadowColor = m.glow || m.color; ctx.shadowBlur = 26; ctx.stroke(); ctx.shadowBlur = 0;
  }
  ctx.save(); shape(x, y, r); ctx.clip();
  ctx.fillStyle = m.color; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  const img = (active && m.avatar2 && getImage(m.avatar2)) || getImage(m.avatar);
  if (img && img.width) {
    const s = Math.min(img.width, img.height);
    ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, x - r, y - r, r * 2, r * 2);
  } else text(([...m.name.trim()][0] || '').toUpperCase(), x, y + r * .05, { size:r, weight:900, color:'#000', align:'center' });
  ctx.restore();
}
function mic(x, y, s, color) {
  ctx.save(); ctx.translate(x, y); ctx.strokeStyle = ctx.fillStyle = color; ctx.lineWidth = s * .11; ctx.lineCap = 'round';
  box(-s * .18, -s * .5, s * .36, s * .62, s * .18); ctx.fill();
  ctx.beginPath(); ctx.arc(0, -s * .08, s * .34, 0, Math.PI); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, s * .26); ctx.lineTo(0, s * .46); ctx.moveTo(-s * .2, s * .48); ctx.lineTo(s * .2, s * .48); ctx.stroke();
  ctx.restore();
}

function drawDonut(rows, b, t, ring) {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, R = Math.min(b.w, b.h) / 2 - 20;
  const fs = P.fontScale;
  ctx.lineCap = 'butt';
  const arc = (r, a, z, color, width, glow) => {
    if (z <= a) return;
    ctx.beginPath(); ctx.arc(cx, cy, r, a, z); ctx.strokeStyle = color; ctx.lineWidth = width;
    if (glow) { ctx.shadowColor = color; ctx.shadowBlur = 30; }
    ctx.stroke(); ctx.shadowBlur = 0;
  };
  const top = -Math.PI / 2;
  let inner;
  if (ring) {
    const step = R * .62 / Math.max(rows.length, 1), w = Math.min(step * .72, 46);
    rows.forEach((r, i) => {
      const rad = R - w / 2 - i * step;
      arc(rad, 0, Math.PI * 2, '#ffffff12', w);
      arc(rad, top, top + Math.PI * 2 * ease('r' + r.m.id, r.pct / 100, .2), r.m.color, w, r.active);
    });
    inner = R - Math.max(rows.length, 1) * step;
  } else {
    const w = R * .3;
    arc(R - w / 2, 0, Math.PI * 2, '#ffffff12', w);
    let a = top;
    const none = !rows.some(r => r.secs > 0); // sebelum ada yang menyanyi: irisan sama besar
    if (none) rows.forEach((r, i) => arc(R - w / 2, top + i / rows.length * Math.PI * 2, top + (i + 1) / rows.length * Math.PI * 2, r.m.color, w));
    for (const r of rows) {
      const span = r.pct / 100 * Math.PI * 2;
      const gap = span > .04 ? .008 : 0;
      arc(R - w / 2, a + gap, a + span - gap, r.m.color, r.active ? w + 22 : w, r.active);
      if (!P.hidePct && span > .3) {
        const mid = a + span / 2;
        text(Math.round(r.pct) + '%', cx + Math.cos(mid) * (R - w / 2), cy + Math.sin(mid) * (R - w / 2), { size:28 * fs, weight:800, color:'#0b0c12', align:'center' });
      }
      a += span;
    }
    inner = R - w;
  }
  const act = rows.filter(r => r.active);
  const who = act.length > 2 && act.length === rows.length ? 'ALL' : act.map(r => r.m.name).join(' & ');
  const nr = Math.min(inner * .34, 80);
  const logo = P.logoPos === 'donut' && getImage(P.logo);
  if (logo && logo.width) {
    const k = nr * 2.2 / Math.max(logo.width, logo.height);
    ctx.drawImage(logo, cx - logo.width * k / 2, cy - inner * .2 - logo.height * k / 2, logo.width * k, logo.height * k);
  } else if (act.length === 1) avatar(act[0].m, cx, cy - inner * .2, nr, true, 0);
  else {
    ctx.beginPath(); ctx.arc(cx, cy - inner * .2, nr, 0, 7); ctx.fillStyle = '#151515'; ctx.fill();
    ctx.strokeStyle = '#555'; ctx.lineWidth = 7; ctx.stroke();
    text('♪', cx, cy - inner * .2, { size:nr * 1.2, color:'#bbb', align:'center' });
  }
  const size = Math.min(44 * fs, inner * .25);
  text(who.toUpperCase() || '—', cx, cy + inner * .34, { size, weight:900, align:'center', max:inner * 1.6, color:act.length === 1 ? act[0].m.color : P.textColor });
  text(fmt(t), cx, cy + inner * .62, { size:size * .65, weight:500, align:'center', max:inner * 1.4 });
}

function drawBars(rows, b, pulse) {
  const n = Math.max(rows.length, 1), slot = b.w / n, w = Math.min(slot * .62, 130);
  const r = Math.min(slot * .36, 46 * P.elemScale), base = b.y + b.h - r * 2 - 18, H = base - b.y - 60;
  const top = Math.max(...rows.map(x => x.secs), .001);
  rows.forEach((row, i) => {
    const x = b.x + slot * (ease('bx' + row.m.id, i, .18) + .5);
    const h = Math.max(8, H * ease('bh' + row.m.id, row.secs / top, .2));
    box(x - w / 2, base - h, w, h, 14);
    ctx.fillStyle = row.m.color; if (row.active) { ctx.shadowColor = row.m.color; ctx.shadowBlur = 34; }
    ctx.fill(); ctx.shadowBlur = 0;
    const label = P.hidePct ? row.secs.toFixed(1) + 's' : Math.round(row.pct) + '%';
    text(label, x, base - h - 28, { size:30 * P.fontScale, align:'center', max:slot - 6 });
    avatar(row.m, x, base + r + 16, r, row.active, pulse);
  });
}

function drawList(rows, b, pulse, big) {
  const total = rows.reduce((a, r) => a + r.secs, 0);
  if (!rows.length) { text(P.members.length ? 'Menunggu penyanyi…' : 'Belum ada member', b.x + b.w / 2, b.y + 60, { size:36, weight:500, align:'center' }); return; }
  const cols = Math.min(P.cols === 'auto' ? (rows.length > 6 ? 2 : 1) : +P.cols, rows.length);
  const per = Math.ceil(rows.length / cols), gap = 14;
  const h = Math.min((b.h - gap * (per - 1)) / per, (big ? 180 : 150) * P.elemScale);
  const w = (b.w - gap * (cols - 1)) / cols;
  const y0 = b.y + (big ? (b.h - per * (h + gap) + gap) / 2 : 0);
  const top = Math.max(...rows.map(x => x.pct), .001);
  rows.forEach((row, i) => {
    const { m } = row;
    const x = b.x + ease('x' + m.id, Math.floor(i / per), .18) * (w + gap);
    const y = y0 + ease('y' + m.id, i % per, .18) * (h + gap);
    const r = h * .4, ax = x + r + 12, ay = y + h / 2;
    avatar(m, ax, ay, r * (row.active ? 1.06 + pulse * .03 : 1), row.active, pulse);
    if (!P.hideMic) {
      const mx = ax + r * .72, my = ay + r * .66;
      if (row.active) { ctx.beginPath(); ctx.arc(mx, my, r * .34, 0, 7); ctx.fillStyle = m.color; ctx.fill(); }
      ctx.save(); ctx.shadowColor = '#000'; ctx.shadowBlur = 8; mic(mx, my, r * (row.active ? .46 : .52), row.active ? '#000' : '#fff'); ctx.restore();
    }
    const tx = x + r * 2 + 48, right = x + w - 8;
    const fs = Math.min(h * .28, (cols > 1 ? 32 : 42) * P.fontScale);
    const sung = total > 0, valueW = sung ? fs * 3.4 : 0;
    const name = m.name.toUpperCase(), nameMax = Math.max(40, right - tx - valueW);
    const ny = y + h * (!sung ? .5 : m.role ? .22 : .32), off = fs * (row.active ? .24 + pulse * .06 : .2);
    ctx.letterSpacing = '2px';
    ctx.save(); ctx.globalAlpha = row.active ? 1 : .7;
    text(name, tx + off, ny + off, { size:fs, weight:900, max:nameMax, color:m.color, glow:row.active && (m.glow || m.color) });
    ctx.restore();
    text(name, tx, ny, { size:fs, weight:900, max:nameMax, color:row.active ? '#ffffff' : P.textColor });
    ctx.letterSpacing = '0px';
    if (m.role) text(m.role.toUpperCase(), tx, y + h * (sung ? .48 : .76), { size:fs * .55, weight:500, color:m.color, max:nameMax });
    if (!sung) return;
    if (row.active) {
      const tag = row.active.label;
      if (tag === 'lead' || tag === 'adlib') text(tag === 'lead' ? 'LEAD' : 'AD-LIB', right, y + h * .86, { size:fs * .55, color:m.color, align:'right' });
    }
    text(row.secs.toFixed(1) + 's', right, y + h * (P.hidePct ? .45 : .32), { size:fs * .95, align:'right' });
    if (!P.hidePct) text(row.pct.toFixed(1) + '%', right, y + h * .6, { size:fs * .68, weight:500, color:m.color, align:'right' });
    const barW = Math.max(20, right - tx - valueW), barH = Math.max(8, h * .11);
    box(tx, y + h * .66, barW, barH, barH / 2); ctx.fillStyle = '#ffffff22'; ctx.fill();
    const fill = barW * ease('p' + m.id, row.pct / top, .2);
    if (fill > 1) { box(tx, y + h * .66, fill, barH, barH / 2); ctx.fillStyle = m.color; ctx.fill(); }
  });
}

function verdictOf(rows) {
  if (rows.length < 2 || !rows.some(r => r.secs > 0)) return null;
  const ideal = 100 / rows.length;
  const gap = rows.reduce((a, r) => a + Math.max(0, r.pct - ideal), 0); // % baris yang harus dipindah agar rata
  const [label, color] = gap <= 5 ? ['SANGAT FAIR', '#00ff66'] : gap <= 12 ? ['FAIR', '#adff2f']
    : gap <= 20 ? ['KURANG FAIR', '#ffdd00'] : gap <= 35 ? ['UNFAIR', '#ff8a00'] : ['SANGAT UNFAIR', '#ff4444'];
  return { label, color, ideal };
}
function badge(v, x, y) {
  ctx.font = font(34, 900); const w = ctx.measureText(v.label).width + 60;
  box(x - w / 2, y - 30, w, 60, 30); ctx.fillStyle = '#000c'; ctx.fill();
  ctx.strokeStyle = v.color; ctx.lineWidth = 4; ctx.stroke();
  text(v.label, x, y + 2, { size:34, weight:900, color:v.color, align:'center' });
}
let forceResult = false;
function resultDue(t) {
  if (forceResult) return true;
  if (!P.result || !P.segments.length) return false;
  const last = Math.max(...P.segments.map(s => s.end)), d = duration();
  return t >= Math.min(d - .05, Math.max(d - 6, last + .5));
}
function drawResult(W, H) {
  const rows = compute(duration()).sort((a, b) => b.secs - a.secs || a.index - b.index);
  const v = verdictOf(rows), wide = W > H;
  ctx.fillStyle = '#000'; ctx.fillRect(40, 40, W - 80, H - 80);
  ctx.letterSpacing = '6px';
  text('HASIL AKHIR', W / 2, wide ? 110 : 160, { size:wide ? 54 : 70, weight:900, color:P.titleColor, align:'center', glow:P.glow && P.glowColor });
  ctx.letterSpacing = '0px';
  if (v) badge(v, W / 2, wide ? 190 : 260);
  else text('Belum ada data', W / 2, wide ? 190 : 260, { size:36, align:'center' });
  const cols = wide && rows.length > 6 ? 2 : 1, per = Math.ceil(rows.length / cols) || 1;
  const w = cols > 1 ? 860 : Math.min(960, W - 120), y0 = wide ? 250 : 350;
  const h = Math.min(150, (H - y0 - 80) / per);
  rows.forEach((row, i) => {
    const x = (W - w * cols - 40 * (cols - 1)) / 2 + Math.floor(i / per) * (w + 40), y = y0 + (i % per) * h + h / 2;
    const fs = Math.min(40, h * .32), r = h * .34, m = row.m;
    text(String(i + 1), x + 24, y, { size:fs, weight:900, color:m.color, align:'center' });
    avatar(m, x + 70 + r, y, r, false, 0);
    const tx = x + 100 + r * 2, nameMax = w - (tx - x) - fs * 6.5;
    text(m.name.toUpperCase(), tx, y - h * .12, { size:fs, weight:900, max:nameMax });
    const tag = i === 0 && row.secs > 0 ? 'MVP' : i === rows.length - 1 && rows.length > 1 ? 'PALING SEDIKIT' : m.role.toUpperCase();
    text(tag, tx, y + h * .22, { size:fs * .6, weight:700, color:m.color, max:nameMax });
    text(`${row.secs.toFixed(1)}s · ${row.pct.toFixed(1)}%`, x + w, y - h * .12, { size:fs * .85, align:'right' });
    if (v) {
      const diff = row.pct - v.ideal;
      text((diff >= 0 ? '+' : '−') + Math.abs(diff).toFixed(1) + '% dari rata', x + w, y + h * .22, { size:fs * .6, weight:500, color:diff >= 0 ? '#adff2f' : '#ff8a00', align:'right' });
    }
  });
}

function drawLogo(W, H) {
  const img = getImage(P.logo); if (!img || !img.width) return;
  const big = P.logoPos === 'mark', size = Math.min(W, H) * P.logoSize * (big ? 3.2 : 1);
  const k = size / Math.max(img.width, img.height), w = img.width * k, h = img.height * k;
  let x = (W - w) / 2, y = (H - h) / 2;
  if (P.logoPos === 'tl') { x = 56; y = 56; }
  if (P.logoPos === 'tr') { x = W - 56 - w; y = 56; }
  ctx.save(); if (big) ctx.globalAlpha = .18; ctx.drawImage(img, x, y, w, h); ctx.restore();
}

function drawVideo(W, H) {
  const vw = audio.videoWidth, vh = audio.videoHeight;
  if (!P.videoBg || !hasAudio || !vw || audio.readyState < 2) return;
  const k = Math.max(W / vw, H / vh);
  ctx.drawImage(audio, (W - vw * k) / 2, (H - vh * k) / 2, vw * k, vh * k);
  ctx.fillStyle = `rgba(0,0,0,${P.dim})`; ctx.fillRect(0, 0, W, H);
}

function render() {
  const wide = P.aspect === '16:9', W = wide ? 1920 : 1080, H = wide ? 1080 : 1920;
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; anim.clear(); }
  const t = now(), pulse = playing() ? (Math.sin(performance.now() / 150) + 1) / 2 : 0;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, P.bg1); g.addColorStop(1, P.bg2);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  drawVideo(W, H);
  if (P.borderOn) { ctx.strokeStyle = P.border; ctx.lineWidth = 8; ctx.strokeRect(34, 34, W - 68, H - 68); }

  const fs = P.fontScale;
  const corner = P.logo && (P.logoPos === 'tl' || P.logoPos === 'tr') ? Math.min(W, H) * P.logoSize + 30 : 0;
  ctx.letterSpacing = '6px';
  const glow = P.glow && P.glowColor;
  if (wide) {
    text([P.title, P.artist].filter(Boolean).join(' - ').toUpperCase(), W / 2, 125, { size:62 * fs, weight:900, color:P.titleColor, align:'center', max:W - 160 - corner * 2, glow });
  } else {
    text((P.title && P.artist ? `${P.title} -` : P.title).toUpperCase(), W / 2, 170, { size:68 * fs, weight:900, color:P.titleColor, align:'center', max:W - 140 - corner * 2, glow });
    text(P.artist.toUpperCase(), W / 2, 260, { size:68 * fs, weight:900, color:P.titleColor, align:'center', max:W - 140 - corner * 2, glow });
  }
  ctx.letterSpacing = '0px';

  let rows = compute(t);
  const verdict = P.verdict && verdictOf(rows);
  if (P.sort) rows.sort((a, b) => b.secs - a.secs || a.index - b.index);
  if (P.hideUnsung) rows = rows.filter(r => r.secs > 0 || r.active);

  if (P.chart === 'list') {
    drawList(rows, wide ? { x:260, y:250, w:1400, h:740 } : { x:80, y:390, w:920, h:1410 }, pulse, true);
  } else {
    const chartBox = wide ? { x:80, y:250, w:800, h:740 } : { x:80, y:340, w:920, h:640 };
    if (P.chart === 'bar') drawBars(rows, chartBox, pulse);
    else drawDonut(rows, chartBox, t, P.chart === 'ring');
    drawList(rows, wide ? { x:950, y:250, w:880, h:740 } : { x:80, y:1055, w:920, h:765 }, pulse, false);
  }
  if (P.logoPos !== 'donut' || P.chart === 'list') drawLogo(W, H);
  if (verdict && rows.filter(r => r.secs > 0).length > 1) badge(verdict, W / 2, wide ? 205 : P.chart === 'list' ? 345 : 1010);
  if (resultDue(t)) drawResult(W, H);
  const bx = 70, bw = W - 140, by = H - 64;
  box(bx, by, bw, 8, 4); ctx.fillStyle = '#ffffff22'; ctx.fill();
  box(bx, by, Math.max(8, bw * clamp(t / duration(), 0, 1)), 8, 4); ctx.fillStyle = P.glowColor; ctx.fill();
}

/* ---------- Loop ---------- */
let lastLabel = '', scrubbing = false;
function frame(ts) {
  if (vPlaying) {
    vTime += Math.max(0, ts - vLast) / 1000; vLast = ts;
    if (vTime >= duration()) { vTime = duration(); vPlaying = false; }
  }
  const t = now(), d = duration();
  if (holds.size && (!playing() || t >= d)) releaseAll();
  holds.forEach(seg => seg.end = Math.max(seg.start, t));
  render();
  if (!scrubbing) { $('#scrub').max = d; $('#scrub').value = t; }
  const label = fmt(t) + ' / ' + fmt(d);
  if (label !== lastLabel) { $('#timeLabel').textContent = lastLabel = label; }
  $('#playhead').style.left = clamp(t / d, 0, 1) * 100 + '%';
  const pl = playing() ? '⏸ Pause' : '▶ Play';
  if ($('#btnPlay').textContent !== pl) $('#btnPlay').textContent = pl;
  if (recorder && !playing() && t >= d - .1) {
    recorder.endAt ??= performance.now() + (P.result && P.segments.length ? 4000 : 0);
    if (performance.now() >= recorder.endAt) stopRecording();
  }
  requestAnimationFrame(frame);
}

/* ---------- Rekam cepat ---------- */
const holds = new Map(); // key -> segmen yang sedang direkam
async function hold(memberId, key, label) {
  if (holds.has(key)) return;
  if (now() >= duration() - .05) seek(0);
  const seg = { id:uid(), m:memberId, start:now(), end:now(), label:label || (memberId === 'all' ? 'all' : '') };
  holds.set(key, seg);
  if (!playing()) await play();
  if (holds.get(key) === seg) P.segments.push(seg);
}
function release(key) {
  const seg = holds.get(key); if (!seg) return;
  holds.delete(key);
  seg.end = Math.max(seg.start, now());
  if (seg.end - seg.start < .15) P.segments = P.segments.filter(s => s !== seg);
  $$('.chip.hold').forEach(c => { if (c.dataset.id === seg.m) c.classList.remove('hold'); });
  saveDraft(); renderTimeline(); renderSegList();
}
function releaseAll() { [...holds.keys()].forEach(release); }

function renderChips() {
  const html = [...P.members, { id:'all', name:'Semua', color:'#ffffff' }]
    .map((m, i) => `<button class="chip" data-id="${m.id}" style="--c:${m.color}">${esc(m.name || 'Member ' + (i + 1))}</button>`).join('');
  $('#chips').innerHTML = html;
  $('#adchips').innerHTML = html.replaceAll('class="chip"', 'class="chip" data-adlib');
}
const PAD_LABEL = { chips:'Tap panel', adchips:'Ad-lib panel' };
function syncPads() {
  $$('[data-pad]').forEach(b => b.textContent = `${PAD_LABEL[b.dataset.pad]}: ${$('#' + b.dataset.pad).hidden ? 'OFF' : 'ON'}`);
  const open = !($('#chips').hidden && $('#adchips').hidden);
  $('#dock').hidden = !open; $('#panel').hidden = open; // mode pad: fitur lain disembunyikan
}
function closePads() { releaseAll(); $('#chips').hidden = $('#adchips').hidden = true; syncPads(); }
$$('[data-pad]').forEach(b => b.onclick = () => {
  releaseAll(); const pads = $('#' + b.dataset.pad); pads.hidden = !pads.hidden; syncPads();
});
$('#padClose').onclick = closePads;
document.addEventListener('pointerdown', e => {
  const c = e.target.closest('.chip'); if (!c) return;
  e.preventDefault(); c.setPointerCapture(e.pointerId); c.classList.add('hold');
  const ad = 'adlib' in c.dataset;
  if (ad && !P.adlib) { P.adlib = true; syncControls(); }
  hold(c.dataset.id, 'p' + e.pointerId, ad ? 'adlib' : undefined);
});
for (const ev of ['pointerup','pointercancel','lostpointercapture']) document.addEventListener(ev, e => release('p' + e.pointerId));
document.addEventListener('contextmenu', e => { if (e.target.closest('.chip')) e.preventDefault(); });

/* ---------- Timeline ---------- */
const memberOf = id => P.members.find(m => m.id === id) || { id:'all', name:'Semua', color:'#ffffff' };
const tlDur = () => Math.max(duration(), 1, ...P.segments.map(s => s.end));

function renderTimeline() {
  const d = duration(), zoom = +$('#zoom').value;
  $('#tl').style.width = zoom * 100 + '%';
  const step = [1,2,5,10,15,30,60,120,300].find(s => d / s <= 8 * zoom) || 600;
  let marks = '';
  for (let s = 0; s < d; s += step) marks += `<span style="left:${s / d * 100}%">${fmt(s).slice(0, -2)}</span>`;
  $('#ruler').innerHTML = marks;
  $('#lanes').innerHTML = [...P.members, memberOf('all')].map(m => `<div class="lane"><b>${esc(m.name)}</b>${
    P.segments.filter(s => s.m === m.id).map(s => `<div class="seg${s.id === selected ? ' sel' : ''}" data-id="${s.id}" style="--c:${m.color};left:${s.start / d * 100}%;width:${(s.end - s.start) / d * 100}%"><i class="l"></i>${s.label === 'adlib' ? 'ad-lib' : s.label}<i class="r"></i></div>`).join('')
  }</div>`).join('');
}
function renderSegList() {
  const opts = (list, v) => list.map(([val, lab]) => `<option value="${val}"${val === v ? ' selected' : ''}>${esc(lab)}</option>`).join('');
  const who = [...P.members.map(m => [m.id, m.name]), ['all','Semua']];
  $('#segList').innerHTML = [...P.segments].sort((a, b) => a.start - b.start).map(s => `
    <div class="segrow${s.id === selected ? ' sel' : ''}" data-id="${s.id}">
      <select data-f="m" aria-label="Member">${opts(who, s.m)}</select>
      <input type="number" data-f="start" aria-label="Mulai (detik)" min="0" step="0.1" value="${+s.start.toFixed(2)}">
      <input type="number" data-f="end" aria-label="Selesai (detik)" min="0" step="0.1" value="${+s.end.toFixed(2)}">
      <select data-f="label" aria-label="Label">${opts([['','—'],['lead','Lead'],['adlib','Ad-lib'],['all','All']], s.label)}</select>
      <button class="danger" data-del aria-label="Hapus segmen">✕</button>
    </div>`).join('') || '<div class="hint">Belum ada segmen.</div>';
}
function select(id) {
  selected = id;
  $$('.seg,.segrow').forEach(el => el.classList.toggle('sel', el.dataset.id === id));
}
function delSeg(id) {
  P.segments = P.segments.filter(s => s.id !== id); selected = null; changed();
}
$('#segList').addEventListener('change', e => {
  const row = e.target.closest('.segrow'), f = e.target.dataset.f;
  const s = P.segments.find(x => x.id === row?.dataset.id); if (!s || !f) return;
  if (f === 'start' || f === 'end') {
    const v = parseFloat(e.target.value);
    if (Number.isFinite(v)) s[f] = clamp(v, 0, 3600);
    if (s.end <= s.start) { if (f === 'start') s.end = s.start + .5; else s.start = Math.max(0, s.end - .5); }
    if (s.end <= s.start) s.end = s.start + .5;
  } else {
    s[f] = e.target.value;
    if (f === 'm') s.label = s.m === 'all' ? 'all' : (s.label === 'all' ? '' : s.label);
    if (f === 'label' && s.label === 'all') s.m = 'all';
    if (f === 'label' && s.label !== 'all' && s.m === 'all') s.label = 'all';
  }
  selected = s.id; changed();
});
$('#segList').addEventListener('click', e => {
  const row = e.target.closest('.segrow'); if (!row?.dataset.id) return;
  if (e.target.closest('[data-del]')) delSeg(row.dataset.id); else select(row.dataset.id);
});

let drag = null;
$('#lanes').addEventListener('pointerdown', e => {
  const el = e.target.closest('.seg'); if (!el) return;
  const s = P.segments.find(x => x.id === el.dataset.id); if (!s) return;
  e.preventDefault(); el.setPointerCapture(e.pointerId); select(s.id);
  drag = { el, s, x:e.clientX, start:s.start, end:s.end, d:duration(), moved:false,
           mode:e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : 'move' };
});
$('#lanes').addEventListener('pointermove', e => {
  if (!drag) return;
  const dx = e.clientX - drag.x; if (!drag.moved && Math.abs(dx) < 3) return;
  if (!drag.moved) { drag.moved = true; }
  const { s, d, mode } = drag, dt = dx / $('#tl').clientWidth * d, r = v => Math.round(v * 10) / 10;
  if (mode === 'l') s.start = clamp(r(drag.start + dt), 0, s.end - .2);
  else if (mode === 'r') s.end = clamp(r(drag.end + dt), s.start + .2, Math.max(d, drag.end));
  else {
    const len = drag.end - drag.start;
    s.start = clamp(r(drag.start + dt), 0, Math.max(0, tlDur() - len)); s.end = s.start + len;
  }
  drag.el.style.left = s.start / d * 100 + '%';
  drag.el.style.width = (s.end - s.start) / d * 100 + '%';
});
for (const ev of ['pointerup','pointercancel']) $('#lanes').addEventListener(ev, () => {
  if (drag?.moved) changed();
  drag = null;
});
const rulerSeek = e => { const r = $('#ruler').getBoundingClientRect(); seek((e.clientX - r.left) / r.width * duration()); };
$('#ruler').addEventListener('pointerdown', e => { $('#ruler').setPointerCapture(e.pointerId); rulerSeek(e); });
$('#ruler').addEventListener('pointermove', e => { if (e.buttons) rulerSeek(e); });
$('#zoom').oninput = renderTimeline;

$('#btnAddSeg').onclick = () => {
  if (!P.members.length) return toast('Tambahkan member dulu');
  const start = Math.round(Math.min(now(), Math.max(0, duration() - .5)) * 10) / 10;
  const prev = P.segments.find(s => s.id === selected);
  const s = { id:uid(), m:prev ? prev.m : P.members[0].id, start, end:Math.min(start + 4, Math.max(duration(), start + .5)), label:'' };
  if (s.m === 'all') s.label = 'all';
  P.segments.push(s); selected = s.id; changed();
};
$('#btnDelSeg').onclick = () => selected ? delSeg(selected) : toast('Pilih segmen dulu');
function sure(btn) {
  if (btn.dataset.armed) { delete btn.dataset.armed; return true; }
  btn.dataset.armed = 1; setTimeout(() => delete btn.dataset.armed, 3000);
  toast('Tekan sekali lagi untuk konfirmasi'); return false;
}
$('#btnClearSeg').onclick = e => { if (sure(e.currentTarget)) { P.segments = []; selected = null; changed(); } };

/* ---------- Member ---------- */
const pics = [['avatar','Foto'], ['avatar2','Foto menyanyi']];
function memberCard(m, i, editing) {
  return `<div class="member" data-id="${m.id}" style="--c:${m.color}">
    <h3>Member ${i + 1}</h3>
    <input type="text" data-f="name" value="${esc(m.name)}" maxlength="30" placeholder="Nama" aria-label="Nama member ${i + 1}">
    <input type="text" data-f="role" value="${esc(m.role)}" maxlength="30" placeholder="Posisi (mis. Leader, Main Vocal)" aria-label="Posisi">
    <div class="two"><label class="color">Garis <input type="color" data-f="color" value="${m.color}"></label><label class="color">Glow <input type="color" data-f="glow" value="${m.glow}"></label></div>
    <div class="two">${pics.map(([k, label]) => `<label class="btn${m[k] ? ' filled' : ''}">${m[k] ? '✓ ' : '+ '}${label}<input type="file" accept="image/*" data-f="${k}"></label>`).join('')}</div>
    <div class="row nowrap"><input type="url" data-f="url" placeholder="atau URL foto" value="${/^http/i.test(m.avatar) ? esc(m.avatar) : ''}">
      <button data-act="noimg">Hapus foto</button>${editing ? `<button data-act="up" aria-label="Naikkan urutan"${i ? '' : ' disabled'}>↑</button><button data-act="del" class="danger" aria-label="Hapus member">✕</button>` : ''}</div>
  </div>`;
}
function renderMembers() {
  if (document.activeElement?.closest?.('#memberList') && document.activeElement.type !== 'file') return;
  $('#memberList').innerHTML = P.members.map((m, i) => memberCard(m, i, true)).join('');
}
const setup = { members:[] };
const renderSetup = () => $('#setupList').innerHTML = setup.members.map((m, i) => memberCard(m, i, false)).join('');

for (const sel of ['#memberList', '#setupList']) {
  const list = $(sel), main = sel === '#memberList';
  const members = () => main ? P.members : setup.members;
  const find = e => members().find(m => m.id === e.target.closest('.member')?.dataset.id);
  const save = () => main && changed();
  const redraw = () => { document.activeElement?.blur(); main ? renderMembers() : renderSetup(); };
  list.addEventListener('input', e => {
    const m = find(e), f = e.target.dataset.f; if (!m || !['name','role','color','glow'].includes(f)) return;
    m[f] = e.target.value;
    if (f === 'color') e.target.closest('.member').style.setProperty('--c', m.color);
    save();
  });
  list.addEventListener('change', async e => {
    const m = find(e), f = e.target.dataset.f; if (!m) return;
    if (f === 'url') {
      const v = e.target.value.trim();
      if (v && !/^https?:\/\//i.test(v)) return toast('URL harus diawali http:// atau https://');
      m.avatar = v;
    } else if ((f === 'avatar' || f === 'avatar2') && e.target.files[0]) {
      try { const data = await shrink(e.target.files[0]); m[f] = data; }
      catch { return toast('Gambar tidak bisa dibaca'); }
    } else return;
    redraw(); save();
  });
  list.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]'), m = find(e); if (!btn || !m) return;
    const act = btn.dataset.act, all = members(), i = all.indexOf(m);
    if (act === 'del') {
      if (!sure(btn)) return;
      all.splice(i, 1); P.segments = P.segments.filter(s => s.m !== m.id);
    } else {
      if (act === 'up' && i > 0) [all[i - 1], all[i]] = [all[i], all[i - 1]];
      if (act === 'noimg') m.avatar = m.avatar2 = '';
    }
    redraw(); save();
  });
}
/* Perkecil foto agar proyek muat di localStorage */
function shrink(file) {
  return new Promise((ok, fail) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'), s = Math.min(img.width, img.height);
      c.width = c.height = 256;
      c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 256, 256);
      URL.revokeObjectURL(url); ok(c.toDataURL('image/webp', .85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); fail(); };
    img.src = url;
  });
}
const newMember = i => ({ id:uid(), name:'', role:'', color:PALETTE[i % PALETTE.length], glow:PALETTE[i % PALETTE.length], avatar:'', avatar2:'' });
$('#btnAddMember').onclick = () => {
  if (P.members.length >= 16) return toast('Maksimal 16 member');
  P.members.push(newMember(P.members.length));
  renderMembers(); changed();
};

/* ---------- Pengaturan ---------- */
const CYCLES = {
  logoPos:{ tr:'Kanan', tl:'Kiri', donut:'Tengah', mark:'Watermark' },
  chart:{ donut:'Donut', bar:'Bar', ring:'Ring', list:'List' }, cols:{ '1':'1', '2':'2', auto:'Auto' },
  font:{ modern:'Modern', rounded:'Rounded', serif:'Serif', mono:'Mono', condensed:'Condensed' },
  aspect:{ '9:16':'9:16', '16:9':'16:9' }, avatarShape:{ circle:'Bulat', square:'Kotak' }
};
function syncControls() {
  $$('[data-k]').forEach(el => el.value = P[el.dataset.k]);
  $$('[data-tog]').forEach(el => el.innerHTML = `<span>${el.dataset.label}: <b>${P[el.dataset.tog] ? 'ON' : 'OFF'}</b></span>`);
  $$('[data-cycle]').forEach(el => el.innerHTML = `<span>${el.dataset.label}: <b>${CYCLES[el.dataset.cycle][P[el.dataset.cycle]]}</b></span>`);
}
$$('[data-k]').forEach(el => {
  el.addEventListener('input', () => { P[el.dataset.k] = el.type === 'range' ? +el.value : el.value; saveDraft(); });
});
function setOption(k, v) { P[k] = v; anim.clear(); syncControls(); saveDraft(); }
$$('[data-tog]').forEach(el => el.onclick = () => setOption(el.dataset.tog, !P[el.dataset.tog]));
$$('[data-cycle]').forEach(el => el.onclick = () => {
  const k = el.dataset.cycle, keys = Object.keys(CYCLES[k]).sort((a, b) => k === 'cols' ? (a > b) - (a < b) : 0);
  setOption(k, keys[(keys.indexOf(P[k]) + 1) % keys.length]);
});
function refreshAll() { anim.clear(); selected = null; syncControls(); renderMembers(); changed(); }
function replaceProject(p, keepAudio) {
  releaseAll(); P = p;
  if (!keepAudio) clearAudio();
  else if (hasAudio && Number.isFinite(audio.duration)) P.duration = audio.duration;
  refreshAll();
}
let tab = 'tabDist';
function show(id) {
  document.body.classList.toggle('sheetmode', id.startsWith('sh'));
  $$('.sheet').forEach(x => x.hidden = x.id !== id);
  $$('.tabpane').forEach(x => x.classList.toggle('on', x.id === id));
  $('#scroller').scrollTop = 0;
  if (id === 'shTimeline') renderTimeline();
}
function openTab(id) {
  tab = id; show(id);
  $$('[data-tab]').forEach(x => x.classList.toggle('on', x.dataset.tab === id));
}
$$('[data-tab]').forEach(b => b.onclick = () => openTab(b.dataset.tab));
$$('[data-arrow]').forEach(b => b.onclick = () => openTab(tab === 'tabDist' ? 'tabStyle' : 'tabDist'));
$$('[data-open]').forEach(b => b.onclick = () => show(b.dataset.open));
$$('[data-close]').forEach(b => b.onclick = () => show(tab));

/* ---------- Kontrol ---------- */
$('#btnResult').onclick = () => { forceResult = !forceResult; $('#btnResult').textContent = forceResult ? 'Tutup hasil' : 'Lihat hasil'; };
function hideResult() { if (forceResult) $('#btnResult').click(); }
$('#btnPlay').onclick = () => playing() ? (releaseAll(), pause()) : play();
$('#btnStop').onclick = stop;
$$('[data-seek]').forEach(b => b.onclick = () => { releaseAll(); seek(now() + +b.dataset.seek); });
$('#scrub').addEventListener('input', e => { scrubbing = true; releaseAll(); seek(+e.target.value); });
for (const ev of ['change','pointerup','pointercancel','blur']) $('#scrub').addEventListener(ev, () => scrubbing = false);
$('#audioFile').onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  if (recorder) stopRecording();
  setAudio(f, '🎵 ' + f.name); e.target.value = '';
  toast('Audio dimuat. Kosongkan timeline jika ingin membuat dari awal.');
};
$('#btnReset').onclick = e => {
  if (!sure(e.currentTarget)) return;
  if (recorder) stopRecording();
  replaceProject(blankProject(), false);
  setup.members = []; setup.spare = []; setup.file = null;
  $('#sTitle').value = $('#sArtist').value = $('#sAudio').value = '';
  $('#sAudioLabel').firstChild.textContent = '🎵 Upload MP3 / MP4 (boleh nanti)';
  $('#sResume').hidden = true; step(1); $('#setup').hidden = false;
};

function setPresent(on) {
  document.body.classList.toggle('present', on);
  if (on) { document.documentElement.requestFullscreen?.().catch(() => {}); scrollTo(0, 0); }
  else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
$('#btnPresent').onclick = () => setPresent(true);
$('#exit').onclick = () => setPresent(false);
canvas.onclick = () => { if (document.body.classList.contains('present')) playing() ? pause() : play(); };
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) document.body.classList.remove('present'); });

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') return setPresent(false);
  if (!$('#setup').hidden || !$('#vault').hidden || e.ctrlKey || e.metaKey || e.altKey || /INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName)) return;
  if (e.code === 'Space') { e.preventDefault(); playing() ? (releaseAll(), pause()) : play(); }
  else if (/^[0-9]$/.test(e.key) && !e.repeat) {
    const id = e.key === '0' ? 'all' : P.members[+e.key - 1]?.id;
    if (id) hold(id, 'k' + e.key);
  }
});
document.addEventListener('keyup', e => release('k' + e.key));
window.addEventListener('blur', releaseAll);
window.addEventListener('pagehide', () => { if ($('#setup').hidden) store.set(DRAFT, P); });

/* ---------- Simpan / ekspor ---------- */
const saver = window.claude?.use ? window.claude.use('downloads').catch(() => null) : null;
async function download(blob, name) {
  if (saver) {
    const d = await saver;
    if (!d) return toast('Unduhan tidak tersedia di tampilan ini. Buka file index.html di Chrome.');
    try { await d.save({ filename:name, data:blob }); toast('File disimpan ✓'); }
    catch (e) { toast(e.code === 'declined' ? 'Unduhan dibatalkan' : 'File gagal disimpan'); }
    return;
  }
  const a = document.createElement('a'), url = URL.createObjectURL(blob);
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  toast('File diunduh ✓');
}
const slug = () => (P.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'line-distribution').toLowerCase();
$('#logoFile').onchange = e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const url = URL.createObjectURL(f), img = new Image();
  img.onload = () => {
    const k = Math.min(1, 512 / Math.max(img.width, img.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url); P.logo = c.toDataURL('image/png'); saveDraft(); toast('Logo dipasang ✓');
  };
  img.onerror = () => { URL.revokeObjectURL(url); toast('Gambar tidak bisa dibaca'); };
  img.src = url;
};
$('#btnNoLogo').onclick = () => { P.logo = ''; saveDraft(); toast('Logo dihapus'); };

/* ---------- Daftar proyek tersimpan (IndexedDB) ---------- */
const DB = (() => {
  let opening;
  const open = () => opening ??= new Promise((ok, fail) => {
    const r = indexedDB.open('ldm', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('groups', { keyPath:'id' });
    r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error);
  });
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((ok, fail) => {
      const tx = db.transaction('groups', mode), req = fn(tx.objectStore('groups'));
      tx.oncomplete = () => ok(req.result); tx.onerror = tx.onabort = () => fail(tx.error);
    });
  };
  return { all:() => run('readonly', s => s.getAll()), put:x => run('readwrite', s => s.put(x)), del:id => run('readwrite', s => s.delete(id)) };
})();
let groups = [], selecting = false, savedSnap = '';
const picked = () => $$('#vList input:checked').map(x => x.value);
function renderVault() {
  $('#vList').innerHTML = groups.map(g => `<div class="item">${selecting ? `<input type="checkbox" value="${esc(g.id)}" aria-label="Pilih ${esc(g.name)}">` : ''}
    <button data-id="${esc(g.id)}"><span>${esc(g.name)}</span><small>${g.project.members?.length || 0} member · ${new Date(g.updated).toLocaleDateString('id-ID')}${g.media ? ' · ada lagu' : ''}</small></button></div>`).join('')
    || '<div class="hint">Belum ada grup tersimpan</div>';
  $('#vSelect').textContent = selecting ? 'Batal pilih' : 'Pilih untuk dihapus';
  $('#vDelete').disabled = !picked().length;
}
async function refreshVault() {
  try { groups = (await DB.all()).sort((a, b) => b.updated - a.updated); }
  catch { groups = []; toast('Penyimpanan browser diblokir. Gunakan ekspor cadangan.'); }
  renderVault();
}
function openVault() {
  releaseAll(); pause(); if (recorder) stopRecording();
  selecting = false; $('#vName').value = [P.artist, P.title].filter(Boolean).join(' - ');
  $('#vault').hidden = false; $('#vault').scrollTop = 0; refreshVault();
}
$('#btnVault').onclick = $('#sVault').onclick = openVault;
$('#vExit').onclick = () => $('#vault').hidden = true;
$('#vSave').onclick = async e => {
  const btn = e.currentTarget, name = $('#vName').value.trim();
  if (!name) return toast('Isi nama grup dulu');
  if (!P.members.length) return toast('Belum ada member untuk disimpan');
  const old = groups.find(g => g.name === name);
  if (old && !sure(btn)) return;
  const item = { id:old?.id || uid(), name, updated:Date.now(), project:JSON.parse(JSON.stringify(P)), media };
  try { await DB.put(item); toast('Grup tersimpan ✓'); }
  catch {
    try { await DB.put({ ...item, media:null }); toast('Tersimpan tanpa lagu (ruang tidak cukup)'); }
    catch { return toast('Gagal menyimpan. Gunakan ekspor cadangan.'); }
  }
  savedSnap = JSON.stringify(P); refreshVault();
};
$('#vList').addEventListener('change', () => $('#vDelete').disabled = !picked().length);
$('#vList').addEventListener('click', e => {
  const btn = e.target.closest('button[data-id]'); if (!btn) return;
  if (selecting) { const box = btn.parentElement.querySelector('input'); box.checked = !box.checked; $('#vDelete').disabled = !picked().length; return; }
  const g = groups.find(x => x.id === btn.dataset.id); if (!g) return;
  if (P.segments.length && JSON.stringify(P) !== savedSnap && !sure(btn)) return toast('Proyek sekarang belum disimpan. Tekan lagi untuk tetap memuat.');
  let p; try { p = sanitize(g.project); } catch { return toast('Data grup ini rusak'); }
  replaceProject(p, false);
  if (g.media?.blob) setAudio(g.media.blob, g.media.label);
  savedSnap = JSON.stringify(P); saveDraft();
  $('#vault').hidden = true; enter(); toast(g.name + ' dimuat ✓');
});
$('#vSelect').onclick = () => { selecting = !selecting; renderVault(); };
$('#vDelete').onclick = async e => {
  const ids = picked(); if (!ids.length || !sure(e.currentTarget)) return;
  try { for (const id of ids) await DB.del(id); toast(ids.length + ' grup dihapus'); }
  catch { toast('Gagal menghapus'); }
  selecting = false; refreshVault();
};
$('#vExport').onclick = () => {
  if (!groups.length) return toast('Belum ada grup tersimpan');
  const data = { app:'line-distribution', groups:groups.map(({ id, name, updated, project }) => ({ id, name, updated, project })) };
  download(new Blob([JSON.stringify(data)], { type:'application/json' }), 'cadangan-line-distribution.json');
};
$('#vImport').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const list = Array.isArray(data.groups) ? data.groups : [{ name:data.title || f.name, project:data }];
    let n = 0;
    for (const g of list) {
      const project = sanitize(g.project), old = groups.find(x => x.id === g.id);
      await DB.put({ id:/^[\w-]{1,20}$/.test(g.id) ? g.id : uid(), name:String(g.name || 'Tanpa nama').slice(0, 60),
                     updated:+g.updated || Date.now(), project, media:old?.media || null });
      n++;
    }
    toast(n + ' grup diimpor ✓');
  } catch { toast('File cadangan tidak valid'); }
  refreshVault();
};
/* pindahkan proyek dari tombol Save versi lama */
(async () => {
  const old = store.get(KEY); if (!old) return;
  try { await DB.put({ id:'lama', name:old.title || 'Proyek lama', updated:Date.now(), project:old, media:null }); localStorage.removeItem(KEY); } catch {}
})();

$('#btnPng').onclick = () => {
  for (let i = 0; i < 40; i++) render(); // selesaikan animasi sebelum snapshot
  try {
    canvas.toBlob(b => { if (!b) return toast('Gagal membuat PNG'); download(b, slug() + '.png'); }, 'image/png');
  } catch { toast('Ekspor diblokir oleh gambar dari URL luar. Upload gambarnya sebagai file.'); }
};

/* ---------- Rekam video (MediaRecorder) ---------- */
let recorder = null, actx = null, audioDest = null;
async function startRecording() {
  if (!window.MediaRecorder || !canvas.captureStream) return toast('Browser ini belum mendukung rekam video');
  try {
    stop();
    const stream = canvas.captureStream(30);
    if (hasAudio) {
      if (!actx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        actx = new AC();
        const src = actx.createMediaElementSource(audio);
        audioDest = actx.createMediaStreamDestination();
        src.connect(actx.destination); src.connect(audioDest);
      }
      await actx.resume();
      audioDest.stream.getAudioTracks().forEach(t => stream.addTrack(t));
    }
    const type = ['video/mp4;codecs=avc1.640028,mp4a.40.2','video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm','video/mp4']
      .find(t => MediaRecorder.isTypeSupported(t)) || '';
    const chunks = [], rec = new MediaRecorder(stream, { ...(type && { mimeType:type }), videoBitsPerSecond:8e6 });
    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      stream.getVideoTracks().forEach(t => t.stop());
      const mime = rec.mimeType || type || 'video/webm';
      if (!chunks.length) return toast('Rekaman kosong');
      download(new Blob(chunks, { type:mime }), slug() + (mime.includes('mp4') ? '.mp4' : '.webm'));
    };
    rec.start(1000); recorder = rec;
    $('#btnVideo').textContent = '⏹ Selesai merekam'; $('#btnVideo').classList.add('rec');
    await play();
    toast('Merekam… jangan pindah tab');
  } catch (err) { console.error(err); stopRecording(); toast('Gagal memulai rekaman'); }
}
function stopRecording() {
  const r = recorder; recorder = null;
  if (r && r.state !== 'inactive') r.stop();
  $('#btnVideo').textContent = '⏺ Rekam video'; $('#btnVideo').classList.remove('rec');
  pause();
}
$('#btnVideo').onclick = () => recorder ? stopRecording() : startRecording();

/* ---------- Layar awal ---------- */
const count = () => clamp(Math.round(+$('#sCount').value) || 1, 1, 16);
function step(n) { $('#step1').hidden = n !== 1; $('#step2').hidden = n !== 2; $('#setup').scrollTop = 0; }
function enter() { closePads(); $('#setup').hidden = true; openTab('tabDist'); }
$('#sMinus').onclick = () => $('#sCount').value = Math.max(1, count() - 1);
$('#sPlus').onclick = () => $('#sCount').value = Math.min(16, count() + 1);
$('#sCount').onchange = () => $('#sCount').value = count();
$('#sNext').onclick = () => {
  const n = count();
  while (setup.members.length < n) setup.members.push(newMember(setup.members.length));
  setup.shown = setup.members.slice(0, n);
  setup.spare = setup.members.slice(n); setup.members = setup.shown;
  renderSetup(); step(2);
};
$('#sBack').onclick = () => { setup.members = [...setup.members, ...(setup.spare || [])]; setup.spare = []; step(1); };
$('#sAudio').onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  setup.file = f; $('#sAudioLabel').firstChild.textContent = '✓ ' + f.name;
};
$('#sStart').onclick = () => {
  if (recorder) stopRecording();
  const p = { ...blankProject(), title:$('#sTitle').value.trim(), artist:$('#sArtist').value.trim(), segments:[],
    members:setup.members.map(m => ({ ...m, name:m.name.trim() })) };
  replaceProject(p, false);
  if (setup.file) setAudio(setup.file, '🎵 ' + setup.file.name);
  enter();
  toast(setup.file ? 'Siap. Tahan nama di Tap Panels saat menyanyi.' : 'Siap. Upload MP3/MP4 di tab Title · Video · More.');
};
$('#sResume').onclick = enter;
$('#btnHome').onclick = () => {
  if (recorder) stopRecording();
  releaseAll(); pause(); $('#sResume').hidden = false; step(1); $('#setup').hidden = false;
};

/* ---------- Mulai ---------- */
syncControls(); renderMembers(); renderChips(); renderTimeline(); renderSegList();
$('#sResume').hidden = !store.get(DRAFT);
requestAnimationFrame(frame);

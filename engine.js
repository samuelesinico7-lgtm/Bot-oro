/* TradeLab engine: indicatori, analisi, segnali, rischio, backtest.
   Nessuna dipendenza. Ogni calcolo al bar i usa solo dati <= i (niente lookahead). */
(function (root) {
'use strict';

const isNum = x => typeof x === 'number' && isFinite(x);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const DAY = 864e5;

/* ---------- Indicatori di base ---------- */
function sma(a, n) {
  const out = new Array(a.length).fill(NaN);
  let s = 0, cnt = 0;
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    if (!isNum(v)) { s = 0; cnt = 0; continue; }
    s += v; cnt++;
    if (cnt > n) { s -= a[i - n]; cnt = n; }
    if (cnt === n) out[i] = s / n;
  }
  return out;
}

// Media esponenziale (k = 2/(n+1)) o di Wilder (k = 1/n), inizializzata con la SMA dei primi n valori validi
function smooth(a, n, k) {
  const out = new Array(a.length).fill(NaN);
  let s = 0, cnt = 0, prev = NaN;
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    if (!isNum(prev)) {
      if (!isNum(v)) { s = 0; cnt = 0; continue; }
      s += v; cnt++;
      if (cnt === n) { prev = s / n; out[i] = prev; }
    } else {
      if (isNum(v)) prev = v * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
}
const ema = (a, n) => smooth(a, n, 2 / (n + 1));
const rma = (a, n) => smooth(a, n, 1 / n);

function stdev(a, n) {
  const out = new Array(a.length).fill(NaN);
  for (let i = n - 1; i < a.length; i++) {
    let m = 0, ok = true;
    for (let k = i - n + 1; k <= i; k++) { if (!isNum(a[k])) { ok = false; break; } m += a[k]; }
    if (!ok) continue;
    m /= n;
    let v = 0;
    for (let k = i - n + 1; k <= i; k++) v += (a[k] - m) ** 2;
    out[i] = Math.sqrt(v / n);
  }
  return out;
}

function rsi(c, n = 14) {
  const out = new Array(c.length).fill(NaN);
  if (c.length <= n) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) { const d = c[i] - c[i - 1]; if (d > 0) g += d; else l -= d; }
  g /= n; l /= n;
  const val = () => (l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l));
  out[n] = val();
  for (let i = n + 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    g = (g * (n - 1) + (d > 0 ? d : 0)) / n;
    l = (l * (n - 1) + (d < 0 ? -d : 0)) / n;
    out[i] = val();
  }
  return out;
}

function macd(c, f = 12, s = 26, sig = 9) {
  const ef = ema(c, f), es = ema(c, s);
  const line = c.map((_, i) => (isNum(ef[i]) && isNum(es[i]) ? ef[i] - es[i] : NaN));
  const signal = ema(line, sig);
  const hist = line.map((v, i) => (isNum(v) && isNum(signal[i]) ? v - signal[i] : NaN));
  return { line, signal, hist };
}

function bollinger(c, n = 20, k = 2) {
  const mid = sma(c, n), sd = stdev(c, n);
  const up = mid.map((m, i) => m + k * sd[i]);
  const lo = mid.map((m, i) => m - k * sd[i]);
  const width = mid.map((m, i) => (up[i] - lo[i]) / m);
  return { mid, up, lo, width };
}

function trueRange(h, l, c) {
  const tr = new Array(c.length).fill(NaN);
  if (!c.length) return tr;
  tr[0] = h[0] - l[0];
  for (let i = 1; i < c.length; i++)
    tr[i] = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
  return tr;
}

// ATR di Wilder (convenzione TA-Lib: primo valore = media dei TR 1..n)
function atr(h, l, c, n = 14) {
  const tr = trueRange(h, l, c), out = new Array(c.length).fill(NaN);
  if (c.length <= n) return out;
  let a = 0;
  for (let i = 1; i <= n; i++) a += tr[i];
  a /= n; out[n] = a;
  for (let i = n + 1; i < c.length; i++) { a = (a * (n - 1) + tr[i]) / n; out[i] = a; }
  return out;
}

// ADX, +DI, -DI di Wilder
function adx(h, l, c, n = 14) {
  const len = c.length;
  const pdi = new Array(len).fill(NaN), mdi = new Array(len).fill(NaN);
  const dx = new Array(len).fill(NaN), adxA = new Array(len).fill(NaN);
  if (len < 2 * n + 1) return { adx: adxA, pdi, mdi };
  const tr = trueRange(h, l, c);
  let trS = 0, pS = 0, mS = 0;
  const dm = i => {
    const up = h[i] - h[i - 1], dn = l[i - 1] - l[i];
    return [up > dn && up > 0 ? up : 0, dn > up && dn > 0 ? dn : 0];
  };
  for (let i = 1; i <= n; i++) { const [p, m] = dm(i); trS += tr[i]; pS += p; mS += m; }
  const setDI = i => {
    pdi[i] = trS ? 100 * pS / trS : 0; mdi[i] = trS ? 100 * mS / trS : 0;
    const s = pdi[i] + mdi[i]; dx[i] = s ? 100 * Math.abs(pdi[i] - mdi[i]) / s : 0;
  };
  setDI(n);
  for (let i = n + 1; i < len; i++) {
    const [p, m] = dm(i);
    trS = trS - trS / n + tr[i]; pS = pS - pS / n + p; mS = mS - mS / n + m;
    setDI(i);
  }
  let a = 0;
  for (let i = n; i < 2 * n; i++) a += dx[i];
  a /= n; adxA[2 * n - 1] = a;
  for (let i = 2 * n; i < len; i++) { a = (a * (n - 1) + dx[i]) / n; adxA[i] = a; }
  return { adx: adxA, pdi, mdi };
}

// VWAP: intraday ancorato al giorno (UTC); su timeframe giornaliero o superiore VWAP mobile a 20 barre
function vwap(h, l, c, v, t, intervalMs, n = 20) {
  const out = new Array(c.length).fill(NaN);
  if (!v.some(x => x > 0)) return { vwap: out, mode: 'non disponibile (mancano i volumi)' };
  if (intervalMs < DAY) {
    let pv = 0, vv = 0, day = null;
    for (let i = 0; i < c.length; i++) {
      const d = Math.floor(t[i] / DAY);
      if (d !== day) { pv = 0; vv = 0; day = d; }
      pv += (h[i] + l[i] + c[i]) / 3 * v[i]; vv += v[i];
      out[i] = vv > 0 ? pv / vv : NaN;
    }
    return { vwap: out, mode: 'di sessione (giorno UTC)' };
  }
  for (let i = n - 1; i < c.length; i++) {
    let pv = 0, vv = 0;
    for (let k = i - n + 1; k <= i; k++) { pv += (h[k] + l[k] + c[k]) / 3 * v[k]; vv += v[k]; }
    out[i] = vv > 0 ? pv / vv : NaN;
  }
  return { vwap: out, mode: 'mobile ' + n + ' barre' };
}

function obv(c, v) {
  const out = new Array(c.length).fill(NaN);
  if (!c.length) return out;
  out[0] = 0;
  for (let i = 1; i < c.length; i++) out[i] = out[i - 1] + (c[i] > c[i - 1] ? v[i] : c[i] < c[i - 1] ? -v[i] : 0);
  return out;
}

// Massimo/minimo delle N barre PRECEDENTI (esclusa la corrente)
function donchianPrev(h, l, n = 20) {
  const hh = new Array(h.length).fill(NaN), ll = new Array(h.length).fill(NaN);
  for (let i = n; i < h.length; i++) {
    let a = -Infinity, b = Infinity;
    for (let k = i - n; k < i; k++) { if (h[k] > a) a = h[k]; if (l[k] < b) b = l[k]; }
    hh[i] = a; ll[i] = b;
  }
  return { hh, ll };
}

// Volume relativo: volume corrente / media dei 20 precedenti
function relVolume(v, n = 20) {
  const out = new Array(v.length).fill(NaN);
  for (let i = n; i < v.length; i++) {
    let s = 0; for (let k = i - n; k < i; k++) s += v[k];
    out[i] = s > 0 ? v[i] / (s / n) : NaN;
  }
  return out;
}

// Pivot (frattali). Un pivot in j è "confermato" solo alla barra j+R.
function pivots(h, l, L, R) {
  const highs = [], lows = [];
  for (let j = L; j < h.length - R; j++) {
    let isH = true, isL = true;
    for (let k = j - L; k <= j + R && (isH || isL); k++) {
      if (k === j) continue;
      if (k < j ? h[k] >= h[j] : h[k] > h[j]) isH = false;
      if (k < j ? l[k] <= l[j] : l[k] < l[j]) isL = false;
    }
    if (isH) highs.push({ j, p: h[j], conf: j + R });
    if (isL) lows.push({ j, p: l[j], conf: j + R });
  }
  return { highs, lows };
}

/* ---------- Serie con tutti gli indicatori ---------- */
function detectInterval(t) {
  if (t.length < 2) return DAY;
  const d = [];
  for (let i = 1; i < t.length; i++) d.push(t[i] - t[i - 1]);
  d.sort((a, b) => a - b);
  return d[Math.floor(d.length / 2)];
}

function prepare(bars, opts = {}) {
  const t = bars.map(b => b.t), o = bars.map(b => b.o), h = bars.map(b => b.h),
    l = bars.map(b => b.l), c = bars.map(b => b.c), v = bars.map(b => (isNum(b.v) ? b.v : 0));
  const interval = opts.interval || detectInterval(t);
  const hasVol = v.filter(x => x > 0).length > bars.length * 0.8;
  const S = { t, o, h, l, c, v, n: bars.length, interval, hasVol };
  S.ema9 = ema(c, 9); S.ema21 = ema(c, 21); S.ema50 = ema(c, 50); S.ema200 = ema(c, 200);
  S.sma20 = sma(c, 20); S.sma50 = sma(c, 50);
  S.rsi = rsi(c, 14);
  S.macd = macd(c);
  S.bb = bollinger(c, 20, 2);
  S.atr = atr(h, l, c, 14);
  const A = adx(h, l, c, 14); S.adx = A.adx; S.pdi = A.pdi; S.mdi = A.mdi;
  const W = vwap(h, l, c, v, t, interval); S.vwap = W.vwap; S.vwapMode = W.mode;
  S.obv = hasVol ? obv(c, v) : new Array(c.length).fill(NaN);
  S.rvol = hasVol ? relVolume(v, 20) : new Array(c.length).fill(NaN);
  const D = donchianPrev(h, l, 20); S.hh20 = D.hh; S.ll20 = D.ll;
  S.pivBig = pivots(h, l, 5, 5);   // per supporti/resistenze
  S.pivSmall = pivots(h, l, 3, 3); // per divergenze e swing
  S._lv = new Map();
  return S;
}

/* ---------- Supporti / resistenze (cluster di pivot confermati) ---------- */
function levelsAt(S, i, lookback = 200) {
  if (S._lv.has(i)) return S._lv.get(i);
  const a = S.atr[i];
  const pts = [];
  for (const p of S.pivBig.highs) if (p.conf <= i && p.j >= i - lookback) pts.push(p);
  for (const p of S.pivBig.lows) if (p.conf <= i && p.j >= i - lookback) pts.push(p);
  pts.sort((x, y) => x.p - y.p);
  const tol = isNum(a) ? 0.6 * a : S.c[i] * 0.005;
  const cl = [];
  for (const p of pts) {
    const last = cl[cl.length - 1];
    if (last && p.p - last.top <= tol) { last.sum += p.p; last.n++; last.top = p.p; last.lastJ = Math.max(last.lastJ, p.j); }
    else cl.push({ sum: p.p, n: 1, top: p.p, lastJ: p.j });
  }
  const levels = cl.map(x => ({ price: x.sum / x.n, touches: x.n, lastJ: x.lastJ }));
  S._lv.set(i, levels);
  return levels;
}
function nearestLevels(S, i, ref) {
  const lv = levelsAt(S, i), price = isNum(ref) ? ref : S.c[i];
  let sup = null, res = null;
  for (const x of lv) {
    if (x.price < price && (!sup || x.price > sup.price)) sup = x;
    if (x.price > price && (!res || x.price < res.price)) res = x;
  }
  return { sup, res, all: lv };
}

/* ---------- Fibonacci sull'ultimo swing significativo ---------- */
const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
function fibAt(S, i, lookback = 120) {
  const a = Math.max(0, i - lookback);
  let hi = a, lo = a;
  for (let k = a; k <= i; k++) { if (S.h[k] > S.h[hi]) hi = k; if (S.l[k] < S.l[lo]) lo = k; }
  const H = S.h[hi], Lw = S.l[lo], up = hi > lo;
  const levels = FIB.map(r => ({ r, price: up ? H - r * (H - Lw) : Lw + r * (H - Lw) }));
  return { up, high: H, low: Lw, hiIdx: hi, loIdx: lo, levels };
}

/* ---------- Divergenze RSI (pivot confermati) ---------- */
function divergenceAt(S, i, d, maxAge = 45, recent = 15) {
  const arr = (d > 0 ? S.pivSmall.lows : S.pivSmall.highs).filter(p => p.conf <= i && p.j >= i - maxAge);
  if (arr.length < 2) return false;
  const a = arr[arr.length - 2], b = arr[arr.length - 1];
  if (b.j < i - recent) return false;
  const ra = S.rsi[a.j], rb = S.rsi[b.j];
  if (!isNum(ra) || !isNum(rb)) return false;
  return d > 0 ? (b.p < a.p && rb > ra + 2) : (b.p > a.p && rb < ra - 2);
}

/* ---------- Trend / regime ---------- */
function trendAt(S, i) {
  const c = S.c[i];
  let s = 0, n = 0;
  const add = cond => { s += cond ? 1 : -1; n++; };
  if (isNum(S.ema200[i])) { add(c > S.ema200[i]); add(S.ema50[i] > S.ema200[i]); }
  if (isNum(S.ema50[i])) add(S.ema21[i] > S.ema50[i]);
  if (isNum(S.ema21[i])) add(S.ema9[i] > S.ema21[i]);
  if (i >= 10 && isNum(S.ema50[i - 10])) add(S.ema50[i] > S.ema50[i - 10]);
  const sum = n ? (s * 5) / n : 0;
  const a = S.adx[i];
  const strength = !isNum(a) ? 'n/d' : a >= 25 ? 'forte' : a >= 20 ? 'moderato' : 'debole';
  let regime = 'LATERALE';
  if (sum >= 3 && !(isNum(a) && a < 15)) regime = 'RIALZISTA';
  else if (sum <= -3 && !(isNum(a) && a < 15)) regime = 'RIBASSISTA';
  const rev = [];
  if (divergenceAt(S, i, 1)) rev.push({ d: 1, txt: 'Divergenza rialzista RSI' });
  if (divergenceAt(S, i, -1)) rev.push({ d: -1, txt: 'Divergenza ribassista RSI' });
  for (let k = Math.max(1, i - 2); k <= i; k++) {
    const p = S.ema9[k - 1] - S.ema21[k - 1], q = S.ema9[k] - S.ema21[k];
    if (p <= 0 && q > 0 && regime !== 'RIALZISTA') rev.push({ d: 1, txt: 'Incrocio EMA 9/21 al rialzo' });
    if (p >= 0 && q < 0 && regime !== 'RIBASSISTA') rev.push({ d: -1, txt: 'Incrocio EMA 9/21 al ribasso' });
  }
  if (S.rsi[i] >= 75) rev.push({ d: -1, txt: 'RSI in ipercomprato (' + S.rsi[i].toFixed(0) + ')' });
  if (S.rsi[i] <= 25) rev.push({ d: 1, txt: 'RSI in ipervenduto (' + S.rsi[i].toFixed(0) + ')' });
  return { sum, regime, adx: a, strength, reversal: rev };
}

/* ---------- Modalità operative ---------- */
const MODES = {
  CONSERVATIVA: { id: 'CONSERVATIVA', minScore: 72, minRR: 2.0, targetR: 2.5, minAdx: 22, maxHold: 40, setups: ['pullback', 'breakout'] },
  BILANCIATA:   { id: 'BILANCIATA',   minScore: 62, minRR: 1.6, targetR: 2.0, minAdx: 20, maxHold: 30, setups: ['pullback', 'breakout', 'fakeout', 'meanrev'] },
  AGGRESSIVA:   { id: 'AGGRESSIVA',   minScore: 52, minRR: 1.3, targetR: 1.8, minAdx: 18, maxHold: 25, setups: ['pullback', 'breakout', 'fakeout', 'meanrev'] },
};
const SETUP_NAMES = { pullback: 'Pullback nel trend', breakout: 'Breakout', fakeout: 'Falso breakout (inversione)', meanrev: 'Ritorno alla media (range)' };

/* ---------- Fattori comuni ---------- */
const dirRsi = (S, k, d) => (d > 0 ? S.rsi[k] : 100 - S.rsi[k]);
function fMacd(S, i, d, w) {
  const h = S.macd.hist[i], p = S.macd.hist[i - 1];
  if (!isNum(h) || !isNum(p)) return { label: 'Momentum MACD', w, v: 0.5, txt: 'n/d' };
  const rising = d * (h - p) > 0;
  const v = d * h > 0 ? (rising ? 1 : 0.6) : (rising ? 0.4 : 0);
  return { label: 'Momentum MACD', w, v, txt: (d * h > 0 ? 'concorde' : 'contrario') + (rising ? ', in accelerazione' : ', in rallentamento') };
}
function fVol(S, i, w, good = 1.2) {
  if (!S.hasVol) return { label: 'Volume', w, v: 0.5, txt: 'volumi non disponibili' };
  const r = S.rvol[i];
  const v = r >= good ? 1 : r >= 0.8 ? 0.6 : 0.2;
  return { label: 'Volume', w, v, txt: (isNum(r) ? r.toFixed(2) : 'n/d') + '× la media' };
}
function fVwap(S, i, d, w) {
  const x = S.vwap[i];
  if (!isNum(x)) return { label: 'Posizione vs VWAP', w, v: 0.5, txt: 'n/d' };
  const ok = d * (S.c[i] - x) > 0;
  return { label: 'Posizione vs VWAP', w, v: ok ? 1 : 0, txt: ok ? 'dal lato giusto' : 'dal lato sbagliato' };
}
function fCandle(S, i, d, w) {
  const rng = S.h[i] - S.l[i] || 1e-12, body = d * (S.c[i] - S.o[i]) / rng;
  const v = body >= 0.5 ? 1 : body > 0.15 ? 0.6 : body > 0 ? 0.3 : 0;
  return { label: 'Qualità candela', w, v, txt: body > 0 ? 'corpo ' + Math.round(body * 100) + '% del range' : 'candela contraria' };
}
const closePos = (S, i, d) => { const r = S.h[i] - S.l[i] || 1e-12; return d > 0 ? (S.c[i] - S.l[i]) / r : (S.h[i] - S.c[i]) / r; };
function bbWidthPct(S, i, look = 100) {
  const w = S.bb.width[i]; if (!isNum(w)) return NaN;
  let n = 0, below = 0;
  for (let k = Math.max(0, i - look); k < i; k++) if (isNum(S.bb.width[k])) { n++; if (S.bb.width[k] < w) below++; }
  return n ? below / n : NaN;
}
function structStop(S, i, d, bars, pad) {
  let x = d > 0 ? Infinity : -Infinity;
  for (let k = Math.max(0, i - bars + 1); k <= i; k++) x = d > 0 ? Math.min(x, S.l[k]) : Math.max(x, S.h[k]);
  return x - d * pad * S.atr[i];
}
function clampStop(S, i, d, stop, minA, maxA) {
  const a = S.atr[i], e = S.c[i];
  const dist = clamp(d * (e - stop), minA * a, maxA * a);
  return e - d * dist;
}

/* ---------- Setup ---------- */
const SETUPS = {
  pullback(S, i, d, M, T) {
    if (T.sum * d < 3) return null;
    let touched = false;
    for (let k = i - 3; k <= i; k++) {
      const x = d > 0 ? S.l[k] : S.h[k];
      if (isNum(S.ema21[k]) && d * (x - S.ema21[k]) <= 0.3 * S.atr[k]) touched = true;
    }
    if (!touched) return null;
    if (d * (S.c[i] - S.ema21[i]) <= 0 || d * (S.c[i] - S.c[i - 1]) <= 0) return null;
    if (d * (S.c[i] - S.ema50[i]) < -0.5 * S.atr[i]) return null;
    const a = S.adx[i], rd = dirRsi(S, i, d);
    const f = [
      { label: 'Allineamento medie (EMA 9/21/50/200)', w: 20, v: clamp((T.sum * d - 1) / 4, 0, 1), txt: 'punteggio trend ' + (T.sum * d).toFixed(1) + '/5' },
      { label: 'Forza del trend (ADX)', w: 15, v: isNum(a) ? clamp((a - 15) / 20, 0, 1) : 0.5, txt: 'ADX ' + (isNum(a) ? a.toFixed(1) : 'n/d') },
      { label: 'Direzionalità (+DI/−DI)', w: 5, v: d * (S.pdi[i] - S.mdi[i]) > 0 ? 1 : 0, txt: '+DI ' + fx(S.pdi[i], 1) + ' / −DI ' + fx(S.mdi[i], 1) },
      fMacd(S, i, d, 15),
      { label: 'RSI in zona sana', w: 10, v: rd >= 40 && rd <= 65 ? 1 : (rd >= 35 && rd <= 72) ? 0.5 : 0, txt: 'RSI ' + fx(S.rsi[i], 1) },
      fVol(S, i, 10),
      fVwap(S, i, d, 5),
      fCandle(S, i, d, 10),
    ];
    const pen = [];
    if (isNum(a) && a < M.minAdx) pen.push({ label: 'ADX sotto ' + M.minAdx + ': trend poco affidabile', pts: 12 });
    return { setup: 'pullback', stop: clampStop(S, i, d, structStop(S, i, d, 5, 0.2), 1.0, 2.5), f, pen, space: 10 };
  },

  breakout(S, i, d, M, T) {
    const lvl = d > 0 ? S.hh20[i] : S.ll20[i];
    if (!isNum(lvl) || d * (S.c[i] - lvl) <= 0) return null;
    if (closePos(S, i, d) < 0.6) return null;
    if (T.sum * d <= -3) return null;
    const r = S.rvol[i], wp = bbWidthPct(S, i - 1), a = S.adx[i], rd = dirRsi(S, i, d);
    const f = [
      S.hasVol ? { label: 'Volume sul breakout', w: 20, v: r >= 2 ? 1 : r >= 1.5 ? 0.75 : r >= 1.1 ? 0.4 : 0, txt: fx(r, 2) + '× la media' }
               : { label: 'Volume sul breakout', w: 20, v: 0.4, txt: 'volumi non disponibili' },
      { label: 'Chiusura vicino all\'estremo', w: 10, v: closePos(S, i, d) >= 0.8 ? 1 : 0.6, txt: Math.round(closePos(S, i, d) * 100) + '% del range' },
      { label: 'Compressione precedente (Bollinger)', w: 15, v: wp <= 0.2 ? 1 : wp <= 0.4 ? 0.5 : 0, txt: isNum(wp) ? 'ampiezza al ' + Math.round(wp * 100) + '° percentile' : 'n/d' },
      { label: 'Trend coerente', w: 15, v: clamp((T.sum * d + 1) / 5, 0, 1), txt: 'punteggio trend ' + (T.sum * d).toFixed(1) + '/5' },
      { label: 'ADX in crescita', w: 10, v: isNum(a) && a > S.adx[i - 3] ? (a >= 20 ? 1 : 0.6) : 0.2, txt: 'ADX ' + fx(a, 1) },
      fMacd(S, i, d, 10),
      { label: 'RSI non esausto', w: 10, v: rd >= 55 && rd <= 78 ? 1 : rd > 80 ? 0.3 : 0.5, txt: 'RSI ' + fx(S.rsi[i], 1) },
    ];
    const pen = [];
    if (isNum(S.ema21[i]) && Math.abs(S.c[i] - S.ema21[i]) > 3 * S.atr[i]) pen.push({ label: 'Prezzo molto esteso dalla EMA 21', pts: 10 });
    const st = Math.min(d * (S.c[i] - (lvl - d * 0.5 * S.atr[i])), d * (S.c[i] - structStop(S, i, d, 3, 0.1)));
    return { setup: 'breakout', stop: clampStop(S, i, d, S.c[i] - d * st, 1.0, 2.5), f, pen, space: 10 };
  },

  fakeout(S, i, d, M, T) {
    // trade in direzione d dopo che il lato opposto è stato rotto ma la chiusura è rientrata
    const lvl = d > 0 ? S.ll20[i] : S.hh20[i];
    if (!isNum(lvl)) return null;
    const poked = d > 0 ? S.l[i] < lvl : S.h[i] > lvl;
    if (!poked || d * (S.c[i] - lvl) <= 0 || closePos(S, i, d) < 0.6) return null;
    if (T.sum * d <= -4) return null;
    const rmin = Math.min(dirRsi(S, i, d), dirRsi(S, i - 1, d), dirRsi(S, i - 2, d));
    const a = S.adx[i];
    const f = [
      { label: 'Rientro deciso nel range', w: 20, v: closePos(S, i, d) >= 0.7 ? 1 : 0.6, txt: 'chiusura al ' + Math.round(closePos(S, i, d) * 100) + '% del range' },
      S.hasVol ? { label: 'Volume sulla trappola', w: 10, v: S.rvol[i] >= 1.3 ? 1 : 0.5, txt: fx(S.rvol[i], 2) + '× la media' }
               : { label: 'Volume sulla trappola', w: 10, v: 0.5, txt: 'volumi non disponibili' },
      { label: 'Divergenza RSI', w: 15, v: divergenceAt(S, i, d) ? 1 : 0, txt: divergenceAt(S, i, d) ? 'presente' : 'assente' },
      { label: 'RSI estremo', w: 15, v: rmin <= 30 ? 1 : rmin <= 40 ? 0.6 : 0.2, txt: 'RSI ' + fx(S.rsi[i], 1) },
      { label: 'Contesto laterale', w: 15, v: isNum(a) && a < 25 ? 1 : 0.3, txt: 'ADX ' + fx(a, 1) },
      { label: 'Trend superiore', w: 10, v: T.sum * d >= 0 ? 1 : T.sum * d >= -2 ? 0.5 : 0, txt: 'punteggio trend ' + (T.sum * d).toFixed(1) + '/5' },
    ];
    const ext = d > 0 ? S.l[i] : S.h[i];
    return { setup: 'fakeout', stop: clampStop(S, i, d, ext - d * 0.2 * S.atr[i], 0.8, 2.5), f, pen: [], space: 15 };
  },

  meanrev(S, i, d, M, T) {
    const a = S.adx[i];
    if (!isNum(a) || a >= 22) return null;
    const band = k => (d > 0 ? S.bb.lo[k] : S.bb.up[k]);
    let touched = false;
    for (let k = i - 2; k <= i; k++) if (d * ((d > 0 ? S.l[k] : S.h[k]) - band(k)) <= 0) touched = true;
    if (!touched) return null;
    if (d * (S.c[i] - band(i)) <= 0 || d * (S.c[i] - S.o[i]) <= 0) return null;
    if (dirRsi(S, i, d) <= dirRsi(S, i - 1, d)) return null;
    const rmin = Math.min(dirRsi(S, i, d), dirRsi(S, i - 1, d), dirRsi(S, i - 2, d));
    if (rmin > 40) return null;
    const ext = d > 0 ? Math.min(S.l[i], S.l[i - 1], S.l[i - 2]) : Math.max(S.h[i], S.h[i - 1], S.h[i - 2]);
    const nl = nearestLevels(S, i, S.c[i]);
    const lv = d > 0 ? nl.sup : nl.res;
    const nearLv = lv && Math.abs(lv.price - ext) <= 0.7 * S.atr[i];
    const f = [
      { label: 'Range confermato (ADX basso)', w: 20, v: a < 18 ? 1 : 0.6, txt: 'ADX ' + a.toFixed(1) },
      { label: d > 0 ? 'Ipervenduto RSI' : 'Ipercomprato RSI', w: 15, v: rmin <= 25 ? 1 : rmin <= 30 ? 0.8 : 0.5, txt: 'RSI ' + fx(S.rsi[i], 1) },
      { label: 'Rientro nelle bande di Bollinger', w: 15, v: 1, txt: 'chiusura dentro le bande' },
      { label: d > 0 ? 'Supporto vicino' : 'Resistenza vicina', w: 15, v: nearLv ? 1 : 0, txt: nearLv ? 'livello a ' + fx(lv.price) + ' (' + lv.touches + ' tocchi)' : 'nessun livello' },
      { label: 'Divergenza RSI', w: 10, v: divergenceAt(S, i, d) ? 1 : 0, txt: divergenceAt(S, i, d) ? 'presente' : 'assente' },
      fVol(S, i, 10, 1.5),
    ];
    const pen = [];
    if (T.sum * d <= -4) pen.push({ label: 'Contro un trend di fondo marcato', pts: 15 });
    return { setup: 'meanrev', stop: clampStop(S, i, d, ext - d * 0.3 * S.atr[i], 0.8, 2.0), tp: S.bb.mid[i], f, pen, space: 15 };
  },
};

function fx(x, dp) {
  if (!isNum(x)) return 'n/d';
  if (dp === undefined) dp = Math.abs(x) >= 1000 ? 2 : Math.abs(x) >= 1 ? 2 : Math.abs(x) >= 0.01 ? 4 : 6;
  return x.toFixed(dp);
}

/* ---------- Valutazione al bar i ---------- */
function finalize(S, i, d, c, M) {
  const entry = S.c[i], a = S.atr[i], risk = d * (entry - c.stop);
  const out = { i, t: S.t[i], side: d > 0 ? 'LONG' : 'SHORT', d, setup: c.setup, setupName: SETUP_NAMES[c.setup],
    entry, stop: c.stop, atr: a, factors: c.f.slice(), penalties: c.pen.slice(), reject: null };
  if (!(risk > 0)) { out.reject = 'Stop non valido'; out.score = 0; return out; }
  let tp, spaceV, spaceTxt;
  if (isNum(c.tp)) {
    tp = c.tp;
    const rr = d * (tp - entry) / risk;
    spaceV = rr >= M.targetR ? 1 : rr >= M.minRR ? 0.6 : 0;
    spaceTxt = 'target sulla media di Bollinger (' + rr.toFixed(2) + 'R)';
  } else {
    tp = entry + d * M.targetR * risk;
    const nl = nearestLevels(S, i, entry);
    const opp = d > 0 ? nl.res : nl.sup;
    spaceV = 1; spaceTxt = 'nessun livello prima del target';
    if (opp && d * (opp.price - tp) < 0) {
      const cand = opp.price - d * 0.1 * a, rrO = d * (cand - entry) / risk;
      if (opp.touches >= 2) {
        if (rrO >= M.minRR) { tp = cand; spaceV = 0.6; spaceTxt = (d > 0 ? 'resistenza' : 'supporto') + ' a ' + fx(opp.price) + ': target anticipato'; }
        else { out.reject = (d > 0 ? 'Resistenza' : 'Supporto') + ' a ' + fx(opp.price) + ' (' + opp.touches + ' tocchi) troppo vicino: solo ' + Math.max(0, rrO).toFixed(2) + 'R di spazio'; spaceV = 0; spaceTxt = 'spazio insufficiente'; }
      } else { spaceV = 0.6; spaceTxt = 'livello debole a ' + fx(opp.price) + ' prima del target'; }
    }
  }
  out.factors.push({ label: 'Spazio fino al target (S/R)', w: c.space, v: spaceV, txt: spaceTxt });
  out.tp = tp;
  out.rr = d * (tp - entry) / risk;
  const atrPct = a / entry;
  let med = []; for (let k = Math.max(0, i - 100); k < i; k++) if (isNum(S.atr[k])) med.push(S.atr[k] / S.c[k]);
  med.sort((x, y) => x - y); med = med[Math.floor(med.length / 2)];
  if (isNum(med) && atrPct > 3 * med) out.penalties.push({ label: 'Volatilità anomala (ATR ' + (atrPct / med).toFixed(1) + '× il normale)', pts: 10 });
  if (divergenceAt(S, i, -d)) out.penalties.push({ label: 'Divergenza RSI contraria', pts: 10 });
  const W = out.factors.reduce((s, x) => s + x.w, 0);
  let sc = 100 * out.factors.reduce((s, x) => s + x.w * x.v, 0) / W;
  for (const p of out.penalties) sc -= p.pts;
  out.score = Math.round(clamp(sc, 0, 100));
  if (!out.reject && out.rr < M.minRR) out.reject = 'Rapporto rischio/rendimento ' + out.rr.toFixed(2) + ' sotto il minimo ' + M.minRR;
  if (!out.reject && out.score < M.minScore) out.reject = 'Punteggio ' + out.score + ' sotto la soglia ' + M.minScore + ' della modalità ' + M.id.toLowerCase();
  out.zone = [entry - 0.25 * a, entry + 0.25 * a];
  return out;
}

function evaluate(S, i, mode) {
  const M = typeof mode === 'string' ? MODES[mode] : mode;
  const res = { i, signal: null, best: null, cands: [], reasons: [] };
  if (i < 35 || !isNum(S.atr[i]) || !isNum(S.ema50[i]) || !isNum(S.rsi[i - 2]) || !isNum(S.adx[i])) {
    res.reasons.push('Dati insufficienti per gli indicatori (servono almeno ~60 barre)');
    return res;
  }
  if (S.atr[i] / S.c[i] < 0.0003) { res.reasons.push('Volatilità quasi nulla: mercato fermo'); return res; }
  const T = trendAt(S, i);
  for (const d of [1, -1]) for (const s of M.setups) {
    const c = SETUPS[s](S, i, d, M, T);
    if (c) res.cands.push(finalize(S, i, d, c, M));
  }
  res.cands.sort((a, b) => b.score - a.score);
  res.best = res.cands[0] || null;
  const ok = res.cands.filter(c => !c.reject);
  if (ok.length) {
    const L = ok.find(c => c.d > 0), Sh = ok.find(c => c.d < 0);
    if (L && Sh && Math.abs(L.score - Sh.score) < 10) res.reasons.push('Segnali LONG e SHORT contrastanti: meglio restare fuori');
    else res.signal = ok[0];
  } else if (res.cands.length) {
    res.reasons.push(res.best.reject);
  } else {
    res.reasons.push(T.regime === 'LATERALE' ? 'Mercato laterale senza un setup chiaro' : 'Nessun setup attivo: trend ' + T.regime.toLowerCase() + ' ma prezzo lontano dai punti di ingresso');
  }
  return res;
}

/* ---------- Gestione del rischio ---------- */
function floorStep(q, step) {
  if (!(step > 0)) return q;
  const dec = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
  return +(Math.floor(q / step + 1e-9) * step).toFixed(dec);
}
function positionSize({ equity, riskPct, entry, stop, commPct = 0, slipPct = 0, step = 1, maxLeverage = 1, pointValue = 1 }) {
  const riskAmt = equity * riskPct / 100;
  const perUnit = (Math.abs(entry - stop) + entry * commPct / 100 + stop * commPct / 100 + (entry + stop) * slipPct / 100) * pointValue;
  if (!(perUnit > 0) || !(riskAmt > 0)) return { qty: 0, riskAmt, perUnit, notional: 0, actualRisk: 0, capped: false };
  let qty = riskAmt / perUnit, capped = false;
  const maxQty = equity * maxLeverage / (entry * pointValue);
  if (qty > maxQty) { qty = maxQty; capped = true; }
  qty = floorStep(qty, step);
  return { qty, riskAmt, perUnit, notional: qty * entry * pointValue, actualRisk: qty * perUnit, capped };
}

/* ---------- Simulazione di un'operazione su barre successive ---------- */
// Ingresso all'apertura della barra successiva al segnale. Se stop e target cadono nella stessa barra si assume lo stop (prudente).
function stepTrade(S, k, pos, slip) {
  const d = pos.d, o = S.o[k], h = S.h[k], l = S.l[k];
  const first = k === pos.entryIdx;
  if (!first) {
    if (d * (o - pos.stop) <= 0) return { px: o * (1 - d * slip), why: 'SL (gap)' };
    if (d * (o - pos.tp) >= 0) return { px: o, why: 'TP (gap)' };
  }
  const hitS = d > 0 ? l <= pos.stop : h >= pos.stop;
  const hitT = d > 0 ? h >= pos.tp : l <= pos.tp;
  if (hitS) return { px: pos.stop * (1 - d * slip), why: 'SL' };
  if (hitT) return { px: pos.tp, why: 'TP' };
  if (k - pos.entryIdx + 1 >= pos.maxHold) return { px: S.c[k] * (1 - d * slip), why: 'Tempo' };
  return null;
}

/* ---------- Backtest ---------- */
function backtest(S, sigs, cfg) {
  const { start, end, capital, riskPct, commPct = 0.1, slipPct = 0.05, dailyLossPct = 3, step = 0, maxLeverage = 1, minRR = 1 } = cfg;
  const comm = commPct / 100, slip = slipPct / 100;
  let eq = capital, peak = capital, maxDD = 0, pos = null, dayKey = null, dayStartEq = capital, dayPnl = 0;
  const trades = [], curve = [];
  let blockedDaily = 0, skipped = 0, inBars = 0;
  const closeAt = (k, px, why) => {
    const pnl = pos.d * (px - pos.fill) * pos.qty - (pos.fill + px) * pos.qty * comm;
    const tr = { side: pos.d > 0 ? 'LONG' : 'SHORT', setup: pos.setup, score: pos.score, sigT: S.t[pos.sigIdx], inT: S.t[pos.entryIdx], outT: S.t[k],
      fill: pos.fill, stop: pos.stop, tp: pos.tp, exit: px, qty: pos.qty, pnl, r: pnl / pos.riskAmt, why, bars: k - pos.entryIdx + 1, plannedRR: pos.plannedRR };
    trades.push(tr); eq += pnl; dayPnl += pnl; pos = null;
  };
  for (let i = start; i < end; i++) {
    const dk = Math.floor(S.t[i] / DAY);
    if (dk !== dayKey) { dayKey = dk; dayStartEq = eq; dayPnl = 0; }
    if (pos) {
      inBars++;
      const ex = stepTrade(S, i, pos, slip);
      if (ex) closeAt(i, ex.px, ex.why);
    }
    if (!pos && i < end - 1) {
      const sg = sigs[i];
      if (sg) {
        const nextDay = Math.floor(S.t[i + 1] / DAY);
        const lossToday = nextDay === dayKey ? -dayPnl : 0;
        if (dailyLossPct > 0 && lossToday >= dayStartEq * dailyLossPct / 100) { blockedDaily++; }
        else {
          const d = sg.d, fill = S.o[i + 1] * (1 + d * slip);
          const rr = d * (sg.tp - fill) / (d * (fill - sg.stop));
          if (d * (fill - sg.stop) <= 0 || d * (sg.tp - fill) <= 0 || rr < minRR * 0.8) skipped++;
          else {
            const ps = positionSize({ equity: eq, riskPct, entry: fill, stop: sg.stop, commPct, slipPct, step, maxLeverage });
            if (ps.qty > 0) pos = { d, fill, stop: sg.stop, tp: sg.tp, qty: ps.qty, riskAmt: ps.actualRisk || ps.riskAmt, entryIdx: i + 1, sigIdx: i,
              setup: sg.setup, score: sg.score, maxHold: sg.maxHold || 30, plannedRR: rr };
            else skipped++;
          }
        }
      }
    }
    const m2m = eq + (pos && i >= pos.entryIdx ? pos.d * (S.c[i] - pos.fill) * pos.qty : 0);
    if (m2m > peak) peak = m2m;
    const dd = (peak - m2m) / peak; if (dd > maxDD) maxDD = dd;
    curve.push({ t: S.t[i], eq: m2m });
  }
  if (pos) closeAt(end - 1, S.c[end - 1], 'Fine test');
  const st = stats(trades, capital, eq, maxDD);
  st.blockedDaily = blockedDaily; st.skipped = skipped;
  st.exposure = (end - start) ? inBars / (end - start) : 0;
  st.buyHold = S.c[end - 1] / S.o[start] - 1;
  return { trades, curve, stats: st, finalEq: eq };
}

function stats(trades, capital, finalEq, maxDD) {
  const n = trades.length, w = trades.filter(t => t.pnl > 0), lo = trades.filter(t => t.pnl <= 0);
  const gp = w.reduce((s, t) => s + t.pnl, 0), gl = -lo.reduce((s, t) => s + t.pnl, 0);
  let cl = 0, maxCL = 0;
  for (const t of trades) { if (t.pnl <= 0) { cl++; maxCL = Math.max(maxCL, cl); } else cl = 0; }
  return {
    n, wins: w.length, winRate: n ? w.length / n : NaN,
    pf: gl > 0 ? gp / gl : (gp > 0 ? Infinity : NaN),
    avgWin: w.length ? gp / w.length : NaN, avgLoss: lo.length ? -gl / lo.length : NaN,
    expectancy: n ? (gp - gl) / n : NaN,
    avgR: n ? trades.reduce((s, t) => s + t.r, 0) / n : NaN,
    avgPlannedRR: n ? trades.reduce((s, t) => s + t.plannedRR, 0) / n : NaN,
    totalReturn: finalEq / capital - 1, maxDD, maxConsecLoss: maxCL,
    avgBars: n ? trades.reduce((s, t) => s + t.bars, 0) / n : NaN,
  };
}

/* ---------- Strategie da confrontare ---------- */
function strategyList() {
  const L = [];
  for (const k of ['CONSERVATIVA', 'BILANCIATA', 'AGGRESSIVA']) L.push({ id: k, name: 'Modalità ' + k.toLowerCase(), M: MODES[k] });
  for (const s of ['pullback', 'breakout', 'fakeout', 'meanrev'])
    L.push({ id: 'BIL_' + s, name: 'Solo ' + SETUP_NAMES[s].toLowerCase(), M: Object.assign({}, MODES.BILANCIATA, { id: 'BILANCIATA', setups: [s] }) });
  return L;
}

function signalsFor(S, M, from, to) {
  const out = new Array(S.n).fill(null);
  for (let i = from; i < to; i++) {
    const r = evaluate(S, i, M);
    if (r.signal) { out[i] = r.signal; out[i].maxHold = M.maxHold; }
  }
  return out;
}

function warmupOf(S) { return S.n >= 400 ? 200 : 60; }

// Scelta della strategia migliore su un intervallo (solo in-sample)
function pickBest(results, minTrades) {
  let best = null, bs = -Infinity;
  for (const r of results) {
    const s = r.stats;
    const pf = isNum(s.pf) ? s.pf : (s.pf === Infinity ? 10 : 0);
    const score = s.n >= minTrades ? Math.min(pf, 10) + (isNum(s.expectancy) ? s.expectancy * 1e-9 : 0) : -1 + s.n * 1e-3;
    if (score > bs) { bs = score; best = r; }
  }
  return best;
}

function walkForward(S, sigsById, strategies, cfg, folds = 4) {
  const w0 = warmupOf(S), len = S.n - w0, chunk = Math.floor(len / (folds + 1));
  if (chunk < 30) return null;
  let capital = cfg.capital;
  const allTrades = [], steps = [];
  let peak = capital, maxDD = 0;
  for (let f = 1; f <= folds; f++) {
    const isEnd = w0 + f * chunk, oosEnd = f === folds ? S.n : isEnd + chunk;
    const isRes = strategies.map(st => Object.assign(backtest(S, sigsById[st.id], Object.assign({}, cfg, { start: w0, end: isEnd, minRR: st.M.minRR })), { st }));
    const best = pickBest(isRes, 8);
    const oos = backtest(S, sigsById[best.st.id], Object.assign({}, cfg, { capital, start: isEnd, end: oosEnd, minRR: best.st.M.minRR }));
    for (const p of oos.curve) { if (p.eq > peak) peak = p.eq; maxDD = Math.max(maxDD, (peak - p.eq) / peak); }
    steps.push({ fold: f, chosen: best.st.name, isPF: best.stats.pf, isN: best.stats.n, oosPF: oos.stats.pf, oosN: oos.stats.n, oosRet: oos.stats.totalReturn, from: S.t[isEnd], to: S.t[oosEnd - 1] });
    allTrades.push(...oos.trades);
    capital = oos.finalEq;
  }
  return { steps, stats: stats(allTrades, cfg.capital, capital, maxDD), trades: allTrades };
}

/* ---------- Esito di un segnale salvato su dati più recenti ---------- */
function resolveSignal(S, sig, slipPct = 0) {
  const k0 = S.t.indexOf(sig.t);
  if (k0 < 0) return { status: 'non verificabile', note: 'la barra del segnale non è nei dati attuali' };
  if (k0 + 1 >= S.n) return { status: 'in attesa', note: 'serve la barra successiva' };
  const d = sig.d, fill = S.o[k0 + 1];
  if (d * (fill - sig.stop) <= 0 || d * (sig.tp - fill) <= 0) return { status: 'annullato', note: 'apertura oltre stop o target' };
  const pos = { d, fill, stop: sig.stop, tp: sig.tp, entryIdx: k0 + 1, maxHold: sig.maxHold || 30 };
  for (let k = k0 + 1; k < S.n; k++) {
    const ex = stepTrade(S, k, pos, slipPct / 100);
    if (ex) {
      const r = d * (ex.px - fill) / (d * (fill - sig.stop));
      return { status: ex.why.startsWith('TP') ? 'target' : ex.why.startsWith('SL') ? 'stop' : 'scaduto', fill, exit: ex.px, r, outT: S.t[k], why: ex.why };
    }
  }
  const r = d * (S.c[S.n - 1] - fill) / (d * (fill - sig.stop));
  return { status: 'aperto', fill, last: S.c[S.n - 1], r };
}

/* ---------- Import dati ---------- */
function parseNumber(s, decComma) {
  if (typeof s === 'number') return s;
  if (s == null) return NaN;
  s = String(s).trim().replace(/^"|"$/g, '');
  if (s === '' || s === 'null' || s === '-') return NaN;
  if (decComma) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  return Number(s);
}
function parseTime(s) {
  if (typeof s === 'number') return s < 1e11 ? s * 1000 : s > 1e14 ? s / 1000 : s;
  s = String(s).trim().replace(/^"|"$/g, '');
  if (/^\d{9,16}$/.test(s)) return parseTime(Number(s));
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  const x = Date.parse(s);
  return isNaN(x) ? NaN : x;
}

function parseData(text) {
  text = String(text || '').trim().replace(/^\uFEFF/, '');
  if (!text) throw new Error('Nessun dato da importare');
  let rows = [], source = 'CSV', symbol = '', meta = {};
  if (text[0] === '[' || text[0] === '{') {
    let j;
    try { j = JSON.parse(text); } catch (e) { throw new Error('JSON non valido: il testo incollato è incompleto o rovinato'); }
    if (Array.isArray(j) && Array.isArray(j[0])) {
      source = 'Binance (API pubblica)';
      rows = j.map(r => ({ t: parseTime(Number(r[0])), o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5], ct: Number(r[6]) }));
    } else if (j && j.chart) {
      if (j.chart.error) throw new Error('Yahoo ha risposto con un errore: ' + (j.chart.error.description || j.chart.error.code));
      const r = j.chart.result && j.chart.result[0];
      if (!r || !r.timestamp) throw new Error('Risposta Yahoo senza dati');
      const q = r.indicators.quote[0];
      source = 'Yahoo Finance (pubblico)';
      symbol = r.meta && r.meta.symbol || '';
      meta = { currency: r.meta && r.meta.currency, exchange: r.meta && r.meta.exchangeName, tz: r.meta && r.meta.exchangeTimezoneName };
      rows = r.timestamp.map((ts, k) => ({ t: ts * 1000, o: q.open[k], h: q.high[k], l: q.low[k], c: q.close[k], v: q.volume ? q.volume[k] : 0 }));
    } else if (Array.isArray(j) && j.length && typeof j[0] === 'object') {
      rows = j.map(r => ({ t: parseTime(r.t ?? r.time ?? r.date ?? r.timestamp), o: +(r.o ?? r.open), h: +(r.h ?? r.high), l: +(r.l ?? r.low), c: +(r.c ?? r.close), v: +(r.v ?? r.volume ?? 0) }));
      source = 'JSON';
    } else throw new Error('Formato JSON non riconosciuto');
  } else {
    const lines = text.split(/\r?\n/).filter(x => x.trim());
    const first = lines[0];
    const delim = first.includes('\t') ? '\t' : (first.split(';').length > first.split(',').length ? ';' : ',');
    const split = ln => ln.split(delim).map(x => x.trim().replace(/^"|"$/g, ''));
    const head = split(first).map(x => x.toLowerCase());
    const hasHeader = head.some(x => /[a-z]/.test(x) && !/^\d/.test(x));
    let ix;
    if (hasHeader) {
      const find = re => head.findIndex(x => re.test(x));
      ix = { t: find(/(^|\.)(date|data|time|timestamp|datetime|open_time|giorno)$|^date|^data|^time/),
        o: find(/(^|[._ ])(open|apertura|o)$|open$/), h: find(/(^|[._ ])(high|massimo|max|h)$|high$/),
        l: find(/(^|[._ ])(low|minimo|min|l)$|low$/), c: find(/(^|[._ ])(close|chiusura|ultimo|last|price|c)$|^close/),
        v: find(/(^|[._ ])(volume|vol|v)$|volume$/) };
      const adj = head.findIndex(x => /adj/.test(x));
      if (ix.c === adj) ix.c = head.findIndex((x, k) => k !== adj && /close|chiusura/.test(x));
      lines.shift();
    } else ix = { t: 0, o: 1, h: 2, l: 3, c: 4, v: 5 };
    if (ix.t < 0 || ix.c < 0) throw new Error('Colonne non riconosciute: servono almeno data e chiusura (open/high/low/close/volume)');
    const decComma = delim === ';' && /\d,\d/.test(lines[0] || '');
    rows = lines.map(ln => {
      const p = split(ln);
      const c = parseNumber(p[ix.c], decComma);
      return { t: parseTime(p[ix.t]), o: ix.o >= 0 ? parseNumber(p[ix.o], decComma) : c, h: ix.h >= 0 ? parseNumber(p[ix.h], decComma) : c,
        l: ix.l >= 0 ? parseNumber(p[ix.l], decComma) : c, c, v: ix.v >= 0 ? parseNumber(p[ix.v], decComma) : 0 };
    });
    if (!hasHeader && lines.length && lines[0].split(delim).length >= 11) source = 'Binance (file CSV)';
    if (ix.o < 0 || ix.h < 0 || ix.l < 0) meta.closeOnly = true;
  }
  return cleanBars(rows, source, symbol, meta);
}

function cleanBars(rows, source, symbol, meta) {
  let dropped = 0;
  const ok = [];
  for (const r of rows) {
    if (![r.t, r.o, r.h, r.l, r.c].every(isNum) || r.c <= 0 || r.h < r.l || r.h < Math.max(r.o, r.c) - 1e-9 || r.l > Math.min(r.o, r.c) + 1e-9) { dropped++; continue; }
    ok.push({ t: r.t, o: r.o, h: r.h, l: r.l, c: r.c, v: isNum(r.v) && r.v >= 0 ? r.v : 0, ct: r.ct });
  }
  ok.sort((a, b) => a.t - b.t);
  const bars = [];
  let dup = 0;
  for (const b of ok) { if (bars.length && bars[bars.length - 1].t === b.t) { dup++; bars[bars.length - 1] = b; } else bars.push(b); }
  if (bars.length < 2) throw new Error('Troppe poche barre valide');
  const interval = detectInterval(bars.map(b => b.t));
  // buchi: per il giornaliero si ignorano weekend e festivi brevi; per l'intraday solo dentro la stessa giornata
  let gaps = 0;
  for (let k = 1; k < bars.length; k++) {
    const dlt = bars[k].t - bars[k - 1].t;
    if (dlt <= interval * 1.5) continue;
    if (interval >= DAY) { if (dlt > 4 * DAY) gaps++; }
    else if (Math.floor(bars[k].t / DAY) === Math.floor(bars[k - 1].t / DAY)) gaps++;
  }
  return { bars, source, symbol, interval, dropped, dup, gaps, meta: meta || {} };
}

// Stato dei dati: la candela in corso è esclusa dai segnali
function freshness(bars, interval, importedAt, now) {
  const last = bars[bars.length - 1];
  const lastClose = last.ct ? last.ct + 1 : last.t + interval;
  const incomplete = lastClose > importedAt;
  const closedIdx = incomplete ? bars.length - 2 : bars.length - 1;
  const lastClosedEnd = bars[closedIdx].ct ? bars[closedIdx].ct + 1 : bars[closedIdx].t + interval;
  const age = now - lastClosedEnd;
  const daily = interval >= DAY;
  let status;
  if (age <= interval + 120e3 && now - importedAt <= interval) status = 'TEMPO REALE';
  else if (age <= (daily ? 4 * DAY : Math.max(6 * interval, 2 * 3600e3))) status = 'RITARDATO';
  else status = 'STORICO';
  return { status, incomplete, closedIdx, age, lastClosedEnd };
}

function intervalLabel(ms) {
  const m = ms / 60000;
  const map = { 1: '1m', 3: '3m', 5: '5m', 15: '15m', 30: '30m', 60: '1h', 120: '2h', 240: '4h', 360: '6h', 720: '12h', 1440: '1g', 10080: '1sett' };
  if (map[m]) return map[m];
  if (m >= 1440 * 28) return '1mese';
  return m < 60 ? Math.round(m) + 'm' : m < 1440 ? (m / 60).toFixed(1) + 'h' : (m / 1440).toFixed(1) + 'g';
}

const API = { isNum, clamp, sma, ema, rma, stdev, rsi, macd, bollinger, trueRange, atr, adx, vwap, obv, donchianPrev, relVolume, pivots,
  detectInterval, prepare, levelsAt, nearestLevels, fibAt, divergenceAt, trendAt, MODES, SETUP_NAMES, evaluate, floorStep, positionSize,
  stepTrade, backtest, stats, strategyList, signalsFor, warmupOf, pickBest, walkForward, resolveSignal, parseData, parseTime, cleanBars,
  freshness, intervalLabel, fx, DAY };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else root.TL = API;
})(typeof self !== 'undefined' ? self : this);

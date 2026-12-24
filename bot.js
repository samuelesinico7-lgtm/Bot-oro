#!/usr/bin/env node
/* Bot oro DEMO: esegue un ciclo di decisione su XAU/USD (prezzo da PAXG/USDT) con conto simulato.
   Uso:
     node bot.js --init stato_out.json
     node bot.js stato_in.json candele.json stato_out.json [modello.html report.html]
   Nessun ordine reale. Prezzi mai inventati: se mancano, il ciclo registra l'errore e non opera. */
'use strict';
const fs = require('fs'), path = require('path');
const TL = require(path.join(__dirname, 'engine.js'));

const H4 = 4 * 3600e3;
const CFG = {
  capital: 10000, riskPct: 1, dailyLossPct: 3, mode: 'BILANCIATA',
  commPct: 0, slipPct: 0.01,          // spread stimato per lato
  step: 0.1, maxLev: 5,               // quantità in once, passo 0,1 oz (0,001 lotti)
  minBars: 260, runMin: 7,
  feed: 'PAXG/USDT su Binance (dati pubblici gratuiti)',
};
const M = TL.MODES[CFG.mode];
// mercati scelti: quelli in guadagno nella prova 2020-2026. slip = costo stimato per lato, in %
const MARKETS = [
  { id: 'ORO', sym: 'PAXGUSDT', nome: 'Oro', unit: 'oz', step: 0.1, slip: CFG.slipPct, weekend: true },
  { id: 'ETH', sym: 'ETHUSDT', nome: 'Ethereum', unit: 'ETH', step: 0.001, slip: 0.1 },
  { id: 'SOL', sym: 'SOLUSDT', nome: 'Solana', unit: 'SOL', step: 0.01, slip: 0.1 },
];
const mkt = id => MARKETS.find(m => m.id === id);
const shut = (m, t) => !!m.weekend && weekend(t);

// porta lo stato del bot solo-oro nel formato a piu' mercati, senza perdere saldo e operazioni
function migrate(st) {
  if (st.mk) return st;
  st.mk = { ORO: { pos: st.pos || null, lastEval: st.lastEval, chart: st.chart, market: st.market, bt: st.bt, price: st.last && st.last.price, priceT: st.last && st.last.priceT } };
  for (const t of st.trades) t.sym = t.sym || 'ORO';
  for (const x of st.log) x.sym = x.sym || 'ORO';
  delete st.pos; delete st.chart; delete st.market; delete st.bt; delete st.lastEval;
  return st;
}

const nf = (x, d = 2) => Number.isFinite(x) ? x.toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
const usd = x => nf(x) + ' $';
const sgn = x => (x >= 0 ? '+' : '−') + nf(Math.abs(x)) + ' $';
const sideIt = d => (d > 0 ? 'ACQUISTO' : 'VENDITA');
const round = (x, d = 2) => Number.isFinite(x) ? +x.toFixed(d) : null;

// XAU/USD è chiuso nel fine settimana: si escludono le candele da venerdì 20:00 a lunedì 00:00 UTC (approssimazione prudente)
function weekend(t) { const d = new Date(t), wd = d.getUTCDay(), h = d.getUTCHours(); return (wd === 5 && h >= 20) || wd === 6 || wd === 0; }
function nextRun(now) {
  const step = 15 * 60e3, off = CFG.runMin * 60e3;
  return (Math.floor((now - off) / step) + 1) * step + off;
}

// Controllo stop e obiettivo sulle candele da 15 minuti, dopo l'apertura (a parità di candela vale lo stop)
function fastExit(st, m, fineText, now, slip, comm, log) {
  const p = st.mk[m.id].pos;
  if (!p || !String(fineText || '').trim()) return;
  let bars;
  try { bars = TL.parseData(fineText).bars; } catch (e) { return; }
  for (const b of bars) {
    if (b.t < p.openedAt || b.t <= (p.lastFine || 0) || shut(m, b.t)) continue;
    const gap = p.d * (b.o - p.stop) <= 0;
    const hitStop = gap || p.d * ((p.d > 0 ? b.l : b.h) - p.stop) <= 0;
    const hitTp = p.d * ((p.d > 0 ? b.h : b.l) - p.tp) >= 0;
    if (hitStop || hitTp) {
      const px = (gap ? b.o : hitStop ? p.stop : p.tp) * (1 - p.d * slip);
      closeTrade(st, m, px, gap ? 'stop loss (apertura in gap)' : hitStop ? 'stop loss' : 'take profit', Math.min(now, b.t + 15 * 60e3), now, comm, log);
      return;
    }
    if ((b.ct || b.t + 15 * 60e3 - 1) < now) p.lastFine = b.t;
  }
}

function closeTrade(st, m, px, why, outT, now, comm, log) {
  const p = st.mk[m.id].pos;
  const pnl = p.d * (px - p.fill) * p.qty - (p.fill + px) * p.qty * comm;
  st.trades.unshift({ sym: m.id, side: p.side, d: p.d, setup: p.setup, score: p.score, inT: p.entryT, openedAt: p.openedAt, outT, fill: round(p.fill, 2), exit: round(px, 2), stop: round(p.stop, 2), tp: round(p.tp, 2), qty: p.qty, pnl: round(pnl, 2), r: round(pnl / p.risk, 2), why, closedAt: now });
  st.balance = round(st.balance + pnl, 2);
  log('Chiusa ' + sideIt(p.d).toLowerCase() + ' di ' + p.qty + ' ' + m.unit + ' per ' + why + ' a ' + usd(px) + ': ' + sgn(pnl) + '.');
  st.mk[m.id].pos = null;
}

function init(now) {
  return {
    v: 1, created: now, symbol: 'XAU/USD', feed: CFG.feed, ccy: 'USD', capital: CFG.capital, balance: CFG.capital,
    rules: { riskPct: CFG.riskPct, dailyLossPct: CFG.dailyLossPct, mode: CFG.mode, minScore: M.minScore, minRR: M.minRR, maxHold: M.maxHold, timeframe: '4 ore', maxPositions: 1 },
    mk: {}, trades: [], equity: [[now, CFG.capital]], log: [],
    last: { at: now, status: 'IN ATTESA DEI DATI', text: 'Conto demo creato con ' + usd(CFG.capital) + '. Il bot parte al primo controllo con i prezzi disponibili.' },
    next: nextRun(now), runs: 0,
  };
}

function loadState(file) {
  let txt = '';
  try { txt = fs.readFileSync(file, 'utf8').trim(); } catch (e) { return null; }
  if (!txt) return null;
  try {
    const j = JSON.parse(txt);
    if (j && j.v === 1 && 'balance' in j) return j;
    if (j && typeof j.json === 'string') return JSON.parse(j.json);
  } catch (e) { }
  throw new Error('Stato non leggibile: il file non è uno stato valido del bot');
}

function liveStats(st) {
  const tr = st.trades, n = tr.length, w = tr.filter(t => t.pnl > 0);
  const gp = w.reduce((s, t) => s + t.pnl, 0), gl = -tr.filter(t => t.pnl <= 0).reduce((s, t) => s + t.pnl, 0);
  let peak = -Infinity, dd = 0;
  for (const [, e] of st.equity) { peak = Math.max(peak, e); dd = Math.max(dd, (peak - e) / peak); }
  return { n, wins: w.length, winRate: n ? w.length / n : null, pf: gl > 0 ? round(gp / gl, 2) : (gp > 0 ? 'inf' : null), maxDD: round(dd, 4), net: round(st.balance - st.capital, 2) };
}

// Un mercato: uscite, eventuale ingresso, grafico. Il conto e' unico.
function runMarket(st, m, data, now, log) {
  const k = st.mk[m.id] || (st.mk[m.id] = { pos: null });
  const slip = m.slip / 100, comm = CFG.commPct / 100;
  let P = null, err = null;
  if (!String(data.h4 || '').trim()) err = 'il sito dei prezzi non ha risposto';
  else try { P = TL.parseData(data.h4); } catch (e) { err = e.message; }
  if (P && Math.abs(P.interval - H4) > 60e3) err = 'le candele ricevute non sono a 4 ore';
  const all = P && !err ? P.bars.filter(b => !shut(m, b.t)) : [];
  const isClosed = b => (b.ct ? b.ct : b.t + H4 - 1) < now;
  const closed = all.filter(isClosed);
  if (!err && closed.length < CFG.minBars) err = 'storico troppo corto';
  if (err) { k.status = 'IN ATTESA DEI DATI'; k.text = 'Prezzi non disponibili (' + err + '). Nessuna operazione.'; log(k.text, true); return; }
  const lastBar = all[all.length - 1];
  const forming = lastBar && !isClosed(lastBar) ? lastBar : null;
  const S = TL.prepare(closed, { interval: H4 });
  const lastC = closed[closed.length - 1];
  const lastEnd = lastC.ct ? lastC.ct + 1 : lastC.t + H4;
  const price = forming ? forming.c : lastC.c;
  const closedMkt = shut(m, now);
  const stale = !closedMkt && now - lastEnd > 2 * H4 + 3600e3;
  k.price = round(price, 2); k.priceT = forming ? Math.min(now, forming.ct || now) : lastEnd;

  // 1) posizione aperta: prima candele da 15 minuti, poi quelle da 4 ore chiuse
  fastExit(st, m, data.m15, now, slip, comm, log);
  if (k.pos) {
    const p = k.pos;
    let ei = S.t.indexOf(p.entryT);
    if (ei < 0) ei = S.t.findIndex(t => t >= p.entryT);
    for (let i = 0; i < S.n; i++) {
      if (S.t[i] <= p.lastT) continue;
      const ex = TL.stepTrade(S, i, { d: p.d, stop: p.stop, tp: p.tp, entryIdx: ei, maxHold: p.maxHold }, slip);
      p.lastT = S.t[i];
      if (ex) {
        const why = ex.why.startsWith('TP') ? 'take profit' : ex.why.startsWith('SL') ? (ex.why.includes('gap') ? 'stop loss (apertura in gap)' : 'stop loss') : 'tempo massimo (' + p.maxHold + ' candele)';
        closeTrade(st, m, ex.px, why, S.t[i] + H4, now, comm, log);
        break;
      }
    }
  }

  // 2) limite di perdita giornaliera, sul conto intero
  const day = Math.floor(now / 864e5);
  const lossToday = -st.trades.filter(t => Math.floor(t.closedAt / 864e5) === day).reduce((s, t) => s + t.pnl, 0);
  const blocked = lossToday >= (st.balance + Math.max(0, lossToday)) * CFG.dailyLossPct / 100;

  // 3) nuova decisione, una per candela da 4 ore
  let status = 'ATTIVO', text = null, decision = null;
  const say = t => { text = t; log(t); };
  if (k.pos) {
    const p = k.pos;
    text = 'Posizione aperta: ' + sideIt(p.d).toLowerCase() + ' di ' + p.qty + ' ' + m.unit + ' da ' + usd(p.fill) + '. Stop ' + usd(p.stop) + ', target ' + usd(p.tp) + '.';
    k.lastEval = lastC.t;
  } else if (closedMkt) {
    status = 'MERCATO CHIUSO'; say('Mercato chiuso per il fine settimana: nessuna nuova operazione.');
  } else if (stale) {
    status = 'DATI NON AGGIORNATI'; say('Gli ultimi prezzi ricevuti sono vecchi: nessuna nuova operazione.');
  } else if (blocked) {
    status = 'IN PAUSA'; say('Limite di perdita giornaliera (' + CFG.dailyLossPct + '%) raggiunto: nessuna nuova operazione fino a domani.');
  } else if (forming && k.lastEval !== lastC.t) {
    k.lastEval = lastC.t;
    const res = TL.evaluate(S, S.n - 1, M);
    decision = res;
    const sg = res.signal;
    if (sg) {
      const atOpen = now - forming.t <= 30 * 60e3;
      const fill = (atOpen ? forming.o : forming.c) * (1 + sg.d * slip);
      const rr = sg.d * (sg.tp - fill) / (sg.d * (fill - sg.stop));
      if (sg.d * (fill - sg.stop) <= 0 || sg.d * (sg.tp - fill) <= 0 || rr < M.minRR * 0.8) {
        say('Segnale ' + sideIt(sg.d).toLowerCase() + ' scartato: il prezzo attuale ha già consumato il margine.');
      } else {
        const ps = TL.positionSize({ equity: st.balance, riskPct: CFG.riskPct, entry: fill, stop: sg.stop, commPct: CFG.commPct, slipPct: m.slip, step: m.step, maxLeverage: CFG.maxLev });
        if (ps.qty <= 0) say('Segnale ' + sideIt(sg.d).toLowerCase() + ' scartato: anche la quantità minima supererebbe il rischio massimo.');
        else {
          const qty = +ps.qty.toFixed(3);
          k.pos = { side: sg.side, d: sg.d, setup: sg.setupName, score: sg.score, fill: round(fill, 2), stop: round(sg.stop, 2), tp: round(sg.tp, 2), qty, risk: round(ps.actualRisk, 2), rr: round(rr, 2),
            entryT: forming.t, lastT: atOpen ? S.t[S.n - 1] : forming.t, openedAt: now, maxHold: M.maxHold,
            why: sg.factors.filter(f => f.v >= 0.75).sort((a, b) => b.w - a.w).slice(0, 3).map(f => f.label) };
          say('Aperto ' + sideIt(sg.d).toLowerCase() + ' di ' + qty + ' ' + m.unit + ' a ' + usd(fill) + ' · stop ' + usd(sg.stop) + ' · target ' + usd(sg.tp) + ' · punteggio ' + sg.score + '/100. Rischio massimo ' + usd(ps.actualRisk) + '.');
        }
      }
    } else {
      const r = (res.reasons[0] || 'nessun setup valido').replace(/(\d)\.(\d)/g, '$1,$2');
      say('Nessuna operazione: ' + r.charAt(0).toLowerCase() + r.slice(1) + '.');
    }
  }
  const prev = k.status === status && !/^Posizione aperta/.test(k.text || '') ? k.text : '';
  k.status = status; k.text = text || prev || 'In attesa della prossima candela da 4 ore.';

  const T = TL.trendAt(S, S.n - 1);
  const k0 = Math.max(0, S.n - 90);
  const ser = a => a.slice(k0).map(x => round(x, 2));
  k.chart = { t: S.t.slice(k0), o: ser(S.o), h: ser(S.h), l: ser(S.l), c: ser(S.c), e21: ser(S.ema21), e50: ser(S.ema50), forming: forming ? { t: forming.t, o: round(forming.o), h: round(forming.h), l: round(forming.l), c: round(forming.c) } : null };
  k.market = Object.assign({ best: k.market && k.market.best }, { trend: T.regime, adx: round(T.adx, 1), rsi: round(S.rsi[S.n - 1], 1), atr: round(S.atr[S.n - 1], 2) });
  if (decision && decision.best) k.market.best = { side: decision.best.side, setup: decision.best.setupName, score: decision.best.score, reject: decision.best.reject };
  if (!k.bt || now - k.bt.at > 7 * 864e5) {
    const w0 = TL.warmupOf(S);
    const sigs = TL.signalsFor(S, M, w0, S.n);
    const b = TL.backtest(S, sigs, { start: w0, end: S.n, capital: CFG.capital, riskPct: CFG.riskPct, commPct: CFG.commPct, slipPct: m.slip, dailyLossPct: CFG.dailyLossPct, step: m.step, maxLeverage: CFG.maxLev, minRR: M.minRR });
    const s = b.stats;
    k.bt = { at: now, from: S.t[w0], to: S.t[S.n - 1], n: s.n, winRate: round(s.winRate, 3), pf: s.pf === Infinity ? 'inf' : round(s.pf, 2), ret: round(s.totalReturn, 4), maxDD: round(s.maxDD, 4), buyHold: round(s.buyHold, 4) };
  }
}

function run(st, data, now) {
  migrate(st);
  st.runs = (st.runs || 0) + 1;
  const events = [];
  for (const m of MARKETS) {
    const log = (text, once) => {
      const last = st.log.find(x => x.sym === m.id);
      if (!(once && last && last.text === text)) events.push({ at: now, sym: m.id, text });
    };
    runMarket(st, m, data[m.id] || {}, now, log);
  }
  let u = 0;
  for (const m of MARKETS) { const k = st.mk[m.id]; if (k && k.pos && k.price) u += k.pos.d * (k.price - k.pos.fill) * k.pos.qty; }
  const eq = round(st.balance + u, 2);
  const prevEq = st.equity[st.equity.length - 1];
  if (!prevEq || now - prevEq[0] >= 4 * 3600e3 || Math.abs(eq - prevEq[1]) >= 20 || events.length) st.equity.push([now, eq]);
  if (st.equity.length > 1500) st.equity = st.equity.slice(-1500);
  st.stats = liveStats(st);
  const states = MARKETS.map(m => st.mk[m.id].status);
  const status = states.includes('ATTIVO') ? 'ATTIVO' : states.find(x => x !== 'MERCATO CHIUSO') || states[0];
  st.last = { at: now, status, eq, text: MARKETS.map(m => m.nome + ': ' + st.mk[m.id].text).join(' ') };
  st.next = nextRun(now);
  for (const e of events.slice().reverse()) st.log.unshift(e);
  st.log = st.log.slice(0, 150);
  st.trades = st.trades.slice(0, 300);
  return st;
}

async function prices(m, interval) {
  const dir = process.env.DATA_DIR;
  try {
    if (dir) return fs.readFileSync(path.join(dir, m.sym + '-' + interval + '.json'), 'utf8');
    const r = await fetch('https://data-api.binance.vision/api/v3/klines?symbol=' + m.sym + '&interval=' + interval + '&limit=1000', { signal: AbortSignal.timeout(30000) });
    return r.ok ? await r.text() : '';
  } catch (e) { return ''; }
}

if (require.main === module) {
  (async () => {
    const a = process.argv.slice(2), now = Number(process.env.BOT_NOW) || Date.now();
    if (a[0] === '--init') { fs.writeFileSync(a[1], JSON.stringify(init(now))); console.log('Stato iniziale creato'); return; }
    if (a.length < 3) { console.error('Uso: node bot.js stato_in.json candele.json stato_out.json'); process.exit(2); }
    const st = loadState(a[0]) || init(now);
    const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } };
    // l'oro arriva dai file scaricati dal workflow, gli altri mercati li scarica il bot
    const data = { ORO: { h4: read(a[1]), m15: read(process.env.CANDLES_15M) } };
    for (const m of MARKETS.slice(1)) data[m.id] = { h4: await prices(m, '4h'), m15: await prices(m, '15m') };
    run(st, data, now);
    fs.writeFileSync(a[2], JSON.stringify(st));
    console.log(JSON.stringify({ stato: st.last.status, saldo: st.balance, capitale: st.last.eq, messaggio: st.last.text }));
  })().catch(e => { console.error(e); process.exit(1); });
}
module.exports = { run, init, migrate, weekend, nextRun, CFG, MARKETS };

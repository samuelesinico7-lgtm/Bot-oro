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
function fastExit(st, fineText, now, slip, comm, log) {
  const p = st.pos;
  if (!p || !String(fineText || '').trim()) return;
  let bars;
  try { bars = TL.parseData(fineText).bars; } catch (e) { return; }
  for (const b of bars) {
    if (b.t < p.openedAt || b.t <= (p.lastFine || 0) || weekend(b.t)) continue;
    const gap = p.d * (b.o - p.stop) <= 0;
    const hitStop = gap || p.d * ((p.d > 0 ? b.l : b.h) - p.stop) <= 0;
    const hitTp = p.d * ((p.d > 0 ? b.h : b.l) - p.tp) >= 0;
    if (hitStop || hitTp) {
      const px = (gap ? b.o : hitStop ? p.stop : p.tp) * (1 - p.d * slip);
      closeTrade(st, px, gap ? 'stop loss (apertura in gap)' : hitStop ? 'stop loss' : 'take profit', Math.min(now, b.t + 15 * 60e3), now, comm, log);
      return;
    }
    if ((b.ct || b.t + 15 * 60e3 - 1) < now) p.lastFine = b.t;
  }
}

function closeTrade(st, px, why, outT, now, comm, log) {
  const p = st.pos;
  const pnl = p.d * (px - p.fill) * p.qty - (p.fill + px) * p.qty * comm;
  st.trades.unshift({ side: p.side, d: p.d, setup: p.setup, score: p.score, inT: p.entryT, openedAt: p.openedAt, outT, fill: round(p.fill, 2), exit: round(px, 2), stop: round(p.stop, 2), tp: round(p.tp, 2), qty: p.qty, pnl: round(pnl, 2), r: round(pnl / p.risk, 2), why, closedAt: now });
  st.balance = round(st.balance + pnl, 2);
  log('Chiusa ' + sideIt(p.d).toLowerCase() + ' di ' + p.qty + ' oz per ' + why + ' a ' + usd(px) + ': ' + sgn(pnl) + '.');
  st.pos = null;
}

function init(now) {
  return {
    v: 1, created: now, symbol: 'XAU/USD', feed: CFG.feed, ccy: 'USD', capital: CFG.capital, balance: CFG.capital,
    rules: { riskPct: CFG.riskPct, dailyLossPct: CFG.dailyLossPct, mode: CFG.mode, minScore: M.minScore, minRR: M.minRR, maxHold: M.maxHold, timeframe: '4 ore', maxPositions: 1 },
    pos: null, trades: [], equity: [[now, CFG.capital]], log: [],
    last: { at: now, status: 'IN ATTESA DEI DATI', text: 'Conto demo creato con ' + usd(CFG.capital) + '. Il bot parte al primo controllo con i prezzi disponibili.' },
    next: nextRun(now), chart: null, bt: null, runs: 0,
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

function run(st, candlesText, now, fineText) {
  const L = [];                                   // eventi di questo ciclo
  const log = t => L.push(t);
  st.runs = (st.runs || 0) + 1;
  let P = null, err = null;
  if (!String(candlesText || '').trim()) err = 'il sito dei prezzi non ha risposto';
  else try { P = TL.parseData(candlesText); } catch (e) { err = e.message; }
  if (P && Math.abs(P.interval - H4) > 60e3) err = 'le candele ricevute non sono a 4 ore';
  if (err) {
    st.last = { at: now, status: 'IN ATTESA DEI DATI', text: 'Prezzi non disponibili (' + err + '). Nessuna operazione: il bot non usa mai prezzi inventati.', price: st.last && st.last.price, priceT: st.last && st.last.priceT };
    if (!(st.log[0] && st.log[0].text === st.last.text)) st.log.unshift({ at: now, text: st.last.text }); st.log = st.log.slice(0, 60); st.next = nextRun(now);
    return st;
  }
  const all = P.bars.filter(b => !weekend(b.t));
  const isClosed = b => (b.ct ? b.ct : b.t + H4 - 1) < now;
  const closed = all.filter(isClosed);
  const lastBar = all[all.length - 1];
  const forming = lastBar && !isClosed(lastBar) ? lastBar : null;
  if (closed.length < CFG.minBars) {
    st.last = { at: now, status: 'IN ATTESA DEI DATI', text: 'Storico troppo corto (' + closed.length + ' candele): servono almeno ' + CFG.minBars + ' candele da 4 ore.' };
    st.log.unshift({ at: now, text: st.last.text }); st.next = nextRun(now);
    return st;
  }
  const S = TL.prepare(closed, { interval: H4 });
  const lastC = closed[closed.length - 1];
  const lastEnd = lastC.ct ? lastC.ct + 1 : lastC.t + H4;
  const price = forming ? forming.c : lastC.c;
  const priceT = forming ? Math.min(now, forming.ct || now) : lastEnd;
  const closedMkt = weekend(now);
  const stale = !closedMkt && now - lastEnd > 2 * H4 + 3600e3;
  const slip = CFG.slipPct / 100, comm = CFG.commPct / 100;

  // 1) gestione della posizione aperta: prima candele da 15 minuti, poi quelle da 4 ore chiuse
  fastExit(st, fineText, now, slip, comm, log);
  if (st.pos) {
    const p = st.pos;
    let ei = S.t.indexOf(p.entryT);
    if (ei < 0) ei = S.t.findIndex(t => t >= p.entryT);
    for (let k = 0; k < S.n; k++) {
      if (S.t[k] <= p.lastT) continue;
      const ex = TL.stepTrade(S, k, { d: p.d, stop: p.stop, tp: p.tp, entryIdx: ei, maxHold: p.maxHold }, slip);
      p.lastT = S.t[k];
      if (ex) {
        const why = ex.why.startsWith('TP') ? 'take profit' : ex.why.startsWith('SL') ? (ex.why.includes('gap') ? 'stop loss (apertura in gap)' : 'stop loss') : 'tempo massimo (' + p.maxHold + ' candele)';
        closeTrade(st, ex.px, why, S.t[k] + H4, now, comm, log);
        break;
      }
    }
  }

  // 2) limite di perdita giornaliera (giorno UTC)
  const day = Math.floor(now / 864e5);
  const lossToday = -st.trades.filter(t => Math.floor(t.closedAt / 864e5) === day).reduce((s, t) => s + t.pnl, 0);
  const blocked = lossToday >= (st.balance + Math.max(0, lossToday)) * CFG.dailyLossPct / 100;

  // 3) nuova decisione
  let status = 'ATTIVO', decision = null;
  if (st.pos) {
    const p = st.pos, u = p.d * (price - p.fill) * p.qty;
    if (!L.length && st.lastEval !== lastC.t) { st.lastEval = lastC.t; log('Posizione aperta: ' + sideIt(p.d).toLowerCase() + ' di ' + p.qty + ' oz da ' + usd(p.fill) + ', ora ' + usd(price) + ' (' + sgn(u) + '). Stop ' + usd(p.stop) + ', target ' + usd(p.tp) + '.'); }
  } else if (closedMkt) {
    status = 'MERCATO CHIUSO'; log('Mercato dell\'oro chiuso per il fine settimana: nessuna nuova operazione.');
  } else if (stale) {
    status = 'DATI NON AGGIORNATI'; log('Gli ultimi prezzi ricevuti sono vecchi: per prudenza nessuna nuova operazione.');
  } else if (blocked) {
    status = 'IN PAUSA'; log('Limite di perdita giornaliera (' + CFG.dailyLossPct + '%) raggiunto: nessuna nuova operazione fino a domani.');
  } else if (!forming) {
    log('Candela in corso non disponibile: nessuna nuova operazione in questo controllo.');
  } else if (st.lastEval !== lastC.t) {
    st.lastEval = lastC.t;
    const res = TL.evaluate(S, S.n - 1, M);
    decision = res;
    const sg = res.signal;
    if (sg) {
      const atOpen = now - forming.t <= 30 * 60e3;
      const base = atOpen ? forming.o : forming.c;
      const fill = base * (1 + sg.d * slip);
      const rr = sg.d * (sg.tp - fill) / (sg.d * (fill - sg.stop));
      if (sg.d * (fill - sg.stop) <= 0 || sg.d * (sg.tp - fill) <= 0 || rr < M.minRR * 0.8) {
        log('Segnale ' + sideIt(sg.d).toLowerCase() + ' scartato: il prezzo attuale ha già consumato il margine (rischio/rendimento ' + nf(rr) + ').');
      } else {
        const ps = TL.positionSize({ equity: st.balance, riskPct: CFG.riskPct, entry: fill, stop: sg.stop, commPct: CFG.commPct, slipPct: CFG.slipPct, step: CFG.step, maxLeverage: CFG.maxLev });
        if (ps.qty <= 0) log('Segnale ' + sideIt(sg.d).toLowerCase() + ' scartato: con il rischio scelto anche la quantità minima (0,1 oz) supererebbe il rischio massimo.');
        else {
          st.pos = { side: sg.side, d: sg.d, setup: sg.setupName, score: sg.score, fill: round(fill, 2), stop: round(sg.stop, 2), tp: round(sg.tp, 2), qty: ps.qty, risk: round(ps.actualRisk, 2), rr: round(rr, 2),
            entryT: forming.t, lastT: atOpen ? S.t[S.n - 1] : forming.t, openedAt: now, maxHold: M.maxHold,
            why: sg.factors.filter(f => f.v >= 0.75).sort((a, b) => b.w - a.w).slice(0, 3).map(f => f.label) };
          log('Aperto ' + sideIt(sg.d).toLowerCase() + ' di ' + ps.qty + ' oz a ' + usd(fill) + ' · stop ' + usd(sg.stop) + ' · target ' + usd(sg.tp) + ' · punteggio ' + sg.score + '/100 (' + sg.setupName.toLowerCase() + '). Rischio massimo ' + usd(ps.actualRisk) + '.');
        }
      }
    } else {
      const r = (res.reasons[0] || 'nessun setup valido').replace(/(\d)\.(\d)/g, '$1,$2');
      log('Nessuna operazione: ' + r.charAt(0).toLowerCase() + r.slice(1) + '.');
    }
  }

  // 4) capitale, grafico, statistiche
  const u = st.pos && st.pos.entryT <= now ? st.pos.d * (price - st.pos.fill) * st.pos.qty : 0;
  const eq = round(st.balance + u, 2);
  const prevEq = st.equity[st.equity.length - 1];
  if (!prevEq || now - prevEq[0] >= 4 * 3600e3 || Math.abs(eq - prevEq[1]) >= 20 || L.length) st.equity.push([now, eq]);
  if (st.equity.length > 1500) st.equity = st.equity.slice(-1500);
  const T = TL.trendAt(S, S.n - 1);
  const k0 = Math.max(0, S.n - 90);
  const ser = a => a.slice(k0).map(x => round(x, 2));
  st.chart = { t: S.t.slice(k0), o: ser(S.o), h: ser(S.h), l: ser(S.l), c: ser(S.c), e21: ser(S.ema21), e50: ser(S.ema50), forming: forming ? { t: forming.t, o: round(forming.o), h: round(forming.h), l: round(forming.l), c: round(forming.c) } : null };
  st.market = { trend: T.regime, adx: round(T.adx, 1), rsi: round(S.rsi[S.n - 1], 1), atr: round(S.atr[S.n - 1], 2) };
  if (decision && decision.best) st.market.best = { side: decision.best.side, setup: decision.best.setupName, score: decision.best.score, reject: decision.best.reject };
  if (!st.bt || now - st.bt.at > 7 * 864e5) {
    const w0 = TL.warmupOf(S);
    const sigs = TL.signalsFor(S, M, w0, S.n);
    const b = TL.backtest(S, sigs, { start: w0, end: S.n, capital: CFG.capital, riskPct: CFG.riskPct, commPct: CFG.commPct, slipPct: CFG.slipPct, dailyLossPct: CFG.dailyLossPct, step: CFG.step, maxLeverage: CFG.maxLev, minRR: M.minRR });
    const s = b.stats, stepC = Math.max(1, Math.floor(b.curve.length / 80));
    st.bt = { at: now, from: S.t[w0], to: S.t[S.n - 1], n: s.n, winRate: round(s.winRate, 3), pf: s.pf === Infinity ? 'inf' : round(s.pf, 2), ret: round(s.totalReturn, 4), maxDD: round(s.maxDD, 4), avgR: round(s.avgR, 2), buyHold: round(s.buyHold, 4),
      curve: b.curve.filter((_, i) => i % stepC === 0).map(p => [p.t, round(p.eq, 0)]) };
  }
  st.stats = liveStats(st);
  const prevText = st.last && st.last.status === status ? st.last.text : '';
  st.last = { at: now, status, text: L.join(' ') || prevText || 'In attesa della prossima candela da 4 ore.', price: round(price, 2), priceT, eq };
  st.next = nextRun(now);
  for (const t of L.slice().reverse()) if (!(st.log[0] && st.log[0].text === t)) st.log.unshift({ at: now, text: t });
  st.log = st.log.slice(0, 80);
  st.trades = st.trades.slice(0, 300);
  return st;
}

function writeReport(st, tpl, out) {
  const html = fs.readFileSync(tpl, 'utf8');
  const tag = '<script type="application/json" id="botState"></script>';
  if (!html.includes(tag)) throw new Error('Modello HTML senza segnaposto dello stato');
  fs.writeFileSync(out, html.replace(tag, '<script type="application/json" id="botState">' + JSON.stringify(st).replace(/</g, '\\u003c') + '</script>'));
}

if (require.main === module) {
  const a = process.argv.slice(2), now = Number(process.env.BOT_NOW) || Date.now();
  if (a[0] === '--init') {
    fs.writeFileSync(a[1], JSON.stringify(init(now)));
    console.log('Stato iniziale creato');
  } else {
    if (a.length < 3) { console.error('Uso: node bot.js stato_in.json candele.json stato_out.json [modello.html report.html]'); process.exit(2); }
    const st = loadState(a[0]) || init(now);
    let txt = '';
    try { txt = fs.readFileSync(a[1], 'utf8'); } catch (e) { }
    let fine = '';
    try { fine = fs.readFileSync(process.env.CANDLES_15M, 'utf8'); } catch (e) { }
    run(st, txt, now, fine);
    fs.writeFileSync(a[2], JSON.stringify(st));
    if (a[3] && a[4]) writeReport(st, a[3], a[4]);
    console.log(JSON.stringify({ stato: st.last.status, saldo: st.balance, capitale: st.last.eq, posizione: st.pos ? st.pos.side + ' ' + st.pos.qty + ' oz' : 'nessuna', messaggio: st.last.text, prossimo: st.next ? new Date(st.next).toISOString() : null }));
  }
}
module.exports = { run, init, weekend, nextRun, CFG };

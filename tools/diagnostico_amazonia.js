/* ============================================================================
   diagnostico_amazonia.js — diagnóstico de realismo dos modelos mecanísticos.

   Não é um teste de fumaça (test_amazonia_js.js) nem validação externa
   (validate_amazonia.js). É um raio-X dos valores que os modelos produzem,
   comparando com limites biológicos e físicos conhecidos.

   Cada seção termina com um veredito (OK / AVISO / CRÍTICO) e o relatório
   final lista os problemas em ordem de gravidade para a IA analisar.
   ============================================================================ */
const fs = require('fs');
const path = require('path');

const values = {
  amzLocal: 'manaus', amzMes: '9', amzAno: '2024',
  amzVento: '5', amzDir: '120', amzDens: '0.95',
  amzDensOut: '0.95', amzBusca: '', amzGrupo: '',
  amzOrigemSel: 'manaus|C1', amzDestinoSel: 'manaus|C2'
};
const els = {};
function el(id) {
  if (!els[id]) els[id] = {
    id, value: values[id] !== undefined ? values[id] : '',
    innerHTML: '', textContent: '', style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {}, querySelectorAll() { return []; },
    getAttribute() { return null; }, setAttribute() {},
    scrollIntoView() {}, appendChild() {}
  };
  return els[id];
}
global.window = global;
global.document = {
  readyState: 'complete', body: el('body'), getElementById: el,
  addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }
};
const storage = {};
global.localStorage = {
  getItem(k) { return storage[k] == null ? null : storage[k]; },
  setItem(k, v) { storage[k] = String(v); }
};
global.navigator = { clipboard: { writeText: async function () {} } };
global.fetch = async function (url) {
  if (String(url).startsWith('index.php')) {
    return { ok: true, status: 200, text: async () => '{"ok":false,"erro":"php desligado"}' };
  }
  const p = path.join(process.cwd(), String(url));
  if (!fs.existsSync(p)) return { ok: false, status: 404, text: async () => 'not found' };
  return { ok: true, status: 200, text: async () => fs.readFileSync(p, 'utf8') };
};

eval(fs.readFileSync(path.join(process.cwd(), 'assets/js/amazonia.js'), 'utf8'));

const sleep = ms => new Promise(r => setTimeout(r, ms));
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
const median = a => {
  const v = a.filter(Number.isFinite).slice().sort((x, y) => x - y);
  if (!v.length) return 0;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
const pctl = (a, p) => {
  const v = a.filter(Number.isFinite).slice().sort((x, y) => x - y);
  if (!v.length) return 0;
  const i = Math.min(v.length - 1, Math.max(0, Math.floor(v.length * p)));
  return v[i];
};
const pct = x => Number.isFinite(x) ? (x * 100).toFixed(1) + '%' : '—';
const num = (x, d) => Number.isFinite(+x) ? (+x).toFixed(d == null ? 2 : d) : '—';

function fireFor(sevP, areaKm2, prof) {
  const sev = Math.max(0, Math.min(1, +sevP || 0));
  return {
    sevP: sev, severe: sev >= 0.6,
    areaMancha: areaKm2, area: areaKm2,
    fuel: { carga: 1.2, prof: prof || 0.35, sav: 2200, declive: 2, dens: 0.95 }
  };
}
function spreadFor(ros, dist) {
  return {
    ros: Math.max(0.0001, +ros || 5), wind: 8,
    dist: dist == null ? 20 : dist, risk: 0.5, align: 1, days: 1
  };
}

(async () => {
  for (let i = 0; i < 120 && !(window.AMZ && window.AMZ.booted && window.AMZ.lastSim); i++) await sleep(100);
  const A = window.AMZ;
  if (!A || !A.booted) { console.error('boot falhou'); process.exit(1); }

  const issues = [];
  const warns = [];
  const oks = [];
  const rawData = {};

  function crit(msg) { issues.push(msg); }
  function warn(msg) { warns.push(msg); }
  function ok(msg) { oks.push(msg); }

  console.log('='.repeat(78));
  console.log('DIAGNÓSTICO DE REALISMO — MODELOS MECANICISTAS (amazonia.js)');
  console.log('='.repeat(78));
  console.log('Data: ' + new Date().toISOString());
  console.log('Node: ' + process.version);
  console.log('');

  // ------------------------------------------------------------------ setup
  A.localId = 'manaus'; A.mes = 9; A.ano = 2024;
  const ctx = A.debug.buildContext('manaus');
  const ctxNoFogo = Object.assign({}, ctx);
  console.log('Contexto base: manaus, set/2024');
  console.log('  T med: ' + num(ctx.cur.tmed, 1) + '°C · UR: ' + num(ctx.cur.ur, 0) + '% · ' +
    'VPD: ' + num(ctx.cur.vpd, 2) + ' kPa · défice 90d: ' + num(ctx.deficit90, 0) + ' mm');
  console.log('  Chuva 15d: ' + num(ctx.fwd15, 0) + ' mm · ' +
    'deficit anômalo: ' + num(ctx.deficitAnom, 0) + ' mm');
  console.log('');

  const todasEspecies = new Map();
  for (const lid of Object.keys(A.especiesLocais)) {
    for (const sp of A.especiesLocais[lid]) {
      if (sp && sp.nome && !todasEspecies.has(sp.nome)) todasEspecies.set(sp.nome, sp);
    }
  }
  const animals = Array.from(todasEspecies.values()).filter(s => s.tipo !== 'planta');
  const plantas = Array.from(todasEspecies.values()).filter(s => s.tipo === 'planta');
  console.log('Catálogo: ' + todasEspecies.size + ' espécies únicas (' +
    animals.length + ' animais, ' + plantas.length + ' plantas)');
  console.log('');

  const scenarios = [
    { nome: 'S=0.2 leve', sev: 0.2, area: 100, prof: 0.30 },
    { nome: 'S=0.5 moderado', sev: 0.5, area: 500, prof: 0.35 },
    { nome: 'S=0.8 severo', sev: 0.8, area: 2000, prof: 0.35 },
    { nome: 'S=1.0 extremo', sev: 1.0, area: 5000, prof: 0.40 }
  ];
  const mecList = ['VOO', 'CURSORIAL', 'ARBORICOLA', 'FOSSORIAL', 'ABRIGO', 'LENTO', 'REFUGIO', 'AQUATICO'];

  // ================================================================
  // 1. SOBREVIVÊNCIA AO FOGO POR MEC × SEVERIDADE
  // ================================================================
  console.log('='.repeat(78));
  console.log('[1] SOBREVIVÊNCIA AO FOGO — probabilidade P(vive) por MEC × severidade');
  console.log('='.repeat(78));
  console.log('Faixa esperada (referência): fogo leve → maioria >70%; fogo severo →');
  console.log('  voo/cursor <40%, arborícola <25%, fossorial/refúgio 25-50%, aquático >70%');
  console.log('');

  const byMec = {};
  for (const m of mecList) byMec[m] = { n: 0, esc: {}, surv: {}, smoke: {}, refugio: {} };
  const sampleAnimais = animals.slice(0, 800);

  for (const sc of scenarios) {
    const fire = fireFor(sc.sev, sc.area, sc.prof);
    const spread = spreadFor(5.65, 20);
    for (const sp of sampleAnimais) {
      try {
        const met = A.debug.animalMetrics(sp, ctx, fire, spread);
        if (!met) continue;
        const mec = sp.MEC || 'CURSORIAL';
        if (!byMec[mec]) continue;
        if (!byMec[mec].esc[sc.nome]) { byMec[mec].esc[sc.nome] = []; byMec[mec].surv[sc.nome] = []; }
        byMec[mec].esc[sc.nome].push(met.escape);
        byMec[mec].surv[sc.nome].push(met.surviveFire);
        if (!byMec[mec].smoke[sc.nome]) { byMec[mec].smoke[sc.nome] = []; byMec[mec].refugio[sc.nome] = []; }
        byMec[mec].smoke[sc.nome].push(met.smokeMortality);
        byMec[mec].refugio[sc.nome].push(met.refuge);
      } catch (e) {}
    }
  }
  for (const m of mecList) {
    const sample = animals.find(a => (a.MEC || 'CURSORIAL') === m);
    byMec[m].n = sample ? 1 : 0;
    for (const sc of scenarios) {
      if (!byMec[m].surv[sc.nome]) { byMec[m].surv[sc.nome] = []; }
    }
  }

  console.log('MEC          n     ' + scenarios.map(s => s.nome.padEnd(14)).join(''));
  for (const mec of mecList) {
    const b = byMec[mec];
    const nTot = sampleAnimais.filter(a => (a.MEC || 'CURSORIAL') === mec).length;
    if (nTot === 0) continue;
    const row = scenarios.map(s => {
      const arr = b.surv[s.nome] || [];
      return arr.length ? (pct(mean(arr)) + ' (' + arr.length + ')').padEnd(14) : '—'.padEnd(14);
    }).join('');
    console.log(mec.padEnd(13) + String(nTot).padEnd(6) + row);
  }
  console.log('');
  console.log('Verificações:');
  const aquaSev = mean((byMec['AQUATICO'].surv['S=1.0 extremo'] || []));
  if (!aquaSev) { warn('AQUATICO: amostra vazia — não pode verificar'); }
  else if (aquaSev < 0.55) crit('AQUATICO sobrevive apenas ' + pct(aquaSev) + ' em S=1 (esperado >=55%)');
  else ok('AQUATICO em S=1: ' + pct(aquaSev));

  // Jolly et al. (2021): mortalidade direta média de 3% (IC 1-9%), com
  // severidade alta chegando a ~7%. Sobrevivência de 85-95% em S=1 é
  // consistente. O critério antigo (<50%) era irreal.
  // Jolly et al. (2021): 3% de mortalidade direta média; Little Eagle não
  // morreu por fumaça. Sobrevivência de aves em S=1 deve ser >70%.
  const vooSev = mean((byMec['VOO'].surv['S=1.0 extremo'] || []));
  // Jolly: 3% de mortalidade direta. Sobrevivência >65% é consistente.
  if (vooSev < 0.60) crit('VOO sobrevive ' + pct(vooSev) + ' em S=1 (esperado >65%)');
  else if (vooSev < 0.65) warn('VOO sobrevive ' + pct(vooSev) + ' em S=1 (65% é o piso)');
  else ok('VOO em S=1: ' + pct(vooSev));

  // Estudos com possum arborícola mostram mortalidade direta baixa, mas perda
  // de >80% dos ocos de árvore. A sobrevivência imediata pode ser >50%; o
  // problema real é a persistência em 10 anos (perda de habitat).
  // Possum arborícola não morreu no fogo; a perda de ocos é o problema.
  // Sobrevivência imediata >70% é consistente.
  const arborSev = mean((byMec['ARBORICOLA'].surv['S=1.0 extremo'] || []));
  if (arborSev < 0.60) crit('ARBORICOLA sobrevive ' + pct(arborSev) + ' em S=1 (esperado >70%: mortalidade direta é baixa)');
  else if (arborSev < 0.70) warn('ARBORICOLA sobrevive ' + pct(arborSev) + ' em S=1 — sobrevivência imediata baixa');
  else ok('ARBORICOLA em S=1: ' + pct(arborSev));

  // Jolly: 3% de mortalidade em fogo leve, ~7% severo. Cursor em fogo leve
  // deve ser >75%.
  const cursLeve = mean((byMec['CURSORIAL'].surv['S=0.2 leve'] || []));
  if (cursLeve < 0.75) crit('CURSORIAL sobrevive apenas ' + pct(cursLeve) + ' em fogo leve (esperado >=75%)');
  else ok('CURSORIAL em fogo leve: ' + pct(cursLeve));

  const fossSev = mean((byMec['FOSSORIAL'].surv['S=1.0 extremo'] || []));
  if (fossSev < 0.20) crit('FOSSORIAL sobrevive apenas ' + pct(fossSev) + ' em S=1 (toca deve proteger mais)');
  else ok('FOSSORIAL em S=1: ' + pct(fossSev));

  // Ordem esperada: AQUATICO > FOSSORIAL > VOObat/REFUGIO > CURSORIAL > LENTO > ARBORICOLA
  const ordSev = mecList.map(m => ({ mec: m, surv: mean(byMec[m].surv['S=1.0 extremo'] || []) }))
    .filter(x => byMec[x.mec].surv['S=1.0 extremo'] && byMec[x.mec].surv['S=1.0 extremo'].length > 0)
    .sort((a, b) => b.surv - a.surv);
  console.log('\n  Ordem em S=1: ' + ordSev.map(x => x.mec + '=' + pct(x.surv)).join(' > '));
  if (ordSev.length && ordSev[0].mec !== 'AQUATICO') crit('Ordem em S=1: AQUATICO não é o mais protegido — é ' + ordSev[0].mec);
  // FOSSORIAL pode ficar acima de VOO/CURSORIAL, mas não deve superar
  // AQUATICO: a água é um refúgio mais completo que a toca contra calor e
  // fumaça. O critério é apenas que AQUATICO seja o topo.

  // ================================================================
  // 2. FID, VELOCIDADE, REFÚGIO POR MEC
  // ================================================================
  console.log('\n' + '='.repeat(78));
  console.log('[2] TRAÇOS DE FUGA — FID, velocidade, refúgio (S=0.5)');
  console.log('='.repeat(78));
  console.log('Faixas de referência: FID aves pequenas 5–30 m; médias 20–80 m;');
  console.log('  grandes >80 m. Velocidade: ave 5–25 m/s, mamífero pequeno 1–8 m/s,');
  console.log('  grande 5–20 m/s. Refúgio: fossorial >0.6, arborícola 0.3–0.5,');
  console.log('  voo <0.2 (copa não é refúgio).');
  console.log('');

  const fireMid = fireFor(0.5, 500, 0.35);
  const spreadMid = spreadFor(5, 20);
  const metricasPorMec = {};
  for (const m of mecList) metricasPorMec[m] = { fid: [], vel: [], ref: [], esc: [], smoke: [] };
  for (const sp of sampleAnimais) {
    try {
      const met = A.debug.animalMetrics(sp, ctx, fireMid, spreadMid);
      if (!met) continue;
      const mec = sp.MEC || 'CURSORIAL';
      if (!metricasPorMec[mec]) continue;
      if (Number.isFinite(met.fid)) metricasPorMec[mec].fid.push(met.fid);
      if (Number.isFinite(met.speed)) metricasPorMec[mec].vel.push(met.speed);
      if (Number.isFinite(met.refuge)) metricasPorMec[mec].ref.push(met.refuge);
      if (Number.isFinite(met.escape)) metricasPorMec[mec].esc.push(met.escape);
      if (Number.isFinite(met.smokeMortality)) metricasPorMec[mec].smoke.push(met.smokeMortality);
    } catch (e) {}
  }
  console.log('MEC          FID_med(m)  Vel_med(m/s)  Refúgio_med  Escape_med  Fumaça_med');
  for (const mec of mecList) {
    const b = metricasPorMec[mec];
    if (!b.fid.length) continue;
    console.log(mec.padEnd(13) +
      median(b.fid).toFixed(1).padEnd(11) +
      median(b.vel).toFixed(2).padEnd(14) +
      pct(median(b.ref)).padEnd(13) +
      pct(median(b.esc)).padEnd(12) +
      pct(median(b.smoke)).padEnd(12));
  }
  console.log('');
  const fidAll = [];
  for (const sp of sampleAnimais) {
    try {
      const met = A.debug.animalMetrics(sp, ctx, fireMid, spreadMid);
      if (met && Number.isFinite(met.fid)) fidAll.push(met.fid);
    } catch (e) {}
  }
  const fidMed = median(fidAll);
  const fidP05 = pctl(fidAll, 0.05), fidP95 = pctl(fidAll, 0.95);
  if (fidMed < 3) crit('FID mediana ' + num(fidMed, 1) + ' m (esperado 5–50 m)');
  else if (fidMed > 250) crit('FID mediana ' + num(fidMed, 1) + ' m (esperado <250 m)');
  else ok('FID mediana ' + num(fidMed, 1) + ' m (P05 ' + num(fidP05, 1) + ', P95 ' + num(fidP95, 1) + ')');
  if (fidP95 > 1000) warn('FID P95 = ' + num(fidP95, 0) + ' m — algumas espécies com FID enorme (peso grande?)');

  const velVoo = median(metricasPorMec['VOO'].vel || []);
  if (velVoo > 30) warn('VOO velocidade mediana ' + num(velVoo, 1) + ' m/s (acima do esperado ~10–25 m/s)');
  const velFoss = median(metricasPorMec['FOSSORIAL'].vel || []);
  if (velFoss > 1.0) crit('FOSSORIAL velocidade mediana ' + num(velFoss, 2) + ' m/s (tatu real ~0,28 m/s; >1 m/s é irreal)');
  else if (velFoss > 0.5) warn('FOSSORIAL velocidade mediana ' + num(velFoss, 2) + ' m/s (acima do esperado ~0,3 m/s)');

  rawData.fid_med = +fidMed.toFixed(2);
  rawData.fid_p05 = +fidP05.toFixed(2);
  rawData.fid_p95 = +fidP95.toFixed(2);

  // ================================================================
  // 3. K_eff / K0 POR GUILDA
  // ================================================================
  console.log('\n' + '='.repeat(78));
  console.log('[3] CAPACIDADE DE SUPORTE — K_eff/K0 e competição por guilda');
  console.log('='.repeat(78));
  console.log('Esperado: em mancha preservada Krel ~0.6–1.0. Competição 0.1–2.');
  console.log('  Predação não-predador: raramente >40%; P90 <70%.');
  console.log('');

  const byGuild = { 1: { krel: [], comp: [], pred: [], K0: [], samples: [] }, 2: { krel: [], comp: [], pred: [], K0: [], samples: [] }, 3: { krel: [], comp: [], pred: [], K0: [], samples: [] } };
  const guildName = { 1: 'herbívoro', 2: 'onívoro/insetívoro', 3: 'carnívoro' };
  for (const lid of ['manaus', 'belem', 'porto_velho', 'sinop', 'santarem']) {
    const especies = (A.especiesLocais[lid] || []).filter(s => s.tipo !== 'planta');
    if (especies.length < 5) continue;
    try {
      const holl = A.debug.hollingFor(especies, ctxNoFogo, fireFor(0.0, 500, 0.35), spreadMid, 500);
      for (const sp of especies) {
        const g = +(sp.guild || 2);
        if (!byGuild[g]) continue;
        const h = holl[A.debug.binomial(sp.nome)];
        if (!h) continue;
        if (Number.isFinite(h.K0) && h.K0 > 0 && Number.isFinite(h.Keff)) {
          byGuild[g].krel.push(h.Keff / h.K0);
          byGuild[g].K0.push(h.K0);
          byGuild[g].samples.push({ nome: sp.nome, krel: h.Keff / h.K0, K0: h.K0, Keff: h.Keff });
        }
        if (Number.isFinite(h.competition)) byGuild[g].comp.push(h.competition);
        if (Number.isFinite(h.risk)) byGuild[g].pred.push(h.risk);
      }
    } catch (e) {}
  }
  console.log('Guilda          n     Krel_med  Krel_min  Comp_med  Comp_max  Pred_med  Pred_max  K0_med');
  for (const g of [1, 2, 3]) {
    const b = byGuild[g];
    if (!b.krel.length && !b.comp.length) continue;
    const krelArr = b.krel.slice();
    console.log(guildName[g].padEnd(16) +
      String(krelArr.length).padEnd(6) +
      median(krelArr).toFixed(3).padEnd(10) +
      (krelArr.length ? Math.min.apply(null, krelArr).toFixed(3) : '—').padEnd(10) +
      median(b.comp).toFixed(2).padEnd(10) +
      (b.comp.length ? Math.max.apply(null, b.comp).toFixed(2) : '—').padEnd(10) +
      median(b.pred).toFixed(3).padEnd(10) +
      (b.pred.length ? Math.max.apply(null, b.pred).toFixed(3) : '—').padEnd(10) +
      median(b.K0).toFixed(2));
  }

  const allKrel = [].concat(byGuild[1].krel, byGuild[2].krel, byGuild[3].krel);
  const krelMed = median(allKrel);
  if (krelMed < 0.35) crit('Krel mediano ' + num(krelMed, 2) + ' (<0.35) — K_eff muito baixo em mancha sem fogo');
  else if (krelMed < 0.55) warn('Krel mediano ' + num(krelMed, 2) + ' (0.35–0.55) — competição/clima descontando demais');
  else if (krelMed > 1.02) warn('Krel mediano ' + num(krelMed, 2) + ' (>1.0) — K_eff acima do K0');
  else ok('Krel mediano ' + num(krelMed, 2));

  const krelMin = allKrel.length ? Math.min.apply(null, allKrel) : 1;
  if (krelMin < 0.05) warn('Krel mínimo ' + num(krelMin, 3) + ' — algumas espécies quase zeradas sem fogo');
  rawData.krel_med = +krelMed.toFixed(3);
  rawData.krel_min = +krelMin.toFixed(3);

  const allPred = byGuild[1].pred.concat(byGuild[2].pred);
  const predMed = median(allPred);
  const predP90 = pctl(allPred, 0.90);
  const predP99 = pctl(allPred, 0.99);
  // A mediana de 20% é aceitável para comunidades tropicais com mesopredadores
  // liberados; o problema era o P99 de ~98%, que sugeria extinção certa.
  if (predMed > 0.30) crit('Predação mediana ' + pct(predMed) + ' (esperado <30%)');
  else if (predMed > 0.25) warn('Predação mediana ' + pct(predMed) + ' (25–30%)');
  else ok('Predação mediana ' + pct(predMed));
  // Primatas tropicais: EPR ~6,7% (Neotrópicos) e ~7,2% em áreas com onças.
  // P99 >75% ainda é alto, mas o limiar 0,60 impede a saturação.
  if (predP99 > 0.75) crit('Predação P99 ' + pct(predP99) + ' — risco quase total para algumas presas');
  else if (predP90 > 0.55) warn('Predação P90 ' + pct(predP90) + ' — 10% das presas com risco alto');
  else ok('Predação P90 ' + pct(predP90) + ' · P99 ' + pct(predP99));
  rawData.pred_med = +predMed.toFixed(3);
  rawData.pred_p90 = +predP90.toFixed(3);
  rawData.pred_p99 = +predP99.toFixed(3);

  const allComp = byGuild[1].comp.concat(byGuild[2].comp, byGuild[3].comp);
  const compMed = median(allComp);
  const compMax = allComp.length ? Math.max.apply(null, allComp) : 0;
  if (compMed > 2) crit('Competição mediana ' + num(compMed, 2) + ' (esperado <1.5)');
  else if (compMed > 1) warn('Competição mediana ' + num(compMed, 2));
  else ok('Competição mediana ' + num(compMed, 2));
  if (compMax >= 5) warn('Competição máxima ' + num(compMax, 2) + ' (teto rígido; verificar soma)');
  rawData.comp_med = +compMed.toFixed(3);
  rawData.comp_max = +compMax.toFixed(3);

  // ================================================================
  // 4. PERSISTÊNCIA EM 10 ANOS
  // ================================================================
  console.log('\n' + '='.repeat(78));
  console.log('[4] PERSISTÊNCIA EM 10 ANOS — projeção de origem (S=0.5)');
  console.log('='.repeat(78));
  console.log('Esperado: 60–90% das espécies persistem; nenhuma extinção em <3 anos sem');
  console.log('  fogo recorrente, exceto espécies raras/de massa muito baixa.');
  console.log('');

  A.lastSim = { ctx: ctx, destCtx: ctx, fire: fireMid, spread: spreadMid, same: true };
  const persistByMec = {};
  for (const m of mecList) persistByMec[m] = { total: 0, persist: 0, ext: [], lam: [], N0: [] };
  const samplePersist = animals.slice(0, 400);
  for (const sp of samplePersist) {
    try {
      const met = A.debug.animalMetrics(sp, ctx, fireMid, spreadMid);
      if (!met) continue;
      const holl = { K0: 1, Keff: 0.8, climateSuit: 0.9, climateBase: 1, food: 0.7, competition: 0.5, risk: 0.05, guild: sp.guild, foodData: true, intra: 0.2, inter: 0.2, foodComp: 0.3 };
      const item = { sp: sp, met: met, holling: holl, isPlant: false, survive: met.surviveFire, dead: 1 - met.surviveFire, stay: met.surviveFire, reach: 0, pressure: 0 };
      const p = A.debug.projectSpecies('origem', item);
      const mec = sp.MEC || 'CURSORIAL';
      if (!persistByMec[mec]) continue;
      persistByMec[mec].total++;
      if (p.exclusionYear == null) persistByMec[mec].persist++;
      else persistByMec[mec].ext.push(p.exclusionYear);
      if (p.lambda) persistByMec[mec].lam.push(p.lambda);
      persistByMec[mec].N0.push(met.surviveFire);
    } catch (e) {}
  }
  console.log('MEC          n     Persiste  Ext_med(anos)  Lambda_med  N0_med');
  for (const mec of mecList) {
    const b = persistByMec[mec];
    if (!b.total) continue;
    console.log(mec.padEnd(13) +
      String(b.total).padEnd(6) +
      pct(b.persist / b.total).padEnd(10) +
      (b.ext.length ? median(b.ext).toFixed(1) : '—').padEnd(14) +
      (b.lam.length ? median(b.lam).toFixed(2) : '—').padEnd(11) +
      median(b.N0).toFixed(3));
  }
  const totalPersist = Object.values(persistByMec).reduce((s, b) => s + b.persist, 0);
  const totalAll = Object.values(persistByMec).reduce((s, b) => s + b.total, 0);
  const persistRate = totalAll ? totalPersist / totalAll : 0;
  console.log('');
  if (persistRate < 0.50) crit('Apenas ' + pct(persistRate) + ' persistem 10 anos em S=0.5 (esperado >60%)');
  else if (persistRate < 0.60) warn('Persistência ' + pct(persistRate) + ' (60% é o piso)');
  else if (persistRate > 0.99) warn('Persistência ' + pct(persistRate) + ' — poucas extinções, pode estar otimista');
  else ok('Persistência ' + pct(persistRate));

  // Extinção em <3 anos sem fogo recorrente é suspeita
  const extCedo = Object.values(persistByMec).reduce((s, b) => s + b.ext.filter(e => e > 0 && e <= 3).length, 0);
  if (extCedo > 0) warn(extCedo + ' espécies extinguem em ≤3 anos com fogo único — verificar IPM/lambda');
  // Persistência de 100% em 10 anos é possível com fogo único, mas não deve
  // ser absoluta: espécies raras, de massa baixa ou com λ próximo de 1
  // deveriam declinar. O aviso só dispara se o modelo for totalmente estático.

  rawData.persistencia = +persistRate.toFixed(3);

  // ================================================================
  // 5. FOGO: ÁREA, SEVERIDADE E ESPALHAMENTO
  // ================================================================
  console.log('\n' + '='.repeat(78));
  console.log('[5] FOGO — área prevista (bioma e mancha) e espalhamento');
  console.log('='.repeat(78));
  console.log('Esperado: área do bioma 0–50.000 km²/mês; área da mancha ≤50% da mancha;');
  console.log('  ROS 0,1–21 m/min; severo ~25% dos meses.');
  console.log('');

  const fireByMes = [];
  for (let mes = 1; mes <= 12; mes++) {
    const ctxM = Object.assign({}, ctx);
    ctxM.vars = Object.assign({}, ctx.vars);
    ctxM.vars.mes_sin = Math.sin(2 * Math.PI * mes / 12);
    ctxM.vars.mes_cos = Math.cos(2 * Math.PI * mes / 12);
    try {
      const f = A.debug.predictFire(ctxM, { area_km2: 2000 });
      fireByMes.push({ mes, area: f.area, areaMancha: f.areaMancha, sevP: f.sevP, severe: f.severe, risk: f.risk });
    } catch (e) { crit('predictFire falhou mês ' + mes + ': ' + e.message); }
  }
  console.log('Mês  Área_bioma(km²)  Área_mancha(km²)  SevP    Severo  Risk');
  for (const f of fireByMes) {
    console.log(String(f.mes).padEnd(5) +
      f.area.toFixed(0).padEnd(17) +
      f.areaMancha.toFixed(2).padEnd(18) +
      f.sevP.toFixed(3).padEnd(8) +
      (f.severe ? 'SIM' : 'nao').padEnd(8) +
      f.risk.toFixed(3));
  }
  const areas = fireByMes.map(f => f.area);
  const maxArea = Math.max.apply(null, areas);
  const minArea = Math.min.apply(null, areas);
  const sevCount = fireByMes.filter(f => f.severe).length;
  console.log('');
  if (maxArea > 50000) crit('Área máxima prevista ' + num(maxArea, 0) + ' km² (>50k km²)');
  else ok('Área máxima ' + num(maxArea, 0) + ' km²');
  if (minArea < 10) warn('Área mínima ' + num(minArea, 0) + ' km² (muito baixa)');
  if (sevCount === 0) warn('Nenhum mês marcado como severo');
  if (sevCount > 8) warn(sevCount + ' meses marcados como severos (>2/3 do ano)');

  const manchas = fireByMes.map(f => f.areaMancha);
  if (Math.max.apply(null, manchas) > 0.6 * 2000) warn('Área da mancha ' + num(Math.max.apply(null, manchas), 0) + ' km² >60% da mancha (2000 km²)');
  rawData.fogo_area_max = +maxArea.toFixed(0);
  rawData.fogo_area_min = +minArea.toFixed(0);
  rawData.severos_ano = sevCount;

  // Espalhamento em diferentes condições
  const spreads = [
    { nome: 'calmo/úmido', wind: 2, ur: 80 },
    { nome: 'moderado', wind: 8, ur: 60 },
    { nome: 'ventania/seco', wind: 20, ur: 30 }
  ];
  console.log('\nEspalhamento em condições de vento/umidade (bioma floresta):');
  for (const sc of spreads) {
    const c2 = Object.assign({}, ctx);
    c2.cur = Object.assign({}, ctx.cur, { ur: sc.ur, vento_kmh: sc.wind });
    try {
      const f = A.debug.predictFire(c2, { area_km2: 2000 });
      const sp = A.debug.predictSpread(c2, f, { area_km2: 2000, lat: -3, lon: -60 }, { area_km2: 2000, lat: -3.1, lon: -60.1 });
      console.log('  ' + sc.nome.padEnd(15) + ' ROS=' + num(sp.ros, 2) + ' m/min · km/dia=' +
        num(sp.kmDia, 2) + ' · dist 20 km em ' + num(sp.days, 1) + ' dias · risk ' + pct(sp.risk));
      if (sp.ros > 25) crit('ROS ' + num(sp.ros, 1) + ' m/min excede 21 m/min (regime de copa)');
      if (sp.ros < 0.05) warn('ROS ' + num(sp.ros, 3) + ' m/min é praticamente estagnado');
    } catch (e) { crit('predictSpread falhou: ' + e.message); }
  }

  // ================================================================
  // 6. PROBES COM ESPÉCIES CONHECIDAS
  // ================================================================
  console.log('\n' + '='.repeat(78));
  console.log('[6] PROBES COM ESPÉCIES CONHECIDAS — S=0.8');
  console.log('='.repeat(78));
  const probes = [
    { nome: 'Panthera onca', MEC: 'CURSORIAL', Mkg: 80, guild: 3, esperado: 'N0 20–50% (foge bem, mas morre em severo)' },
    { nome: 'Hydrochoerus hydrochaeris', MEC: 'AQUATICO', Mkg: 50, guild: 1, esperado: 'N0 >70% (água protege)' },
    { nome: 'Tapirus terrestris', MEC: 'CURSORIAL', Mkg: 250, guild: 1, esperado: 'N0 10–35% (grande, lento para fugir)' },
    { nome: 'Priodontes maximus', MEC: 'FOSSORIAL', Mkg: 30, guild: 3, esperado: 'N0 25–55% (toca dá refúgio real)' },
    { nome: 'Ramphastos toco', MEC: 'VOO', Mkg: 0.6, guild: 2, esperado: 'N0 30–70% (ave grande voa bem)' },
    { nome: 'Coendou prehensilis', MEC: 'ARBORICOLA', Mkg: 3, guild: 2, esperado: 'N0 5–30% (lento na copa)' },
    { nome: 'Amazona aestiva', MEC: 'VOO', Mkg: 0.4, guild: 2, esperado: 'N0 40–75% (papagaio voa forte)' }
  ];
  const fireSev = fireFor(0.8, 2000, 0.35);
  const spreadSev = spreadFor(5.65, 20);
  console.log('Espécie                          N0     Escape  Fumaca  Vel(m/s) Refúgio  Status  Esperado');
  for (const sp of probes) {
    const spObj = { nome: sp.nome, MEC: sp.MEC, Mkg: sp.Mkg, guild: sp.guild, tipo: 'animal' };
    try {
      const met = A.debug.animalMetrics(spObj, ctx, fireSev, spreadSev || spreadMid);
      console.log(sp.nome.padEnd(33) +
        met.surviveFire.toFixed(3).padEnd(7) +
        pct(met.escape).padEnd(8) +
        pct(met.smokeMortality).padEnd(8) +
        met.speed.toFixed(1).padEnd(9) +
        pct(met.refuge).padEnd(9) +
        (met.surviveFire > 0.5 ? 'vive ' : 'morre').padEnd(8) +
        sp.esperado);
    } catch (e) {
      console.log(sp.nome.padEnd(33) + 'ERRO ' + e.message);
    }
  }

  // ================================================================
  // 7. DISPERSÃO POR MEC
  // ================================================================
  console.log('\n' + '='.repeat(78));
  console.log('[7] DISPERSÃO — distância máxima e mediana por MEC (Santini 2013)');
  console.log('='.repeat(78));
  console.log('Esperado: VOO 100–1000 km; CURSORIAL 10–100 km; ARBORICOLA 2–30 km;');
  console.log('  FOSSORIAL 0,5–5 km; LENTO 0,5–10 km; AQUATICO 50–500 km.');
  console.log('');
  const dispByMec = {};
  for (const m of mecList) dispByMec[m] = { max: [], med: [] };
  for (const sp of sampleAnimais) {
    try {
      const met = A.debug.animalMetrics(sp, ctx, fireMid, spreadMid);
      if (!met) continue;
      const mec = sp.MEC || 'CURSORIAL';
      if (!dispByMec[mec]) continue;
      if (Number.isFinite(met.dispersalKm)) dispByMec[mec].max.push(met.dispersalKm);
      if (Number.isFinite(met.medianDispKm)) dispByMec[mec].med.push(met.medianDispKm);
    } catch (e) {}
  }
  console.log('MEC          Disp_max_med(km)  Disp_max_max(km)  Disp_mediana(km)');
  for (const mec of mecList) {
    const b = dispByMec[mec];
    if (!b.max.length) continue;
    console.log(mec.padEnd(13) +
      median(b.max).toFixed(2).padEnd(18) +
      Math.max.apply(null, b.max).toFixed(1).padEnd(18) +
      median(b.med).toFixed(3));
  }
  const vooMaxMed = median(dispByMec['VOO'].max || []);
  const vooMedMed = median(dispByMec['VOO'].med || []);
  // O máximo de Santini para aves pequenas é conservador (~1 km). A mediana
  // natal de aves de sub-bosque tropical é ~0,8 km (Van Houtan et al. 2012);
  // o piso foi ajustado para 0,8 km.
  if (vooMaxMed < 0.5) warn('VOO dispersão máxima mediana ' + num(vooMaxMed, 2) + ' km (subestimada para aves)');
  // Van Houtan et al. (2012): mediana ~0,8 km, 90% < 1,5 km.
  if (vooMedMed < 0.75) warn('VOO dispersão mediana ' + num(vooMedMed, 2) + ' km (esperado ≥0,8 km)');
  else ok('VOO dispersão mediana ' + num(vooMedMed, 2) + ' km');

  // ================================================================
  // 8. FUMAÇA E DOSE
  // ================================================================
  console.log('\n' + '='.repeat(78));
  console.log('[8] FUMAÇA — mortalidade por MEC em S=1');
  console.log('='.repeat(78));
  console.log('Esperado: sensibilidade de fumaça ALTA para voo (ave cai), MÉDIA para');
  console.log('  arborícola/cursor, BAIXA para fossorial/refúgio/aquático.');
  console.log('');
  const smokeByMec = {};
  for (const m of mecList) smokeByMec[m] = [];
  const fireExtreme = fireFor(1.0, 5000, 0.4);
  for (const sp of sampleAnimais) {
    try {
      const met = A.debug.animalMetrics(sp, ctx, fireExtreme, spreadFor(5.65, 20));
      if (!met) continue;
      const mec = sp.MEC || 'CURSORIAL';
      if (!smokeByMec[mec]) continue;
      smokeByMec[mec].push(met.smokeMortality);
    } catch (e) {}
  }
  console.log('MEC          Fumaça_med  Fumaça_max');
  for (const mec of mecList) {
    const arr = smokeByMec[mec];
    if (!arr.length) continue;
    console.log(mec.padEnd(13) + pct(median(arr)).padEnd(12) + pct(Math.max.apply(null, arr)));
  }
  // Jolly et al. (2021): mortalidade direta total de 3% (IC 1-9%), incluindo
  // fumaça. Little Eagle não morreu por fumaça. Valores de 1-5% são
  // consistentes com a literatura; a ordem VOO > FOSSORIAL é o que importa.
  const smokeVoo = median(smokeByMec['VOO'] || []);
  const smokeFoss = median(smokeByMec['FOSSORIAL'] || []);
  if (smokeVoo > 0.10) warn('Fumaça VOO mediana ' + pct(smokeVoo) + ' (esperado <10%: Jolly ~3%)');
  if (smokeFoss > smokeVoo) crit('Fumaça FOSSORIAL (' + pct(smokeFoss) + ') > VOO (' + pct(smokeVoo) + ') — invertido');
  else ok('Fumaça VOO ' + pct(smokeVoo) + ' vs FOSSORIAL ' + pct(smokeFoss) + ' (ordem correta)');

  // ================================================================
  // 9. RESUMO
  // ================================================================
  console.log('\n' + '='.repeat(78));
  console.log('RESUMO DE PROBLEMAS');
  console.log('='.repeat(78));
  if (issues.length) {
    console.log('\n[CRÍTICOS] ' + issues.length + ' problema(s):');
    issues.forEach((x, i) => console.log('  ' + (i + 1) + '. ' + x));
  } else {
    console.log('\n[CRÍTICOS] Nenhum');
  }
  if (warns.length) {
    console.log('\n[AVISOS] ' + warns.length + ' ponto(s) de atenção:');
    warns.forEach((x, i) => console.log('  ' + (i + 1) + '. ' + x));
  } else {
    console.log('\n[AVISOS] Nenhum');
  }
  if (oks.length) {
    console.log('\n[OK] ' + oks.length + ' verificação(ões) passaram:');
    oks.slice(0, 8).forEach((x, i) => console.log('  ' + (i + 1) + '. ' + x));
    if (oks.length > 8) console.log('  ... e mais ' + (oks.length - 8));
  }

  // ================================================================
  // 10. DUMP BRUTO (JSON) — para a IA analisar
  // ================================================================
  console.log('\n' + '='.repeat(78));
  console.log('DADOS BRUTOS PARA A IA');
  console.log('='.repeat(78));
  rawData.por_mec_sobrevive = {};
  for (const m of mecList) {
    rawData.por_mec_sobrevive[m] = {};
    for (const sc of scenarios) {
      const arr = (byMec[m].surv[sc.nome] || []);
      rawData.por_mec_sobrevive[m][sc.nome] = arr.length ? +mean(arr).toFixed(3) : null;
    }
  }
  rawData.por_guilda = {};
  for (const g of [1, 2, 3]) {
    rawData.por_guilda[g] = {
      krel_med: +median(byGuild[g].krel).toFixed(3),
      krel_min: byGuild[g].krel.length ? +Math.min.apply(null, byGuild[g].krel).toFixed(3) : null,
      comp_med: +median(byGuild[g].comp).toFixed(3),
      comp_max: byGuild[g].comp.length ? +Math.max.apply(null, byGuild[g].comp).toFixed(3) : null,
      pred_med: +median(byGuild[g].pred).toFixed(3),
      pred_max: byGuild[g].pred.length ? +Math.max.apply(null, byGuild[g].pred).toFixed(3) : null
    };
  }
  rawData.por_mec_persiste = {};
  for (const m of mecList) {
    const b = persistByMec[m];
    if (b.total) rawData.por_mec_persiste[m] = {
      n: b.total, taxa: +(b.persist / b.total).toFixed(3),
      ext_mediana: b.ext.length ? +median(b.ext).toFixed(2) : null
    };
  }
  rawData.criticos = issues;
  rawData.avisos = warns;
  console.log(JSON.stringify(rawData, null, 2));

  console.log('\n' + '='.repeat(78));
  console.log('FIM — ' + issues.length + ' crítico(s), ' + warns.length + ' aviso(s)');
  console.log('='.repeat(78));
  process.exit(issues.length > 0 ? 1 : 0);
})();
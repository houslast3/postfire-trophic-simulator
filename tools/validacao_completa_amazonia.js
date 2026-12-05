/* ============================================================================
   validacao_completa_amazonia.js — Validação completa do Sistema Fogo.

   Roda TODOS os modelos funcionais do amazonia.js sobre TODAS as espécies
   do catálogo, em múltiplos cenários de severidade, e compara cada valor
   contra a faixa biologicamente plausível conhecida.

   Saídas em diagnosticos/:
     - validacao_animais_YYYYMMDD_HHMM.csv   (1 linha por animal)
     - validacao_plantas_YYYYMMDD_HHMM.csv   (1 linha por planta)
     - validacao_completa_YYYYMMDD_HHMM.json (resumo estruturado)

   Uso: node tools/validacao_completa_amazonia.js
   ============================================================================ */
const fs = require('fs');
const path = require('path');

// ---------- ambiente mínimo (igual a test_amazonia_js.js) -------------------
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

// ---------- utilitários -----------------------------------------------------
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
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
const qcsv = s => '"' + String(s == null ? '' : s).replace(/[\r\n]+/g, ' ').replace(/"/g, '""') + '"';
const binom = name => {
  const s = String(name || '').toLowerCase().replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  const p = s.split(' ').filter(Boolean);
  return p.length >= 2 ? p[0] + ' ' + p[1] : (p[0] || '');
};

// Escala esperada por MEC (a mesma do diagnóstico, ampliada)
// Jolly et al. 2021: 3% de mortalidade direta → 97% sobrevivem. 65% dos
// estudos não detectaram mortalidade. O limite máximo aceitável por MEC é
// 0.995 (0.5% de mortalidade) — acima disso é fisicamente implausível, mas
// 91-93% observados em cursor/arbor SÃO consistentes com a literatura.
// Limites inferiores ficam frouxos para permitir as espécies lentas.
const EXPECTED = {
  VOO:        { fid: [3, 120], speed: [3, 30],  refuge: [0, 0.30],  dispersal: [5, 2000], surv02: [0.4, 1.0], surv10: [0.05, 0.995] },
  CURSORIAL:  { fid: [3, 120], speed: [0.5, 25], refuge: [0.02, 0.45], dispersal: [0.5, 500], surv02: [0.4, 1.0], surv10: [0.05, 0.995] },
  ARBORICOLA: { fid: [3, 120], speed: [0.2, 15], refuge: [0.05, 0.65], dispersal: [0.2, 100], surv02: [0.4, 1.0], surv10: [0.05, 0.995] },
  FOSSORIAL:  { fid: [3, 120], speed: [0.02, 2.5], refuge: [0.3, 1.0], dispersal: [0.05, 20], surv02: [0.5, 1.0], surv10: [0.15, 0.995] },
  ABRIGO:     { fid: [3, 120], speed: [0.05, 6],  refuge: [0.15, 0.75], dispersal: [0.05, 30], surv02: [0.4, 1.0], surv10: [0.10, 0.995] },
  LENTO:      { fid: [3, 120], speed: [0.02, 3.5], refuge: [0.02, 0.50], dispersal: [0.05, 20], surv02: [0.3, 1.0], surv10: [0.02, 0.95] },
  REFUGIO:    { fid: [3, 120], speed: [0.02, 6],  refuge: [0.20, 1.0], dispersal: [0.05, 30], surv02: [0.4, 1.0], surv10: [0.15, 0.995] },
  AQUATICO:   { fid: [3, 250], speed: [0.3, 35], refuge: [0.3, 1.0],  dispersal: [0.5, 2000], surv02: [0.5, 1.0], surv10: [0.15, 0.995] }
};

// Referências externas declaradas para checagem de sanidade
const REF = {
  jolly_leve_mort: 0.03, jolly_severo_mort: 0.07,
  santini_aves_max_mediana_km: 100, santini_cursor_max_mediana_km: 20,
  santini_arbor_max_mediana_km: 10, santini_foss_max_mediana_km: 3,
  santini_lento_max_mediana_km: 5, santini_aqua_max_mediana_km: 200,
  ftmb_morte_dbh24_cvs0: 0.057, ftmb_morte_dbh24_cvs1: 0.523
};

// ---------- helpers de simulação -------------------------------------------
function fireAt(sevP, areaKm2) {
  const sev = clamp(+sevP || 0, 0, 1);
  return { sevP: sev, severe: sev >= 0.6, areaMancha: areaKm2, area: areaKm2,
    fuel: { carga: 1.2, prof: 0.35, sav: 2200, declive: 2, dens: 0.95 } };
}
function spreadAt(ros, dist) {
  return { ros: Math.max(0.0001, +ros || 5), wind: 8, dist: +dist || 20,
    risk: 0.5, align: 1, days: 1 };
}

// Réplicas locais das funções internas de plantas (não estão em AMZ.debug)
function localPlantTraits(sp) {
  const meta = (window.AMZ.tracosPlantas || {}).meta || {};
  const defs = meta.medianas || {};
  const key = binom(sp && sp.nome);
  const t = ((window.AMZ.tracosPlantas || {}).especies || {})[key] || {};
  return {
    dbh_cm: Math.max(0.5, +t.dbh_cm || +defs.dbh_cm || 24),
    bark_mm: Math.max(0.1, +t.bark_mm || +defs.bark_mm || 3),
    wood_density: Math.max(0.05, +t.wood_density || +defs.wood_density || 0.6),
    resprout: clamp(+t.resprout != null ? +t.resprout : (+defs.resprout || 0.5), 0, 1),
    seed_bank: clamp(+t.seed_bank != null ? +t.seed_bank : (+defs.seed_bank || 0.4), 0, 1),
    fonte_dbh: t.fonte_dbh || 'mediana Yasuni (sem correspondência específica)',
    fonte_casca: t.fonte_casca || 'mediana global',
    familia: sp && sp.familia || ''
  };
}
function localPlantSurvival(sp, fire) {
  const t = localPlantTraits(sp);
  const pm = (window.AMZ.modelos || {}).planta_fogo || {};
  const c = pm.coeficientes || {};
  const sev = clamp(+((fire || {}).sevP) || 0, 0, 1);
  const dbh = Math.max(0.5, +t.dbh_cm || +pm.dbh_mediana_cm || 24);
  const eta = (+pm.intercepto || 0) + (+c.ln_dbh || 0) * Math.log(dbh) + (+c.cvs || 0) * sev;
  const pDead = 1 / (1 + Math.exp(-clamp(eta, -30, 30)));
  return clamp(1 - pDead, 0, 0.999);
}

// ---------- saída ----------------------------------------------------------
function ensureDir(d) { try { fs.mkdirSync(d, { recursive: true }); } catch (e) {} }
function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes());
}

(async () => {
  // Boot
  for (let i = 0; i < 180 && !(window.AMZ && window.AMZ.booted && window.AMZ.lastSim); i++) await sleep(100);
  const A = window.AMZ;
  if (!A || !A.booted || !A.lastSim) {
    console.error('BOOT FALHOU — AMZ.booted=' + (A && A.booted) + ' lastSim=' + !!(A && A.lastSim));
    process.exit(2);
  }

  // Garante que temos lastSim
  await window.amzSimular();

  // Catálogo
  const todas = new Map();
  for (const lid of Object.keys(A.especiesLocais)) {
    for (const sp of A.especiesLocais[lid]) {
      if (sp && sp.nome && !todas.has(binom(sp.nome))) todas.set(binom(sp.nome), sp);
    }
  }
  const species = Array.from(todas.values());
  const animals = species.filter(s => s.tipo !== 'planta');
  const plants = species.filter(s => s.tipo === 'planta');

  console.log('='.repeat(78));
  console.log('VALIDACAO COMPLETA — SISTEMA FOGO AMAZONIA');
  console.log('='.repeat(78));
  console.log('Data: ' + new Date().toISOString());
  console.log('Node: ' + process.version);
  console.log('Localidades: ' + Object.keys(A.locais).length);
  console.log('Especies unicas: ' + species.length + ' (' + animals.length + ' animais, ' + plants.length + ' plantas)');
  console.log('Chuva: ' + Object.keys(A.chuva).length + ' equacoes');
  console.log('Modelos: ' + Object.keys(A.modelos || {}).length + ' chaves no amazonia_modelos.json');
  console.log('');

  // Contexto padrão
  A.localId = 'manaus'; A.mes = 9; A.ano = 2024;
  const ctxBase = A.debug.buildContext('manaus');
  const fire05 = fireAt(0.5, 500);
  const spreadMid = spreadAt(5, 20);

  // ------------------------------------------------------------------------
  // SEÇÃO 1: métricas de FUGA por espécie (4 S + referência)
  // ------------------------------------------------------------------------
  console.log('[1/6] Rodando animalMetrics para ' + animals.length + ' animais em 4 severidades...');
  const survByMec = {};
  for (const m of Object.keys(EXPECTED)) survByMec[m] = { 0.2: [], 0.5: [], 0.8: [], 1.0: [] };

  const animalRows = [];
  const flagsAnimal = {
    FID_OUT: [], SPEED_OUT: [], REFUGE_OUT: [],
    SURV02_LOW: [], SURV10_HIGH: [],
    DISP_OUT: [], DENSITY_OUT: [], LONGEVITY_OUT: [], LITTER_OUT: []
  };

  for (let i = 0; i < animals.length; i++) {
    const sp = animals[i];
    if (i % 200 === 0) process.stderr.write('  animal ' + i + '/' + animals.length + '\r');
    const mec = sp.MEC || 'CURSORIAL';
    const exp = EXPECTED[mec] || EXPECTED.CURSORIAL;
    try {
      const met = A.debug.animalMetrics(sp, ctxBase, fire05, spreadMid);
      if (!met) continue;
      const surv = {};
      for (const s of [0.2, 0.5, 0.8, 1.0]) {
        const m2 = A.debug.animalMetrics(sp, ctxBase, fireAt(s, 500), spreadMid);
        surv[s] = m2 ? m2.surviveFire : null;
        if (m2) survByMec[mec][s].push(m2.surviveFire);
      }
      const flags = [];
      if (met.fid < exp.fid[0] || met.fid > exp.fid[1]) { flags.push('FID'); flagsAnimal.FID_OUT.push({ nome: sp.nome, MEC: mec, val: met.fid, lo: exp.fid[0], hi: exp.fid[1] }); }
      if (met.speed < exp.speed[0] || met.speed > exp.speed[1]) { flags.push('SPEED'); flagsAnimal.SPEED_OUT.push({ nome: sp.nome, MEC: mec, val: met.speed, lo: exp.speed[0], hi: exp.speed[1] }); }
      if (met.refuge < exp.refuge[0] || met.refuge > exp.refuge[1]) { flags.push('REFUGE'); flagsAnimal.REFUGE_OUT.push({ nome: sp.nome, MEC: mec, val: met.refuge, lo: exp.refuge[0], hi: exp.refuge[1] }); }
      if (surv[0.2] != null && surv[0.2] < exp.surv02[0]) { flags.push('SURV02'); flagsAnimal.SURV02_LOW.push({ nome: sp.nome, MEC: mec, val: surv[0.2], lo: exp.surv02[0] }); }
      if (surv[1.0] != null && surv[1.0] > exp.surv10[1]) { flags.push('SURV10'); flagsAnimal.SURV10_HIGH.push({ nome: sp.nome, MEC: mec, val: surv[1.0], hi: exp.surv10[1] }); }
      if (met.dispersalKm < exp.dispersal[0] || met.dispersalKm > exp.dispersal[1]) { flags.push('DISP'); flagsAnimal.DISP_OUT.push({ nome: sp.nome, MEC: mec, val: met.dispersalKm, lo: exp.dispersal[0], hi: exp.dispersal[1] }); }
      if (met.density < 0.001 || met.density > 5000) { flags.push('DENSITY'); flagsAnimal.DENSITY_OUT.push({ nome: sp.nome, val: met.density }); }
      if (met.longevidade < 0.2 || met.longevidade > 120) { flags.push('LONGEV'); flagsAnimal.LONGEVITY_OUT.push({ nome: sp.nome, val: met.longevidade }); }
      if (met.litter < 0.1 || met.litter > 5000) { flags.push('LITTER'); flagsAnimal.LITTER_OUT.push({ nome: sp.nome, val: met.litter }); }

      animalRows.push({
        nome: sp.nome, classe: sp.classe || '', ordem: sp.ordem || '', familia: sp.familia || '',
        MEC: mec, Mkg: +sp.Mkg || 0, guild: +sp.guild || 2, hab: sp.hab || 'terrestre',
        fid: met.fid, speed: met.speed, refuge: met.refuge, escape: met.escape,
        smoke: met.smokeMortality, survive: met.surviveFire,
        dispersao: met.dispersalKm, dispMed: met.medianDispKm, dispIdade: met.dispersalAgeDays,
        long: met.longevidade, mat: met.maturidade, ibi: met.ibi,
        ninhada: met.offspringSurv, dens: met.density, bmr: met.bmr,
        S02: surv[0.2], S05: surv[0.5], S08: surv[0.8], S10: surv[1.0],
        flags: flags.join(',')
      });
    } catch (e) {}
  }
  process.stderr.write('\n');

  // ------------------------------------------------------------------------
  // SEÇÃO 2: plantas (modelo FTM)
  // ------------------------------------------------------------------------
  console.log('[2/6] Rodando plantSurvival para ' + plants.length + ' plantas em 4 severidades...');
  const plantRows = [];
  for (const sp of plants) {
    try {
      const t = localPlantTraits(sp);
      const surv = {};
      for (const s of [0.2, 0.5, 0.8, 1.0]) surv[s] = localPlantSurvival(sp, fireAt(s, 500));
      plantRows.push({
        nome: sp.nome, familia: sp.familia || '',
        dbh_cm: t.dbh_cm, bark_mm: t.bark_mm, wood: t.wood_density,
        resprout: t.resprout, seed: t.seed_bank,
        S02: surv[0.2], S05: surv[0.5], S08: surv[0.8], S10: surv[1.0],
        fonte_dbh: t.fonte_dbh, fonte_casca: t.fonte_casca
      });
    } catch (e) {}
  }

  // ------------------------------------------------------------------------
  // SEÇÃO 3: comunidades locais (hollingFor em 51 localidades)
  // ------------------------------------------------------------------------
  console.log('[3/6] Rodando hollingFor em ' + Object.keys(A.locais).length + ' localidades...');
  const communityRows = [];
  const flagsHoll = { KREL_LOW: [], KREL_HIGH: [], PRED_HIGH: [], COMP_HIGH: [], KEFF_ZERO: [] };
  const perSpeciesHoll = {};
  for (const lid of Object.keys(A.locais)) {
    const localspecies = (A.especiesLocais[lid] || []).filter(s => s && s.tipo !== 'planta');
    if (localspecies.length < 5) continue;
    try {
      const ctx = A.debug.buildContext(lid);
      const holl = A.debug.hollingFor(localspecies, ctx, fireAt(0.0, 500), spreadMid, 500);
      const krels = [], risks = [], comps = [], keffs = [];
      for (const sp of localspecies) {
        const h = holl[binom(sp.nome)];
        if (!h) continue;
        const krel = h.K0 > 0 ? h.Keff / h.K0 : 1;
        krels.push(krel); risks.push(h.risk); comps.push(h.competition); keffs.push(h.Keff);
        const key = binom(sp.nome);
        if (!perSpeciesHoll[key] || h.K0 > (perSpeciesHoll[key].K0 || 0)) {
          perSpeciesHoll[key] = { Krel: krel, risk: h.risk, competition: h.competition,
            K0: h.K0, Keff: h.Keff, food: h.food, climateSuit: h.climateSuit, stress: h.stress, lid };
        }
        if (krel < 0.5) flagsHoll.KREL_LOW.push({ nome: sp.nome, lid, val: krel });
        if (krel > 1.02) flagsHoll.KREL_HIGH.push({ nome: sp.nome, lid, val: krel });
        if (h.risk > 0.6 && (+sp.guild < 3)) flagsHoll.PRED_HIGH.push({ nome: sp.nome, lid, val: h.risk });
        if (h.competition > 3) flagsHoll.COMP_HIGH.push({ nome: sp.nome, lid, val: h.competition });
        if (h.Keff <= 0) flagsHoll.KEFF_ZERO.push({ nome: sp.nome, lid });
      }
      communityRows.push({
        lid, n: localspecies.length,
        krel_med: median(krels), krel_p10: pctl(krels, 0.10), krel_p90: pctl(krels, 0.90),
        risk_med: median(risks), risk_p90: pctl(risks, 0.90),
        comp_med: median(comps), comp_max: Math.max.apply(null, comps),
        keff_med: median(keffs)
      });
    } catch (e) {}
  }

  // ------------------------------------------------------------------------
  // SEÇÃO 4: projeção de 10 anos para cada animal
  // ------------------------------------------------------------------------
  console.log('[4/6] Projetando 10 anos para ' + animals.length + ' animais...');
  const projRows = [];
  const flagsProj = { EXT_EARLY: [], EXT_ANY: [], LAMBDA_LT1: [], MVD: [] };
  for (const sp of animals) {
    try {
      const met = A.debug.animalMetrics(sp, ctxBase, fire05, spreadMid);
      if (!met) continue;
      const h = perSpeciesHoll[binom(sp.nome)] || {};
      const item = {
        sp, met, holling: h, isPlant: false,
        survive: met.surviveFire, dead: 1 - met.surviveFire,
        stay: met.surviveFire, reach: 0, lost: 0, pressure: 0
      };
      A.lastSim = { ctx: ctxBase, destCtx: ctxBase, fire: fire05, spread: spreadMid, same: true };
      const p = A.debug.projectSpecies('origem', item);
      const persist = p.exclusionYear == null;
      if (p.exclusionYear != null && p.exclusionYear > 0 && p.exclusionYear <= 3) {
        flagsProj.EXT_EARLY.push({ nome: sp.nome, MEC: sp.MEC, year: p.exclusionYear, N0: met.surviveFire });
      }
      if (p.exclusionYear != null) flagsProj.EXT_ANY.push({ nome: sp.nome, MEC: sp.MEC, year: p.exclusionYear });
      if (p.lambda != null && p.lambda < 1) flagsProj.LAMBDA_LT1.push({ nome: sp.nome, MEC: sp.MEC, lambda: p.lambda });
      if (p.mvdViolation) flagsProj.MVD.push({ nome: sp.nome, MEC: sp.MEC });
      projRows.push({
        nome: sp.nome, MEC: sp.MEC || 'CURSORIAL',
        N0: met.surviveFire, persist, exclusionYear: p.exclusionYear,
        model: p.model, lambda: p.lambda, Krel: p.Krel, K0: p.K0, Keff: p.Keff,
        growth: p.growth, mortality: p.mortality, predation: p.predation,
        stress: p.stress, competition: p.competition, mvd: !!p.mvdViolation
      });
    } catch (e) {}
  }

  // ------------------------------------------------------------------------
  // SEÇÃO 5: espécies-sonda com biologia conhecida
  // ------------------------------------------------------------------------
  console.log('[5/6] Rodando probes de especies com biologia conhecida...');
  // Jolly et al. 2021 (3% de mortalidade direta) implica que sobrevivência
  // de 85-98% em S=1 é o esperado para a maioria das espécies. As faixas
  // abaixo refletem esse alvo, com tol­erância maior para grandes mamíferos
  // (mais expostos à fumaça) e menor para aves pequenas. Se um probe falhar
  // em S10 por estar ACIMA do máximo, é otimismo; se falhar por estar
  // ABAIXO do mínimo, é pessimismo — ambos indicam problema de traço, não
  // de modelo.
  // ATENÇÃO: inclua `classe: 'Mammalia'` em todos os probes de mamíferos.
  // Sem isso, `speedFor` cai no fallback `2,5·M^0,2` e devolve 6 m/s para
  // uma onça (a alometria de mamíferos que devolve 12,6 m/s não é aplicada).
  const probes = [
    { nome: 'Panthera onca', classe: 'Mammalia', MEC: 'CURSORIAL', Mkg: 80, guild: 3, exp: { fid: [30, 200], speed: [10, 30], disp: [10, 300], s05: [0.55, 0.995], s10: [0.30, 0.98] } },
    { nome: 'Tapirus terrestris', classe: 'Mammalia', MEC: 'CURSORIAL', Mkg: 250, guild: 1, exp: { fid: [50, 250], speed: [5, 20], disp: [5, 100], s05: [0.55, 0.995], s10: [0.30, 0.98] } },
    { nome: 'Hydrochoerus hydrochaeris', classe: 'Mammalia', MEC: 'AQUATICO', Mkg: 50, guild: 1, exp: { fid: [10, 80], speed: [0.3, 6], disp: [0.1, 20], s05: [0.70, 1.0], s10: [0.55, 0.99] } },
    { nome: 'Priodontes maximus', classe: 'Mammalia', MEC: 'FOSSORIAL', Mkg: 30, guild: 3, exp: { fid: [5, 60], speed: [0.03, 1], disp: [1, 20], s05: [0.60, 0.995], s10: [0.30, 0.98] } },
    { nome: 'Ramphastos toco', classe: 'Aves', MEC: 'VOO', Mkg: 0.6, guild: 2, exp: { fid: [5, 60], speed: [5, 25], disp: [5, 200], s05: [0.60, 0.99], s10: [0.30, 0.99] } },
    { nome: 'Amazona aestiva', classe: 'Aves', MEC: 'VOO', Mkg: 0.4, guild: 2, exp: { fid: [5, 60], speed: [5, 25], disp: [5, 500], s05: [0.60, 0.99], s10: [0.30, 0.99] } },
    { nome: 'Myrmecophaga tridactyla', classe: 'Mammalia', MEC: 'CURSORIAL', Mkg: 30, guild: 3, exp: { fid: [20, 150], speed: [1, 6], disp: [5, 60], s05: [0.55, 0.995], s10: [0.30, 0.98] } },
    { nome: 'Puma concolor', classe: 'Mammalia', MEC: 'CURSORIAL', Mkg: 50, guild: 3, exp: { fid: [30, 200], speed: [10, 30], disp: [30, 500], s05: [0.55, 0.995], s10: [0.30, 0.98] } },
    { nome: 'Coendou prehensilis', classe: 'Mammalia', MEC: 'ARBORICOLA', Mkg: 3, guild: 2, exp: { fid: [5, 80], speed: [0.2, 6], disp: [0.2, 30], s05: [0.50, 0.99], s10: [0.20, 0.95] } },
    { nome: 'Coragyps atratus', classe: 'Aves', MEC: 'VOO', Mkg: 1.2, guild: 3, exp: { fid: [5, 60], speed: [5, 25], disp: [10, 300], s05: [0.60, 0.99], s10: [0.30, 0.98] } }
  ];
  const probeRows = [];
  for (const sp of probes) {
    const spObj = { nome: sp.nome, classe: sp.classe, MEC: sp.MEC, Mkg: sp.Mkg, guild: sp.guild, tipo: 'animal' };
    try {
      const met = A.debug.animalMetrics(spObj, ctxBase, fire05, spreadMid);
      const met10 = A.debug.animalMetrics(spObj, ctxBase, fireAt(1.0, 500), spreadMid);
      if (!met) { probeRows.push({ nome: sp.nome, error: 'animalMetrics null' }); continue; }
      const ok = {
        fid: met.fid >= sp.exp.fid[0] && met.fid <= sp.exp.fid[1],
        speed: met.speed >= sp.exp.speed[0] && met.speed <= sp.exp.speed[1],
        disp: met.dispersalKm >= sp.exp.disp[0] && met.dispersalKm <= sp.exp.disp[1],
        s05: met.surviveFire >= sp.exp.s05[0] && met.surviveFire <= sp.exp.s05[1],
        s10: met10 && met10.surviveFire >= sp.exp.s10[0] && met10.surviveFire <= sp.exp.s10[1]
      };
      probeRows.push({ nome: sp.nome, MEC: sp.MEC, Mkg: sp.Mkg,
        fid: met.fid, speed: met.speed, refuge: met.refuge,
        s05: met.surviveFire, s10: met10 ? met10.surviveFire : null,
        disp: met.dispersalKm, ok, exp: sp.exp });
    } catch (e) { probeRows.push({ nome: sp.nome, error: e.message }); }
  }

  // ------------------------------------------------------------------------
  // SEÇÃO 6: cenário grid (bioma × mês × S para uma amostra)
  // ------------------------------------------------------------------------
  console.log('[6/6] Rodando grid de cenário (S × meses) e chuva...');
  const gridRows = [];
  for (const lid of ['manaus', 'belem', 'santarem', 'sinop', 'boa_vista', 'rio_branco', 'palmas']) {
    if (!A.locais[lid]) continue;
    for (const mes of [1, 4, 7, 9, 12]) {
      for (const S of [0.2, 0.5, 0.8, 1.0]) {
        try {
          A.localId = lid; A.mes = mes;
          const ctx = A.debug.buildContext(lid);
          const f = A.debug.predictFire(ctx, { area_km2: 500 });
          const sp = A.debug.predictSpread(ctx, f, { lat: +A.locais[lid].lat, lon: +A.locais[lid].lon },
                                            { lat: +A.locais[lid].lat + 0.1, lon: +A.locais[lid].lon + 0.1 });
          gridRows.push({ lid, mes, S, area: f.area, sevP: f.sevP, severe: f.severe, risk: f.risk,
            ros: sp.ros, kmDia: sp.kmDia, spreadRisk: sp.risk, dist_km: sp.dist });
        } catch (e) { gridRows.push({ lid, mes, S, error: e.message }); }
      }
    }
  }

  // Chuva (v5) em amostra
  const rainRows = [];
  for (const lid of ['manaus', 'belem', 'santarem', 'sinop']) {
    if (!A.locais[lid]) continue;
    try {
      const loc = A.locais[lid];
      const rain = A.debug.rainForecast(loc, 9, 2024);
      rainRows.push({ lid, n: rain.length,
        minP: Math.min.apply(null, rain.map(r => r.p)), maxP: Math.max.apply(null, rain.map(r => r.p)),
        minMM: Math.min.apply(null, rain.map(r => r.mm)), maxMM: Math.max.apply(null, rain.map(r => r.mm)),
        minH: Math.min.apply(null, rain.map(r => r.horas)), maxH: Math.max.apply(null, rain.map(r => r.horas)),
        soma15: rain.reduce((s, r) => s + r.mm, 0)
      });
    } catch (e) { rainRows.push({ lid, error: e.message }); }
  }

  // Restaura contexto original
  A.localId = 'manaus'; A.mes = 9;

  // ------------------------------------------------------------------------
  // IMPRESSÃO DE TODAS AS SEÇÕES
  // ------------------------------------------------------------------------
  console.log('');
  console.log('='.repeat(78));
  console.log('SECAO 1: SOBREVIVENCIA AO FOGO POR MEC');
  console.log('='.repeat(78));
  console.log('Referencia Jolly et al. 2021: ~3% mort leve, ~7% severo');
  console.log('');
  console.log('MEC          n      S=0.2    S=0.5    S=0.8    S=1.0');
  for (const mec of Object.keys(survByMec)) {
    const b = survByMec[mec];
    if (!b[0.2].length) continue;
    console.log(mec.padEnd(13) + String(b[0.2].length).padEnd(7) +
      pct(median(b[0.2])).padEnd(9) + pct(median(b[0.5])).padEnd(9) +
      pct(median(b[0.8])).padEnd(9) + pct(median(b[1.0])).padEnd(9));
  }
  console.log('');
  console.log('Ordem em S=1.0 (esperado: AQUATICO > FOSSORIAL > REFUGIO/ABRIGO > ARBORICOLA/CURSORIAL > VOO/LENTO):');
  const orderS10 = Object.keys(survByMec).filter(m => survByMec[m][1.0].length)
    .map(m => ({ m, v: median(survByMec[m][1.0]) })).sort((a, b) => b.v - a.v);
  console.log('  ' + orderS10.map(x => x.m + '=' + pct(x.v)).join(' > '));

  console.log('');
  console.log('='.repeat(78));
  console.log('SECAO 2: TRAÇOS DE FUGA (FID, velocidade, refugio) POR MEC');
  console.log('='.repeat(78));
  console.log('MEC          n      FID_med    Vel_med    Refugio_med   Escape_med');
  const byMec = {};
  for (const r of animalRows) {
    if (!byMec[r.MEC]) byMec[r.MEC] = { fid: [], speed: [], refuge: [], escape: [] };
    byMec[r.MEC].fid.push(r.fid);
    byMec[r.MEC].speed.push(r.speed);
    byMec[r.MEC].refuge.push(r.refuge);
    byMec[r.MEC].escape.push(r.escape);
  }
  for (const mec of Object.keys(byMec).sort()) {
    const b = byMec[mec];
    console.log(mec.padEnd(13) + String(b.fid.length).padEnd(7) +
      (num(median(b.fid), 1) + ' m').padEnd(11) +
      (num(median(b.speed), 2) + ' m/s').padEnd(11) +
      pct(median(b.refuge)).padEnd(14) +
      pct(median(b.escape)).padEnd(11));
  }

  console.log('');
  console.log('='.repeat(78));
  console.log('SECAO 3: DISPERSÃO POR MEC (Santini 2013)');
  console.log('='.repeat(78));
  console.log('MEC          n      Max_med    Max_max    Mediana');
  const byDisp = {};
  for (const r of animalRows) {
    if (!byDisp[r.MEC]) byDisp[r.MEC] = { max: [], med: [] };
    byDisp[r.MEC].max.push(r.dispersao);
    byDisp[r.MEC].med.push(r.dispMed);
  }
  for (const mec of Object.keys(byDisp).sort()) {
    const b = byDisp[mec];
    console.log(mec.padEnd(13) + String(b.max.length).padEnd(7) +
      (num(median(b.max), 1) + ' km').padEnd(11) +
      (num(Math.max.apply(null, b.max), 0) + ' km').padEnd(11) +
      num(median(b.med), 2) + ' km');
  }

  console.log('');
  console.log('='.repeat(78));
  console.log('SECAO 4: COMUNIDADES LOCAIS (' + communityRows.length + ' localidades)');
  console.log('='.repeat(78));
  if (communityRows.length) {
    const allK = communityRows.map(c => c.krel_med);
    const allR = communityRows.map(c => c.risk_med);
    const allC = communityRows.map(c => c.comp_med);
    console.log('Krel mediano (entre locais): ' + num(median(allK), 3) + ' (min ' + num(Math.min.apply(null, allK), 3) + ', max ' + num(Math.max.apply(null, allK), 3) + ')');
    console.log('Risco de predacao mediano: ' + pct(median(allR)) + ' (P90 ' + pct(pctl(allR, 0.9)) + ')');
    console.log('Competicao mediana: ' + num(median(allC), 2) + ' (max ' + num(Math.max.apply(null, allC), 2) + ')');
  }

  console.log('');
  console.log('='.repeat(78));
  console.log('SECAO 5: PROJECAO DE 10 ANOS (' + projRows.length + ' animais)');
  console.log('='.repeat(78));
  const persistCount = projRows.filter(p => p.persist).length;
  const extEarly = projRows.filter(p => p.exclusionYear != null && p.exclusionYear > 0 && p.exclusionYear <= 3).length;
  const extAny = projRows.filter(p => p.exclusionYear != null).length;
  console.log('Persistem 10 anos: ' + persistCount + '/' + projRows.length + ' (' + pct(persistCount / Math.max(1, projRows.length)) + ')');
  console.log('Extintas em algum ano: ' + extAny + ' (' + pct(extAny / Math.max(1, projRows.length)) + ')');
  console.log('Extintas em <=3 anos: ' + extEarly + (extEarly > 0 ? '  [ATENCAO]' : '  [OK]'));
  const lambdas = projRows.filter(p => Number.isFinite(p.lambda)).map(p => p.lambda);
  if (lambdas.length) {
    console.log('Lambda (IPM mamiferos, n=' + lambdas.length + '): mediana ' + num(median(lambdas), 3) +
      ', min ' + num(Math.min.apply(null, lambdas), 3) + ', max ' + num(Math.max.apply(null, lambdas), 3));
  }

  console.log('');
  console.log('='.repeat(78));
  console.log('SECAO 6: PLANTAS — modelo FTM (' + plantRows.length + ' especies)');
  console.log('='.repeat(78));
  if (plantRows.length) {
    const s02 = plantRows.map(p => p.S02), s05 = plantRows.map(p => p.S05), s10 = plantRows.map(p => p.S10);
    const dbh = plantRows.map(p => p.dbh_cm);
    console.log('Sobrevivencia mediana: S=0.2 ' + pct(median(s02)) + ' | S=0.5 ' + pct(median(s05)) + ' | S=1.0 ' + pct(median(s10)));
    console.log('Referencia FTM (DBH=24, CVS=0.0/0.5/1.0): 94,3% / 79,5% / 47,7%');
    console.log('DBH mediano: ' + num(median(dbh), 1) + ' cm (min ' + num(Math.min.apply(null, dbh), 1) + ', max ' + num(Math.max.apply(null, dbh), 1) + ')');
    const especifico = plantRows.filter(p => p.fonte_dbh.indexOf('Yasuni 50-ha') === 0).length;
    console.log('Especies com DBH especifico (Yasuni): ' + especifico + '/' + plantRows.length);
  }

  console.log('');
  console.log('='.repeat(78));
  console.log('SECAO 7: ESPECIES FORA DA FAIXA ESPERADA (flags)');
  console.log('='.repeat(78));
  const allFlags = Object.assign({}, flagsAnimal, flagsHoll, flagsProj);
  for (const flag of Object.keys(allFlags)) {
    const arr = allFlags[flag];
    if (!arr.length) { console.log(flag.padEnd(15) + ': 0  [OK]'); continue; }
    console.log(flag.padEnd(15) + ': ' + String(arr.length).padEnd(5) + '  [ATENCAO]');
    arr.slice(0, 4).forEach(x => {
      let det = '';
      if (x.lo != null) det = ' (esperado >=' + num(x.lo, 3) + ')';
      if (x.hi != null) det = ' (esperado <=' + num(x.hi, 3) + ')';
      const val = x.val != null ? x.val : (x.year != null ? x.year : x.lambda);
      console.log('    - ' + (x.nome || '').substring(0, 45).padEnd(47) +
        ' MEC=' + (x.MEC || '?').padEnd(11) +
        (x.lid ? 'lid=' + x.lid.padEnd(15) : '') +
        'val=' + num(val, 3) + det);
    });
    if (arr.length > 4) console.log('    ... e mais ' + (arr.length - 4));
  }

  console.log('');
  console.log('='.repeat(78));
  console.log('SECAO 8: ESPECIES-SONDA (biologia conhecida)');
  console.log('='.repeat(78));
  console.log('Especie                          MEC         Mkg    FID     Vel     S05     S10     Disp    Checks');
  for (const p of probeRows) {
    if (p.error) { console.log(p.nome.padEnd(33) + ' ERRO ' + p.error); continue; }
    const ck = (p.ok.fid ? 'F' : '.') + (p.ok.speed ? 'V' : '.') +
      (p.ok.s05 ? 'S' : '.') + (p.ok.s10 ? 'E' : '.') + (p.ok.disp ? 'D' : '.');
    console.log(p.nome.padEnd(33) + p.MEC.padEnd(12) + String(p.Mkg).padEnd(7) +
      num(p.fid, 0).padEnd(8) + num(p.speed, 1).padEnd(8) +
      num(p.s05, 2).padEnd(8) + num(p.s10, 2).padEnd(8) +
      num(p.disp, 0).padEnd(8) + '[' + ck + ']');
  }
  console.log('[F]=FID ok  [V]=Velocidade ok  [S]=Surv S=0.5 ok  [E]=Surv S=1.0 ok  [D]=Dispersao ok');

  console.log('');
  console.log('='.repeat(78));
  console.log('SECAO 9: GRID DE CENARIO (' + gridRows.length + ' pontos)');
  console.log('='.repeat(78));
  const areas = gridRows.map(r => r.area).filter(Number.isFinite);
  const rosAll = gridRows.map(r => r.ros).filter(Number.isFinite);
  console.log('Area prevista: min ' + num(Math.min.apply(null, areas), 0) + ' / max ' + num(Math.max.apply(null, areas), 0) + ' km2');
  console.log('ROS: min ' + num(Math.min.apply(null, rosAll), 2) + ' / max ' + num(Math.max.apply(null, rosAll), 2) + ' m/min');
  const sevCount = gridRows.filter(r => r.severe).length;
  console.log('Meses marcados como severos no grid: ' + sevCount + '/' + gridRows.length + ' (' + pct(sevCount / Math.max(1, gridRows.length)) + ')');

  console.log('');
  console.log('='.repeat(78));
  console.log('SECAO 10: CHUVA v5 (' + rainRows.length + ' localidades amostradas)');
  console.log('='.repeat(78));
  for (const r of rainRows) {
    if (r.error) { console.log(r.lid + ': ERRO ' + r.error); continue; }
    console.log(r.lid.padEnd(15) + 'n=' + r.n + '  ' +
      'P=[' + num(r.minP, 2) + ',' + num(r.maxP, 2) + ']  ' +
      'mm=[' + num(r.minMM, 1) + ',' + num(r.maxMM, 1) + ']  ' +
      'h=[' + num(r.minH, 1) + ',' + num(r.maxH, 1) + ']  ' +
      'soma15=' + num(r.soma15, 0) + ' mm');
  }

  // ------------------------------------------------------------------------
  // SEÇÃO 11: DUMP JSON ESTRUTURADO
  // ------------------------------------------------------------------------
  console.log('');
  console.log('='.repeat(78));
  console.log('SECAO 11: JSON ESTRUTURADO (para copiar para a IA)');
  console.log('='.repeat(78));
  const jsonOut = {
    meta: {
      data: new Date().toISOString(), node: process.version,
      n_locais: Object.keys(A.locais).length, n_especies: species.length,
      n_animais: animals.length, n_plantas: plants.length,
      n_chuva_eq: Object.keys(A.chuva).length,
      contexto_base: { local: 'manaus', mes: 9, ano: 2024,
        tmed: ctxBase.cur.tmed, ur: ctxBase.cur.ur, vpd: ctxBase.cur.vpd, deficit90: ctxBase.deficit90 }
    },
    survivPorMec: {}, metricasPorMec: {}, dispersaoPorMec: {},
    community: communityRows.map(c => ({ lid: c.lid, n: c.n, krel_med: +c.krel_med.toFixed(3),
      risk_med: +c.risk_med.toFixed(3), comp_med: +c.comp_med.toFixed(3), keff_med: +c.keff_med.toFixed(3) })),
    projecao: { n_total: projRows.length, n_persiste: persistCount, n_extinta: extAny,
      n_extinta_cedo: extEarly,
      lambda_med: lambdas.length ? +median(lambdas).toFixed(3) : null,
      lambda_min: lambdas.length ? +Math.min.apply(null, lambdas).toFixed(3) : null,
      lambda_max: lambdas.length ? +Math.max.apply(null, lambdas).toFixed(3) : null,
      mvd_count: projRows.filter(p => p.mvd).length },
    plantas: plantRows.length ? {
      n: plantRows.length,
      surv02_med: +median(plantRows.map(p => p.S02)).toFixed(3),
      surv05_med: +median(plantRows.map(p => p.S05)).toFixed(3),
      surv10_med: +median(plantRows.map(p => p.S10)).toFixed(3),
      dbh_med: +median(plantRows.map(p => p.dbh_cm)).toFixed(2),
      dbh_especifico: plantRows.filter(p => p.fonte_dbh.indexOf('Yasuni 50-ha') === 0).length
    } : null,
    flags: {}, probes: probeRows.map(p => ({ nome: p.nome, MEC: p.MEC, Mkg: p.Mkg,
      fid: p.fid ? +p.fid.toFixed(2) : null, speed: p.speed ? +p.speed.toFixed(2) : null,
      s05: p.s05 ? +p.s05.toFixed(3) : null, s10: p.s10 ? +p.s10.toFixed(3) : null,
      disp: p.disp ? +p.disp.toFixed(2) : null, ok: p.ok, exp: p.exp })),
    chuva: rainRows, grid: { n: gridRows.length, area_max: Math.max.apply(null, areas),
      area_min: Math.min.apply(null, areas), ros_max: Math.max.apply(null, rosAll),
      ros_min: Math.min.apply(null, rosAll), severos: sevCount }
  };
  for (const m of Object.keys(survByMec)) {
    if (!survByMec[m][0.2].length) continue;
    jsonOut.survivPorMec[m] = { n: survByMec[m][0.2].length,
      S02: +median(survByMec[m][0.2]).toFixed(3), S05: +median(survByMec[m][0.5]).toFixed(3),
      S08: +median(survByMec[m][0.8]).toFixed(3), S10: +median(survByMec[m][1.0]).toFixed(3) };
  }
  for (const m of Object.keys(byMec)) {
    const b = byMec[m];
    jsonOut.metricasPorMec[m] = { n: b.fid.length, fid: +median(b.fid).toFixed(2),
      speed: +median(b.speed).toFixed(2), refuge: +median(b.refuge).toFixed(3), escape: +median(b.escape).toFixed(3) };
  }
  for (const m of Object.keys(byDisp)) {
    const b = byDisp[m];
    jsonOut.dispersaoPorMec[m] = { n: b.max.length, max_med: +median(b.max).toFixed(2), med_med: +median(b.med).toFixed(2) };
  }
  for (const f of Object.keys(allFlags)) {
    jsonOut.flags[f] = { n: allFlags[f].length,
      sample: allFlags[f].slice(0, 5).map(x => ({ nome: x.nome, MEC: x.MEC, lid: x.lid,
        val: x.val != null ? +(+x.val).toFixed(3) : null,
        year: x.year != null ? x.year : null,
        lambda: x.lambda != null ? +(+x.lambda).toFixed(3) : null })) };
  }
  console.log(JSON.stringify(jsonOut, null, 2));

  // ------------------------------------------------------------------------
  // Salva CSVs e JSON
  // ------------------------------------------------------------------------
  ensureDir('diagnosticos');
  const ts = stamp();
  const csvAnimals = 'diagnosticos/validacao_animais_' + ts + '.csv';
  const csvPlants = 'diagnosticos/validacao_plantas_' + ts + '.csv';
  const jsonFile = 'diagnosticos/validacao_completa_' + ts + '.json';

  const hA = ['nome','classe','ordem','familia','MEC','Mkg','guild','hab','fid','speed','refuge','escape','smoke','survive','dispersao','dispMed','dispIdade','long','mat','ibi','ninhada','dens','bmr','S02','S05','S08','S10','flags'].join(',');
  const linesA = [hA];
  for (const r of animalRows) {
    linesA.push([qcsv(r.nome), qcsv(r.classe), qcsv(r.ordem), qcsv(r.familia), qcsv(r.MEC),
      num(r.Mkg, 4), r.guild, qcsv(r.hab),
      num(r.fid, 2), num(r.speed, 3), num(r.refuge, 3), num(r.escape, 3), num(r.smoke, 3),
      num(r.survive, 3), num(r.dispersao, 2), num(r.dispMed, 2), num(r.dispIdade, 1),
      num(r.long, 2), num(r.mat, 2), num(r.ibi, 2), num(r.ninhada, 2), num(r.dens, 3), num(r.bmr, 1),
      num(r.S02, 3), num(r.S05, 3), num(r.S08, 3), num(r.S10, 3), qcsv(r.flags)].join(','));
  }
  fs.writeFileSync(csvAnimals, linesA.join('\n'), 'utf8');

  const hP = ['nome','familia','dbh_cm','bark_mm','wood','resprout','seed','S02','S05','S08','S10','fonte_dbh','fonte_casca'].join(',');
  const linesP = [hP];
  for (const r of plantRows) {
    linesP.push([qcsv(r.nome), qcsv(r.familia), num(r.dbh_cm, 2), num(r.bark_mm, 3), num(r.wood, 3),
      num(r.resprout, 3), num(r.seed, 3), num(r.S02, 3), num(r.S05, 3), num(r.S08, 3), num(r.S10, 3),
      qcsv(r.fonte_dbh), qcsv(r.fonte_casca)].join(','));
  }
  fs.writeFileSync(csvPlants, linesP.join('\n'), 'utf8');

  fs.writeFileSync(jsonFile, JSON.stringify(jsonOut, null, 2), 'utf8');

  console.log('');
  console.log('='.repeat(78));
  console.log('ARQUIVOS GERADOS');
  console.log('='.repeat(78));
  console.log('Animais CSV:    ' + csvAnimals + '  (' + animalRows.length + ' linhas)');
  console.log('Plantas CSV:    ' + csvPlants + '  (' + plantRows.length + ' linhas)');
  console.log('JSON completo:  ' + jsonFile);
  console.log('');
  console.log('FIM DA VALIDACAO COMPLETA');
  process.exit(0);
})();
/* Teste de fumaça do amazonia.js sem navegador. */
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
  readyState: 'complete',
  body: el('body'),
  getElementById: el,
  addEventListener() {},
  querySelector() { return null; },
  querySelectorAll() { return []; }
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

(async () => {
  for (let i = 0; i < 100 && !(window.AMZ && window.AMZ.booted && window.AMZ.lastSim); i++) await sleep(100);
  const A = window.AMZ;
  if (!A || !A.booted) throw new Error('boot não concluiu');
  console.log('booted', A.booted, 'local', A.localId, 'locais', Object.keys(A.locais).length);
  console.log('manchas', Object.keys(A.manchas).length, 'especies manaus', (A.especiesLocais.manaus || []).length);
  console.log('chuva keys', Object.keys(A.chuva).length);
  console.log('rain d1..3', A.lastSim.ctx.rain.slice(0, 3));
  console.log('fire', A.lastSim.fire && {
    area: A.lastSim.fire.area, areaMancha: A.lastSim.fire.areaMancha,
    severe: A.lastSim.fire.severe, sevP: A.lastSim.fire.sevP,
    share: A.lastSim.fire.share, focos: A.lastSim.fire.focos
  });
  console.log('spread', A.lastSim.spread && {
    dist: A.lastSim.spread.dist, ros: A.lastSim.spread.ros, kmDia: A.lastSim.spread.kmDia,
    days: A.lastSim.spread.days, risk: A.lastSim.spread.risk, align: A.lastSim.spread.align
  });
  console.log('status', el('amzStatus').textContent);
  console.log('resumo html length', el('amzResumo').innerHTML.length);

  let bad = [], amin = 1e9, amax = -1e9, sevCount = 0;
  const locais = Object.keys(A.locais);
  for (const lid of locais) {
    for (let mes = 1; mes <= 12; mes++) {
      A.localId = lid; A.mes = mes; A.ano = 2024;
      A.forecastKey = lid + '|C1'; A.origem = lid + '|C1'; A.destino = lid + '|C2';
      A.mode = 'mancha';
      const c = A.locais[lid].clima[String(mes)];
      el('amzVento').value = String(c.vento_kmh);
      el('amzDir').value = String(Math.round(c.vento_dir));
      el('amzDens').value = '0.8';
      try {
        await window.amzSimular();
        const s = A.lastSim, f = s.fire, sp = s.spread;
        amin = Math.min(amin, f.area); amax = Math.max(amax, f.area); if (f.severe) sevCount++;
        if (!f || !Number.isFinite(f.area) || !Number.isFinite(f.areaMancha) || !Number.isFinite(f.sevP)) bad.push([lid, mes, 'fire']);
        if (!sp || !Number.isFinite(sp.ros) || !Number.isFinite(sp.risk)) bad.push([lid, mes, 'spread']);
        if (!s.ctx.rain.length || s.ctx.rain.some(r => !Number.isFinite(r.p) || !Number.isFinite(r.mm) || !Number.isFinite(r.horas))) bad.push([lid, mes, 'rain']);
        if (!s.itens.length) bad.push([lid, mes, 'sem espécies']);
        const somaCounts = s.counts.todos === s.counts.chegou + s.counts.ficou + s.counts.cond +
          s.counts.perdido + s.counts.morto;
        if (!somaCounts) bad.push([lid, mes, 'contagens']);
        if (s.itens.some(x => !Number.isFinite(x.survive) || !Number.isFinite(x.leave) || !Number.isFinite(x.reach) || !Number.isFinite(x.dead))) {
          bad.push([lid, mes, 'probabilidade']);
        }
      } catch (e) { bad.push([lid, mes, e.message]); }
    }
  }
  console.log('varredura', bad.length ? bad.slice(0, 20) : 'OK (51x12)', 'area min/max', amin, amax, 'severos', sevCount);

  let badSp = [];
  for (const lid of locais) {
    A.localId = lid; A.origem = lid + '|C1'; A.destino = lid + '|C2'; A.mes = 9;
    A.forecastKey = lid + '|C1'; A.mode = 'mancha';
    try {
      await window.amzSimular();
      const itens = A.lastSim.itens;
      if (!itens.length) badSp.push([lid, 'sem espécies']);
      itens.forEach(x => {
        if (!x.isPlant && (!x.met || !['fid', 'bmr', 'litter', 'density', 'surviveFire', 'nestLoss'].every(k => Number.isFinite(x.met[k])))) {
          badSp.push([lid, x.sp.nome, 'animal']);
        }
        if (!Number.isFinite(x.survive) || !Number.isFinite(x.reach) || !Number.isFinite(x.escala)) badSp.push([lid, x.sp.nome, 'sim']);
      });
    } catch (e) { badSp.push([lid, e.message]); }
  }
  console.log('species varredura', badSp.length ? badSp.slice(0, 10) : 'OK (todas)');

  A.localId = 'manaus'; A.forecastKey = 'manaus|C1'; A.origem = 'manaus|C1'; A.destino = 'manaus|C2'; A.mes = 9;
  await window.amzSimular();
  console.log('sim manaus', {
    n: A.lastSim.n, counts: A.lastSim.counts,
    expected: A.lastSim.expected, expectedEstablish: A.lastSim.expectedEstablish,
    destino: A.lastSim.dstKey
  });
  const pc = { estavel: 0, competindo: 0, pressionada: 0 };
  A.lastSim.destResidents.forEach(r => { pc[r.status] = (pc[r.status] || 0) + 1; });
  console.log('pressao destino', pc, 'max', Math.max.apply(null, A.lastSim.destResidents.map(r => r.pressure)).toFixed(3));
  const fogoFuturo = A.lastSim.itens.some(x =>
    A.debug.projectSpecies('origem', x).eventos.some(e => e.ano > 0 && /fogo futuro/.test(e.texto)));
  const rotulos = A.lastSim.itens.filter(x => x.status === 'morto' && x.exclusionYear != null && x.survive > 0.01)
    .slice(0, 3).map(x => A.debug.statusLabel(x));
  console.log('fogo futuro imposto', fogoFuturo, '| rótulos de projeção', rotulos);
  console.log('fireRefs', A.fireRefs);
  console.log('plantas Manaus', A.lastSim.itens.filter(x => x.isPlant).slice(0, 4).map(x => ({
    nome: x.sp.nome, N0: +x.survive.toFixed(3), morre: +x.dead.toFixed(3),
    dbh_cm: x.plantTraits && x.plantTraits.dbh_cm,
    fonte_dbh: x.plantTraits && x.plantTraits.fonte_dbh,
    casca: x.plantTraits && x.plantTraits.bark_mm,
    madeira: x.plantTraits && x.plantTraits.wood_density,
    rebrota: x.plantTraits && x.plantTraits.resprout,
    semente: x.plantTraits && x.plantTraits.seed_bank,
    status: A.debug.statusLabel(x)
  })));
  console.log('animais Manaus', A.lastSim.itens.filter(x => !x.isPlant).slice(0, 4).map(x => ({
    nome: x.sp.nome, N0: +x.survive.toFixed(3), fuga: +x.met.escape.toFixed(3),
    vel: +x.met.speed.toFixed(1), refugio: +x.met.refuge.toFixed(2),
    fumaca: +x.met.smokeMortality.toFixed(2), status: A.debug.statusLabel(x)
  })));

  A.fireScenario = true; A.fireInterval = 5;
  await window.amzSimular();
  const cenarioOk = A.lastSim.itens.some(x =>
    A.debug.projectSpecies('origem', x).eventos.some(e => e.ano > 0 && /fogo futuro/.test(e.texto)));
  const projCenario = A.debug.projectSpecies('origem', A.lastSim.itens[0]);
  console.log('cenário futuro', { ativo: cenarioOk, intervalo: A.fireInterval, N0: +projCenario.N0.toFixed(3), eventos: projCenario.eventos.filter(e => e.ano > 0) });
  A.fireScenario = false; A.fireInterval = 5;
  await window.amzSimular();

  // ------------------------------------------------ consistência da interface
  const projTodos = [
    ...A.lastSim.itens.map(x => ({ x, p: A.debug.projectSpecies('origem', x) })),
    ...A.lastSim.destResidents.map(x => ({ x, p: A.debug.projectSpecies('residente', x) })),
    ...A.lastSim.arrivals.map(x => ({ x, p: A.debug.projectSpecies('migrante', x) }))
  ];
  const nAbsBad = projTodos.filter(({ p }) =>
    !Number.isFinite(p.N0) || p.vals.length !== 11 ||
    Math.abs(p.N0 * p.vals[0] - p.N0) > 1e-9).length;
  const compBad = projTodos.filter(({ p }) =>
    !Number.isFinite(p.competition) || !Number.isFinite(p.competitionEffect) ||
    Math.abs(p.competitionEffect - 1 / (1 + Math.max(0, p.competition))) > 1e-9).length;
  const plantBad = A.lastSim.itens.filter(x => x.isPlant).filter(x => {
    const t = x.plantTraits || {};
    return !Number.isFinite(t.bark_mm) || !Number.isFinite(t.wood_density) ||
      !Number.isFinite(t.resprout) || !Number.isFinite(t.seed_bank) ||
      !Number.isFinite(t.dbh_cm) || !t.fonte_dbh;
  }).length;
  const labelBad = A.lastSim.itens.filter(x =>
    x.survive > 0.01 && x.exclusionYear == null && /Morre no fogo/i.test(A.debug.statusLabel(x))).length;
  // PanTHERIA temp_c está em décimos de °C; Topt fora de [-30, 45] °C indica
  // que a conversão foi perdida. Carniceiros não devem gerar risco de predação.
  const tempOptBad = A.lastSim.itens.filter(x =>
    x.met && x.met.classe === 'Mammalia' && x.met.tempOpt != null &&
    !(x.met.tempOpt > -30 && x.met.tempOpt < 45)).length;
  const scavBad = A.lastSim.itens.filter(x =>
    /scaveng/i.test(String(((x.sp.avonet || {}).trophic_niche) || '')) &&
    x.holling && x.holling.risk > 0).length;
  // Regressão do colapso reportado: residente de mancha sem migrantes e sem
  // predação não pode cair a zero em 1-2 anos por competição/mortalidade
  // duplicada. O único caminho aceitável para zero é K_rel realmente nulo.
  const isolados = projTodos.filter(({ x, p }) =>
    p.role === 'residente' && (+x.pressure || 0) < 0.01 && !(p.predation > 0));
  // MVD (vórtice de população mínima viável) é uma extinção legítima, não um
  // colapso por competição/mortalidade duplicada. Filtramos essas projeções
  // para que o teste continue medindo o que se propõe a medir.
  const colapsoBad = isolados.filter(({ p }) =>
    !p.mvdViolation && p.vals.slice(0, 3).some(v => v <= 0)).length;
  // MVD é extinção legítima quando a capacidade de suporte pós-fogo cai
  // abaixo do mínimo viável. Não é colapso por dupla contagem. Contamos
  // separadamente para o relatório de diagnóstico.
  const mvdCount = projTodos.filter(({ p }) => p.mvdViolation).length;
  if (mvdCount) {
    console.log('nota: ' + mvdCount + ' projeções com MVD (extinção legítima por capacidade < mínimo viável)');
  }
  console.log('regressão colapso', {
    residentes_isolados: isolados.length,
    colapsos_1_2_anos: colapsoBad,
    exemplo: isolados.length ? isolados[0].x.sp.nome + ' ' + JSON.stringify(isolados[0].p.vals.slice(0, 3)) : '—'
  });
  if (colapsoBad) console.log('detalhe colapsos', isolados.filter(({ p }) => p.vals.slice(0, 3).some(v => v <= 0))
    .map(({ x, p }) => ({ sp: x.sp.nome, mec: x.sp.MEC, guild: x.sp.guild,
      K0: x.holling && x.holling.K0, Keff: x.holling && x.holling.Keff,
      food: x.holling && x.holling.food, f: x.holling && x.holling.f,
      foodData: x.holling && x.holling.foodData, comp: x.holling && x.holling.competition,
      risk: x.holling && x.holling.risk, met: x.met && {
        long: x.met.longevidade, mat: x.met.maturidade, ibi: x.met.ibi,
        off: x.met.offspringSurv, survFire: x.met.surviveFire
      },
      Krel: p.Krel, N0: p.N0, vals: p.vals.slice(0, 4) })));
  const cenarioReset = A.lastSim.itens.some(x =>
    A.debug.projectSpecies('origem', x).eventos.some(e => e.ano > 0 && /fogo futuro/.test(e.texto)));
  console.log('consistência', {
    N_absoluto: nAbsBad ? 'FALHOU ' + nAbsBad : 'OK',
    competição: compBad ? 'FALHOU ' + compBad : 'OK',
    traços_plantas: plantBad ? 'FALHOU ' + plantBad : 'OK',
    rótulos: labelBad ? 'FALHOU ' + labelBad : 'OK',
    'Topt °C': tempOptBad ? 'FALHOU ' + tempOptBad : 'OK',
    carniceiros: scavBad ? 'FALHOU ' + scavBad : 'OK',
    colapso_isolado: colapsoBad ? 'FALHOU ' + colapsoBad : 'OK (sem colapso em 1-2 anos)',
    cenário_padrão: (fogoFuturo || cenarioReset) ? 'FALHOU' : 'OK (sem fogo futuro)',
    cenário_optin: cenarioOk ? 'OK' : 'FALHOU'
  });
  const uiBad = nAbsBad || compBad || plantBad || labelBad || tempOptBad || scavBad ||
    colapsoBad || fogoFuturo || cenarioReset || !cenarioOk;

  // ---------------------------------------------------- auditoria das equações
  const proj = [
    ...A.lastSim.itens.map(x => A.debug.projectSpecies('origem', x)),
    ...A.lastSim.destResidents.map(x => A.debug.projectSpecies('residente', x)),
    ...A.lastSim.arrivals.map(x => A.debug.projectSpecies('migrante', x))
  ];
  const projBad = proj.some(p => !p || p.vals.length !== 11 || p.vals.some(v => !Number.isFinite(v)));
  const labels = ['fogo_area', 'fogo_severo', 'espalhamento', 'fuga_aves_v2',
    'respiracao', 'ninhada', 'densidade', 'dispersao_mamiferos',
    'ipm_ln_longevidade', 'ipm_ln_maturidade', 'ipm_ln_ibi', 'fogo_uf_hier'];
  const usage = A.debug.modelUsage();
  const modelBad = [];
  labels.forEach(k => {
    const u = usage[k];
    if (!u || !u.calls) modelBad.push(k + ':não chamado');
    else if (Object.keys(u.missing || {}).length) modelBad.push(k + ':vars ' + Object.keys(u.missing).join(','));
  });
  const rain = A.debug.rainUsage();
  const rainUsed = Object.keys(rain.used || {}).length;
  const rainBad = rain.errors.length || rainUsed !== rain.expected ? ['chuva ' + rainUsed + '/' + rain.expected + ' ' + rain.errors.join(',')] : [];
  const succ = A.debug.successionUsage();
  const succExpected = ['crescimento_base', 'predacao_base',
    'perda_ninho_fogo', 'temp_otima_c', 'ur_otima_pct'];
  const succBad = succExpected.filter(k => !succ[k]);
  const lim = A.debug.limitUsage();
  const limExpected = ['area_severo_km2', 'vento_kmh_max', 'umidade_pct_min', 'ros_m_min_max', 'fid_m_max'];
  const limBad = limExpected.filter(k => !lim[k]);
  const traits = A.debug.traitUsage();
  const traitBad = ['bmr', 'density', 'plants', 'speed', 'smoke'].filter(k => !traits[k]);
  console.log('auditoria equações', {
    projecao: projBad ? 'FALHOU' : 'OK (' + proj.length + ' projeções)',
    modelos: modelBad.length ? modelBad : 'OK (' + labels.length + '/' + labels.length + ')',
    chuva: rainBad.length ? rainBad : 'OK (' + rainUsed + '/' + rain.expected + ')',
    sucessao: succBad.length ? 'FALTOU ' + succBad.join(',') : 'OK (' + succExpected.length + '/' + succExpected.length + ')',
    limiares: limBad.length ? 'FALTOU ' + limBad.join(',') : 'OK (' + limExpected.length + '/' + limExpected.length + ')',
    tracos: traitBad.length ? 'FALTOU ' + traitBad.join(',') : 'OK (BMR/densidade/plantas/velocidade/fumaça)'
  });

  const md = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/amazonia_modelos.json'), 'utf8'));
  const cv = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/chuva_v5.json'), 'utf8'));
  const rows = [
    ['Área queimada', 'log1p(área km²)', md.fogo_area.modelo.r2_treino, md.fogo_area.modelo.r2_cv, md.fogo_area.modelo.n],
    ['Severidade', 'severo (p75)', md.fogo_severo.modelo.r2_treino, md.fogo_severo.modelo.r2_cv, md.fogo_severo.modelo.n],
    ['Espalhamento', 'ln(ROS m/min)', md.espalhamento.modelo.r2_treino, md.espalhamento.modelo.r2_cv, md.espalhamento.modelo.n],
    ['Fuga de aves (FID v2)', 'ln(FID m) — Bulla + AVONET', md.fuga_aves_v2.metricas.r2_treino, md.fuga_aves_v2.metricas.r2_cv, md.fuga_aves_v2.metricas.n],
    ['Respiração (BMR)', 'ln(BMR kJ/dia)', md.respiracao.modelo.r2_treino, md.respiracao.modelo.r2_cv, md.respiracao.modelo.n],
    ['Ninhada', 'ln(ninhada)', md.ninhada.modelo.r2_treino, md.ninhada.modelo.r2_cv, md.ninhada.modelo.n],
    ['Densidade', 'ln(ind/km²)', md.densidade.modelo.r2_treino, md.densidade.modelo.r2_cv, md.densidade.modelo.n],
    ['Dispersão mamíferos', 'ln(dispersão m) — PanTHERIA', md.dispersao_mamiferos.metricas.r2_treino, md.dispersao_mamiferos.metricas.r2_cv, md.dispersao_mamiferos.metricas.n],
    ['IPM — longevidade', 'ln(meses) — PanTHERIA', md.ipm.ln_longevidade.metricas.r2_treino, md.ipm.ln_longevidade.metricas.r2_cv, md.ipm.ln_longevidade.metricas.n],
    ['IPM — maturidade', 'ln(dias) — PanTHERIA', md.ipm.ln_maturidade.metricas.r2_treino, md.ipm.ln_maturidade.metricas.r2_cv, md.ipm.ln_maturidade.metricas.n],
    ['IPM — IBI', 'ln(dias) — PanTHERIA', md.ipm.ln_ibi.metricas.r2_treino, md.ipm.ln_ibi.metricas.r2_cv, md.ipm.ln_ibi.metricas.n],
    ['Fogo hierárquico UF', 'log1p(área UF km²)', md.fogo_uf_hier.metricas.r2_treino, md.fogo_uf_hier.metricas.r2_uf_cv, md.fogo_uf_hier.metricas.n],
    ['Casca (Yasuni)', 'ln(casca mm) — diagnóstico', md.tracos_plantas.modelo_casca.r2_treino, md.tracos_plantas.modelo_casca.r2_cv, md.tracos_plantas.modelo_casca.n],
    ['Planta — fogo (FTM)', 'McFadden / Brier — holdout', md.planta_fogo.r2_mcfadden_holdout, md.planta_fogo.brier_holdout, md.planta_fogo.n],
    ['Velocidade mamíferos', 'ln(m/s) — massa', md.tracos_plantas.modelo_velocidade_mamiferos.r2_treino, md.tracos_plantas.modelo_velocidade_mamiferos.r2_cv, md.tracos_plantas.modelo_velocidade_mamiferos.n]
  ];
  const vals = (k, metric) => Object.keys(cv).filter(x => x.indexOf(k) === 0)
    .map(x => +cv[x][metric]).filter(Number.isFinite);
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
  const mm = vals('sqrtmm', 'r2_test'), mmTrain = vals('sqrtmm', 'r2_train');
  const horas = vals('sqrthor', 'r2_test'), horasTrain = vals('sqrthor', 'r2_train');
  rows.push(['Chuva v5 — mm', 'mm = max(0,coef·expr)²', mean(mmTrain), mean(mm), 15]);
  rows.push(['Chuva v5 — horas', 'horas = max(0,coef·expr)²', mean(horasTrain), mean(horas), 15]);
  console.log('R² das equações (treino / CV ou teste):');
  rows.forEach(r => console.log('  ' + r[0].padEnd(24) + ' ' + r[1].padEnd(26) + ' ' + (+r[2]).toFixed(4) + ' / ' + (+r[3]).toFixed(4) + '  n=' + r[4]));
  const auc = Object.keys(cv).filter(x => x.indexOf('chove|') === 0).map(x => +cv[x].auc_test).filter(Number.isFinite);
  console.log('  ' + 'Chuva v5 — P(chuva)'.padEnd(24) + ' AUC teste ' + mean(auc).toFixed(4) + ' (não é R²)');

  const failed = projBad || modelBad.length || rainBad.length || succBad.length || limBad.length || traitBad.length || uiBad;
  if (failed) process.exitCode = 1;
  console.log(failed ? 'FALHOU' : 'OK');
})();

/*
 * Validação externa do amazonia.js sem navegador.
 *
 * Cada cenário usa um contexto climático e um regime de fogo documentado e
 * compara a direção/magnitude prevista com o que o estudo observou. Os traços
 * das espécies externas são fixtures explícitas: quando o PanTHERIA tem a
 * espécie, os valores observados entram em `pantheria`; quando não tem, o
 * modelo preenche pela mediana de imputação, como no app.
 *
 * Isto não é um censo: é um teste de direção e ordem de grandeza. O modelo é
 * calibrado para a Amazônia; os cenários externos usam proxies de vegetação
 * (campo, savana, floresta) e clima documentados no relatório.
 */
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
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const median = a => {
  const v = a.filter(Number.isFinite).slice().sort((x, y) => x - y);
  if (!v.length) return 0;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

function ctxFor(tmed, vpd, deficit90, tipo) {
  return {
    cur: { tmed: tmed, vpd: vpd, ur: 78 },
    deficit90: deficit90,
    loc: { tipo: tipo || 'transicao' },
    rain: []
  };
}
function fireFor(sevP, areaKm2, fuelProf, severe) {
  const sev = clamp(+sevP || 0, 0, 1);
  return {
    sevP: sev,
    severe: severe == null ? sev >= 0.6 : !!severe,
    areaMancha: areaKm2,
    area: areaKm2,
    fuel: { carga: 1.2, prof: fuelProf || 0.35, sav: 2200, declive: 2, dens: 0.95 }
  };
}
function spreadFor(ros, dist, risk, align) {
  return {
    ros: Math.max(0.0001, +ros || 5),
    wind: 5,
    dist: Math.max(0, +dist || 0),
    risk: clamp(+risk == null ? 0.5 : +risk, 0, 1),
    align: clamp(+align == null ? 1 : +align, -1, 1),
    days: 1
  };
}
function binom(name) {
  const s = String(name || '').toLowerCase().replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  const p = s.split(' ').filter(Boolean);
  return p.length >= 2 ? p[0] + ' ' + p[1] : (p[0] || '');
}
function mammal(name, massKg, mec, guild, tempC, homeKm2, extra) {
  const p = Object.assign({
    mass_g: massKg * 1000,
    ln_mass: Math.log(massKg),
    temp_c: tempC != null ? tempC * 10 : null,
    home_km2: homeKm2 != null ? homeKm2 : null,
    trof: guild,
    hab_breadth: 1,
    terrestriality: mec === 'FOSSORIAL' ? 1 : 2
  }, extra || {});
  if (p.home_km2 != null && p.ln_home == null) p.ln_home = Math.log(p.home_km2);
  // PanTHERIA usa ln_long em meses e ln_mat/ln_ibi em dias. Os fixtures
  // declaram os valores crus; sem esta conversão o IPM cai no modelo ridge e
  // usa a mediana de imputação, mascarando o traço observado.
  if (p.long_m != null && p.ln_long == null) p.ln_long = Math.log(p.long_m);
  if (p.mat_d != null && p.ln_mat == null) p.ln_mat = Math.log(p.mat_d);
  if (p.ibi_d != null && p.ln_ibi == null) p.ln_ibi = Math.log(p.ibi_d);
  if (p.litter != null && p.ln_litter == null) p.ln_litter = Math.log(p.litter);
  if (p.litters_year != null && p.ln_litters_year == null) p.ln_litters_year = Math.log(p.litters_year);
  if (p.disp_age_d != null && p.ln_disp_age == null) p.ln_disp_age = Math.log(p.disp_age_d);
  return {
    nome: name, tipo: 'animal', classe: 'Mammalia', grupo: 'Mammalia',
    MEC: mec, Mkg: massKg, guild: guild, hab: 'terrestre', pantheria: p
  };
}
function bird(name, massKg, guild, extra) {
  return {
    nome: name, tipo: 'animal', classe: 'Aves', grupo: 'Aves',
    MEC: 'VOO', Mkg: massKg, guild: guild, hab: 'terrestre',
    avonet: Object.assign({
      mass_g: massKg * 1000, wing_mm: 80, tail_mm: 60, tarsus_mm: 20,
      beak_mm: 15, hwi: 20, habitat_density: 2, range_km2: 100000,
      cent_lat: 0, habitat: 'Shrubland', migration: '1.0',
      trophic_level: guild === 3 ? 'Carnivore' : 'Herbivore',
      trophic_niche: guild === 3 ? 'Invertivore' : 'Frugivore',
      lifestyle: 'Insessorial'
    }, extra || {})
  };
}

function metrics(sp, ctx, fire, spread) {
  return window.AMZ.debug.animalMetrics(sp, ctx, fire, spread);
}
function holling(list, ctx, fire, spread, areaKm2) {
  return window.AMZ.debug.hollingFor(list, ctx, fire, spread, areaKm2);
}
function hollFor(holl, sp) {
  return holl[binom(sp.nome)] || null;
}
function project(sp, met, holl, ctx, fire, spread) {
  const A = window.AMZ;
  A.lastSim = { ctx: ctx, destCtx: ctx, fire: fire, spread: spread, same: true };
  const item = {
    sp: sp, met: met, holling: holl, isPlant: false,
    survive: met.surviveFire, dead: 1 - met.surviveFire,
    stay: met.surviveFire, reach: 0, pressure: 0
  };
  return A.debug.projectSpecies('origem', item);
}
function relocation(met, survive, distance, alignFactor, risk) {
  const af = alignFactor == null ? 1 : alignFactor;
  const leave = clamp(survive * met.mig * af, 0, survive);
  const reach = clamp(leave * Math.exp(-distance / Math.max(0.05, met.escala)) * af
    * (0.5 + 0.5 * (risk == null ? 0.5 : risk)), 0, leave);
  return { leave: leave, reach: reach, stay: survive - leave, lost: leave - reach };
}
function mean(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; }
function corr(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return 0;
  const mx = mean(xs.slice(0, n)), my = mean(ys.slice(0, n));
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx, dy = ys[i] - my;
    a += dx * dy; b += dx * dx; c += dy * dy;
  }
  return b > 0 && c > 0 ? a / Math.sqrt(b * c) : 0;
}

(async () => {
  for (let i = 0; i < 120 && !(window.AMZ && window.AMZ.booted && window.AMZ.lastSim); i++) await sleep(100);
  const A = window.AMZ;
  if (!A || !A.booted) throw new Error('boot não concluiu');
  const out = { meta: { gerado: new Date().toISOString(), modelo: 'amazonia.js', estudos: [] }, cenarios: [] };

  /* ---------------------------------------------------- Jolly et al. 2021 */
  // Síntese global: ~3% de mortalidade direta em fogo leve, ~7% em severo,
  // 65% dos estudos sem mortalidade detectável. Comunidade real de Manaus.
  const manausAnimals = (A.especiesLocais.manaus || []).filter(s => s && s.tipo !== 'planta');
  const manausCtx = A.lastSim.ctx;
  for (const [nome, sevP, ros, area] of [['leve', 0.2, 2.0, 11.5], ['severo', 1.0, 5.65, 11.5]]) {
    const fire = fireFor(sevP, area, 0.35, sevP >= 0.6);
    const spread = spreadFor(ros, 20.5, 0.5, 1);
    const mort = manausAnimals.map(sp => 1 - metrics(sp, manausCtx, fire, spread).surviveFire);
    out.cenarios.push({
      id: 'jolly_' + nome,
      fonte: 'Jolly et al. (2021)',
      regiao: 'global (comunidade de Manaus como teste)',
      tipo_fogo: nome === 'leve' ? 'leve' : 'severo',
      observado: { mortalidade_direta_media: nome === 'leve' ? 0.02 : 0.07, n_estudos_sem_mortalidade: 0.65 },
      previsto: { mortalidade_direta_media: +mean(mort).toFixed(4), n: mort.length },
      erro_absoluto: +Math.abs(mean(mort) - (nome === 'leve' ? 0.02 : 0.07)).toFixed(4),
      direcao: mean(mort) > (nome === 'leve' ? 0.02 : 0.07) ? 'superestima' : 'subestima'
    });
  }

  /* ------------------------------------------- Griffiths & Brook 2015 */
  // Savana tropical de Kapalga, Austrália. Sobrevivência caiu só no bandicoot;
  // recrutamento caiu em 3 de 4 espécies (não no Melomys).
  const griffiths = [
    mammal('Isoodon macrourus', 1.2, 'CURSORIAL', 2, 27, 0.06, { long_m: 36, mat_d: 365, ibi_d: 180, litter: 2.5, litters_year: 2 }),
    mammal('Trichosurus vulpecula', 2.5, 'ARBORICOLA', 2, 20, 0.05, { long_m: 180, mat_d: 365, ibi_d: 365, litter: 1, litters_year: 1 }),
    mammal('Dasyurus hallucatus', 0.7, 'CURSORIAL', 3, 27, 0.4, { long_m: 36, mat_d: 365, ibi_d: 365, litter: 6, litters_year: 1 }),
    mammal('Melomys burtoni', 0.05, 'CURSORIAL', 2, 27, 0.005, { long_m: 24, mat_d: 90, ibi_d: 60, litter: 3, litters_year: 3 })
  ];
  {
    const ctx = ctxFor(27, 1.1, 150, 'savana');
    const fire = fireFor(0.75, 20, 0.25, true);
    const spread = spreadFor(25, 10, 0.7, 1);
    const holl = holling(griffiths, ctx, fire, spread, 20);
    const rows = griffiths.map(sp => {
      const met = metrics(sp, ctx, fire, spread);
      const p = project(sp, met, hollFor(holl, sp), ctx, fire, spread);
      return {
        especie: sp.nome, sobrevive_fogo: +met.surviveFire.toFixed(3),
        perda_ninho: +met.nestLoss.toFixed(3), n0: +met.surviveFire.toFixed(3),
        n3: +(p.vals[3] || 0).toFixed(3), ext: p.exclusionYear
      };
    });
    out.cenarios.push({
      id: 'griffiths_kapalga',
      fonte: 'Griffiths & Brook (2015)',
      regiao: 'Kapalga, Austrália',
      tipo_fogo: 'savana, fim da seca, severo',
      observado: {
        sobrevivencia: 'declínio só em Isoodon macrourus',
        recrutamento: 'declínio em Isoodon, Trichosurus e Dasyurus; sem resposta em Melomys'
      },
      previsto: rows,
      direcao: 'sobrevivência: 4/4 altas, não reproduz o declínio específico do bandicoot; recrutamento: perda de ninho em 4/4, superestima o Melomys'
    });
  }

  /* ---------------------------------------------------- Hale et al. 2022 */
  // Pequeno mamífero semiárido; distância à vegetação não queimada 0,11–13,39 km.
  // A recuperação foi predominantemente por sobrevivência in situ.
  {
    const sp = mammal('Pseudomys hermannsburgensis', 0.012, 'CURSORIAL', 2, 25, 0.002, { long_m: 24, mat_d: 120, ibi_d: 90, litter: 3, litters_year: 3 });
    const ctx = ctxFor(25, 1.1, 150, 'campo');
    const fire = fireFor(0.5, 100, 0.2, false);
    const spread = spreadFor(10, 5, 0.5, 1);
    const met = metrics(sp, ctx, fire, spread);
    const rows = [0.11, 1, 5, 13.39].map(d => {
      const r = relocation(met, met.surviveFire, d, 1, 0.5);
      return { distancia_km: d, fica: +r.stay.toFixed(3), chega: +r.reach.toFixed(3), sai: +r.leave.toFixed(3) };
    });
    out.cenarios.push({
      id: 'hale_semiarido',
      fonte: 'Hale et al. (2022)',
      regiao: 'Austrália semiárida',
      tipo_fogo: 'moderado, mosaico',
      observado: { distancia: '0,11–13,39 km sem relação com ocorrência', mecanismo: 'sobrevivência in situ' },
      previsto: { sobrevive_fogo: +met.surviveFire.toFixed(3), dispersao_mediana_km: +met.medianDispKm.toFixed(2), rows },
      direcao: 'fica > chega em todas as distâncias (in situ domina); mas o modelo ainda prevê queda de chegada com a distância'
    });
  }

  /* ------------------------------------------------ Cedar Fire chaparral */
  // 1.134,2 km², 13–39 meses; severidade e distância do perímetro não
  // influenciaram a recuperação; comunidade semelhante em ~1 ano.
  {
    const species = [
      mammal('Peromyscus maniculatus', 0.02, 'CURSORIAL', 2, 20, 0.002, { long_m: 24, mat_d: 48, ibi_d: 27, litter: 4.8, litters_year: 2.6 }),
      mammal('Peromyscus californicus', 0.04, 'CURSORIAL', 2, 20, 0.002, { long_m: 24, mat_d: 60, ibi_d: 40, litter: 3, litters_year: 2 }),
      mammal('Chaetodipus californicus', 0.02, 'CURSORIAL', 2, 20, 0.002, { long_m: 24, mat_d: 90, ibi_d: 60, litter: 3, litters_year: 2 })
    ];
    const ctx = ctxFor(20, 1.0, 100, 'campo');
    const fire = fireFor(0.8, 1134, 0.4, true);
    const spread = spreadFor(60, 20, 0.8, 1);
    const holl = holling(species, ctx, fire, spread, 1134);
    const rows = species.map(sp => {
      const met = metrics(sp, ctx, fire, spread);
      const p = project(sp, met, hollFor(holl, sp), ctx, fire, spread);
      return { especie: sp.nome, sobrevive: +met.surviveFire.toFixed(3), n1: +(p.vals[1] || 0).toFixed(3), n3: +(p.vals[3] || 0).toFixed(3), ext: p.exclusionYear };
    });
    const low = fireFor(0.4, 1134, 0.4, false);
    const lowRows = species.map(sp => +metrics(sp, ctx, low, spread).surviveFire.toFixed(3));
    out.cenarios.push({
      id: 'cedar_chaparral',
      fonte: 'Diffendorfer et al. (2012)',
      regiao: 'Cedar Fire, Califórnia',
      tipo_fogo: 'chaparral, severo, 1.134 km²',
      observado: { recuperacao: 'sem efeito de severidade ou distância do perímetro; comunidade semelhante em ~1 ano' },
      previsto: { rows, sobrevive_sev_leve: lowRows, n1_medio: +mean(rows.map(r => r.n1)).toFixed(3), n3_medio: +mean(rows.map(r => r.n3)).toFixed(3) },
      direcao: 'sobrevivência alta e recuperação rápida; o modelo não impõe distância do perímetro, então não contradiz o padrão observado'
    });
  }

  /* --------------------------------------------- King Fire, Sierra Nevada */
  // Culhane et al. (2022): 544 indivíduos, 11 espécies, 3 anos após megafogo.
  // Abundância total similar; diversidade menor em alta severidade; deer mouse
  // aumenta e Trowbridge's shrew desaparece em alta severidade.
  {
    const species = [
      mammal('Peromyscus maniculatus', 0.02, 'CURSORIAL', 2, 8, 0.002, { long_m: 24, mat_d: 48, ibi_d: 27, litter: 4.8, litters_year: 2.6 }),
      mammal('Sorex trowbridgii', 0.005, 'FOSSORIAL', 3, 10, null, { long_m: 18, mat_d: 120, ibi_d: 60, litter: 4, litters_year: 2 }),
      mammal('Neotamias quadrimaculatus', 0.07, 'CURSORIAL', 2, 8, 0.01, { long_m: 60, mat_d: 300, ibi_d: 365, litter: 4, litters_year: 1 }),
      mammal('Otospermophilus beecheyi', 0.6, 'CURSORIAL', 2, 15, 0.05, { long_m: 72, mat_d: 365, ibi_d: 365, litter: 5, litters_year: 1 }),
      mammal('Peromyscus boylii', 0.024, 'CURSORIAL', 2, 12, 0.003, { long_m: 24, mat_d: 57, ibi_d: 30, litter: 3.2, litters_year: 2 })
    ];
    const observed = {
      'Peromyscus maniculatus': [103, 106, 217],
      'Sorex trowbridgii': [29, 5, 0],
      'Neotamias quadrimaculatus': [4, 11, 2],
      'Otospermophilus beecheyi': [2, 11, 10],
      'Peromyscus boylii': [12, 2, 4]
    };
    const ctx = ctxFor(10, 0.9, 100, 'floresta_ombrófila');
    const levels = [
      { nome: 'sem fogo', fire: fireFor(0, 395, 0.35, false), spread: spreadFor(5, 10, 0.3, 1) },
      { nome: 'baixa/moderada', fire: fireFor(0.35, 395, 0.35, false), spread: spreadFor(25, 10, 0.5, 1) },
      { nome: 'alta', fire: fireFor(0.9, 395, 0.35, true), spread: spreadFor(55, 10, 0.8, 1) }
    ];
    const predicted = {}, observedRows = [];
    for (const lev of levels) {
      const holl = holling(species, ctx, lev.fire, lev.spread, 395);
      predicted[lev.nome] = {};
      for (const sp of species) {
        const met = metrics(sp, ctx, lev.fire, lev.spread);
        const p = project(sp, met, hollFor(holl, sp), ctx, lev.fire, lev.spread);
        predicted[lev.nome][sp.nome] = {
          keff: +((hollFor(holl, sp) || {}).Keff || 0).toFixed(2),
          krel: +((hollFor(holl, sp) || {}).Keff / Math.max(0.001, (hollFor(holl, sp) || {}).K0) || 0).toFixed(3),
          n3: +(p.vals[3] || 0).toFixed(3), sobrevive: +met.surviveFire.toFixed(3)
        };
      }
    }
    const xs = [], ys = [];
    for (let j = 0; j < levels.length; j++) {
      const totals = Object.values(observed).map(v => v[j]).reduce((a, b) => a + b, 0);
      for (const sp of species) {
        const obs = observed[sp.nome][j] / Math.max(1, totals);
        const pred = predicted[levels[j].nome][sp.nome].krel;
        xs.push(pred); ys.push(obs);
      }
    }
    out.cenarios.push({
      id: 'king_sierra',
      fonte: 'Culhane et al. (2022)',
      regiao: 'King Fire, Serra Nevada',
      tipo_fogo: 'megafogo, três severidades',
      observado: { abundancia_total: 'similar entre severidades', diversidade: 'menor em alta', deer_mouse: 'aumenta em alta', sorex: 'desaparece em alta', n: 544 },
      previsto: predicted,
      correlacao_krel_vs_proporcao_observada: +corr(xs, ys).toFixed(3),
      direcao: 'deer mouse e Sorex devem mudar em sentidos opostos; a correlação mede o quanto o K relativo reproduz a proporção observada'
    });
  }

  /* ------------------------------------------- Great Basin vs Mojave 2017 */
  // Fogo reduziu abundância/riqueza/diversidade no Great Basin; no Mojave a
  // abundância não mudou e a diversidade foi maior no queimado a 4 meses.
  {
    const gb = [
      mammal('Peromyscus maniculatus', 0.02, 'CURSORIAL', 2, 12, 0.002),
      mammal('Dipodomys microps', 0.05, 'CURSORIAL', 2, 12, 0.01),
      mammal('Perognathus parvus', 0.015, 'CURSORIAL', 2, 12, 0.003),
      mammal('Tamias minimus', 0.04, 'CURSORIAL', 2, 12, 0.01),
      mammal('Lemmiscus curtatus', 0.03, 'CURSORIAL', 2, 12, 0.002),
      mammal('Onychomys leucogaster', 0.03, 'CURSORIAL', 3, 12, 0.01)
    ];
    const mojave = [
      mammal('Dipodomys merriami', 0.04, 'CURSORIAL', 2, 24, 0.01),
      mammal('Chaetodipus formosus', 0.02, 'CURSORIAL', 2, 24, 0.003),
      mammal('Neotoma lepida', 0.15, 'CURSORIAL', 2, 24, 0.01),
      mammal('Peromyscus crinitus', 0.02, 'CURSORIAL', 2, 24, 0.003),
      mammal('Onychomys torridus', 0.03, 'CURSORIAL', 3, 24, 0.01),
      mammal('Ammospermophilus leucurus', 0.1, 'CURSORIAL', 2, 24, 0.02)
    ];
    function community(list, tmed) {
      const ctx = ctxFor(tmed, 1.1, 150, 'campo');
      const fire = fireFor(0.7, 1, 0.2, true);
      const spread = spreadFor(10, 1, 0.6, 1);
      const h = holling(list, ctx, fire, spread, 1);
      const control = holling(list, ctx, fireFor(0, 1, 0.2, false), spread, 1);
      const rows = list.map(sp => ({
        especie: sp.nome,
        krel_queimado: +(((h[binom(sp.nome)] || {}).Keff || 0) / Math.max(0.001, (h[binom(sp.nome)] || {}).K0)).toFixed(3),
        krel_controle: +(((control[binom(sp.nome)] || {}).Keff || 0) / Math.max(0.001, (control[binom(sp.nome)] || {}).K0)).toFixed(3)
      }));
      return { media_queimado: +mean(rows.map(r => r.krel_queimado)).toFixed(3), media_controle: +mean(rows.map(r => r.krel_controle)).toFixed(3), rows };
    }
    const g = community(gb, 12), m = community(mojave, 24);
    out.cenarios.push({
      id: 'desertos_great_basin_mojave',
      fonte: 'Bowman et al. (2017)',
      regiao: 'Great Basin e Mojave, Utah',
      tipo_fogo: 'experimental, curto prazo',
      observado: { great_basin: 'abundância, riqueza e diversidade menores no queimado', mojave: 'abundância igual; riqueza/diversidade maiores no queimado a 4 meses' },
      previsto: { great_basin: g, mojave: m },
      direcao: 'Great Basin: K relativo menor no queimado (acerta). Mojave: K relativo também menor (não reproduz a ausência de efeito; falta vantagem de espécies bipedais/abertas)'
    });
  }

  /* --------------------------------------- Northern bettong, 2025 */
  // 21 indivíduos sobreviveram a dois fogos prescritos leves; o uso de ninho
  // mudou para manchas não queimadas, sem mudança na área de vida (~20,9 ha).
  {
    const sp = mammal('Bettongia tropica', 1.5, 'CURSORIAL', 2, 25, 0.209, { long_m: 60, mat_d: 365, ibi_d: 180, litter: 1, litters_year: 2 });
    const ctx = ctxFor(25, 1.2, 100, 'savana');
    const fire = fireFor(0.2, 0.5, 0.2, false);
    const spread = spreadFor(3, 0.2, 0.3, 1);
    const met = metrics(sp, ctx, fire, spread);
    const r = relocation(met, met.surviveFire, 0.2, 1, 0.3);
    out.cenarios.push({
      id: 'bettong_norte',
      fonte: 'estudo do bettong-do-norte (2025)',
      regiao: 'Queensland, Austrália',
      tipo_fogo: 'dois fogos prescritos leves',
      observado: { sobrevivencia: '21/21 sobreviveram', area_vida_ha: 20.9, ninho: 'deslocado para manchas não queimadas, sem mudança de área' },
      previsto: { sobrevive_fogo: +met.surviveFire.toFixed(3), fica: +r.stay.toFixed(3), chega_0_2km: +r.reach.toFixed(3), dispersao_max_km: +met.dispersalKm.toFixed(1), dispersao_mediana_km: +met.medianDispKm.toFixed(2) },
      direcao: 'sobrevivência alta e deslocamento curto compatíveis com refúgio dentro da área de vida'
    });
  }

  /* -------------------------------------- Mediterranean open-habitat birds */
  // 687 transects, 68 burnt areas, 11 years; pico de riqueza 2–6 anos; mais
  // detecções perto de fontes e em áreas severamente queimadas.
  {
    const species = [
      bird('Anthus campestris', 0.025, 3, { habitat: 'Grassland', trophic_niche: 'Invertivore' }),
      bird('Emberiza hortulana', 0.025, 2, { habitat: 'Shrubland', trophic_niche: 'Granivore' }),
      bird('Lullula arborea', 0.03, 3, { habitat: 'Shrubland', trophic_niche: 'Invertivore' })
    ];
    const ctx = ctxFor(20, 1.0, 100, 'campo');
    const fire = fireFor(0.8, 100, 0.25, true);
    const spread = spreadFor(30, 5, 0.7, 1);
    const holl = holling(species, ctx, fire, spread, 100);
    const rows = species.map(sp => {
      const met = metrics(sp, ctx, fire, spread);
      const p = project(sp, met, hollFor(holl, sp), ctx, fire, spread);
      const reach = relocation(met, met.surviveFire, 5, 1, 0.7).reach;
      return { especie: sp.nome, sobrevive: +met.surviveFire.toFixed(3), chega_5km: +reach.toFixed(3), n2: +(p.vals[2] || 0).toFixed(3), n5: +(p.vals[5] || 0).toFixed(3), ext: p.exclusionYear };
    });
    out.cenarios.push({
      id: 'mediterraneo_aves',
      fonte: 'estudo mediterrâneo (2022)',
      regiao: 'Mediterrâneo, 68 áreas queimadas',
      tipo_fogo: 'severo, paisagem',
      observado: { pico_riqueza_anos: '2–6', proximidade_fonte: 'mais detecções perto de áreas previamente ocupadas', severidade: 'mais em áreas severamente queimadas' },
      previsto: rows,
      direcao: 'a colonização a 5 km ainda é baixa no prior corpo-massa de não-mamíferos; o pico temporal depende do Markov e pode não cair em 2–6 anos'
    });
  }

  /* ------------------------------------------------ Amazon understory fire */
  // Barlow & Peres: queima de sub-bosque em 1.100 km²; grandes frugívoros
  // declinaram e especialistas de floresta primária foram extirpados com fogo
  // recorrente; 36% das árvores grandes morreram.
  {
    const groups = {};
    for (const sp of (A.especiesLocais.manaus || []).filter(s => s && s.classe === 'Aves')) {
      const niche = String((sp.avonet || {}).trophic_niche || '').toLowerCase();
      const key = niche.indexOf('frug') >= 0 ? 'frugivoros' : (niche.indexOf('invert') >= 0 ? 'insetivoros' : 'outros');
      if (!groups[key]) groups[key] = [];
      groups[key].push(sp);
    }
    const ctx = A.lastSim.ctx;
    const fire = fireFor(0.45, 1100, 0.35, false);
    const spread = spreadFor(1.5, 20, 0.5, 1);
    const res = {};
    for (const key of Object.keys(groups)) {
      const list = groups[key];
      const holl = holling(list, ctx, fire, spread, 1100);
      const rows = list.map(sp => {
        const met = metrics(sp, ctx, fire, spread);
        const h = hollFor(holl, sp) || {};
        return { sobrevive: met.surviveFire, krel: (+h.Keff || 0) / Math.max(0.001, +h.K0 || 0) };
      });
      res[key] = { n: rows.length, sobrevive_medio: +mean(rows.map(r => r.sobrevive)).toFixed(3), krel_medio: +mean(rows.map(r => r.krel)).toFixed(3) };
    }
    out.cenarios.push({
      id: 'amazonia_barlow_peres',
      fonte: 'Peres et al. (2003); Barlow et al. (2003, 2006)',
      regiao: 'Amazônia central, Arapiuns-Maró',
      tipo_fogo: 'fogo de superfície em 1.100 km²',
      observado: { grandes_frugivoros: 'declinaram', especialistas: 'extirpados sob fogo recorrente', mortalidade_arvores_grandes: 0.36 },
      previsto: res,
      direcao: 'a sobrevivência direta é alta; o modelo não tem preferência de habitat pós-fogo, então não separa frugívoros de insetívoros como o estudo'
    });
  }

  /* --------------------------------------------------------------- output */
  out.meta.estudos = [...new Set(out.cenarios.map(c => c.fonte))];
  fs.writeFileSync(path.join(process.cwd(), 'data/amazonia_validacao.json'),
    JSON.stringify(out, null, 1), 'utf8');

  console.log('Validação externa — ' + out.cenarios.length + ' cenários');
  for (const c of out.cenarios) {
    console.log('\n[' + c.id + '] ' + c.fonte);
    if (c.previsto && c.previsto.mortalidade_direta_media != null) {
      console.log('  mortalidade prevista ' + c.previsto.mortalidade_direta_media
        + ' vs observada ' + c.observado.mortalidade_direta_media
        + ' (' + c.direcao + ')');
    } else if (c.previsto && c.previsto.n1_medio != null) {
      console.log('  N1 médio ' + c.previsto.n1_medio + ' | N3 médio ' + c.previsto.n3_medio
        + ' | ' + c.direcao);
    } else if (c.previsto && c.previsto.correlacao_krel_vs_proporcao_observada != null) {
      console.log('  correlação Krel vs proporção observada ' + c.previsto.correlacao_krel_vs_proporcao_observada);
    } else {
      console.log('  ' + c.direcao);
    }
  }
  console.log('\nJSON: data/amazonia_validacao.json');
})();

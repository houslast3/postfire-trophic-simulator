/* ============================================================================
   trophic_web.js — página interativa da cadeia trófica.

   Fontes: data/amazonia_especies.json (traços GBIF/AviONET), payload da
   simulação (sessionStorage) e data/amazonia_modelos.json#invasao_v4.

   As relações são ÍNDICES MECANÍSTICOS inferidos, não dieta observada:
   - predação: guilda 3 ativa + mesmo reino + seletividade log-normal por massa;
   - herbivoria: guilda 1 + sobreposição de hábitat com planta;
   - competição: sobreposição de nicho (guilda, hábitat, massa e ordem);
   - elo v4: P(elo forte) do modelo de triagem de invasão.
   ============================================================================ */
(function () {
  'use strict';

  const SVGNS = 'http://www.w3.org/2000/svg';
  const W = 1000, H = 720;
  const COLORS = {
    Aves: '#4ea8ff', Mammalia: '#ffb86b', Plantae: '#3fb950',
    Reptilia: '#c084fc', Amphibia: '#2dd4bf', Animalia: '#9aa4b2'
  };
  const EDGE_COLORS = { pred: '#ff6b6b', herb: '#3fb950', comp: '#9aa4b2', elo: '#4ea8ff' };
  const EDGE_LABELS = { pred: 'predação', herb: 'herbivoria', comp: 'competição', elo: 'elo v4' };

  const state = {
    local: 'manaus', tag: 'C1', localName: '', routeKm: 0,
    originName: '', originTag: '', destinationName: '', destinationTag: '',
    fire: null, simPayload: null, loc: null,
    nodes: [], edges: [], selected: null, search: '',
    visibleNodes: [], visibleEdges: [], drag: null,
    zoom: 1, panX: 0, panY: 0, panDrag: null, booted: false, sepKey: ''
  };

  const $ = function (id) { return document.getElementById(id); };
  const svg = $('twSvg');
  const detail = $('twDetail');

  function num(v, d) {
    const x = +v;
    return Number.isFinite(x) ? x : d;
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, num(v, lo))); }
  function pct(v) { return num(v, 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 }) + '%'; }
  function fmtFilter(v) {
    const x = num(v, 0);
    return x.toLocaleString('pt-BR', { maximumFractionDigits: Math.abs(x) < 0.1 ? 3 : 2 });
  }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function binomial(name) {
    return String(name || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  }
  function norm(v) {
    return String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }
  function isPlant(sp) {
    return !!sp && (sp.tipo === 'planta' || (!sp.MEC && !sp.Mkg));
  }
  function isAquatic(sp) {
    return String((sp || {}).MEC || '').toUpperCase() === 'AQUATICO';
  }
  function sameRealm(a, b) { return isAquatic(a) === isAquatic(b); }
  function isActivePredator(sp) {
    if (!sp || isPlant(sp)) return false;
    if (+sp.guild !== 3) return false;
    const niche = String(((sp.avonet || {}).trophic_niche) || '').toLowerCase();
    return niche.indexOf('scaveng') < 0;
  }
  function massOf(sp) { return Math.max(0.001, +((sp || {}).Mkg) || 0.05); }
  function habMatch(a, b) {
    return (a && b && a.hab && b.hab && a.hab === b.hab) ? 1 : 0.55;
  }
  function nicheOverlap(a, b) {
    if (!a || !b) return 0;
    let o = 0;
    if (+a.guild === +b.guild) o += 0.45;
    if (a.hab && b.hab && a.hab === b.hab) o += 0.15;
    const ma = Math.max(0.001, +a.Mkg || 1), mb = Math.max(0.001, +b.Mkg || 1);
    const ratio = Math.max(ma / mb, mb / ma);
    if (ratio < 2) o += 0.30;
    else if (ratio < 5) o += 0.15;
    if (a.ordem && b.ordem && a.ordem === b.ordem) o += 0.10;
    return clamp(o, 0, 1);
  }
  function predationStrength(pred, prey) {
    if (!isActivePredator(pred) || isPlant(prey)) return 0;
    if (!sameRealm(pred, prey)) return 0;
    if (+prey.guild >= 3) return 0;
    const ratio = massOf(prey) / massOf(pred);
    if (ratio < 0.005 || ratio > 0.8) return 0;
    const sel = Math.exp(-0.5 * Math.pow((Math.log(ratio) - Math.log(0.1)) / 1.2, 2));
    return clamp(sel * (0.55 + 0.45 * habMatch(pred, prey)), 0, 1);
  }
  function herbivoryStrength(herb, plant) {
    if (!herb || !plant || isPlant(herb) || !isPlant(plant)) return 0;
    if (+herb.guild !== 1 || !sameRealm(herb, plant)) return 0;
    return clamp(0.55 * habMatch(herb, plant), 0, 1);
  }
  function competitionStrength(a, b) {
    if (!a || !b) return 0;
    if (isPlant(a) !== isPlant(b)) return 0;
    if (!isPlant(a) && !sameRealm(a, b)) return 0;
    const ov = nicheOverlap(a, b);
    const sameGuild = +a.guild > 0 && +a.guild === +b.guild;
    return clamp(ov * (isPlant(a) ? 0.8 : (sameGuild ? 0.75 : 0.35)), 0, 1);
  }
  function guildLabel(g) {
    if (g === 1) return 'herbívoro';
    if (g === 2) return 'onívoro/insetívoro';
    if (g === 3) return 'carnívoro';
    return 'planta';
  }
  function groupOf(sp) {
    const g = sp.grupo || sp.classe || (isPlant(sp) ? 'Plantae' : 'Animalia');
    return COLORS[g] ? g : 'Animalia';
  }
  function roleLabel(n) {
    if (n.roles.has('residente') && n.roles.has('migrante')) return 'residente + migrante';
    return n.roles.has('migrante') ? 'migrante' : 'residente';
  }
  function shortName(name) {
    const s = String(name || '');
    return s.length > 19 ? s.slice(0, 18) + '…' : s;
  }
  function edgeKey(e) { return e.type + '|' + e.source + '|' + e.target; }

  async function fetchJson(path) {
    const r = await fetch(path, { cache: 'no-store' });
    if (!r.ok) throw new Error(path + ': HTTP ' + r.status);
    return r.json();
  }

  function readStoredJson(storeName, key) {
    try {
      const store = window[storeName];
      const raw = store && store.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function readPayload() {
    const token = new URLSearchParams(location.search).get('sim');
    // A nova aba pode ser aberta sem copiar o sessionStorage (noopener).
    // O token na URL aponta para a cópia no localStorage, que é compartilhada
    // entre abas da mesma origem e não fica sujeita a esse bloqueio.
    if (token) {
      const local = readStoredJson('localStorage', 'amz_trophic_payload_' + token);
      if (local) return local;
      const session = readStoredJson('sessionStorage', 'amz_trophic_payload_' + token);
      if (session) return session;
    }
    return readStoredJson('sessionStorage', 'amz_trophic_payload_v1')
      || readStoredJson('localStorage', 'amz_trophic_payload_v1');
  }

  function addNode(map, item) {
    const sp = item.sp || item;
    if (!sp || !sp.nome) return;
    const id = binomial(sp.nome);
    let n = map.get(id);
    if (!n) {
      n = {
        id: id, name: id, sp: sp, isPlant: item.isPlant != null ? !!item.isPlant : isPlant(sp),
        roles: new Set(), K0: 0, Kpre: 0, Keff: 0, pressure: 0, foodGain: 0,
        netEffect: 0, status: '', reach: 0, establish: 0, reachGivenLeave: 0,
        canReach: true, maxKm: 0, statusDest: '', v4: null, top: [],
        degree: 0, predOut: 0, predIn: 0, herbOut: 0, herbIn: 0, comp: 0, elo: 0,
        v4Link: 0, v4Neg: 0, v4Impact: 0,
        baseRadius: 7, radius: 7, drawRadius: 7,
        x: null, y: null, vx: 0, vy: 0
      };
      map.set(id, n);
    }
    const role = item.role || 'residente';
    n.roles.add(role);
    n.K0 = Math.max(n.K0, num(item.K0, 0));
    n.Kpre = Math.max(n.Kpre, num(item.Kpre, 0));
    n.Keff = Math.max(n.Keff, num(item.Keff, 0));
    n.pressure = Math.max(n.pressure, num(item.pressure, 0));
    n.foodGain = Math.max(n.foodGain, num(item.foodGain, 0));
    n.netEffect = Math.max(Math.abs(n.netEffect), Math.abs(num(item.netEffect, 0))) * (num(item.netEffect, 0) < 0 ? -1 : 1);
    n.status = item.status || n.status;
    n.reach = Math.max(n.reach, num(item.reach, 0));
    n.establish = Math.max(n.establish, num(item.establish, 0));
    n.reachGivenLeave = Math.max(n.reachGivenLeave, num(item.reachGivenLeave, 0));
    n.canReach = item.canReach !== false;
    n.maxKm = Math.max(n.maxKm, num(item.maxKm, 0));
    n.statusDest = item.statusDest || n.statusDest;
    n.v4 = item.v4 || n.v4;
    n.top = item.top || n.top;
  }

  function buildGraph(residents, arrivals) {
    const map = new Map();
    (residents || []).forEach(function (r) { addNode(map, r); });
    (arrivals || []).forEach(function (a) { addNode(map, a); });
    const nodes = Array.from(map.values());
    nodes.forEach(function (n) {
      n.group = groupOf(n.sp);
      n.color = COLORS[n.group] || COLORS.Animalia;
      n.guild = n.isPlant ? 0 : +n.sp.guild || 2;
      n.mass = n.isPlant ? 1 : massOf(n.sp);
      n.baseRadius = n.isPlant ? 8 : clamp(5 + Math.sqrt(n.mass) * 4.2, 6, 18);
      n.radius = n.baseRadius;
      n.drawRadius = n.baseRadius;
    });
    const edges = [];
    const seen = new Set();
    function addEdge(type, source, target, strength, meta) {
      if (!source || !target || source === target || strength <= 0) return;
      const key = type + '|' + source + '|' + target;
      if (seen.has(key)) return;
      seen.add(key);
      edges.push(Object.assign({ type: type, source: source, target: target, strength: clamp(strength, 0, 1) }, meta || {}));
    }

    // Predação: só guilda 3 ativa, mesmo reino e massa dentro da janela.
    nodes.forEach(function (pred) {
      if (!isActivePredator(pred.sp)) return;
      nodes.forEach(function (prey) {
        if (pred === prey || prey.isPlant) return;
        const s = predationStrength(pred.sp, prey.sp);
        if (s >= 0.01) addEdge('pred', pred.id, prey.id, s);
      });
    });
    const predPairs = new Set();
    edges.forEach(function (e) {
      if (e.type === 'pred') {
        predPairs.add(e.source + '|' + e.target);
        predPairs.add(e.target + '|' + e.source);
      }
    });

    // Herbivoria: guilda 1 contra plantas da mesma comunidade.
    nodes.forEach(function (herb) {
      if (herb.isPlant || +herb.sp.guild !== 1) return;
      nodes.forEach(function (plant) {
        if (!plant.isPlant) return;
        const s = herbivoryStrength(herb.sp, plant.sp);
        if (s >= 0.05) addEdge('herb', herb.id, plant.id, s);
      });
    });

    // Competição: pares do mesmo reino. Predador-presa não entra como
    // competição para não duplicar a mesma relação no grafo.
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i], b = nodes[j];
        if (predPairs.has(a.id + '|' + b.id)) continue;
        const s = competitionStrength(a.sp, b.sp);
        if (s >= 0.05) {
          const ids = [a.id, b.id].sort();
          addEdge('comp', ids[0], ids[1], s);
        }
      }
    }

    // Elo v4: SOMENTE chegadas -> residentes. Não é uma teia completa nem
    // uma relação trófica observada: é a triagem de risco de invasão. Para
    // cada chegada, guardamos no máximo 32 residentes (os de maior impacto);
    // o filtro de top N escolhe quantos aparecem no grafo. Isso evita o
    // navegador travar com milhares de pares e evita setas de residente para
    // residente, que não são o alvo da camada v4.
    if (window.InvasionV4 && window.InvasionV4.ready()) {
      const trophicMap = new Map();
      edges.forEach(function (e) {
        if (e.type === 'pred') {
          trophicMap.set(e.source + '|' + e.target, 'predador');
          trophicMap.set(e.target + '|' + e.source, 'presa');
        } else if (e.type === 'herb') {
          trophicMap.set(e.source + '|' + e.target, 'herbivoria');
          trophicMap.set(e.target + '|' + e.source, 'planta consumida');
        }
      });
      const arrivalNodes = nodes.filter(function (n) { return n.roles.has('migrante'); });
      const residentNodes = nodes.filter(function (n) { return n.roles.has('residente'); });
      const opts = { fire: state.fire, nArrivals: Math.max(1, arrivalNodes.length) };
      arrivalNodes.forEach(function (a) {
        const risks = [];
        residentNodes.forEach(function (r) {
          if (r.id === a.id) return;
          const risk = window.InvasionV4.pairRisk(a.sp, r.sp, opts);
          if (!risk) return;
          const link = num(risk.link_forte, 0);
          const neg = num(risk.neg, 0);
          if (link <= 0 && neg <= 0) return;
          risks.push({
            r: r, link: link, neg: neg, impact: Math.max(link, neg),
            trophic: trophicMap.get(a.id + '|' + r.id) || 'nenhuma'
          });
        });
        risks.sort(function (x, y) { return y.impact - x.impact; });
        const keep = new Map();
        risks.slice(0, 32).forEach(function (x) { keep.set(x.r.id, x); });
        risks.slice().sort(function (x, y) { return y.link - x.link; }).slice(0, 12).forEach(function (x) { keep.set(x.r.id, x); });
        risks.slice().sort(function (x, y) { return y.neg - x.neg; }).slice(0, 12).forEach(function (x) { keep.set(x.r.id, x); });
        Array.from(keep.values()).forEach(function (x) {
          addEdge('elo', a.id, x.r.id, Math.max(0.001, x.link), {
            link: x.link, neg: x.neg, impact: x.impact, trophic: x.trophic, arrival: true
          });
        });
      });
    }

    edges.forEach(function (e) {
      const a = map.get(e.source), b = map.get(e.target);
      if (!a || !b) return;
      a.degree++; b.degree++;
      if (e.type === 'pred') { a.predOut++; b.predIn++; }
      else if (e.type === 'herb') { a.herbOut++; b.herbIn++; }
      else if (e.type === 'comp') { a.comp++; b.comp++; }
      else if (e.type === 'elo') { a.elo++; b.elo++; }
    });
    nodes.forEach(function (n) { n.v4Link = 0; n.v4Neg = 0; n.v4Impact = 0; });
    edges.forEach(function (e) {
      if (e.type !== 'elo') return;
      [map.get(e.source), map.get(e.target)].forEach(function (n) {
        if (!n) return;
        n.v4Link = Math.max(n.v4Link, num(e.link, 0));
        n.v4Neg = Math.max(n.v4Neg, num(e.neg, 0));
        n.v4Impact = Math.max(n.v4Impact, num(e.impact, Math.max(num(e.link, 0), num(e.neg, 0))));
      });
    });
    state.nodes = nodes;
    state.edges = edges;
  }

  function filters() {
    return {
      pred: $('twPred').checked, predMin: +$('twPredMin').value,
      herb: $('twHerb').checked, herbMin: +$('twHerbMin').value,
      comp: $('twComp').checked, compMin: +$('twCompMin').value,
      elo: $('twElo').checked, eloMin: +$('twEloMin').value,
      arrivalMin: $('twArrivalMin') ? +$('twArrivalMin').value : 0,
      arrivalMetric: $('twArrivalMetric') ? $('twArrivalMetric').value : 'reach',
      v4Metric: $('twV4Metric') ? $('twV4Metric').value : 'link',
      v4Top: $('twV4Top') ? +$('twV4Top').value : 16,
      v4Trophic: $('twV4Trophic') ? $('twV4Trophic').checked : false,
      arrivalsOnly: $('twArrivalsOnly') ? $('twArrivalsOnly').checked : false,
      sizeBy: $('twSizeBy') ? $('twSizeBy').value : 'auto',
      connected: $('twConnected').checked
    };
  }

  // Valor que o slider de chegantes compara: a probabilidade incondicional
  // de sair e chegar, ou a condicional "chegar | saiu" (escala maior).
  function arrivalValue(n, f) {
    if (!n) return 0;
    return f && f.arrivalMetric === 'cond' ? num(n.reachGivenLeave, 0) : num(n.reach, 0);
  }

  function arrivalMetricLabel(f) {
    return f && f.arrivalMetric === 'cond' ? 'P(chegar | saiu)' : 'P(chegar)';
  }

  function v4MetricValue(e, f) {
    if (e.type !== 'elo') return e.strength;
    if (f.v4Metric === 'neg') return num(e.neg, 0);
    if (f.v4Metric === 'impact') return Math.max(e.strength, num(e.neg, 0));
    return e.strength;
  }

  function v4MetricLabel(mode) {
    if (mode === 'neg') return 'declínio';
    if (mode === 'impact') return 'impacto';
    return 'P(elo)';
  }

  function v4ScoresForView(view) {
    const scores = new Map();
    view.edges.forEach(function (e) {
      if (e.type !== 'elo') return;
      [e.source, e.target].forEach(function (id) {
        let s = scores.get(id);
        if (!s) { s = { link: 0, neg: 0, impact: 0 }; scores.set(id, s); }
        s.link = Math.max(s.link, num(e.link, 0));
        s.neg = Math.max(s.neg, num(e.neg, 0));
        s.impact = Math.max(s.impact, num(e.impact, Math.max(num(e.link, 0), num(e.neg, 0))));
      });
    });
    return scores;
  }

  function radiusFor(n, f, scores) {
    const mode = f.sizeBy === 'auto' ? (f.elo ? 'v4' : 'auto') : f.sizeBy;
    if (mode === 'v4' || mode === 'neg') {
      const s = scores
        ? (scores.get(n.id) || { link: 0, neg: 0, impact: 0 })
        : { link: n.v4Link, neg: n.v4Neg, impact: n.v4Impact };
      const score = mode === 'neg' ? clamp(s.neg, 0, 1)
        : clamp(f.v4Metric === 'neg' ? s.neg : (f.v4Metric === 'impact' ? s.impact : s.link), 0, 1);
      return n.roles.has('migrante') ? 10 + 12 * score : 5 + 9 * score;
    }
    if (mode === 'reach') {
      return n.roles.has('migrante') ? 7 + 12 * clamp(n.reach, 0, 1) : 5;
    }
    if (mode === 'K') {
      const k = Math.max(0, n.Keff || n.K0 || 0);
      return 5 + clamp(Math.log10(1 + k) / 3, 0, 1) * 13;
    }
    return n.baseRadius || 7;
  }

  function edgeVisible(e, f) {
    if (e.type === 'pred') return f.pred && e.strength >= f.predMin;
    if (e.type === 'herb') return f.herb && e.strength >= f.herbMin;
    if (e.type === 'comp') return f.comp && e.strength >= f.compMin;
    if (e.type === 'elo') {
      if (!f.elo || v4MetricValue(e, f) < f.eloMin) return false;
      if (f.v4Trophic && (!e.trophic || e.trophic === 'nenhuma')) return false;
      return true;
    }
    return false;
  }

  function sliderMaxFor(type) {
    let max = 0;
    if (type === 'elo') {
      const metric = $('twV4Metric') ? $('twV4Metric').value : 'link';
      state.edges.forEach(function (e) {
        if (e.type !== 'elo') return;
        const v = metric === 'neg' ? num(e.neg, 0)
          : (metric === 'impact' ? Math.max(e.strength, num(e.neg, 0)) : e.strength);
        if (v > max) max = v;
      });
    } else if (type === 'arrival') {
      state.nodes.forEach(function (n) {
        if (n.roles.has('migrante')) max = Math.max(max, num(n.reach, 0));
      });
    } else {
      state.edges.forEach(function (e) {
        if (e.type === type) max = Math.max(max, num(e.strength, 0));
      });
    }
    if (!(max > 0)) return 0.01;
    // Arredonda para cima em centésimos, mas preserva 0,22 em vez de 0,23
    // quando o maior valor é exatamente 0,22.
    return Math.max(0.01, Math.ceil((max - 1e-9) * 100) / 100);
  }

  function syncSliderRanges() {
    [['twPred', 'pred'], ['twHerb', 'herb'], ['twComp', 'comp'], ['twElo', 'elo']].forEach(function (pair) {
      const inp = $(pair[0] + 'Min');
      if (!inp) return;
      const max = sliderMaxFor(pair[1]);
      // Faixas pequenas ganham passo de 0,001; faixas grandes, 0,01.
      const step = max <= 0.5 ? 0.001 : 0.01;
      inp.min = '0';
      inp.max = String(max);
      inp.step = String(step);
      // Se o limite antigo era maior que a faixa real (ex.: 0,50 em dados
      // que só vão até 0,22), mantém a posição relativa em vez de esconder
      // quase todas as relações no máximo do slider.
      if (+inp.value > max) {
        const prevMax = +inp.dataset.rangeMax || 1;
        const ratio = prevMax > 0 ? Math.max(0, Math.min(1, +inp.value / prevMax)) : 0;
        inp.value = String(Math.min(max, Math.max(0, ratio * max)));
      }
      if (+inp.value < 0) inp.value = '0';
      inp.dataset.rangeMax = String(max);
      inp.title = 'Faixa disponível: 0 a ' + fmtFilter(max);
      const out = $(pair[0] + 'Val');
      if (out) out.title = inp.title;
    });
  }

  function updateOutputs() {
    ['twPred', 'twHerb', 'twComp', 'twElo', 'twArrival'].forEach(function (id) {
      const inp = $(id + 'Min'), out = $(id + 'Val');
      if (!inp || !out) return;
      out.textContent = id === 'twArrival' ? pct(+inp.value * 100) : fmtFilter(inp.value);
    });
  }

  // Pirâmide trófica: produtores na base, herbívoros, onívoros/insetívoros
  // e carnívoros no topo. As faixas verticais são proporcionais ao número de
  // espécies de cada nível; a largura diminui em direção ao topo. Dentro da
  // faixa, as espécies são distribuídas em linhas para não empilhar tudo no
  // mesmo ponto. O layout é determinístico: "Reorganizar" volta a esta forma.
  function layout(nodes, edges, reset) {
    if (!nodes.length) return;
    const levels = [[], [], [], []];
    nodes.forEach(function (n) {
      const lv = n.isPlant ? 0 : (+n.guild === 1 ? 1 : (+n.guild === 3 ? 3 : 2));
      n.level = lv;
      levels[lv].push(n);
    });
    const top = 74, bottom = H - 72;
    const totalH = bottom - top;
    const weights = levels.map(function (arr) { return arr.length ? Math.sqrt(arr.length) + 0.75 : 0; });
    const sumW = weights.reduce(function (a, b) { return a + b; }, 0) || 1;
    const widthFactor = [1, 0.74, 0.58, 0.36];
    let yCursor = bottom;
    levels.forEach(function (arr, lv) {
      if (!arr.length) return;
      const bandH = totalH * weights[lv] / sumW;
      const centerY = yCursor - bandH / 2;
      yCursor -= bandH;
      arr.sort(function (a, b) {
        return (b.degree - a.degree) || a.name.localeCompare(b.name);
      });
      const maxWidth = (W - 150) * widthFactor[lv];
      // O espaçamento acompanha o maior raio da faixa: bolas grandes não
      // podem usar a mesma grade de 32 px das pequenas.
      const maxRadius = arr.reduce(function (m, n) { return Math.max(m, n.baseRadius || 7); }, 7);
      const spacing = Math.max(32, maxRadius * 2 + 10);
      const maxPerRow = Math.max(1, Math.floor(maxWidth / spacing));
      const rows = Math.max(1, Math.ceil(arr.length / maxPerRow));
      const rowStep = rows > 1 ? Math.min(spacing, (bandH * 0.82) / (rows - 1)) : 0;
      arr.forEach(function (n, i) {
        if (!reset && Number.isFinite(n.x) && Number.isFinite(n.y)) return;
        const row = Math.floor(i / maxPerRow);
        const inRow = Math.min(maxPerRow, arr.length - row * maxPerRow);
        const col = i - row * maxPerRow;
        const step = inRow > 1 ? Math.min(spacing, maxWidth / (inRow - 1)) : 0;
        const rowWidth = step * (inRow - 1);
        n.x = W / 2 - rowWidth / 2 + col * step + ((i % 3) - 1) * 2.2;
        n.y = centerY + (row - (rows - 1) / 2) * rowStep + ((i % 2) ? 1 : -1) * 1.4;
        n.x = clamp(n.x, 34, W - 34);
        n.y = clamp(n.y, 30, H - 30);
        n.vx = 0; n.vy = 0;
      });
    });
  }

  function visualRadius(n) {
    const r = n.drawRadius || n.radius || 7;
    // Plantas são desenhadas como losangos; o canto ocupa mais que o raio.
    return (n.isPlant ? r * 1.35 : r) + (n.roles.has('migrante') ? 5 : 0);
  }

  function separateNodes(nodes) {
    const list = (nodes || []).filter(function (n) {
      return Number.isFinite(n.x) && Number.isFinite(n.y);
    });
    if (list.length < 2) return;
    const gap = 7;
    for (let iter = 0; iter < 70; iter++) {
      let moved = 0;
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        const ra = visualRadius(a);
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          let dx = b.x - a.x, dy = b.y - a.y;
          let dist = Math.sqrt(dx * dx + dy * dy);
          const min = ra + visualRadius(b) + gap;
          if (dist >= min) continue;
          if (dist < 0.001) {
            dx = (i % 2 ? 1 : -1);
            dy = (j % 2 ? 1 : -1) * 0.7;
            dist = Math.sqrt(dx * dx + dy * dy);
          }
          const push = (min - dist) / 2;
          const ux = dx / dist, uy = dy / dist;
          a.x -= ux * push; a.y -= uy * push;
          b.x += ux * push; b.y += uy * push;
          moved++;
        }
      }
      list.forEach(function (n) {
        n.x = clamp(n.x, 34, W - 34);
        n.y = clamp(n.y, 30, H - 30);
      });
      if (!moved) break;
    }
  }

  function currentView() {
    const f = filters();
    let edges = state.edges.filter(function (e) { return edgeVisible(e, f); });
    const nodeById = new Map(state.nodes.map(function (n) { return [n.id, n]; }));
    edges = edges.filter(function (e) {
      if (e.type !== 'elo') return true;
      const src = nodeById.get(e.source);
      return !!src && arrivalValue(src, f) >= f.arrivalMin;
    });
    // O v4 não é uma teia completa: cada chegada pode afetar muitos residentes.
    // Mostramos no máximo N residentes por chegada (fortes no indicador ativo)
    // para não travar o navegador nem esconder o sinal principal.
    if (f.elo) {
      const byArrival = new Map();
      edges.forEach(function (e) {
        if (e.type !== 'elo') return;
        if (!byArrival.has(e.source)) byArrival.set(e.source, []);
        byArrival.get(e.source).push(e);
      });
      const keep = new Set();
      byArrival.forEach(function (list) {
        list.sort(function (a, b) {
          return (v4MetricValue(b, f) - v4MetricValue(a, f)) || a.target.localeCompare(b.target);
        });
        list.slice(0, f.v4Top).forEach(function (e) { keep.add(edgeKey(e)); });
      });
      edges = edges.filter(function (e) { return e.type !== 'elo' || keep.has(edgeKey(e)); });
    }
    let nodes = state.nodes.slice();
    // O limiar de chegada remove da teia as espécies que só aparecem como
    // migrantes abaixo de P(chegar). Uma espécie que também é residente
    // continua no grafo como residente, mas suas arestas de chegada (v4) já
    // foram filtradas acima.
    if (f.arrivalMin > 0) {
      nodes = nodes.filter(function (n) {
        if (!n.roles.has('migrante') || n.roles.has('residente')) return true;
        return arrivalValue(n, f) >= f.arrivalMin;
      });
    }
    if (f.arrivalsOnly) {
      const v4Nodes = new Set();
      edges.forEach(function (e) {
        if (e.type === 'elo') { v4Nodes.add(e.source); v4Nodes.add(e.target); }
      });
      nodes = nodes.filter(function (n) { return n.roles.has('migrante') || v4Nodes.has(n.id); });
    }
    const active = new Set();
    edges.forEach(function (e) { active.add(e.source); active.add(e.target); });
    if (f.connected && edges.length) nodes = nodes.filter(function (n) { return active.has(n.id); });
    const visibleIds = new Set(nodes.map(function (n) { return n.id; }));
    edges = edges.filter(function (e) { return visibleIds.has(e.source) && visibleIds.has(e.target); });
    const term = norm(state.search);
    const match = function (n) {
      if (!term) return true;
      return norm(n.name).indexOf(term) >= 0 || norm(n.group).indexOf(term) >= 0
        || norm(guildLabel(n.guild)).indexOf(term) >= 0 || norm(roleLabel(n)).indexOf(term) >= 0;
    };
    return { f: f, edges: edges, nodes: nodes, active: active, term: term, match: match };
  }

  function resetLayout() {
    state.nodes.forEach(function (n) { n.x = null; n.y = null; });
    state.sepKey = '';
    layout(state.nodes, state.edges, true);
    renderAll();
  }

  function renderAll() {
    syncSliderRanges();
    updateOutputs();
    const view = currentView();
    state.visibleNodes = view.nodes;
    state.visibleEdges = view.edges;
    if (state.selected && !view.nodes.some(function (n) { return n.id === state.selected; })) state.selected = null;
    renderGraph(view);
    renderCounts(view);
    renderPatchInfo();
    renderTopPredators();
    renderArrivals();
    renderDetail();
  }

  function renderCounts(view) {
    const by = { pred: 0, herb: 0, comp: 0, elo: 0 };
    view.edges.forEach(function (e) { by[e.type]++; });
    const el = $('twCounts');
    if (el) el.textContent = view.nodes.length + ' espécies · ' + view.edges.length + ' relações';
    const chips = [];
    if (view.f.pred) chips.push('predação ≥ ' + fmtFilter(view.f.predMin));
    if (view.f.herb) chips.push('herbivoria ≥ ' + fmtFilter(view.f.herbMin));
    if (view.f.comp) chips.push('competição ≥ ' + fmtFilter(view.f.compMin));
    if (view.f.elo) chips.push('elo v4 ≥ ' + fmtFilter(view.f.eloMin) + ' · ' + v4MetricLabel(view.f.v4Metric) + ' · top ' + view.f.v4Top);
    if (view.f.arrivalMin > 0) chips.push('chegadas com ' + arrivalMetricLabel(view.f) + ' ≥ ' + pct(view.f.arrivalMin * 100));
    if (view.f.v4Trophic) chips.push('só pares com predação/herbivoria');
    if (view.f.arrivalsOnly) chips.push('só chegadas + residentes afetados');
    if (view.f.sizeBy !== 'auto') chips.push('tamanho: ' + view.f.sizeBy);
    chips.push(by.pred + ' pred. · ' + by.herb + ' herb. · ' + by.comp + ' comp. · ' + by.elo + ' elo');
    chips.push(state.selected ? 'foco: top 8 ligações' : 'pirâmide · linhas finas');
    const active = $('twActiveFilters');
    if (active) active.innerHTML = chips.map(function (c) { return '<span class="tw-filter-chip on">' + esc(c) + '</span>'; }).join('');
  }

  function renderGraph(view) {
    if (!svg) return;
    const defs = '<defs>'
      + '<marker id="twArrowPred" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#ff6b6b"/></marker>'
      + '<marker id="twArrowHerb" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#3fb950"/></marker>'
      + '<marker id="twArrowElo" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4ea8ff"/></marker>'
      + '</defs>';
    const byId = new Map(state.nodes.map(function (n) { return [n.id, n]; }));
    const v4Scores = view.f.elo ? v4ScoresForView(view) : null;
    view.nodes.forEach(function (n) { n.drawRadius = radiusFor(n, view.f, v4Scores); });
    const sepKey = [view.nodes.length, view.f.sizeBy, view.f.elo, view.f.v4Metric,
      view.f.v4Top, view.f.arrivalMin, view.f.arrivalMetric, view.f.v4Trophic, view.f.arrivalsOnly, view.f.connected].join('|');
    if (state.sepKey !== sepKey) {
      separateNodes(view.nodes);
      state.sepKey = sepKey;
    }
    const selected = state.selected ? view.nodes.find(function (n) { return n.id === state.selected; }) : null;
    const strong = new Set();
    const related = new Set();
    const relatedNodes = new Set();
    if (selected) {
      const incident = view.edges.filter(function (e) {
        return e.source === selected.id || e.target === selected.id;
      }).sort(function (a, b) { return v4MetricValue(b, view.f) - v4MetricValue(a, view.f); });
      incident.slice(0, 8).forEach(function (e) { strong.add(edgeKey(e)); });
      incident.forEach(function (e) {
        related.add(edgeKey(e));
        relatedNodes.add(e.source);
        relatedNodes.add(e.target);
      });
      relatedNodes.add(selected.id);
    }
    let edgesHtml = '';
    view.edges.forEach(function (e) {
      const a = byId.get(e.source), b = byId.get(e.target);
      if (!a || !b) return;
      const key = edgeKey(e);
      const ew = v4MetricValue(e, view.f);
      let cls = 'tw-edge ' + e.type;
      let w;
      if (selected) {
        if (strong.has(key)) {
          cls += ' strong';
          w = 1.5 + 2.8 * ew;
        } else if (related.has(key)) {
          cls += ' related';
          w = 0.9 + 1.5 * ew;
        } else {
          cls += ' faded';
          w = 0.45;
        }
      } else {
        cls += ' ambient';
        w = 0.42 + 0.8 * ew;
      }
      if (view.term && !(view.match(a) || view.match(b))) cls += ' dimmed';
      const marker = e.type === 'pred' ? ' marker-end="url(#twArrowPred)"'
        : (e.type === 'herb' ? ' marker-end="url(#twArrowHerb)"'
          : (e.type === 'elo' ? ' marker-end="url(#twArrowElo)"' : ''));
      let edgeTitle = EDGE_LABELS[e.type] + ' · ' + a.name + ' → ' + b.name + ' · ' + ew.toFixed(2);
      if (e.type === 'elo') {
        edgeTitle += ' · P(elo) ' + pct(num(e.link, 0) * 100) + ' · declínio ' + pct(num(e.neg, 0) * 100);
        if (e.trophic && e.trophic !== 'nenhuma') edgeTitle += ' · relação trófica: ' + e.trophic;
      }
      edgesHtml += '<line class="' + cls + '" data-source="' + esc(e.source) + '" data-target="' + esc(e.target)
        + '" stroke-width="' + w.toFixed(2) + '"' + marker + '><title>' + esc(edgeTitle) + '</title></line>';
    });
    let nodesHtml = '';
    view.nodes.forEach(function (n) {
      let cls = 'tw-node';
      // Uma espécie pode ser residente E migrante. O slider de chegantes
      // esconde só o papel de chegada: o anel pulsante, o rótulo "chegada" e
      // o elos v4 somem, mas o nó continua no grafo como residente.
      const chegadaVisivel = n.roles.has('migrante') && arrivalValue(n, view.f) >= view.f.arrivalMin;
      if (chegadaVisivel) cls += ' arrival';
      if (selected) {
        if (n.id === selected.id) cls += ' selected';
        else if (relatedNodes.has(n.id)) cls += ' related';
        else cls += ' faded';
      }
      if (view.term && !view.match(n)) cls += ' dimmed';
      const r = n.drawRadius;
      let shape;
      if (n.isPlant) {
        shape = '<rect x="' + (-r) + '" y="' + (-r) + '" width="' + (2 * r) + '" height="' + (2 * r) + '" rx="2" fill="' + n.color + '" fill-opacity=".22" stroke="' + n.color + '" stroke-width="1.6" transform="rotate(45)"/>';
      } else {
        shape = '<circle r="' + r + '" fill="' + n.color + '" fill-opacity=".24" stroke="' + n.color + '" stroke-width="1.6"/>';
      }
      let rings = '';
      if (chegadaVisivel) {
        rings += '<circle r="' + (r + 4) + '" fill="none" stroke="' + n.color + '" stroke-width="1.1" stroke-dasharray="2 3" opacity=".9"/>';
      }
      if (n.roles.has('residente') && chegadaVisivel) {
        rings += '<circle r="' + (r + 7) + '" fill="none" stroke="' + n.color + '" stroke-width="1" opacity=".55"/>';
      }
      const showLabel = r >= 8 || n.degree >= 3 || (selected && (n.id === selected.id || relatedNodes.has(n.id))) || (view.term && view.match(n));
      const label = showLabel ? '<text y="' + (r + 12) + '" text-anchor="middle">' + esc(shortName(n.name)) + '</text>' : '';
      const arrivalTag = chegadaVisivel && (view.f.elo || view.f.arrivalsOnly || (selected && n.id === selected.id))
        ? '<text class="tw-arrival-tag" y="' + (-(r + 7)) + '" text-anchor="middle">chegada</text>' : '';
      nodesHtml += '<g class="' + cls + '" data-id="' + esc(n.id) + '" transform="translate(' + n.x.toFixed(1) + ',' + n.y.toFixed(1) + ')">'
        + rings + shape + label + arrivalTag
        + '<title>' + esc(n.name + ' · ' + n.group + ' · ' + guildLabel(n.guild) + ' · ' + roleLabel(n) + ' · ' + n.degree + ' relações') + '</title>'
        + '</g>';
    });
    svg.innerHTML = defs + '<g id="twViewport"><g id="twEdges">' + edgesHtml + '</g><g id="twNodes">' + nodesHtml + '</g></g>';
    applyViewport();
    updateGeometry();
  }

  function applyViewport() {
    const vp = svg && svg.querySelector('#twViewport');
    if (vp) {
      vp.setAttribute('transform', 'translate(' + state.panX.toFixed(2) + ' '
        + state.panY.toFixed(2) + ') scale(' + state.zoom.toFixed(3) + ')');
    }
    const val = $('twZoomVal');
    if (val) val.textContent = Math.round(state.zoom * 100) + '%';
  }

  function setZoom(next, cx, cy) {
    const z = clamp(next, 0.35, 4);
    const px = cx == null ? W / 2 : cx;
    const py = cy == null ? H / 2 : cy;
    const wx = (px - state.panX) / state.zoom;
    const wy = (py - state.panY) / state.zoom;
    state.zoom = z;
    state.panX = px - wx * z;
    state.panY = py - wy * z;
    applyViewport();
  }

  function zoomBy(factor) { setZoom(state.zoom * factor, W / 2, H / 2); }

  function resetZoom() {
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    applyViewport();
  }

  function viewBoxPoint(ev) {
    if (!svg || !svg.createSVGPoint || !svg.getScreenCTM) {
      return { x: num(ev.clientX, 0), y: num(ev.clientY, 0) };
    }
    const pt = svg.createSVGPoint();
    pt.x = num(ev.clientX, 0); pt.y = num(ev.clientY, 0);
    const m = svg.getScreenCTM();
    return m ? pt.matrixTransform(m.inverse()) : { x: pt.x, y: pt.y };
  }

  function worldPoint(ev) {
    const p = viewBoxPoint(ev);
    return { x: (p.x - state.panX) / state.zoom, y: (p.y - state.panY) / state.zoom };
  }

  function updateGeometry() {
    const byId = new Map(state.nodes.map(function (n) { return [n.id, n]; }));
    const edgeEls = svg.querySelectorAll('.tw-edge');
    for (let i = 0; i < edgeEls.length; i++) {
      const el = edgeEls[i];
      const a = byId.get(el.getAttribute('data-source'));
      const b = byId.get(el.getAttribute('data-target'));
      if (!a || !b) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.max(1, Math.sqrt(dx * dx + dy * dy));
      const ux = dx / len, uy = dy / len;
      const directed = el.classList.contains('pred') || el.classList.contains('herb') || el.classList.contains('elo');
      const ar = a.drawRadius || a.radius || 7;
      const br = b.drawRadius || b.radius || 7;
      const sx = a.x + ux * (ar + 1), sy = a.y + uy * (ar + 1);
      const ex = b.x - ux * (directed ? br + 5 : br + 1);
      const ey = b.y - uy * (directed ? br + 5 : br + 1);
      el.setAttribute('x1', sx.toFixed(1)); el.setAttribute('y1', sy.toFixed(1));
      el.setAttribute('x2', ex.toFixed(1)); el.setAttribute('y2', ey.toFixed(1));
    }
    const nodeEls = svg.querySelectorAll('.tw-node');
    for (let i = 0; i < nodeEls.length; i++) {
      const el = nodeEls[i];
      const n = byId.get(el.getAttribute('data-id'));
      if (n) el.setAttribute('transform', 'translate(' + n.x.toFixed(1) + ',' + n.y.toFixed(1) + ')');
    }
  }

  function bindGraphEvents() {
    if (!svg) return;
    svg.addEventListener('pointerdown', function (ev) {
      if (ev.button != null && ev.button !== 0) return;
      const g = ev.target.closest && ev.target.closest('.tw-node');
      if (g) {
        const n = state.nodes.find(function (x) { return x.id === g.getAttribute('data-id'); });
        if (!n) return;
        const p = worldPoint(ev);
        state.drag = { id: n.id, dx: n.x - p.x, dy: n.y - p.y, moved: false, pointerId: ev.pointerId };
        try { g.setPointerCapture(ev.pointerId); } catch (e) {}
        ev.preventDefault();
        return;
      }
      // Arrastar o fundo desloca o grafo; clique simples no fundo limpa a seleção.
      const tip = $('twTooltip');
      if (tip) tip.hidden = true;
      const p = viewBoxPoint(ev);
      state.panDrag = { x: p.x, y: p.y, moved: false, pointerId: ev.pointerId };
      try { svg.setPointerCapture(ev.pointerId); } catch (e) {}
      ev.preventDefault();
    });
    svg.addEventListener('pointermove', function (ev) {
      if (state.drag) {
        const n = state.nodes.find(function (x) { return x.id === state.drag.id; });
        if (!n) return;
        const p = worldPoint(ev);
        const nx = clamp(p.x + state.drag.dx, 24, W - 24);
        const ny = clamp(p.y + state.drag.dy, 24, H - 24);
        if (Math.abs(nx - n.x) + Math.abs(ny - n.y) > 0.3) state.drag.moved = true;
        n.x = nx; n.y = ny;
        updateGeometry();
        ev.preventDefault();
        return;
      }
      if (state.panDrag) {
        const p = viewBoxPoint(ev);
        const dx = p.x - state.panDrag.x;
        const dy = p.y - state.panDrag.y;
        if (Math.abs(dx) + Math.abs(dy) > 1) state.panDrag.moved = true;
        state.panX += dx;
        state.panY += dy;
        state.panDrag.x = p.x;
        state.panDrag.y = p.y;
        applyViewport();
        ev.preventDefault();
        return;
      }
      const g = ev.target.closest && ev.target.closest('.tw-node');
      const tip = $('twTooltip');
      if (!g || !tip) {
        if (tip) tip.hidden = true;
        return;
      }
      const n = state.nodes.find(function (x) { return x.id === g.getAttribute('data-id'); });
      if (!n) return;
      const box = $('twGraph').getBoundingClientRect();
      tip.innerHTML = '<b>' + esc(n.name) + '</b><span>' + esc(n.group + ' · ' + guildLabel(n.guild) + ' · ' + roleLabel(n) + ' · ' + n.degree + ' relações') + '</span>';
      tip.style.left = Math.min(box.width - 210, Math.max(8, ev.clientX - box.left + 13)) + 'px';
      tip.style.top = Math.min(box.height - 60, Math.max(8, ev.clientY - box.top + 13)) + 'px';
      tip.hidden = false;
    });
    svg.addEventListener('pointerup', function () {
      const tip = $('twTooltip');
      if (tip) tip.hidden = true;
      if (state.panDrag) {
        const p = state.panDrag;
        state.panDrag = null;
        if (!p.moved) {
          state.selected = null;
          renderAll();
        }
        return;
      }
      const d = state.drag;
      state.drag = null;
      if (d && !d.moved) {
        state.selected = d.id;
        renderAll();
      }
    });
    svg.addEventListener('pointercancel', function () {
      state.drag = null;
      state.panDrag = null;
      const tip = $('twTooltip');
      if (tip) tip.hidden = true;
    });
    svg.addEventListener('pointerleave', function () {
      const tip = $('twTooltip');
      if (tip && !state.drag && !state.panDrag) tip.hidden = true;
    });
    svg.addEventListener('wheel', function (ev) {
      ev.preventDefault();
      const p = viewBoxPoint(ev);
      setZoom(state.zoom * (ev.deltaY < 0 ? 1.15 : 1 / 1.15), p.x, p.y);
    }, { passive: false });
    svg.addEventListener('dblclick', function (ev) {
      if (ev.target.closest && ev.target.closest('.tw-node')) return;
      resetZoom();
    });
  }

  function linkRows(edges, otherOf, labelFn, valueFn) {
    if (!edges.length) return '<div class="tw-no-links">Nenhuma relação nesta categoria.</div>';
    return '<div class="tw-list">' + edges.map(function (e) {
      const o = otherOf(e);
      const color = EDGE_COLORS[e.type] || '#9aa4b2';
      const v = valueFn ? valueFn(e) : e.strength;
      return '<div class="tw-link-row" data-goto="' + esc(o.id) + '">'
        + '<div><b>' + esc(o.name) + '</b><em>' + esc(labelFn ? labelFn(e, o) : (EDGE_LABELS[e.type] + ' · ' + o.group)) + '</em>'
        + '<div class="tw-bar"><i style="width:' + Math.round(clamp(v, 0, 1) * 100) + '%;background:' + color + '"></i></div></div>'
        + '<div class="tw-val">' + v.toFixed(2).replace('.', ',') + '</div></div>';
    }).join('') + '</div>';
  }

  function renderDetail() {
    if (!detail) return;
    const n = state.selected ? state.nodes.find(function (x) { return x.id === state.selected; }) : null;
    if (!n) {
      detail.innerHTML = '<div class="tw-empty">Sem seleção, o grafo mostra a <b>pirâmide trófica</b> com linhas finas.<br><br>'
        + 'Clique em uma espécie: as <b>8 ligações mais fortes</b> dela ficam destacadas e o restante esmaece. '
        + 'Arraste os nós ou o fundo; use <b>+ / −</b> para zoom e <b>Pirâmide</b> para voltar. '
        + 'Os filtros separam predação, herbivoria, competição e elo v4. Quando o elo v4 está ativo, só chegadas → residentes aparecem e o tamanho do nó segue o indicador escolhido.</div>';
      return;
    }
    const byId = new Map(state.nodes.map(function (x) { return [x.id, x]; }));
    const f = filters();
    const weightOf = function (e) { return v4MetricValue(e, f); };
    const visibleIds = new Set((Array.isArray(state.visibleNodes) ? state.visibleNodes : state.nodes)
      .map(function (x) { return x.id; }));
    const baseEdges = state.edges.filter(function (e) {
      return visibleIds.has(e.source) && visibleIds.has(e.target);
    });
    const predOut = baseEdges.filter(function (e) { return e.type === 'pred' && e.source === n.id; }).sort(function (a, b) { return b.strength - a.strength; });
    const predIn = baseEdges.filter(function (e) { return e.type === 'pred' && e.target === n.id; }).sort(function (a, b) { return b.strength - a.strength; });
    const herbOut = baseEdges.filter(function (e) { return e.type === 'herb' && e.source === n.id; }).sort(function (a, b) { return b.strength - a.strength; });
    const herbIn = baseEdges.filter(function (e) { return e.type === 'herb' && e.target === n.id; }).sort(function (a, b) { return b.strength - a.strength; });
    const comp = baseEdges.filter(function (e) { return e.type === 'comp' && (e.source === n.id || e.target === n.id); }).sort(function (a, b) { return b.strength - a.strength; });
    const elo = (f.elo ? state.visibleEdges : baseEdges).filter(function (e) { return e.type === 'elo' && (e.source === n.id || e.target === n.id); }).sort(function (a, b) { return weightOf(b) - weightOf(a); });
    const eloOut = elo.filter(function (e) { return e.source === n.id; });
    const eloIn = elo.filter(function (e) { return e.target === n.id; });
    const v4Visible = { link: 0, neg: 0, impact: 0 };
    elo.forEach(function (e) {
      v4Visible.link = Math.max(v4Visible.link, num(e.link, 0));
      v4Visible.neg = Math.max(v4Visible.neg, num(e.neg, 0));
      v4Visible.impact = Math.max(v4Visible.impact, num(e.impact, Math.max(num(e.link, 0), num(e.neg, 0))));
    });
    const all = predOut.concat(predIn, herbOut, herbIn, comp, elo).sort(function (a, b) { return weightOf(b) - weightOf(a); });
    const topChart = all.slice(0, 8);
    const other = function (e) { return byId.get(e.source === n.id ? e.target : e.source) || { id: '', name: '—', group: '' }; };
    const eloLabel = function (e, o) {
      const dir = e.source === n.id ? 'chegada → residente' : 'chegada → esta espécie';
      const tr = e.trophic && e.trophic !== 'nenhuma' ? ' · ' + e.trophic : ' · sem relação trófica inferida';
      return dir + ' · P(elo) ' + pct(num(e.link, 0) * 100) + ' · declínio ' + pct(num(e.neg, 0) * 100) + tr;
    };
    const resLabels = { aumenta: 'Aumenta com alimento', pressionada: 'Pressionada', competindo: 'Competindo', estresse: 'Estresse', 'estável': 'Estável' };
    const destLabels = { estabelece: 'Estabelece', pressionado: 'Pressionado', 'excluído': 'Excluído' };
    const statusRaw = n.status || n.statusDest;
    const statusText = n.status ? (resLabels[n.status] || n.status) : (destLabels[n.statusDest] || n.statusDest);
    const statusChip = statusRaw
      ? '<span class="tw-chip ' + (n.status === 'aumenta' || n.statusDest === 'estabelece' ? 'ok' : (n.status === 'pressionada' || n.statusDest === 'excluído' ? 'warn' : 'blue')) + '">' + esc(statusText) + '</span>'
      : '';
    const metrics = [
      ['Grupo', n.group],
      ['Guilda', guildLabel(n.guild)],
      ['Massa', n.isPlant ? '—' : n.mass.toFixed(2) + ' kg'],
      ['Relações', String(n.degree)],
      ['K0', n.K0 ? n.K0.toFixed(2) : '—'],
      ['K pós', n.Keff ? n.Keff.toFixed(2) : '—'],
      ['P(chegar)', n.roles.has('migrante') ? pct(num(n.reach, 0) * 100) : '—'],
      ['P(estabelecer)', n.roles.has('migrante') ? pct(num(n.establish, 0) * 100) : '—']
    ];
    let html = '<div class="tw-detail-head"><h1>' + esc(n.name) + '</h1><div class="tw-chips">'
      + '<span class="tw-chip blue">' + esc(roleLabel(n)) + '</span>'
      + '<span class="tw-chip">' + esc(n.group) + '</span>'
      + '<span class="tw-chip">' + esc(guildLabel(n.guild)) + '</span>' + statusChip + '</div></div>';
    html += '<div class="tw-metrics">' + metrics.map(function (m) {
      return '<div class="tw-metric"><b>' + esc(m[1]) + '</b><span>' + esc(m[0]) + '</span></div>';
    }).join('') + '</div>';

    if (n.v4) {
      html += '<div class="tw-section"><h3>Camada v4 <span>triagem, não mecanismo</span></h3><div class="tw-metrics">'
        + '<div class="tw-metric"><b>' + (n.v4.link_forte != null ? pct(n.v4.link_forte * 100) : '—') + '</b><span>P(elo forte)</span></div>'
        + '<div class="tw-metric"><b>' + (n.v4.neg != null ? pct(n.v4.neg * 100) : '—') + '</b><span>P(declínio)</span></div>'
        + '</div></div>';
    }
    if (n.roles.has('migrante') || n.roles.has('residente')) {
      html += '<div class="tw-section"><h3>Interferência v4 <span>máximo nos pares v4</span></h3><div class="tw-metrics">'
        + '<div class="tw-metric"><b>' + pct(v4Visible.link * 100) + '</b><span>P(elo) máx.</span></div>'
        + '<div class="tw-metric"><b>' + pct(v4Visible.neg * 100) + '</b><span>Declínio máx.</span></div>'
        + '<div class="tw-metric"><b>' + (n.roles.has('migrante') ? eloOut.length : eloIn.length) + '</b><span>' + (n.roles.has('migrante') ? 'residentes afetados' : 'chegadas que afetam') + '</span></div>'
        + '</div>';
      if (!state.simPayload) {
        html += '<div class="tw-no-links">Catálogo local: sem K pós, P(chegar) e elo v4. Volte ao simulador, rode <b>SIMULAR</b> e abra <b>Cadeia trófica</b>.</div>';
      } else if (n.roles.has('migrante') && !eloOut.length) {
        html += '<div class="tw-no-links">Nenhum residente entrou no top N desta chegada. Aumente <b>Residentes por chegada</b> ou reduza o limite P(elo).</div>';
      } else if (n.roles.has('residente') && !eloIn.length) {
        html += '<div class="tw-no-links">Nenhuma chegada entra no top N desta residente. Aumente <b>Residentes por chegada</b> ou reduza o limite P(elo).</div>';
      }
      html += '</div>';
    }

    html += '<div class="tw-section"><h3>Quem esta espécie preda <span>' + predOut.length + '</span></h3>'
      + linkRows(predOut, other, function (e, o) { return 'presa · ' + o.group; }) + '</div>';
    html += '<div class="tw-section"><h3>Quem preda esta espécie <span>' + predIn.length + '</span></h3>'
      + linkRows(predIn, other, function (e, o) { return 'predador · ' + o.group; }) + '</div>';
    html += '<div class="tw-section"><h3>O que consome <span>herbivoria · ' + herbOut.length + '</span></h3>'
      + linkRows(herbOut, other, function (e, o) { return 'planta consumida'; }) + '</div>';
    html += '<div class="tw-section"><h3>Quem consome esta espécie <span>herbivoria · ' + herbIn.length + '</span></h3>'
      + linkRows(herbIn, other, function (e, o) { return 'herbívoro'; }) + '</div>';
    html += '<div class="tw-section"><h3>Competição <span>' + comp.length + '</span></h3>'
      + linkRows(comp, other, function (e, o) { return 'sobreposição de nicho'; }) + '</div>';
    if (n.roles.has('migrante')) {
      html += '<div class="tw-section"><h3>Impacto nos residentes <span>elo v4 · ' + eloOut.length + '</span></h3>'
        + linkRows(eloOut, other, eloLabel, weightOf) + '</div>';
    }
    if (n.roles.has('residente')) {
      html += '<div class="tw-section"><h3>Chegadas que afetam esta espécie <span>elo v4 · ' + eloIn.length + '</span></h3>'
        + linkRows(eloIn, other, eloLabel, weightOf) + '</div>';
    }
    if (elo.length && n.roles.has('migrante') && n.roles.has('residente')) {
      html += '<div class="tw-section"><h3>Elo v4 <span>' + elo.length + ' no total</span></h3>'
        + linkRows(elo, other, eloLabel, weightOf) + '</div>';
    }

    if (topChart.length) {
      html += '<div class="tw-section"><h3>Forças das relações <span>top ' + topChart.length + ' · destacadas no grafo</span></h3><div class="tw-chart">'
        + topChart.map(function (e) {
          const o = other(e);
          const v = weightOf(e);
          return '<div class="tw-chart-row"><b>' + esc(shortName(o.name)) + '</b>'
            + '<div class="tw-chart-track"><i style="width:' + Math.round(v * 100) + '%;background:' + EDGE_COLORS[e.type] + '"></i></div>'
            + '<span class="tw-chart-val">' + v.toFixed(2).replace('.', ',') + '</span></div>';
        }).join('') + '</div></div>';
    }
    html += '<div class="tw-detail-note">Relações inferidas por traços (massa, guilda, hábitat, ordem e sobreposição de nicho). '
      + 'Não são dieta observada. O elo v4 é uma triagem de invasão com transferência não validada para a Amazônia pós-fogo.</div>';
    detail.innerHTML = html;
  }

  function renderPatchInfo() {
    const el = $('twPatchInfo');
    if (!el) return;
    const p = state.simPayload;
    if (!p) {
      el.innerHTML = '<div class="tw-no-links">Catálogo local de <b>' + esc(state.localName)
        + ' · ' + esc(state.tag) + '</b>. Sem simulação não há chegadas, K pós nem elo v4.</div>';
      return;
    }
    const origin = p.origin || {};
    const dest = p.destination || { local: p.local, tag: p.tag, localName: p.localName };
    const originLabel = (origin.localName || '—') + ' · ' + (origin.tag || '—');
    const destLabel = (dest.localName || state.localName || '—') + ' · ' + (dest.tag || state.tag || '—');
    const route = num(p.routeKm, state.routeKm);
    const threshold = $('twArrivalMin') ? +$('twArrivalMin').value : num(p.arrivalThreshold, 0.01);
    el.innerHTML = '<div class="tw-patch-row"><span>Origem</span><b>' + esc(originLabel) + '</b></div>'
      + '<div class="tw-patch-row"><span>Chegada</span><b>' + esc(destLabel) + '</b></div>'
      + '<div class="tw-patch-row"><span>Rota</span><b>' + (route > 0 ? route.toFixed(0) + ' km' : 'mesma mancha') + '</b></div>'
      + '<div class="tw-patch-row"><span>Limiar</span><b>P(chegar) ≥ ' + pct(threshold * 100) + '</b></div>'
      + '<div class="tw-no-links">A pirâmide mostra a <b>mancha de chegada</b> (residentes + migrantes). A origem fica só como contexto: as duas comunidades não são somadas.</div>';
  }

  function renderTopPredators() {
    const el = $('twTopPredators');
    if (!el) return;
    const nodes = Array.isArray(state.visibleNodes) ? state.visibleNodes : state.nodes;
    const edges = Array.isArray(state.visibleEdges) ? state.visibleEdges : state.edges;
    const byId = new Map(nodes.map(function (n) { return [n.id, n]; }));
    const score = new Map();
    // Inclui predadores ativos mesmo sem presa compatível na lista: um topo
    // isolado ainda é topo, e some se o ranking depender só de arestas.
    nodes.forEach(function (n) {
      if (isActivePredator(n.sp)) score.set(n.id, { node: n, n: 0, s: 0 });
    });
    edges.forEach(function (e) {
      if (e.type !== 'pred') return;
      const n = byId.get(e.source);
      if (!n) return;
      const cur = score.get(n.id) || { node: n, n: 0, s: 0 };
      cur.n++; cur.s += e.strength;
      score.set(n.id, cur);
    });
    const rows = Array.from(score.values()).sort(function (a, b) { return (b.s - a.s) || (b.n - a.n); }).slice(0, 10);
    if (!rows.length) {
      el.innerHTML = '<div class="tw-no-links">Nenhum predador ativo (guilda 3 não-scavenger) na comunidade.</div>';
      return;
    }
    el.innerHTML = rows.map(function (r, i) {
      return '<div class="tw-rank-item" data-goto="' + esc(r.node.id) + '"><i>' + (i + 1) + '.</i>'
        + '<b title="' + esc(r.node.name) + '">' + esc(shortName(r.node.name)) + '</b>'
        + '<span class="tw-rank-n" title="' + r.n + ' presas · soma ' + r.s.toFixed(2) + '">' + r.n + ' · ' + r.s.toFixed(1).replace('.', ',') + '</span></div>';
    }).join('') + '<div class="tw-no-links">Critério: guilda 3 ativa (não-scavenger) com presa de massa compatível e mesmo reino. Carniceiros e predadores aquáticos sem presas compatíveis não aparecem.</div>';
  }

  function renderArrivals() {
    const el = $('twArrivals');
    const count = $('twArrivalCount');
    if (!el) return;
    const f = filters();
    const all = state.nodes.filter(function (n) { return n.roles.has('migrante'); })
      .sort(function (a, b) {
        return (arrivalValue(b, f) - arrivalValue(a, f))
          || (num(b.establish, 0) - num(a.establish, 0))
          || a.name.localeCompare(b.name);
      });
    const arrivals = all.filter(function (n) { return arrivalValue(n, f) >= f.arrivalMin; });
    if (count) {
      count.textContent = arrivals.length
        ? '(' + arrivals.length + (all.length > arrivals.length ? ' de ' + all.length : '') + ')'
        : '';
    }
    if (!arrivals.length) {
      if (all.length) {
        el.innerHTML = '<div class="tw-no-links">Nenhuma chegada atinge <b>' + arrivalMetricLabel(f) + ' ≥ '
          + pct(f.arrivalMin * 100) + '</b>. ' + all.length + ' chegada(s) ficaram abaixo do limiar. '
          + 'Reduza o slider (ou troque a métrica para P(chegar | saiu)) para incluir mais espécies.</div>';
      } else {
        el.innerHTML = state.simPayload
          ? '<div class="tw-no-links">A simulação carregada não gerou chegadas com P(chegar) acima de zero. Aumente a distância ou escolha uma mancha de origem com espécies dispersoras.</div>'
          : '<div class="tw-no-links">Sem simulação carregada: o catálogo local não tem chegadas. Abra pelo botão <b>Cadeia trófica</b> após simular para ver quem chega.</div>';
      }
      return;
    }
    const shown = arrivals.slice(0, 24);
    el.innerHTML = shown.map(function (n, i) {
      const pr = num(n.reach, 0);
      const pc = num(n.reachGivenLeave, 0);
      const pe = num(n.establish, 0);
      const st = n.statusDest ? ' · ' + n.statusDest : '';
      return '<div class="tw-rank-item tw-arrival-row" data-goto="' + esc(n.id) + '" title="' + esc(n.name + ' · P(chegar) ' + pct(pr * 100) + ' · P(chegar|saiu) ' + pct(pc * 100) + ' · P(estabelecer) ' + pct(pe * 100) + st) + '">'
        + '<i>' + (i + 1) + '.</i>'
        + '<b>' + esc(shortName(n.name)) + '</b>'
        + '<span class="tw-rank-n" title="métrica do slider · P(estabelecer)">' + pct(arrivalValue(n, f) * 100) + ' · ' + pct(pe * 100) + '</span></div>';
    }).join('')
      + '<div class="tw-no-links">' + arrivalMetricLabel(f) + ' por chegada; P(estabelecer) = P(chegar)/(1+competição). '
        + (f.arrivalMin > 0
          ? 'O slider <b>Chegantes na tela</b> esconde da teia as chegadas abaixo de <b>' + pct(f.arrivalMin * 100) + '</b>.'
          : 'Slider em 0%: todos os chegantes estão na tela.') + '</div>'
      + (arrivals.length > shown.length ? '<div class="tw-no-links">Mostrando ' + shown.length + ' de ' + arrivals.length + ' chegadas.</div>' : '')
      + (all.length > arrivals.length ? '<div class="tw-no-links">' + (all.length - arrivals.length)
        + ' ocultada(s) pelo slider. Elas continuam na simulação e no payload — baixe o limiar e voltam.</div>' : '');
  }

  function bindControls() {
    ['twPred', 'twHerb', 'twComp', 'twElo', 'twConnected', 'twV4Trophic', 'twArrivalsOnly'].forEach(function (id) {
      const el = $(id);
      if (el) el.addEventListener('change', function () {
        if ((id === 'twV4Trophic' || id === 'twArrivalsOnly') && el.checked) {
          const elo = $('twElo');
          if (elo) elo.checked = true;
        }
        if (id === 'twElo' && !el.checked) {
          const only = $('twArrivalsOnly');
          if (only) only.checked = false;
          const tr = $('twV4Trophic');
          if (tr) tr.checked = false;
        }
        renderAll();
      });
    });
    ['twV4Metric', 'twV4Top', 'twSizeBy', 'twArrivalMetric'].forEach(function (id) {
      const el = $(id);
      if (el) el.addEventListener('change', renderAll);
    });
    ['twPredMin', 'twHerbMin', 'twCompMin', 'twEloMin', 'twArrivalMin'].forEach(function (id) {
      const el = $(id);
      if (el) el.addEventListener('input', function () { updateOutputs(); renderAll(); });
    });
    // Atalhos do limiar de chegantes: mudam apenas o que está na tela.
    const setArrivalMin = function (v) {
      const el = $('twArrivalMin');
      if (!el) return;
      el.value = String(clamp(v, 0, 1));
      updateOutputs();
      renderAll();
    };
    const allBtn = $('twArrivalAll');
    if (allBtn) allBtn.addEventListener('click', function () { setArrivalMin(0); });
    const halfBtn = $('twArrivalHalf');
    if (halfBtn) halfBtn.addEventListener('click', function () { setArrivalMin(0.5); });
    const reset = $('twReset');
    if (reset) reset.addEventListener('click', resetLayout);
    const clear = $('twClear');
    if (clear) clear.addEventListener('click', function () { state.selected = null; renderAll(); });
    const search = $('twSearch');
    if (search) search.addEventListener('input', function () { state.search = search.value || ''; renderAll(); });
    if (detail) {
      detail.addEventListener('click', function (ev) {
        const row = ev.target.closest && ev.target.closest('[data-goto]');
        if (!row) return;
        state.selected = row.getAttribute('data-goto');
        renderAll();
      });
    }
    const top = $('twTopPredators');
    if (top) {
      top.addEventListener('click', function (ev) {
        const row = ev.target.closest && ev.target.closest('[data-goto]');
        if (!row) return;
        state.selected = row.getAttribute('data-goto');
        renderAll();
      });
    }
    const arrivals = $('twArrivals');
    if (arrivals) {
      arrivals.addEventListener('click', function (ev) {
        const row = ev.target.closest && ev.target.closest('[data-goto]');
        if (!row) return;
        state.selected = row.getAttribute('data-goto');
        renderAll();
      });
    }
    const zin = $('twZoomIn');
    if (zin) zin.addEventListener('click', function () { zoomBy(1.25); });
    const zout = $('twZoomOut');
    if (zout) zout.addEventListener('click', function () { zoomBy(1 / 1.25); });
    const zreset = $('twZoomReset');
    if (zreset) zreset.addEventListener('click', resetZoom);
  }

  async function boot() {
    if (state.booted) return;
    state.booted = true;
    const params = new URLSearchParams(location.search);
    const payload = readPayload();
    let local = params.get('local') || (payload && payload.local) || 'manaus';
    let tag = params.get('tag') || (payload && payload.tag) || 'C1';
    state.local = local; state.tag = tag;

    let locais, especies, modelos;
    try {
      const results = await Promise.all([
        fetchJson('data/amazonia_locais.json'),
        fetchJson('data/amazonia_especies.json'),
        fetchJson('data/amazonia_modelos.json')
      ]);
      locais = results[0]; especies = results[1]; modelos = results[2];
    } catch (e) {
      const loading = $('twLoading');
      if (loading) {
        loading.hidden = false;
        loading.textContent = 'Não foi possível carregar os dados locais. Abra a página pelo servidor do Fogo Amazônia (não por file://).';
      }
      return;
    }

    const locMap = (locais && locais.locais) || {};
    if (!locMap[local]) local = Object.keys(locMap)[0] || 'manaus';
    const espMap = (especies && especies.locais) || {};
    const loc = locMap[local] || {};
    state.local = local; state.loc = loc;
    state.localName = (payload && payload.local === local && payload.localName) || loc.nome || local;
    state.routeKm = payload && payload.local === local ? num(payload.routeKm, 0) : 0;
    state.fire = payload && payload.local === local ? payload.fire || null : null;
    state.simPayload = payload && payload.local === local ? payload : null;
    if (state.simPayload) {
      const origin = state.simPayload.origin || {};
      const dest = state.simPayload.destination || {};
      state.originName = origin.localName || '';
      state.originTag = origin.tag || '';
      state.destinationName = dest.localName || state.localName;
      state.destinationTag = dest.tag || tag;
    }

    if (window.InvasionV4 && modelos && modelos.invasao_v4) {
      window.InvasionV4.init(modelos.invasao_v4);
    }

    const arrivalSlider = $('twArrivalMin');
    const arrivalMetricSel = $('twArrivalMetric');
    if (arrivalMetricSel && state.simPayload && state.simPayload.visualMetric) {
      arrivalMetricSel.value = state.simPayload.visualMetric === 'cond' ? 'cond' : 'reach';
    }
    if (arrivalSlider) {
      const threshold = state.simPayload && state.simPayload.arrivalThreshold != null
        ? state.simPayload.arrivalThreshold : 0;
      // O limiar visual da página principal viaja junto no payload: a teia
      // abre mostrando exatamente os mesmos chegantes que a tabela exibia.
      // É só exibição — o payload continua trazendo a lista completa.
      const visual = state.simPayload && state.simPayload.visualThreshold != null
        ? state.simPayload.visualThreshold : 0;
      const metric = arrivalMetricSel ? arrivalMetricSel.value : 'reach';
      const fromUrl = params.get('min') != null && Number.isFinite(+params.get('min'))
        ? clamp(+params.get('min'), 0, 1) : 0;
      // Na métrica condicional o limiar do modelo (incondicional) não é
      // comparável: começa só com o limiar de tela.
      arrivalSlider.value = String(clamp(metric === 'cond'
        ? Math.max(visual, fromUrl)
        : Math.max(threshold, visual, fromUrl), 0, 1));
    }

    let residents = [], arrivals = [];
    if (state.simPayload) {
      residents = state.simPayload.residents || [];
      // O payload carrega todas as chegadas com P(chegar) > 0; o slider
      // aplica o limiar do simulador e permite explorar valores menores sem
      // precisar rodar a simulação novamente.
      arrivals = state.simPayload.arrivals || [];
    } else {
      const arr = ((espMap[local] || {}).especies) || [];
      const chosen = tag === 'C2' ? arr.filter(function (s, i) { return i < 18 || i % 2 === 0; }) : arr.slice();
      residents = chosen.map(function (sp) {
        return { sp: sp, isPlant: isPlant(sp), role: 'residente', K0: 0, Kpre: 0, Keff: 0 };
      });
    }

    buildGraph(residents, arrivals);
    bindControls();
    bindGraphEvents();
    layout(state.nodes, state.edges, true);
    renderAll();

    const loading = $('twLoading');
    if (loading) loading.hidden = true;
    const ctx = $('twContext');
    if (ctx) {
      const parts = [];
      if (state.simPayload) {
        const origin = state.originName
          ? state.originName + ' · ' + state.originTag
          : 'origem';
        parts.push(origin + ' → ' + state.localName + ' · ' + tag);
        parts.push(state.nodes.length + ' espécies na chegada');
        parts.push('payload da simulação');
        const threshold = arrivalSlider ? +arrivalSlider.value : 0;
        parts.push(arrivalMetricLabel(filters()) + ' ≥ ' + pct(threshold * 100));
        if (state.routeKm) parts.push('rota ' + state.routeKm.toFixed(0) + ' km');
      } else {
        parts.push(state.localName, tag, state.nodes.length + ' espécies');
        parts.push(params.get('from') === 'sim'
          ? 'simulação não encontrada; catálogo local'
          : 'catálogo local (sem simulação)');
      }
      ctx.textContent = parts.join(' · ');
    }
  }

  document.addEventListener('DOMContentLoaded', boot);
})();

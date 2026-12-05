/* ============================================================================
   amazonia.js — interface única da Amazônia.

   - 1 mapa com as 51 localidades reais.
   - Manchas de fábrica C1/C2 por localidade, com espécies do GBIF.
   - Previsão de seca, chuva v5, área queimada e severidade (DataForge/INPE).
   - Simulador por mancha e global (destino mais distante / outro estado).
   - Menu escondido para manchas, espécies, importação IA e fontes.
   ============================================================================ */
(function () {
  'use strict';

  const AMZ = {
    locais: {}, meta: null, modelos: null, chuva: {}, clima: null, especiesRaw: null, tracosPlantas: null,
    especiesLocais: {}, espByName: {}, espLocais: {}, espRangeKm: {},
    medianRangeKm: 0, nEspeciesUnicas: 0,
    manchas: {}, colocacoes: {}, loadedLocals: {}, removedManchas: {},
    map: null, locLayer: null, manchaLayer: null, routeLayer: null,
    localId: 'manaus', forecastKey: 'manaus|C1', origem: 'manaus|C1', destino: 'manaus|C2',
    mes: 9, ano: 2024, mode: 'mancha',
    simFilter: 'todos', simBusca: '', limiarChegada: 0.01, limiarExibir: 0, limiarModo: 'reach', mgrManchaKey: 'manaus|C1',
    addMode: false, booted: false, server: false,
    lastForecast: null, lastSim: null, iaParsed: null,
    fireScenario: false, fireInterval: 5, fireRefs: { areaKm2: 1, durationSec: 10 },
    locSummary: {}, locSummaryStamp: '',
    modelUsage: {}, rainUsage: { expected: 0, used: {}, errors: [] },
    successionUsage: {}, limitUsage: {}, traitUsage: { bmr: 0, density: 0, plants: 0, speed: 0, smoke: 0 },
    exprCache: {}, simTimer: null
  };
  window.AMZ = AMZ;

  const TOTAL_AMZ = 5500000;
  const MODEL = {
    'floresta_ombrófila': { carga: 1.20, prof: 0.35, sav: 2200, declive: 2.0, dens: 0.95, cor: '#3fb950' },
    'floresta_ombrofila': { carga: 1.20, prof: 0.35, sav: 2200, declive: 2.0, dens: 0.95, cor: '#3fb950' },
    'transicao': { carga: 0.80, prof: 0.30, sav: 2600, declive: 5.0, dens: 0.65, cor: '#a9e34b' },
    'cerrado': { carga: 0.60, prof: 0.25, sav: 2800, declive: 5.0, dens: 0.45, cor: '#ff9f1c' },
    'savana': { carga: 0.50, prof: 0.20, sav: 3000, declive: 8.0, dens: 0.55, cor: '#ffd43b' },
    'campo': { carga: 0.50, prof: 0.20, sav: 3000, declive: 8.0, dens: 0.30, cor: '#7dd3fc' }
  };
  const CLASSE_COR = {
    Aves: '#4ea8ff', Mammalia: '#ff9f1c', Reptilia: '#3fb950',
    Amphibia: '#d2a8ff', Plantae: '#85e89d'
  };
  const MIG = {
    VOO: 0.90, CURSORIAL: 0.60, ARBORICOLA: 0.30, FOSSORIAL: 0.05,
    ABRIGO: 0.10, LENTO: 0.20, REFUGIO: 0.05, AQUATICO: 0.00
  };
  const DISPERSAO_KM = {
    VOO: 900, CURSORIAL: 65, ARBORICOLA: 28, FOSSORIAL: 5,
    ABRIGO: 9, LENTO: 3, REFUGIO: 2, AQUATICO: 150
  };
  // Escala do kernel de fuga do fogo. Um animal que foge de incêndio não
  // está procurando território reprodutivo — está buscando qualquer refúgio
  // fora da frente de fogo. Isso é muito maior que a mediana de dispersão
  // natal (medianDispKm), que é o que Santini mede. Para aves pequenas,
  // Santini dá ~0,8 km, mas uma ave cruza 20 km de área queimada em
  // minutos. Usar 0,8 km zerava a chegada entre manchas a 20 km.
  // Fonte: capacidade de voo/corrida de fuga, não dispersão natal.
  const ESCAPE_KM = {
    VOO: 20, CURSORIAL: 12, ARBORICOLA: 5, FOSSORIAL: 2,
    ABRIGO: 3, LENTO: 2, REFUGIO: 3, AQUATICO: 30
  };
  // Refúgio não é FID: é a chance de o animal alcançar uma estrutura que
  // reduz a exposição (toca, água, oco, copa). Valores são priors funcionais
  // por modo de movimento, documentados no relatório; não são ajustados.
  const REFUGE = {
    VOO: 0.05, CURSORIAL: 0.20, ARBORICOLA: 0.35, FOSSORIAL: 0.85,
    ABRIGO: 0.55, LENTO: 0.10, REFUGIO: 0.70, AQUATICO: 0.85
  };
  // Sensibilidade relativa à fumaça por modo de movimento. Aves têm sistemas
  // respiratórios altamente eficientes e são muito suscetíveis (Kittelberger
  // et al. 2022 documentaram 100 mil–1 milhão de mortes). Animais aquáticos
  // podem mergulhar e evitar a fumaça; a sensibilidade baixa reflete isso.
  // A literatura mostra que a mortalidade direta por fumaça é baixa:
  // Jolly et al. (2021) encontraram 3% (IC 1-9%) de mortalidade direta;
  // Little Eagle não morreu durante exposição a fumaça extrema. A
  // sensibilidade é um prior baixo, modulado pela dose física.
  const SMOKE_SENS = {
    VOO: 0.10, CURSORIAL: 0.15, ARBORICOLA: 0.10, FOSSORIAL: 0.05,
    ABRIGO: 0.10, LENTO: 0.15, REFUGIO: 0.05, AQUATICO: 0.01
  };
  const STATUS_LABEL = {
    chegou: 'Chegou ao destino', ficou: 'Sobreviveu e ficou',
    talvez: 'Saiu com chance de chegar',
    perdido: 'Saiu, mas não chegou · fora de alcance', morto: 'Morreu no fogo',
    cond: 'Sobrevive 10 anos', aumenta: 'Aumenta com o alimento'
  };

  function anosTxt(n) {
    return (+n === 1 ? '1 ano' : (+n || 0) + ' anos');
  }
  function statusLabel(x) {
    if (!x) return '—';
    if (x.status === 'cond') {
      return 'Sobrevive 10 anos · N0 ' + pct(x.survive, 0);
    }
    if (x.status === 'morto' && x.survive <= 0.01) {
      return 'Morre no fogo · N0 ' + pct(x.survive, 0);
    }
    if (x.status === 'morto' && x.exclusionYear != null && x.exclusionYear > 0) {
      return 'Morre em ' + anosTxt(x.exclusionYear) + ' · N0 ' + pct(x.survive, 0);
    }
    if (x.status === 'ficou') {
      if (x.exclusionYear != null && x.exclusionYear > 0) {
        return 'Ficou, mas morre em ' + anosTxt(x.exclusionYear) + ' · N0 ' + pct(x.survive, 0);
      }
      return 'Sobreviveu e ficou · N0 ' + pct(x.survive, 0);
    }
    if (x.status === 'chegou') return 'Chegou ao destino';
    if (x.status === 'talvez') {
      return 'Saiu · ' + pct(x.reachGivenLeave, 0) + ' de chance de chegar';
    }
    if (x.status === 'perdido') {
      return 'Saiu, mas não chegou' + (x.canReach === false ? ' · fora de alcance' : '');
    }
    return STATUS_LABEL[x.status] || x.status;
  }

  function q(id) { return document.getElementById(id); }
  function qa(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }
  function clamp(v, a, b) { return Math.min(b, Math.max(a, Number.isFinite(+v) ? +v : a)); }
  function num(v, d) { return Number.isFinite(+v) ? (+v).toFixed(d == null ? 0 : d) : '—'; }
  function pct(v, d) {
    if (!Number.isFinite(+v)) return '—';
    const dec = d == null ? 0 : d;
    // Corrige erro de ponto flutuante (0.615*100 = 61.4999...): o epsilon de
    // 1e-9 garante arredondamento consistente na interface — 0.615 → 62% e
    // não 61%. Sem isso, valores na fronteira apareciam inconsistentes com
    // o mesmo número em contextos diferentes.
    const val = +v * 100;
    return (val + 1e-9).toFixed(dec) + '%';
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function sigmoid(x) { return 1 / (1 + Math.exp(-x)); }
  function normName(s) {
    return String(s || '').toLowerCase().trim()
      .replace(/\(.*?\)/g, '')
      .replace(/[^a-z\s\-]/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  function binomial(s) {
    const p = normName(s).split(' ');
    return p.length >= 2 ? p[0] + ' ' + p[1] : p[0] || '';
  }
  function rad(d) { return d * Math.PI / 180; }
  function haversine(a, b) {
    const R = 6371.0088;
    const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
    const la1 = rad(a.lat), la2 = rad(b.lat);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function bearing(a, b) {
    const la1 = rad(a.lat), la2 = rad(b.lat), dl = rad(b.lon - a.lon);
    const y = Math.sin(dl) * Math.cos(la2);
    const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dl);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  function angleDiff(a, b) {
    return ((a - b + 180) % 360 + 360) % 360 - 180;
  }
  function monthPrev(m, k) {
    // k=0 precisa devolver o próprio mês; o antigo (+k || 1) transformava 0 em 1.
    m = +m - (k == null ? 1 : +k);
    while (m < 1) m += 12;
    while (m > 12) m -= 12;
    return m;
  }
  function daysInMonth(ano, mes) {
    return new Date(+ano || 2024, +mes || 1, 0).getDate();
  }
  // Série anual do dashboard: chuva_mm e et0 são médias diárias. A climatologia
  // mensal (loc.clima) já está em mm/mês. A anisotropia só é comparável depois
  // de converter a série anual para totais mensais.
  function monthClimate(loc, ano, mes, actual) {
    const m = String(mes);
    if (actual) {
      const s = (((loc || {}).serie_anual || {})[String(ano)] || {})[m];
      if (s) {
        const days = daysInMonth(ano, mes);
        const tmed = +s.tmed;
        const ur = +s.ur;
        const vpd = s.vpd != null ? +s.vpd
          : 0.6108 * Math.exp((17.27 * tmed) / (tmed + 237.3)) * (1 - ur / 100);
        return {
          chuva_mm_mes: (+s.chuva_mm || 0) * days,
          et0_mes: (+s.et0 || 0) * days,
          tmed: tmed, ur: ur, vpd: vpd
        };
      }
    }
    const c = ((loc || {}).clima || {})[m] || {};
    return {
      chuva_mm_mes: +c.chuva_mm_mes || 0, et0_mes: +c.et0_mes || 0,
      tmed: +c.tmed || 0, ur: +c.ur || 0, vpd: +c.vpd || 0
    };
  }
  function deficit3(loc, ano, mes, actual) {
    let d = 0;
    for (let k = 0; k < 3; k++) {
      const c = monthClimate(loc, ano, monthPrev(mes, k), actual);
      d += Math.max(0, c.et0_mes - c.chuva_mm_mes);
    }
    return d;
  }
  function fmtArea(v) {
    if (!Number.isFinite(+v)) return '—';
    v = +v;
    if (v >= 10000) return Math.round(v).toLocaleString('pt-BR') + ' km²';
    if (v >= 100) return v.toFixed(0) + ' km²';
    return v.toFixed(2) + ' km²';
  }
  function fmtInt(v) {
    return Number.isFinite(+v) ? Math.round(+v).toLocaleString('pt-BR') : '—';
  }
  function card(label, value, sub, cls) {
    return '<div class="amz-kpi ' + (cls || '') + '"><span>' + esc(label) + '</span><b>' + esc(value) + '</b><small>' + esc(sub || '') + '</small></div>';
  }
  function keyOf(m) { return m.local_id + '|' + m.tag; }

  function toast(msg, tipo) {
    const t = q('toast');
    if (!t) return;
    t.textContent = msg;
    t.className = 'on ' + (tipo || '');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.className = ''; }, 4200);
  }
  window.toast = toast;

  function setStatus(msg, err) {
    const e = q('amzStatus');
    if (e) {
      e.textContent = msg || '';
      e.style.color = err ? 'var(--bad)' : 'var(--mut)';
    }
  }
  function setMgrStatus(msg, err) {
    const e = q('mgrStatus');
    if (e) {
      e.textContent = msg || '';
      e.style.color = err ? 'var(--bad)' : 'var(--mut)';
    }
  }

  /* --------------------------------------------------------------- data load */
  async function getJSON(url) {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status + ' em ' + url);
    const t = await r.text();
    if (/^\s*<!doctype|^\s*<html/i.test(t)) throw new Error('HTML em vez de JSON: ' + url);
    return JSON.parse(t);
  }

  function median(arr) {
    const a = (arr || []).filter(Number.isFinite).slice().sort(function (x, y) { return x - y; });
    if (!a.length) return 0;
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  // O GBIF não devolve modo de locomoção. O coletor original marca todos os
  // répteis como REFUGIO, o que é conservador demais para lagartos ágeis e
  // otimista para jacarés (que são AQUATICO). Corrige por ordem/família na
  // carga, sem reescrever o JSON.
  function correctReptileMec(sp) {
    if (!sp) return sp;
    const classe = String(sp.classe || sp.grupo || '');
    if (classe !== 'Reptilia') return sp;
    const ordem = String(sp.ordem || '').toLowerCase();
    const familia = String(sp.familia || '').toLowerCase();
    if (/crocodylia|crocodilia/.test(ordem)) {
      sp.MEC = 'AQUATICO';
    } else if (/testudines|chelonia/.test(ordem)) {
      sp.MEC = 'REFUGIO';
    } else if (/squamata/.test(ordem)) {
      if (/teiidae|iguanidae|tropiduridae|dactyloidae|gekkonidae|scincidae|gymnophthalmidae|anguidae|amphisbaenidae|polychrotidae/.test(familia)) {
        sp.MEC = 'CURSORIAL';
      } else if (/boidae|viperidae|elapidae|colubridae|dipsadidae|typhlopidae|aniliidae/.test(familia)) {
        sp.MEC = 'REFUGIO';
      }
    }
    return sp;
  }

  // O GBIF não tem MEC. Morcegos (Chiroptera) chegam como CURSORIAL em parte
  // do catálogo, o que zera a dispersão (piso de CURSORIAL com massa baixa) e
  // usa o modelo de velocidade terrestre. Chiroptera é VOO.
  function correctBatMec(sp) {
    if (!sp) return sp;
    const classe = String(sp.classe || sp.grupo || '');
    if (classe !== 'Mammalia') return sp;
    const ordem = String(sp.ordem || '').toLowerCase();
    if (/chiroptera/.test(ordem)) sp.MEC = 'VOO';
    return sp;
  }

  function buildSpeciesIndex() {
    AMZ.espByName = {};
    AMZ.especiesLocais = {};
    AMZ.espLocais = {};
    AMZ.espRangeKm = {};
    const uniq = {};
    const locs = (AMZ.especiesRaw && AMZ.especiesRaw.locais) || {};
    Object.keys(locs).forEach(function (lid) {
      const arr = (locs[lid].especies || []).slice();
      arr.sort(function (a, b) { return (+b.registros || 0) - (+a.registros || 0); });
      AMZ.especiesLocais[lid] = arr;
      const loc = AMZ.locais[lid] || {};
      arr.forEach(function (s) {
        if (!s || !s.nome) return;
        uniq[normName(s.nome)] = true;
        const k1 = normName(s.nome), k2 = binomial(s.nome);
        if (!AMZ.espByName[k1]) AMZ.espByName[k1] = s;
        if (k2 && !AMZ.espByName[k2]) AMZ.espByName[k2] = s;
        const kk = k2 || k1;
        if (!AMZ.espLocais[kk]) AMZ.espLocais[kk] = [];
        if (Number.isFinite(+loc.lat) && Number.isFinite(+loc.lon)) {
          AMZ.espLocais[kk].push({ lat: +loc.lat, lon: +loc.lon });
        }
      });
    });
    // Escala de ocorrência: mediana das distâncias entre as localidades onde a
    // espécie foi registrada. Não é telemetria; é uma proxy funcional de alcance.
    Object.keys(AMZ.espLocais).forEach(function (k) {
      const pts = AMZ.espLocais[k];
      if (pts.length < 2) return;
      const ds = [];
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          ds.push(haversine(pts[i], pts[j]));
        }
      }
      AMZ.espRangeKm[k] = median(ds);
    });
    AMZ.medianRangeKm = median(Object.keys(AMZ.espRangeKm).map(function (k) { return AMZ.espRangeKm[k]; }));
    AMZ.nEspeciesUnicas = Object.keys(uniq).length;
  }

  async function boot() {
    if (AMZ.booted || !q('cardAmazonia')) return;
    AMZ.booted = true;
    try {
      const [locais, modelos, chuva, especies, tracos, clima] = await Promise.all([
        getJSON('data/amazonia_locais.json'),
        getJSON('data/amazonia_modelos.json'),
        getJSON('data/chuva_v5.json'),
        getJSON('data/amazonia_especies.json'),
        getJSON('data/amazonia_tracos_plantas.json').catch(function () { return null; }),
        getJSON('data/amazonia_clima.json').catch(function () { return null; })
      ]);
      AMZ.locais = locais.locais || {};
      AMZ.meta = locais.meta || {};
      AMZ.modelos = modelos;
      if (window.InvasionV4 && modelos && modelos.invasao_v4) {
        window.InvasionV4.init(modelos.invasao_v4);
      }
      AMZ.chuva = chuva || {};
      AMZ.clima = clima || null;
      AMZ.especiesRaw = especies;
      AMZ.tracosPlantas = tracos || null;
      // Reclassifica répteis por ordem/família antes de indexar. O GBIF
      // não tem MEC e a classificação uniforme "REFUGIO" da coleta original
      // subestima mobilidade de lagartos e superestima mobilidade de
      // jacarés (AQUATICO) e tartarugas (REFUGIO).
      Object.values(AMZ.especiesRaw.locais || {}).forEach(function (loc) {
        (loc.especies || []).forEach(function (sp) {
          correctReptileMec(sp);
          correctBatMec(sp);
        });
      });
      buildSpeciesIndex();
      loadRemoved();
      makeDefaultManchas();
      buildControls();
      buildMap();
      const ids = Object.keys(AMZ.locais);
      const first = Object.prototype.hasOwnProperty.call(AMZ.locais, 'manaus') ? 'manaus' : ids[0];
      AMZ.localId = first || 'manaus';
      AMZ.forecastKey = AMZ.localId + '|C1';
      AMZ.origem = AMZ.localId + '|C1';
      AMZ.destino = AMZ.localId + '|C2';
      AMZ.mgrManchaKey = AMZ.forecastKey;
      syncControls();
      syncWindFromClimate();
      drawMap(false);
      fitAll();
      renderAll();
      setStatus('Dados reais carregados. Sincronizando manchas de fábrica...');
      await syncServer();
      computeFireRefs();
      renderAll();
      drawMap(false);
      await runSimulation(false);
      setStatus('Pronto. Escolha uma mancha e simule.');
    } catch (e) {
      console.error('[Amazônia]', e);
      setStatus('Falha ao carregar: ' + e.message, true);
      toast('Falha ao carregar a Amazônia: ' + e.message, 'err');
    }
  }

  /* ----------------------------------------------------------- default areas */
  function loadRemoved() {
    try {
      const raw = JSON.parse(localStorage.getItem('amz_removed_manchas') || '[]');
      AMZ.removedManchas = {};
      (Array.isArray(raw) ? raw : []).forEach(function (k) { AMZ.removedManchas[k] = true; });
    } catch (e) { AMZ.removedManchas = {}; }
  }
  function saveRemoved() {
    try { localStorage.setItem('amz_removed_manchas', JSON.stringify(Object.keys(AMZ.removedManchas))); } catch (e) {}
  }

  function addMancha(m, force) {
    if (!m || !m.local_id || !m.tag) return;
    const key = m.local_id + '|' + m.tag;
    if (!force && AMZ.removedManchas[key]) return;
    m.raio_km = clamp(m.raio_km || 20, 0.1, 500);
    m.area_km2 = +m.area_km2 || Math.PI * m.raio_km * m.raio_km;
    m.lat = +m.lat; m.lon = +m.lon;
    m.fabrica = !!m.fabrica;
    AMZ.manchas[key] = m;
  }

  function makeDefaultManchas() {
    AMZ.manchas = {};
    AMZ.colocacoes = {};
    AMZ.loadedLocals = {};
    Object.keys(AMZ.locais).forEach(function (lid, idx) {
      const loc = AMZ.locais[lid];
      const r1 = 25 + (idx % 3) * 3;
      addMancha({
        local_id: lid, tag: 'C1', nome: loc.nome + ' C1',
        lat: +loc.lat, lon: +loc.lon, raio_km: r1,
        area_km2: Math.PI * r1 * r1, fabrica: true
      });
      const r2 = 18 + (idx % 4) * 2;
      addMancha({
        local_id: lid, tag: 'C2', nome: loc.nome + ' C2',
        lat: +(+loc.lat + 0.12).toFixed(4), lon: +(+loc.lon + 0.14).toFixed(4),
        raio_km: r2, area_km2: Math.PI * r2 * r2, fabrica: true
      });
    });
  }

  function mancha(key) { return AMZ.manchas[key] || null; }
  function nextTag(lid) {
    let n = 1;
    while (AMZ.manchas[lid + '|C' + n]) n++;
    return 'C' + n;
  }
  function defaultSpeciesFor(lid, tag) {
    const arr = AMZ.especiesLocais[lid] || [];
    if (tag === 'C1') return arr.slice();
    if (tag === 'C2') return arr.filter(function (s, i) { return i < 18 || (i % 2 === 0); });
    return [];
  }
  function speciesForMancha(key) {
    if (Array.isArray(AMZ.colocacoes[key])) return AMZ.colocacoes[key];
    const m = mancha(key);
    if (!m) return [];
    if (AMZ.loadedLocals[m.local_id]) return [];
    if (m.fabrica) return defaultSpeciesFor(m.local_id, m.tag);
    return [];
  }
  function ensurePlacementList(key) {
    if (!Array.isArray(AMZ.colocacoes[key])) {
      AMZ.colocacoes[key] = speciesForMancha(key).slice();
    }
    return AMZ.colocacoes[key];
  }

  /* --------------------------------------------------------------- controls */
  function fillLocalSelect(sel, value) {
    if (!sel) return;
    const html = Object.keys(AMZ.locais).sort(function (a, b) {
      return (AMZ.locais[a].nome || '').localeCompare(AMZ.locais[b].nome || '', 'pt-BR');
    }).map(function (lid) {
      const l = AMZ.locais[lid];
      return '<option value="' + esc(lid) + '">' + esc(l.nome) + ' — ' + esc(l.uf) + '</option>';
    }).join('');
    sel.innerHTML = html;
    if (value) sel.value = value;
  }

  function manchaOptionsHtml() {
    const groups = {};
    Object.keys(AMZ.manchas).forEach(function (k) {
      const m = mancha(k), l = AMZ.locais[m.local_id] || {};
      const g = l.nome || m.local_id;
      if (!groups[g]) groups[g] = [];
      groups[g].push(k);
    });
    let html = '';
    Object.keys(groups).sort(function (a, b) { return a.localeCompare(b, 'pt-BR'); }).forEach(function (g) {
      html += '<optgroup label="' + esc(g) + '">';
      groups[g].sort(function (a, b) { return mancha(a).tag.localeCompare(mancha(b).tag); }).forEach(function (k) {
        const m = mancha(k);
        html += '<option value="' + esc(k) + '">' + esc(m.tag) + ' — ' + fmtArea(m.area_km2)
          + (m.fabrica ? ' · fábrica' : ' · sua') + '</option>';
      });
      html += '</optgroup>';
    });
    return html;
  }

  function fillManchaSelects() {
    const html = manchaOptionsHtml();
    ['amzManchaSel', 'amzOrigemSel', 'amzDestinoSel', 'amzGlobalOrigemSel', 'mgrManchaSel', 'mgrIaTarget'].forEach(function (id) {
      const sel = q(id);
      if (!sel) return;
      sel.innerHTML = html;
      if (id === 'amzManchaSel') sel.value = AMZ.forecastKey;
      else if (id === 'amzDestinoSel') sel.value = AMZ.destino;
      else if (id === 'mgrManchaSel' || id === 'mgrIaTarget') sel.value = AMZ.mgrManchaKey;
      else sel.value = AMZ.origem;
    });
  }

  function buildControls() {
    const selMes = q('amzMes');
    if (selMes) {
      selMes.innerHTML = Array.from({ length: 12 }, function (_, i) {
        return '<option value="' + (i + 1) + '">' + (i + 1) + '</option>';
      }).join('');
      selMes.addEventListener('change', function () {
        AMZ.mes = +selMes.value;
        syncWindFromClimate();
        renderAll();
        drawMap(false);
        scheduleSimulation();
      });
    }
    const selAno = q('amzAno');
    if (selAno) {
      const anos = [];
      for (let a = 2010; a <= 2024; a++) anos.push(a);
      selAno.innerHTML = anos.map(function (a) { return '<option value="' + a + '">' + a + '</option>'; }).join('');
      selAno.addEventListener('change', function () {
        AMZ.ano = +selAno.value;
        renderAll();
        drawMap(false);
        scheduleSimulation();
      });
    }

    fillManchaSelects();
    const forecastSel = q('amzManchaSel');
    if (forecastSel) forecastSel.addEventListener('change', function () { selectForecast(forecastSel.value); });
    const origemSel = q('amzOrigemSel');
    if (origemSel) origemSel.addEventListener('change', function () { setOrigin(origemSel.value); });
    const destinoSel = q('amzDestinoSel');
    if (destinoSel) destinoSel.addEventListener('change', function () { setDestination(destinoSel.value); });
    const globalOrigem = q('amzGlobalOrigemSel');
    if (globalOrigem) globalOrigem.addEventListener('change', function () { setOrigin(globalOrigem.value); });
    const globalEscopo = q('amzGlobalEscopo');
    if (globalEscopo) globalEscopo.addEventListener('change', function () {
      updateGlobalDestination();
      drawMap(true);
      renderSimRouteOnly();
      scheduleSimulation();
    });
    const cenario = q('amzCenarioFogo');
    if (cenario) cenario.addEventListener('change', function () {
      AMZ.fireScenario = !!cenario.checked;
      updateScenarioNote();
      scheduleSimulation();
    });

    const limiarChegada = q('amzLimiarChegada');
    const limiarChegadaOut = q('amzLimiarChegadaOut');
    const syncLimiarChegada = function () {
      AMZ.limiarChegada = clamp(+limiarChegada.value, 0, 1);
      if (limiarChegadaOut) limiarChegadaOut.textContent = pct(AMZ.limiarChegada);
    };
    if (limiarChegada) {
      syncLimiarChegada();
      limiarChegada.addEventListener('input', function () {
        syncLimiarChegada();
        scheduleSimulation();
      });
    }

    // Slider de exibição dos chegantes: redesenha, nunca recalcula.
    const exibirChegantes = q('amzExibirChegantes');
    const exibirChegantesOut = q('amzExibirChegantesOut');
    const exibirChegantesReset = q('amzExibirChegantesReset');
    const syncExibirChegantes = function () {
      AMZ.limiarExibir = clamp(+exibirChegantes.value, 0, 1);
      if (exibirChegantesOut) exibirChegantesOut.textContent = pct(AMZ.limiarExibir);
    };
    if (exibirChegantes) {
      syncExibirChegantes();
      exibirChegantes.addEventListener('input', function () {
        syncExibirChegantes();
        redrawLimiarVisual();
      });
    }
    const exibirModo = q('amzExibirChegantesModo');
    if (exibirModo) {
      AMZ.limiarModo = exibirModo.value === 'cond' ? 'cond' : 'reach';
      exibirModo.addEventListener('change', function () {
        AMZ.limiarModo = exibirModo.value === 'cond' ? 'cond' : 'reach';
        redrawLimiarVisual();
      });
    }
    if (exibirChegantesReset && exibirChegantes) {
      exibirChegantesReset.addEventListener('click', function () {
        exibirChegantes.value = '0';
        syncExibirChegantes();
        redrawLimiarVisual();
      });
    }

    qa('#amzMode button').forEach(function (b) {
      b.addEventListener('click', function () { setMode(b.getAttribute('data-amz-mode')); });
    });

    const simBtn = q('amzSimular');
    if (simBtn) simBtn.addEventListener('click', function () { runSimulation(true); });
    const cadeiaBtn = q('amzCadeiaBtn');
    if (cadeiaBtn) cadeiaBtn.addEventListener('click', openTrophicWeb);
    const busca = q('amzSimBusca');
    if (busca) busca.addEventListener('input', function () {
      AMZ.simBusca = busca.value || '';
      renderSimTable();
    });
    const rowClick = function (ev) {
      let tr = ev.target;
      while (tr && tr !== ev.currentTarget) {
        if (tr.tagName === 'TR' && tr.dataset && tr.dataset.amzRole) {
          openSpeciesDetail(tr.dataset.amzRole, tr.dataset.amzKey);
          return;
        }
        tr = tr.parentElement;
      }
    };
    ['amzSimTabela', 'amzDestinoTabela'].forEach(function (id) {
      const el = q(id);
      if (el) el.addEventListener('click', rowClick);
    });
    const locTable = q('amzLocaisTabela');
    if (locTable) locTable.addEventListener('click', function (ev) {
      let tr = ev.target;
      while (tr && tr !== locTable) {
        if (tr.tagName === 'TR' && tr.dataset && tr.dataset.amzLid) {
          window.amzFocarLocal(tr.dataset.amzLid);
          return;
        }
        tr = tr.parentElement;
      }
    });
    const espModal = q('amzEspModal');
    if (espModal) espModal.addEventListener('click', function (e) {
      if (e.target === espModal) window.amzFecharEspecie();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && espModal && espModal.classList.contains('on')) window.amzFecharEspecie();
    });
    const vento = q('amzVento'), dir = q('amzDir');
    if (vento) vento.addEventListener('change', function () { renderForecast(); scheduleSimulation(); });
    if (dir) dir.addEventListener('change', function () { renderForecast(); scheduleSimulation(); });
    const dens = q('amzDens'), densOut = q('amzDensOut');
    if (dens) {
      dens.addEventListener('input', function () { if (densOut) densOut.textContent = (+dens.value).toFixed(2); });
      dens.addEventListener('change', function () { renderForecast(); scheduleSimulation(); });
    }
    const ver = q('amzVerTudo');
    if (ver) ver.addEventListener('click', fitAll);
    const nova = q('amzNovaMancha');
    if (nova) nova.addEventListener('click', function () { startAddMode(); });

    // modal
    const modal = q('amzModal');
    if (modal) modal.addEventListener('click', function (e) { if (e.target === modal) closeManage(); });
    qa('#amzModalTabs button').forEach(function (b) {
      b.addEventListener('click', function () { openManageTab(b.getAttribute('data-amz-tab')); });
    });
    const mgrLocal = q('mgrLocal');
    if (mgrLocal) mgrLocal.addEventListener('change', function () {
      AMZ.localId = mgrLocal.value;
      AMZ.forecastKey = AMZ.localId + '|C1';
      syncControls();
      drawMap(true);
      renderForecast();
      renderManchaManager();
      refreshSpeciesLists();
      ensureLocalLoaded(AMZ.localId);
    });
    const mgrNova = q('mgrNovaMancha');
    if (mgrNova) mgrNova.addEventListener('click', function () { closeManage(); startAddMode(); });
    const mgrMancha = q('mgrManchaSel');
    if (mgrMancha) mgrMancha.addEventListener('change', function () {
      AMZ.mgrManchaKey = mgrMancha.value;
      const m = mancha(AMZ.mgrManchaKey);
      if (m) ensureLocalLoaded(m.local_id).then(refreshSpeciesLists);
      refreshSpeciesLists();
    });
    const mgrBusca = q('mgrBusca');
    if (mgrBusca) mgrBusca.addEventListener('input', refreshSpeciesLists);
    const mgrIaTarget = q('mgrIaTarget');
    if (mgrIaTarget) mgrIaTarget.addEventListener('change', function () {
      AMZ.mgrManchaKey = mgrIaTarget.value;
      const m = mancha(AMZ.mgrManchaKey);
      if (m) ensureLocalLoaded(m.local_id).then(refreshSpeciesLists);
    });
    const iaPrompt = q('mgrIaPrompt');
    if (iaPrompt) iaPrompt.addEventListener('click', copyPrompt);
    const iaComparar = q('mgrIaComparar');
    if (iaComparar) iaComparar.addEventListener('click', compareIA);
    const iaImportar = q('mgrIaImportar');
    if (iaImportar) iaImportar.addEventListener('click', importIA);
    const iaLimpar = q('mgrIaLimpar');
    if (iaLimpar) iaLimpar.addEventListener('click', function () {
      const sel = q('mgrIaLocais');
      if (sel) Array.prototype.forEach.call(sel.options || [], function (o) { o.selected = false; });
      toast('Seleção de localidades limpa', 'ok');
    });
    const mgrSalvar = q('mgrSalvar');
    if (mgrSalvar) mgrSalvar.addEventListener('click', async function () {
      setMgrStatus('Salvando...');
      await persistSpecies(AMZ.mgrManchaKey);
      setMgrStatus('Mancha salva no servidor.');
    });
  }

  function syncControls() {
    const sm = q('amzMes'); if (sm) sm.value = String(AMZ.mes);
    const sa = q('amzAno'); if (sa) sa.value = String(AMZ.ano);
    fillManchaSelects();
    const fs = q('amzManchaSel'); if (fs) fs.value = AMZ.forecastKey;
    const os = q('amzOrigemSel'); if (os) os.value = AMZ.origem;
    const ds = q('amzDestinoSel'); if (ds) ds.value = AMZ.destino;
    const gs = q('amzGlobalOrigemSel'); if (gs) gs.value = AMZ.origem;
    const ms = q('mgrManchaSel'); if (ms) ms.value = AMZ.mgrManchaKey;
    const it = q('mgrIaTarget'); if (it) it.value = AMZ.mgrManchaKey;
    const ml = q('mgrLocal'); if (ml) ml.value = AMZ.localId;
    qa('#amzMode button').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-amz-mode') === AMZ.mode);
    });
    const mc = q('amzManchaControls'), gc = q('amzGlobalControls');
    if (mc) mc.classList.toggle('hidden', AMZ.mode !== 'mancha');
    if (gc) gc.classList.toggle('hidden', AMZ.mode !== 'global');
    updateGlobalDestination();
    updateScenarioNote();
  }

  function syncWindFromClimate() {
    const loc = AMZ.locais[AMZ.localId];
    if (!loc) return;
    syncWindFrom(loc);
  }
  function syncWindFrom(loc) {
    if (!loc) return;
    const c = loc.clima[String(AMZ.mes)];
    if (!c) return;
    const v = q('amzVento'), d = q('amzDir'), den = q('amzDens'), out = q('amzDensOut');
    if (v) v.value = (+c.vento_kmh).toFixed(1);
    if (d) d.value = Math.round(+c.vento_dir);
    const fuel = MODEL[loc.tipo] || MODEL['transicao'];
    if (den) den.value = fuel.dens;
    if (out) out.textContent = fuel.dens.toFixed(2);
  }

  /* -------------------------------------------------------------------- map */
  function buildMap() {
    if (!window.L || !q('mapAmz')) return;
    AMZ.map = L.map('mapAmz', { zoomControl: true, attributionControl: false }).setView([-5.5, -60.5], 4);
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 12, crossOrigin: true
    }).addTo(AMZ.map);
    AMZ.locLayer = L.layerGroup().addTo(AMZ.map);
    AMZ.manchaLayer = L.layerGroup().addTo(AMZ.map);
    AMZ.routeLayer = L.layerGroup().addTo(AMZ.map);

    AMZ.map.on('click', function (e) {
      if (!AMZ.addMode) return;
      AMZ.addMode = false;
      q('mapAmz').classList.remove('adding');
      const near = nearestLocal(e.latlng.lat, e.latlng.lng);
      if (!near) return;
      const tag = nextTag(near.id);
      const m = {
        local_id: near.id, tag: tag, nome: near.nome + ' ' + tag,
        lat: +e.latlng.lat.toFixed(5), lon: +e.latlng.lng.toFixed(5),
        raio_km: 20, area_km2: Math.PI * 400, fabrica: false
      };
      addMancha(m, true);
      AMZ.localId = near.id;
      AMZ.forecastKey = keyOf(m);
      AMZ.origem = keyOf(m);
      const other = pickOtherMancha(keyOf(m));
      if (other) AMZ.destino = other;
      AMZ.mgrManchaKey = keyOf(m);
      syncControls();
      drawMap(false);
      renderAll();
      persistMancha(m).then(function () {
        setStatus('Mancha ' + tag + ' criada e salva.');
        openManageTab('especies');
      });
    });
  }

  function nearestLocal(lat, lon) {
    let best = null, bestD = Infinity;
    Object.keys(AMZ.locais).forEach(function (lid) {
      const l = AMZ.locais[lid];
      const d = haversine({ lat: lat, lon: lon }, { lat: +l.lat, lon: +l.lon });
      if (d < bestD) { bestD = d; best = l; }
    });
    return best;
  }

  function startAddMode() {
    AMZ.addMode = true;
    const el = q('mapAmz');
    if (el) el.classList.add('adding');
    setStatus('Clique no mapa para criar a nova mancha. Ela será ligada à localidade mais próxima.');
    toast('Clique no mapa para criar a mancha', 'ok');
  }

  function droughtInfo(deficit) {
    const d = Math.max(0, +deficit || 0);
    if (d < 80) return { cls: 'baixa', label: 'baixa', cor: '#3fb950' };
    if (d < 180) return { cls: 'media', label: 'moderada', cor: '#ff9f1c' };
    return { cls: 'alta', label: 'alta', cor: '#ff5a5f' };
  }

  function ensureLocSummary(force) {
    if (!AMZ.locais || !AMZ.modelos) return;
    const stamp = AMZ.mes + '/' + AMZ.ano;
    if (!force && AMZ.locSummaryStamp === stamp && Object.keys(AMZ.locSummary || {}).length) return;
    const out = {};
    Object.keys(AMZ.locais).forEach(function (lid) {
      const loc = AMZ.locais[lid];
      try {
        const ctx = buildContext(lid);
        const m = mancha(lid + '|C1') || { area_km2: 0, tag: 'C1', local_id: lid };
        const fire = predictFire(ctx, m);
        const next = ctx.rain.find(function (r) { return r.mm >= 1; }) || null;
        const dr = droughtInfo(ctx.deficit90);
        out[lid] = {
          lid: lid, nome: loc.nome, uf: loc.uf, lat: +loc.lat, lon: +loc.lon,
          deficit90: +ctx.deficit90 || 0, deficit30: +ctx.deficit30 || 0,
          chuvaMes: +ctx.cur.chuva_mm_mes || 0, chuvaDia: +ctx.cur.chuva_mm || 0,
          diasSecos: +ctx.cur.dias_secos || 0,
          nextRain: next, fwd15: +ctx.fwd15 || 0,
          risk: +fire.risk || 0, area: +fire.area || 0, focos: +fire.focos || 0,
          nEspecies: +loc.n_especies || 0,
          last: (loc.fonte && loc.fonte.consultado) || '—',
          classe: dr.cls, classeLabel: dr.label, cor: dr.cor
        };
      } catch (e) {
        out[lid] = {
          lid: lid, nome: loc.nome, uf: loc.uf, lat: +loc.lat, lon: +loc.lon,
          deficit90: 0, deficit30: 0, chuvaMes: 0, chuvaDia: 0, diasSecos: 0,
          nextRain: null, fwd15: 0, risk: 0, area: 0, focos: 0,
          nEspecies: +loc.n_especies || 0, last: (loc.fonte && loc.fonte.consultado) || '—',
          classe: 'baixa', classeLabel: 'sem dados', cor: '#93a0bf'
        };
      }
    });
    AMZ.locSummary = out;
    AMZ.locSummaryStamp = stamp;
  }

  function renderLocTable() {
    ensureLocSummary();
    const e = q('amzLocaisTabela');
    if (!e) return;
    const rows = Object.keys(AMZ.locSummary).map(function (lid) { return AMZ.locSummary[lid]; })
      .sort(function (a, b) { return b.deficit90 - a.deficit90 || a.nome.localeCompare(b.nome, 'pt-BR'); });
    const n = rows.length;
    const alta = rows.filter(function (r) { return r.classe === 'alta'; }).length;
    const media = rows.filter(function (r) { return r.classe === 'media'; }).length;
    const baixa = rows.filter(function (r) { return r.classe === 'baixa'; }).length;
    const resumo = q('amzDadosResumo');
    if (resumo) {
      resumo.innerHTML = n + ' pontos · <b>' + alta + '</b> seca alta · <b>' + media + '</b> moderada · <b>'
        + baixa + '</b> baixa · chuva do mês ' + AMZ.mes + '/' + AMZ.ano;
    }
    let html = '<table class="amz-table"><thead><tr>'
      + '<th>Localidade</th><th>Seca 90d</th><th>Chuva no mês</th><th>Próxima chuva</th><th>Risco fogo</th><th>Último dado</th>'
      + '</tr></thead><tbody>';
    rows.forEach(function (r) {
      const next = r.nextRain ? ('D+' + r.nextRain.d + ' · ' + num(r.nextRain.mm, 1) + ' mm') : '≥15 dias';
      html += '<tr data-amz-lid="' + esc(r.lid) + '" title="Clique para ativar esta localidade no mapa">'
        + '<td><span class="amz-loc-dot" style="background:' + r.cor + '"></span>'
        + '<b>' + esc(r.nome) + '</b> <small>' + esc(r.uf) + '</small></td>'
        + '<td><b>' + num(r.deficit90, 0) + ' mm</b><br><span class="amz-mini">' + esc(r.classeLabel) + '</span></td>'
        + '<td>' + num(r.chuvaMes, 0) + ' mm<br><span class="amz-mini">' + num(r.diasSecos, 0) + ' dias secos</span></td>'
        + '<td>' + next + '</td>'
        + '<td>' + pct(r.risk) + '<br><span class="amz-mini">' + fmtArea(r.area) + '</span></td>'
        + '<td>' + esc(r.last) + '</td>'
        + '</tr>';
    });
    html += '</tbody></table>'
      + '<div class="amz-note">Seca 90d = soma do déficit (ETo − chuva) dos 3 meses anteriores. '
      + 'Clima NASA POWER 2010–2024; “último dado” é a data de consulta do GBIF. '
      + 'A chuva do mês é a climatologia do mês selecionado; a próxima chuva vem das equações v5 (D+1 a D+15).</div>';
    e.innerHTML = html;
  }
  window.amzFocarLocal = function (lid) {
    if (!AMZ.locais[lid]) return;
    selectLocality(lid);
    if (AMZ.map) AMZ.map.setView([+AMZ.locais[lid].lat, +AMZ.locais[lid].lon], 7);
  };

  function drawMap(fit) {
    if (!AMZ.map || !AMZ.locLayer || !AMZ.manchaLayer) return;
    ensureLocSummary();
    AMZ.locLayer.clearLayers();
    AMZ.manchaLayer.clearLayers();
    AMZ.routeLayer.clearLayers();

    Object.keys(AMZ.locais).forEach(function (lid) {
      const l = AMZ.locais[lid];
      const sel = lid === AMZ.localId;
      const sum = AMZ.locSummary[lid];
      const cor = sel ? '#4ea8ff' : ((sum && sum.cor) || '#3fb950');
      const mk = L.circleMarker([+l.lat, +l.lon], {
        radius: sel ? 9 : (sum && sum.classe === 'alta' ? 7.5 : 6),
        color: sel ? '#ffffff' : '#e9fff0',
        weight: sel ? 2.6 : 1.4, fillColor: cor,
        fillOpacity: .96
      }).addTo(AMZ.locLayer);
      const seca = sum
        ? ('<br>Seca 90d: <b>' + num(sum.deficit90, 0) + ' mm</b> · ' + sum.classeLabel
          + '<br>Chuva ' + AMZ.mes + '/' + AMZ.ano + ': <b>' + num(sum.chuvaMes, 0) + ' mm</b> · '
          + num(sum.diasSecos, 0) + ' dias secos'
          + '<br>Último dado: ' + esc(sum.last))
        : '';
      mk.bindTooltip('<b>' + esc(l.nome) + '</b><br>' + esc(l.uf) + ' · ' + (+l.n_especies || 0) + ' spp.'
        + seca + '<br><span class="amz-mini">Clique para ativar</span>');
      mk.on('click', function (ev) { L.DomEvent.stopPropagation(ev); selectLocality(lid); });
    });

    const destKey = AMZ.mode === 'global' ? globalDestinationKey() : AMZ.destino;
    Object.keys(AMZ.manchas).forEach(function (k) {
      const m = mancha(k);
      const isO = k === AMZ.origem;
      const isD = k === destKey;
      const isF = k === AMZ.forecastKey;
      const show = m.local_id === AMZ.localId || isO || isD || !m.fabrica;
      if (!show) return;
      const cor = isO ? '#ff9f1c' : (isD ? '#4ea8ff' : (isF ? '#d2a8ff' : '#93a0bf'));
      const c = L.circle([m.lat, m.lon], {
        radius: Math.max(250, m.raio_km * 1000),
        color: cor, weight: isO || isD || isF ? 2.8 : 1.4,
        fillColor: cor, fillOpacity: isO || isD || isF ? .12 : .045
      }).addTo(AMZ.manchaLayer);
      c.bindTooltip('<b>' + esc(m.tag) + '</b> · ' + esc((AMZ.locais[m.local_id] || {}).nome || m.local_id)
        + '<br>' + fmtArea(m.area_km2) + (m.fabrica ? ' · fábrica' : ' · sua') + '<br>Clique para prever');
      c.on('click', function (ev) { L.DomEvent.stopPropagation(ev); selectForecast(k); });
      if (isO || isD) {
        L.marker([m.lat, m.lon], {
          interactive: false,
          icon: L.divIcon({
            className: 'amz-map-label-wrap',
            html: '<span class="amz-map-label ' + (isO ? 'o' : 'd') + '">' + esc(m.tag) + '</span>',
            // C1 e C2 ficam a poucos pixels no zoom regional: separa os rótulos
            // para a esquerda (origem) e para a direita (destino).
            iconSize: [34, 20], iconAnchor: isO ? [38, 10] : [-4, 10]
          })
        }).addTo(AMZ.routeLayer);
      }
    });

    const src = mancha(AMZ.origem), dst = mancha(destKey);
    if (src && dst && keyOf(src) !== keyOf(dst)) {
      L.polyline([[src.lat, src.lon], [dst.lat, dst.lon]], {
        color: '#ff9f1c', weight: 2, opacity: .9, dashArray: '8 7'
      }).addTo(AMZ.routeLayer)
        .bindTooltip('Rota do fogo: ' + haversine(src, dst).toFixed(1) + ' km');
    }
    const hint = q('amzMapHint');
    const loc = AMZ.locais[AMZ.localId];
    if (hint && loc) {
      const n = Object.keys(AMZ.manchas).filter(function (k) { return mancha(k).local_id === AMZ.localId; }).length;
      hint.textContent = loc.nome + ' (' + loc.uf + ') · ' + loc.n_especies + ' espécies GBIF · ' + n + ' manchas ativas';
    }
    if (fit) {
      if (src && dst && keyOf(src) !== keyOf(dst)) {
        AMZ.map.fitBounds([[src.lat, src.lon], [dst.lat, dst.lon]], { padding: [40, 40], maxZoom: 8 });
      } else if (loc) {
        AMZ.map.setView([+loc.lat, +loc.lon], 7);
      }
    }
  }

  function fitAll() {
    if (!AMZ.map) return;
    const pts = Object.keys(AMZ.locais).map(function (lid) {
      const l = AMZ.locais[lid];
      return [+l.lat, +l.lon];
    });
    if (pts.length) AMZ.map.fitBounds(pts, { padding: [24, 24], maxZoom: 5 });
  }

  function pickOtherMancha(key) {
    const m = mancha(key);
    if (!m) return null;
    const localKeys = Object.keys(AMZ.manchas).filter(function (k) {
      return k !== key && mancha(k).local_id === m.local_id;
    });
    if (localKeys.length) return localKeys[0];
    let best = null, bestD = -1;
    Object.keys(AMZ.manchas).forEach(function (k) {
      if (k === key) return;
      const d = haversine(m, mancha(k));
      if (d > bestD) { bestD = d; best = k; }
    });
    return best;
  }

  function selectLocality(lid) {
    if (!AMZ.locais[lid]) return;
    AMZ.localId = lid;
    AMZ.forecastKey = lid + '|C1';
    AMZ.mgrManchaKey = AMZ.forecastKey;
    if (AMZ.mode === 'global') AMZ.origem = AMZ.forecastKey;
    else {
      AMZ.origem = AMZ.forecastKey;
      if (!mancha(AMZ.destino) || mancha(AMZ.destino).local_id !== lid || AMZ.destino === AMZ.origem) {
        AMZ.destino = lid + '|C2' === AMZ.origem ? (pickOtherMancha(AMZ.origem) || lid + '|C2') : lid + '|C2';
      }
    }
    syncControls();
    syncWindFromClimate();
    drawMap(true);
    renderAll();
    ensureLocalLoaded(lid).then(function () { renderAll(); scheduleSimulation(); });
  }

  function selectForecast(key) {
    const m = mancha(key);
    if (!m) return;
    AMZ.forecastKey = key;
    AMZ.mgrManchaKey = key;
    AMZ.localId = m.local_id;
    AMZ.origem = key;
    if (!mancha(AMZ.destino) || AMZ.destino === key) {
      const o = pickOtherMancha(key);
      if (o) AMZ.destino = o;
    }
    syncControls();
    syncWindFromClimate();
    drawMap(true);
    renderAll();
    ensureLocalLoaded(m.local_id).then(function () { renderAll(); scheduleSimulation(); });
  }

  function setOrigin(key) {
    const m = mancha(key);
    if (!m) return;
    AMZ.origem = key;
    AMZ.forecastKey = key;
    AMZ.mgrManchaKey = key;
    AMZ.localId = m.local_id;
    if (AMZ.destino === key) {
      const o = pickOtherMancha(key);
      if (o) AMZ.destino = o;
    }
    syncControls();
    syncWindFromClimate();
    drawMap(true);
    renderAll();
    ensureLocalLoaded(m.local_id).then(scheduleSimulation);
  }

  function setDestination(key) {
    if (!mancha(key)) return;
    AMZ.destino = key;
    drawMap(true);
    renderSimRouteOnly();
    scheduleSimulation();
  }

  function setMode(mode) {
    AMZ.mode = mode === 'global' ? 'global' : 'mancha';
    syncControls();
    drawMap(true);
    renderSimRouteOnly();
    scheduleSimulation();
  }

  function updateScenarioNote() {
    const cb = q('amzCenarioFogo');
    if (cb) cb.checked = !!AMZ.fireScenario;
    const loc = AMZ.locais[AMZ.localId] || {};
    const rec = (((AMZ.modelos || {}).recorrencia_observada || {}).por_uf || {})[loc.uf] || null;
    const med = rec && rec.mediana_anos != null ? +rec.mediana_anos : 5;
    AMZ.fireInterval = Math.max(1, Math.round(med || 5));
    const it = q('amzCenarioIntervalo');
    if (it) it.textContent = String(AMZ.fireInterval);
    const nota = q('amzCenarioNota');
    if (nota) {
      nota.innerHTML = AMZ.fireScenario
        ? '<b>Cenário ativo:</b> fogo a cada ' + AMZ.fireInterval + ' anos na projeção. Usa a mediana observada da UF (' + esc(loc.uf || '—') + '); <b>não é previsão</b>.'
        : 'Desligado por padrão. Usa a mediana observada de recorrência da UF (' + esc(loc.uf || '—') + '): ' + AMZ.fireInterval + ' anos. É cenário, não previsão.';
    }
  }

  function updateGlobalDestination() {
    const key = globalDestinationKey();
    const box = q('amzGlobalDestinoInfo');
    if (!box) return;
    if (!key) {
      box.innerHTML = '<div class="amz-note">Sem outra mancha disponível para o modo global.</div>';
      return;
    }
    const src = mancha(AMZ.origem), dst = mancha(key);
    const locS = AMZ.locais[src.local_id] || {}, locD = AMZ.locais[dst.local_id] || {};
    box.innerHTML = '<b>Destino automático:</b> ' + esc(locD.nome) + ' ' + esc(dst.tag)
      + ' · ' + esc(locD.uf) + ' · ' + num(haversine(src, dst), 0) + ' km'
      + '<br><span class="amz-note">' + esc(locS.nome) + ' → ' + esc(locD.nome)
      + (locS.uf !== locD.uf ? ' (outro estado)' : '') + '</span>';
  }

  function globalDestinationKey() {
    const src = mancha(AMZ.origem);
    if (!src) return null;
    const scopeEl = q('amzGlobalEscopo');
    const scope = scopeEl ? scopeEl.value : 'outro';
    const srcLoc = AMZ.locais[src.local_id] || {};
    let candidates = Object.keys(AMZ.manchas).filter(function (k) {
      const m = mancha(k);
      if (!m || m.local_id === src.local_id) return false;
      return m.tag === 'C1' || !m.fabrica;
    });
    if (scope === 'outro') {
      const other = candidates.filter(function (k) {
        return (AMZ.locais[mancha(k).local_id] || {}).uf !== srcLoc.uf;
      });
      if (other.length) candidates = other;
    }
    let best = null, bestD = -1;
    candidates.forEach(function (k) {
      const d = haversine(src, mancha(k));
      if (d > bestD) { bestD = d; best = k; }
    });
    return best || pickOtherMancha(AMZ.origem);
  }

  /* ------------------------------------------------------- model evaluation */
  function modelValue(model, vars, label) {
    if (!model) return NaN;
    const key = label || 'sem_rotulo';
    const u = AMZ.modelUsage[key] || (AMZ.modelUsage[key] = { calls: 0, missing: {}, terms: {} });
    u.calls++;
    let y = +model.intercepto || 0;
    (model.termos || []).forEach(function (t) {
      u.terms[t.var] = (u.terms[t.var] || 0) + 1;
      if (!Object.prototype.hasOwnProperty.call(vars, t.var)) u.missing[t.var] = true;
      const v = vars[t.var];
      y += (+t.coef || 0) * (Number.isFinite(+v) ? +v : 0);
    });
    return y;
  }

  // Modelo linear padronizado com efeitos numéricos e categóricos. É usado
  // pelos modelos ajustados no DataForge (FID v2, dispersão, IPM e fogo/UF).
  function linearModelValue(model, vars, cats, label) {
    if (!model) return NaN;
    const key = label || 'linear';
    const u = AMZ.modelUsage[key] || (AMZ.modelUsage[key] = { calls: 0, missing: {}, terms: {} });
    u.calls++;
    let y = +model.intercepto || 0;
    (model.numericas || []).forEach(function (t) {
      u.terms[t.var] = (u.terms[t.var] || 0) + 1;
      if (!Object.prototype.hasOwnProperty.call(vars, t.var)) u.missing[t.var] = true;
      const raw = Number.isFinite(+vars[t.var]) ? +vars[t.var]
        : (t.imputacao != null ? +t.imputacao : +t.media);
      y += (+t.coef || 0) * ((raw - (+t.media || 0)) / (+t.escala || 1));
    });
    Object.keys(model.categoricas || {}).forEach(function (cat) {
      const val = cats && cats[cat] != null ? String(cats[cat]) : 'Unknown';
      const coef = (model.categoricas[cat] || {})[val];
      u.terms[cat] = (u.terms[cat] || 0) + 1;
      y += Number.isFinite(+coef) ? +coef : 0;
    });
    return y;
  }

  function evalExpr(expr, x) {
    try {
      const jsExpr = String(expr || '0').replace(/\bx(\d+)\b/g, 'x[$1]');
      let f = AMZ.exprCache[jsExpr];
      if (!f) {
        f = new Function('x', 'sin', 'cos', 'sqrt', 'exp', 'log', 'tanh', 'abs', 'min', 'max', 'sq',
          'return (' + jsExpr + ');');
        AMZ.exprCache[jsExpr] = f;
      }
      const v = f(x, Math.sin, Math.cos, Math.sqrt, Math.exp, Math.log, Math.tanh, Math.abs, Math.min, Math.max, function (z) { return z * z; });
      return Number.isFinite(v) ? v : 0;
    } catch (e) { return 0; }
  }

  function hashLocal(id) {
    let h = 0;
    String(id || '').split('').forEach(function (c) { h = (h * 31 + c.charCodeAt(0)) % 997; });
    return h;
  }

  // Estação mais próxima da localidade. O dashboard usa uma estação explícita;
  // aqui escolhemos a mais próxima entre as 10 do dashboard e as 51 locais.
  function nearestStation(lat, lon) {
    const est = (AMZ.clima && AMZ.clima.estacoes) || [];
    let best = null, bestD = Infinity;
    est.forEach(function (s) {
      if (!Number.isFinite(+s.lat) || !Number.isFinite(+s.lon)) return;
      const d = haversine({ lat: +lat, lon: +lon }, { lat: +s.lat, lon: +s.lon });
      if (d < bestD) { bestD = d; best = s; }
    });
    return best;
  }

  function stationClima(nome, mes) {
    const c = ((AMZ.clima || {}).clima || {})[nome] || {};
    return c[String(mes)] || null;
  }

  function stationAnom(nome, mes, key) {
    const a = ((AMZ.clima || {}).anomalias || {})[nome + '|' + String(mes).padStart(2, '0') + '|' + key];
    return Number.isFinite(+a) ? +a : 0;
  }

  function dayOfYearUTC(dt) {
    const d = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
    return Math.floor((d - new Date(Date.UTC(dt.getUTCFullYear(), 0, 0))) / 86400000);
  }

  // Reproduz buildFeats() do dashboard: 8 dias anteriores ao mês-base. Para as
  // localidades amazônicas usamos a média histórica diária 2010-2024; para as
  // 10 estações do dashboard, que não têm diário local, sintetizamos a partir
  // da climatologia mensal (fallback documentado).
  function dailyFeatures(loc, stationName, baseMes, ano) {
    const d = ((AMZ.clima || {}).diario || {})[stationName] || {};
    let feats = (d[String(baseMes)] || []).slice(0, 8).map(function (f) { return Object.assign({}, f); });
    if (!feats.length) {
      const prev = monthPrev(baseMes, 1);
      const cl = stationClima(stationName, prev) || { p: 0.1, mm: 1, mm_chuva: 3, h_chuva: 2 };
      const cm = loc.clima[String(prev)] || {};
      for (let lag = 0; lag < 8; lag++) {
        const ur = +cm.ur || 80;
        const tmed = +cm.tmed || 26;
        const tmax = +cm.tmax || tmed + 2;
        const tmin = +cm.tmin || tmed - 2;
        const orv = +cm.orvalho || (tmed - 2);
        const chuva = +cm.chuva_mm || 0;
        feats.push({
          umidade_media_pct: ur,
          umidade_min_pct: +cm.ur_min || ur - 10,
          umidade_max_pct: +cm.ur_max || ur + 10,
          orvalho_medio_c: orv,
          depressao_orvalho: Math.max(0, tmed - orv),
          nuvem_media_pct: clamp(100 - 5 * (tmax - tmin), 0, 100),
          et0_mm: +cm.et0 || 3,
          chuva_mm_dia: chuva,
          chuva_horas_dia: chuva >= 0.1 ? (+cm.horas_chuva || +cl.h_chuva || 2) : 0,
          pressao_msl_media_hpa: 1010,
          vento_media_kmh: +cm.vento_kmh || 4,
          radiacao_mj_m2: (+cm.et0 || 3) * 2.45,
          temp_amplitude_c: Math.max(0, tmax - tmin),
          soil_moisture: clamp(0.12 + 0.42 * (+cm.p_chuva || +cl.p || 0.1), 0.05, 0.6),
          blh_max: 800 + 25 * (tmax - 25),
          vpd_mean: +cm.vpd || 0.8,
          rad_direta_mj_m2: 0.55 * ((+cm.et0 || 3) * 2.45),
          rad_difusa_mj_m2: 0.45 * ((+cm.et0 || 3) * 2.45),
          vento_dir_sin: Math.sin(rad(+cm.vento_dir || 0)),
          vento_dir_cos: Math.cos(rad(+cm.vento_dir || 0)),
          rajada_max_kmh: 1.4 * (+cm.vento_kmh || 4)
        });
      }
    }
    // f0 é o último dia do mês anterior. Se há série anual observada, usamos
    // o valor real daquele ano/mês; os lags 1..7 continuam sendo a climatologia.
    // A série anual é a da estação usada nas features, não necessariamente a da
    // localidade selecionada (a estação mais próxima pode ser outra).
    const src = (AMZ.locais && AMZ.locais[stationName]) || loc;
    const yr = src.serie_anual && src.serie_anual[String(ano)];
    const prev = yr && yr[String(monthPrev(baseMes, 1))];
    if (prev && feats[0]) {
      const f0 = feats[0];
      const tmed = +prev.tmed;
      const ur = +prev.ur;
      const orv = +prev.orvalho;
      const cm = (src.clima && src.clima[String(monthPrev(baseMes, 1))]) || {};
      if (Number.isFinite(ur)) f0.umidade_media_pct = ur;
      if (Number.isFinite(orv)) f0.orvalho_medio_c = orv;
      if (Number.isFinite(tmed) && Number.isFinite(orv)) f0.depressao_orvalho = Math.max(0, tmed - orv);
      if (Number.isFinite(+prev.et0)) f0.et0_mm = +prev.et0;
      if (Number.isFinite(+prev.chuva_mm)) f0.chuva_mm_dia = +prev.chuva_mm;
      if (Number.isFinite(+prev.vento_kmh)) f0.vento_media_kmh = +prev.vento_kmh;
      if (Number.isFinite(tmed) && Number.isFinite(ur)) f0.vpd_mean = 0.6108 * Math.exp((17.27 * tmed) / (tmed + 237.3)) * (1 - ur / 100);
      if (Number.isFinite(+cm.tmax) && Number.isFinite(+cm.tmin)) {
        f0.temp_amplitude_c = Math.max(0, +cm.tmax - +cm.tmin);
        f0.nuvem_media_pct = clamp(100 - 5 * (+cm.tmax - +cm.tmin), 0, 100);
      }
      if (Number.isFinite(+cm.ur_min)) f0.umidade_min_pct = Math.min(f0.umidade_media_pct, +cm.ur_min);
      if (Number.isFinite(+cm.ur_max)) f0.umidade_max_pct = Math.max(f0.umidade_media_pct, +cm.ur_max);
      const mmChuva = Math.max(0.1, +cm.mm_chuva || 1);
      f0.chuva_horas_dia = f0.chuva_mm_dia >= 0.1 ? Math.min(24, (+cm.horas_chuva || 2) * f0.chuva_mm_dia / mmChuva) : 0;
      f0.rajada_max_kmh = 1.4 * f0.vento_media_kmh;
    }
    return feats;
  }

  // Porta literal de makeXRain() do dashboard (40 features, x0..x39).
  function makeXRain(loc, baseMes, ano, targetDate) {
    const station = nearestStation(loc.lat, loc.lon);
    const stNome = station ? station.nome : 'manaus';
    const stId = station ? +station.id : 0;
    const feats = dailyFeatures(loc, stNome, baseMes, ano);
    const f = function (L) { return feats[L] || {}; };
    const nz = function (v) { return v == null || Number.isNaN(+v) ? 0 : +v; };
    const targetMes = targetDate.getUTCMonth() + 1;
    const doy = dayOfYearUTC(targetDate);
    const x = new Array(40).fill(0);
    x[0] = stId; x[1] = +loc.lat;
    x[2] = nz(f(0).umidade_media_pct); x[3] = nz(f(1).umidade_media_pct); x[4] = nz(f(3).umidade_media_pct);
    x[5] = nz(f(0).umidade_min_pct); x[6] = nz(f(0).umidade_max_pct);
    x[7] = nz(f(0).orvalho_medio_c); x[8] = nz(f(1).orvalho_medio_c);
    x[9] = nz(f(0).depressao_orvalho); x[10] = nz(f(1).depressao_orvalho);
    x[11] = nz(f(0).nuvem_media_pct); x[12] = nz(f(1).nuvem_media_pct); x[13] = nz(f(0).et0_mm);
    x[14] = nz(f(0).chuva_mm_dia); x[15] = nz(f(1).chuva_mm_dia); x[16] = nz(f(2).chuva_mm_dia); x[17] = nz(f(0).chuva_horas_dia);
    x[18] = nz(f(1).chuva_mm_dia) + nz(f(2).chuva_mm_dia) + nz(f(3).chuva_mm_dia);
    x[19] = nz(f(1).chuva_mm_dia) + nz(f(2).chuva_mm_dia) + nz(f(3).chuva_mm_dia)
      + nz(f(4).chuva_mm_dia) + nz(f(5).chuva_mm_dia) + nz(f(6).chuva_mm_dia) + nz(f(7).chuva_mm_dia);
    x[20] = nz(f(1).chuva_mm_dia) >= 0.1 ? 1 : 0;
    x[21] = nz(f(0).pressao_msl_media_hpa);
    x[22] = nz(f(0).pressao_msl_media_hpa) - nz(f(3).pressao_msl_media_hpa);
    x[23] = nz(f(0).vento_media_kmh); x[24] = nz(f(0).radiacao_mj_m2); x[25] = nz(f(0).temp_amplitude_c);
    const cl = stationClima(stNome, targetMes) || { p: 0.1, mm: 1 };
    x[26] = +cl.p; x[27] = +cl.mm;
    x[28] = Math.sin(2 * Math.PI * doy / 365.25); x[29] = Math.cos(2 * Math.PI * doy / 365.25);
    x[30] = nz(f(1).soil_moisture); x[31] = nz(f(0).blh_max); x[32] = nz(f(1).vpd_mean);
    const dd = nz(f(0).rad_direta_mj_m2), df = nz(f(0).rad_difusa_mj_m2);
    x[33] = (dd + df) > 0.01 ? dd / (dd + df) : 0;
    x[34] = nz(f(0).vento_dir_sin); x[35] = nz(f(0).vento_dir_cos); x[36] = nz(f(0).rajada_max_kmh);
    // O dashboard usa o mês de S.refDate, que é o mês de f0 (mês anterior ao
    // alvo). A climatologia mensal de x[26]/x[27]/x[39] usa o mês alvo.
    const mesRef = monthPrev(baseMes, 1);
    x[37] = nz(f(0).orvalho_medio_c) - stationAnom(stNome, mesRef, 'orvalho_medio_c');
    x[38] = nz(f(0).pressao_msl_media_hpa) - stationAnom(stNome, mesRef, 'pressao_msl_media_hpa');
    x[39] = +cl.h_chuva || 0;
    return x;
  }

  // Compatibilidade com chamadas antigas: recebe mês/dia e monta a data alvo.
  function rainFeatures(loc, baseMes, ano, targetMes, targetDoy) {
    const dt = new Date(Date.UTC(+ano || 2024, 0, Math.max(1, Math.min(366, +targetDoy || 1))));
    return makeXRain(loc, baseMes, ano, dt);
  }

  function rainForecast(loc, mes, ano) {
    const out = [];
    AMZ.rainUsage.expected = Object.keys(AMZ.chuva || {}).length;
    for (let d = 1; d <= 15; d++) {
      const dt = new Date(Date.UTC(+ano || 2024, +mes - 1, 1 + d));
      const tm = dt.getUTCMonth() + 1;
      const x = makeXRain(loc, mes, ano, dt);
      const keyP = 'chove|d' + d, keyM = 'sqrtmm|d' + d, keyH = 'sqrthor|d' + d;
      const ep = AMZ.chuva[keyP], em = AMZ.chuva[keyM], eh = AMZ.chuva[keyH];
      [keyP, keyM, keyH].forEach(function (k) {
        const eq = AMZ.chuva[k];
        if (!eq) {
          if (AMZ.rainUsage.errors.indexOf(k) < 0) AMZ.rainUsage.errors.push(k);
          return;
        }
        AMZ.rainUsage.used[k] = (AMZ.rainUsage.used[k] || 0) + 1;
        if (!eq.expr || !Number.isFinite(+eq.coef)) {
          if (AMZ.rainUsage.errors.indexOf(k) < 0) AMZ.rainUsage.errors.push(k + ':coef');
        }
      });
      let p = NaN, mm = NaN, horas = NaN;
      if (ep) {
        const s = (+ep.coef || 0) * evalExpr(ep.expr, x);
        p = ep.cal_a != null ? sigmoid(ep.cal_a * s + ep.cal_b) : clamp(s, 0, 1);
      }
      if (em) {
        const s = (+em.coef || 0) * evalExpr(em.expr, x);
        mm = Math.pow(Math.max(0, s), 2);
      }
      if (eh) {
        const s = (+eh.coef || 0) * evalExpr(eh.expr, x);
        horas = Math.pow(Math.max(0, s), 2);
      }
      if (!Number.isFinite(horas)) horas = Number.isFinite(p) ? p * (+loc.clima[String(tm)].horas_chuva || 0) : 0;
      out.push({
        d: d, data: dt.toISOString().slice(0, 10),
        p: clamp(p, 0, 1), mm: clamp(mm, 0, 250), horas: clamp(horas, 0, 24)
      });
    }
    return out;
  }

  function buildContext(lid) {
    const loc = AMZ.locais[lid] || AMZ.locais[AMZ.localId];
    const mes = +AMZ.mes, ano = +AMZ.ano;
    const cur = loc.clima[String(mes)];
    const p1 = loc.clima[String(monthPrev(mes, 1))];
    const p2 = loc.clima[String(monthPrev(mes, 2))];
    const p3 = loc.clima[String(monthPrev(mes, 3))];
    const rain = rainForecast(loc, mes, ano);
    const fwd10 = rain.slice(0, 10).reduce(function (s, r) { return s + r.mm; }, 0);
    const fwd15 = rain.reduce(function (s, r) { return s + r.mm; }, 0);
    const ant10 = (+p1.chuva_mm_mes || 0) * 10 / Math.max(1, +p1.dias_mes || 30);
    const ant30 = +p1.chuva_mm_mes || 0;
    const ant60 = ant30 + (+p2.chuva_mm_mes || 0);
    const ant90 = ant60 + (+p3.chuva_mm_mes || 0);
    const apiFim = ant30 * 0.45 + (ant60 - ant30) * 0.15;
    const api30 = (+p2.chuva_mm_mes || 0) * 0.45 + (+p3.chuva_mm_mes || 0) * 0.15;
    const areaMes = (AMZ.meta.area_por_mes || {})[String(mes)] || {};
    // Clima efetivo do ano selecionado (série anual do dashboard) e climatologia
    // local. O estresse usa a anomalia em relação à climatologia; a seca normal
    // da estação não é tratada como perturbação. Sem isso, setembro na Amazônia
    // reduzia K para ~20% em todas as espécies, mesmo sem fogo.
    const actual = monthClimate(loc, ano, mes, true);
    const deficitAgora = deficit3(loc, ano, mes, true);
    const deficitNormal = deficit3(loc, ano, mes, false);
    const vpdNormal = Number.isFinite(+cur.vpd) ? +cur.vpd : +actual.vpd || 0;
    const vpdAgora = Number.isFinite(+actual.vpd) ? +actual.vpd : vpdNormal;
    const deficit30 = Math.max(0, (+cur.et0_mes || 0) - (+cur.chuva_mm_mes || 0));
    const deficit90 = deficitAgora;
    const vars = {
      chuva_ant_10: ant10, chuva_ant_30: ant30, chuva_ant_60: ant60, chuva_ant_90: ant90,
      api_fim: apiFim, api_30: api30,
      dias_secos: +cur.dias_secos, spell_seco_max: +cur.spell_seco_max,
      chuva_fwd_10: fwd10,
      chuva_fwd_20: fwd15 + 5 * (+cur.chuva_mm || 0),
      chuva_fwd_30: fwd15 + 15 * (+cur.chuva_mm || 0),
      tmax: +cur.tmax, tmin: +cur.tmin, tmed: +cur.tmed,
      ur: +cur.ur, vento_kmh: +cur.vento_kmh, et0: +cur.et0_mes || 120,
      dias_secos_30: +p1.dias_secos, vpd: +cur.vpd,
      mes_sin: Math.sin(2 * Math.PI * mes / 12),
      mes_cos: Math.cos(2 * Math.PI * mes / 12),
      log_area_lag1: +areaMes.log_area_lag1 || 8
    };
    return {
      loc: loc, lid: lid, mes: mes, ano: ano, cur: cur, p1: p1, p2: p2, p3: p3,
      actual: actual, normal: cur,
      rain: rain, vars: vars, fwd10: fwd10, fwd15: fwd15,
      deficit30: deficit30, deficit90: deficit90,
      deficit90Normal: deficitNormal,
      deficitAnom: Math.max(0, deficit90 - deficitNormal),
      vpdNow: vpdAgora, vpdNormal: vpdNormal,
      vpdAnom: Math.max(0, vpdAgora - vpdNormal),
      areaMes: areaMes
    };
  }

  function predictFire(ctx, m) {
    const model = AMZ.modelos;
    const logArea = modelValue(model.fogo_area.modelo, ctx.vars, 'fogo_area');
    let area = Math.expm1(logArea);
    if (!Number.isFinite(area)) area = 0;
    area = clamp(area, 0, 90000);
    const rawSev = modelValue(model.fogo_severo.modelo, ctx.vars, 'fogo_severo');
    const sevP = clamp(rawSev, 0, 1);
    const cut = +limiar('area_severo_km2', (AMZ.meta && AMZ.meta.limiar_severo_km2) || 17067.5);
    // A probabilidade de severidade do modelo linear tende a saturar. Os
    // limiares anteriores (0,5 e 0,7) marcavam muitos meses de seca normal
    // como severos. 0,8 reduz esse excesso sem impedir que meses realmente
    // extremos sejam marcados.
    const severe = area >= cut || sevP >= 0.8;
    const src = m || mancha(AMZ.forecastKey) || { area_km2: 0 };
    const fuel = MODEL[ctx.loc.tipo] || MODEL['transicao'];
    const factor = ctx.loc.tipo === 'cerrado' ? 1.35 : (ctx.loc.tipo === 'transicao' ? 1.18 : 1.0);
    let areaMancha = area * (Math.max(0, +src.area_km2 || 0) / TOTAL_AMZ) * factor * (0.85 + 0.3 * sevP);
    areaMancha = clamp(areaMancha, 0, Math.max(0.01, +src.area_km2 || 0));
    let share = +ctx.loc.share_uf || 0;
    let areaUf = area * share;
    let areaUfHier = null, areaUfSd = null;
    const hier = model.fogo_uf_hier;
    if (hier && hier.modelo) {
      const y = modelValue(hier.modelo, ctx.vars, 'fogo_uf_hier')
        + (+((hier.efeitos_uf || {})[ctx.loc.uf]) || 0);
      const h = Math.expm1(y);
      if (Number.isFinite(h) && h >= 0) {
        areaUfHier = clamp(h, 0, 90000);
        areaUf = areaUfHier;
        share = area > 0 ? clamp(areaUf / area, 0, 1) : share;
      }
      const su = +hier.sigma_u || 0, se = +hier.sigma_e || 0;
      areaUfSd = areaUf * (Math.exp(Math.sqrt(su * su + se * se)) - 1);
    }
    const focos = +(((ctx.loc.focos_clim_uf_mes || {})[String(ctx.mes)]) || 0);
    const p75 = +(ctx.areaMes.area_p75_km2 || 0);
    const riscoArea = p75 > 0 ? sigmoid((Math.log1p(area) - Math.log1p(p75)) / 0.55) : 0.5;
    const risk = clamp(0.55 * riscoArea + 0.45 * sevP, 0, 1);
    const rec = ((model.recorrencia_observada || {}).por_uf || {})[ctx.loc.uf] || null;
    return {
      area: area, areaUf: areaUf, areaUfHier: areaUfHier, areaUfSd: areaUfSd,
      areaMancha: areaMancha, severe: severe, sevP: sevP,
      cut: cut, share: share, focos: focos, fuel: fuel, risk: risk, p75: p75,
      areaPorFoco: areaUf / Math.max(1, focos),
      recorrencia: rec, risk10: rec ? rec.risco10 : null
    };
  }

  function predictSpread(ctx, fire, src, dst) {
    const loc = ctx.loc;
    const fuel = MODEL[loc.tipo] || MODEL['transicao'];
    const windMax = +limiar('vento_kmh_max', 45);
    const umidMin = +limiar('umidade_pct_min', 5);
    const rosMax = +limiar('ros_m_min_max', 21);
    const wind = clamp(+((q('amzVento') || {}).value) || 0, 0, windMax);
    const windDir = ((+((q('amzDir') || {}).value) || 0) % 360 + 360) % 360;
    const dens = clamp(+((q('amzDens') || {}).value) || fuel.dens, 0.15, 1);
    const umidadePct = clamp(3 + 0.15 * (100 - (+ctx.cur.ur || 60)), umidMin, 30);
    const moisture = umidadePct / 100;
    const dist = src && dst ? haversine(src, dst) : 0;
    const brg = src && dst ? bearing(src, dst) : 0;
    const toward = (windDir + 180) % 360;
    const align = src && dst ? Math.cos(rad(angleDiff(brg, toward))) : 0;
    const vars = {
      ln_vento1: Math.log1p(wind),
      umidade_frac: moisture,
      ln_carga: Math.log(Math.max(0.01, fuel.carga)),
      ln_prof: Math.log(Math.max(0.01, fuel.prof)),
      ln_sav: Math.log(Math.max(1, fuel.sav)),
      declive_tan2: Math.pow(Math.tan(rad(fuel.declive)), 2),
      ln_dens: Math.log(Math.max(0.01, dens)),
      vento_sq: Math.pow(Math.log1p(wind), 2),
      umid_sq: moisture * moisture,
      vento_umid: Math.log1p(wind) * moisture,
      umid_carga: moisture * Math.log(Math.max(0.01, fuel.carga)),
      umid_dens: moisture * Math.log(Math.max(0.01, dens)),
      umid_sav: moisture * Math.log(Math.max(1, fuel.sav)),
      declive_vento: Math.pow(Math.tan(rad(fuel.declive)), 2) * Math.log1p(wind),
      inv_umid: 1 / (moisture + 0.05),
      exp_umid: Math.exp(-4 * moisture),
      sqrt_vento: Math.sqrt(Math.max(0, Math.log1p(wind))),
      carga_dens: Math.log(Math.max(0.01, fuel.carga)) * Math.log(Math.max(0.01, dens)),
      umid_cub: moisture * moisture * moisture
    };
    const lnRos = modelValue(AMZ.modelos.espalhamento.modelo, vars, 'espalhamento');
    const ros = clamp(Math.exp(lnRos), 0.0001, rosMax);
    const kmDia = ros * 1.44;
    const days = dist > 0 ? dist / Math.max(0.001, kmDia) : 0;
    const risk = clamp(
      (0.5 + 0.5 * align) *
      (1 - Math.exp(-Math.max(0, 8 - Math.min(days, 8)) / 2.5)) *
      (0.72 + 0.28 * dens) *
      (0.72 + 0.28 * fire.sevP),
      0, 1
    );
    return {
      src: src, dst: dst, dist: dist, brg: brg, wind: wind, windDir: windDir,
      toward: toward, align: align, dens: dens, fuel: fuel, moisture: moisture,
      ros: ros, kmDia: kmDia, days: days, risk: risk
    };
  }

  function fidFeatureVars(sp, ctx, massOverride) {
    const av = sp.avonet || {};
    const m = AMZ.modelos.fuga_aves_v2 || {};
    const d = m.defaults || {};
    const defAv = m.avonet_defaults || {};
    const mass = Math.max(0.001, +massOverride || +sp.Mkg || 0.05);
    // O modelo Bulla/AVONET foi ajustado com BodyMass/Mass em gramas.
    const lnMass = Math.log(Math.max(0.1, mass * 1000));
    const sd = +d.sd_m || 50;
    const flock = +d.flock || 2;
    const human = +d.human || 0;
    const altura = +d.altura || 0;
    const temp = +ctx.cur.tmed || +d.temp || 26;
    const avMass = +av.mass_g > 0 ? Math.log(+av.mass_g) : (+defAv.av_ln_mass || lnMass);
    const avRange = +av.range_km2 > 0 ? Math.log1p(+av.range_km2) : (+defAv.av_ln_range || 0);
    const avWing = +av.wing_mm > 0 ? Math.log(+av.wing_mm) : (+defAv.av_ln_wing || 0);
    const avTail = +av.tail_mm > 0 ? Math.log(+av.tail_mm) : (+defAv.av_ln_tail || 0);
    const avTarsus = +av.tarsus_mm > 0 ? Math.log(+av.tarsus_mm) : (+defAv.av_ln_tarsus || 0);
    const avBeak = +av.beak_mm > 0 ? Math.log(+av.beak_mm) : (+defAv.av_ln_beak || 0);
    return {
      vars: {
        ln_mass: lnMass, ln_sd: Math.log(Math.max(0.1, sd)),
        ln_flock: Math.log(Math.max(0.1, flock)), Temp: temp,
        ln_human: Math.log1p(Math.max(0, human)), altura: altura,
        mass_x_flock: lnMass * Math.log(Math.max(0.1, flock)),
        sd_x_mass: Math.log(Math.max(0.1, sd)) * lnMass,
        temp_sq: temp * temp,
        av_ln_mass: avMass, av_ln_range: avRange, av_ln_wing: avWing,
        av_ln_tail: avTail, av_ln_tarsus: avTarsus, av_ln_beak: avBeak,
        av_HWI: +av.hwi || +defAv.av_HWI || 0,
        av_HabDens: +av.habitat_density || +defAv.av_HabDens || 0,
        av_CentLat: Number.isFinite(+av.cent_lat) ? +av.cent_lat : (+defAv.av_CentLat || 0)
      },
      cats: {
        Habitat: av.habitat || defAv.Habitat || 'Unknown',
        Migration: av.migration || defAv.Migration || 'Unknown',
        TrofLev: av.trophic_level || defAv.TrofLev || 'Unknown',
        TrofNiche: av.trophic_niche || defAv.TrofNiche || 'Unknown',
        Lifestyle: av.lifestyle || defAv.Lifestyle || 'Unknown',
        Order_av: av.order || sp.ordem || defAv.Order_av || 'Unknown',
        Family_av: av.family || sp.familia || defAv.Family_av || 'Unknown'
      }
    };
  }

  function predictFIDv2(sp, ctx, massOverride) {
    const fidMax = +limiar('fid_m_max', 500);
    // O modelo Bulla é calibrado em aves; para mamíferos e répteis a massa
    // entra com sinal oposto (FID CRESCE com massa). Aplicar Bulla a uma
    // onça (80 kg) devolvia ~9 m, o mesmo que um beija-flor. Para não-aves
    // usamos alometria de corpo-massa (Stankowich & Blumstein 2005:
    // FID ~ M^0.20, com base 20 m em 1 kg → 48 m em 80 kg, 60 m em 250 kg).
    const classe = String(sp.classe || sp.grupo || '');
    if (classe !== 'Aves') {
      const mass = Math.max(0.001, +massOverride || +sp.Mkg || 0.05);
      return clamp(20 * Math.pow(mass, 0.20), 3, fidMax);
    }
    const v2 = AMZ.modelos.fuga_aves_v2;
    if (v2 && v2.modelo) {
      const f = fidFeatureVars(sp, ctx, massOverride);
      const y = linearModelValue(v2.modelo, f.vars, f.cats, 'fuga_aves_v2');
      return clamp(Math.exp(y), 1, fidMax);
    }
    // Compatibilidade: se o JSON antigo estiver em cache, usa Bulla original.
    const mass = Math.max(0.001, +massOverride || +sp.Mkg || 0.05);
    const old = AMZ.modelos.fuga_aves;
    if (old && old.modelo) {
      const lnMass = Math.log(Math.max(0.1, mass * 1000));
      const y = modelValue(old.modelo, {
        ln_mass: lnMass, ln_sd: Math.log(50), ln_flock: Math.log(2),
        temp: +ctx.cur.tmed || 26, ln_human: Math.log1p(0.2), altura: 0,
        mass_x_flock: lnMass * Math.log(2), sd_x_mass: Math.log(50) * lnMass,
        temp_sq: Math.pow(+ctx.cur.tmed || 26, 2)
      }, 'fuga_aves');
      return clamp(Math.exp(y), 1, fidMax);
    }
    return clamp(30 * Math.pow(mass, 0.25), 5, fidMax);
  }

  function speedFor(sp, met, fire, spread) {
    const mass = Math.max(0.001, +((met || {}).mass) || +sp.Mkg || 0.05);
    const classe = String(sp.classe || sp.grupo || '');
    const mod = (((AMZ.tracosPlantas || {}).modelos || {}).velocidade_mamiferos) || null;
    // Prior de MEC tem prioridade sobre a classe. A preguiça é LENTO e não
    // deve usar o modelo de velocidade MÁXIMA de mamíferos (treinado em
    // espécies que correm, sem preguiças) que dava 7 m/s para Bradypus.
    // Morcegos (Mammalia + VOO) precisam do prior de voo, não do modelo
    // terrestre que devolvia 2,5 m/s (muito lento para um morcego).
    const mec = sp.MEC || 'CURSORIAL';
    let v;
    if (mec === 'FOSSORIAL') {
      // Tatus e outros fossoriais não correm: a estratégia é a toca. A
      // velocidade documentada de Dasypus novemcinctus é ~1 km/h (0,28 m/s).
      v = 0.15 * Math.pow(mass, 0.10);
    } else if (mec === 'LENTO') {
      // Preguiças e tamanduás lentos: prior de lentidão explícito.
      // Bradypus 4,5 kg → 0,41 m/s (real: 0,15 m/s, ordem de grandeza ok).
      v = 0.30 * Math.pow(mass, 0.20);
    } else if (mec === 'REFUGIO') {
      // Serpentes e pequenos refugiados: locomovem-se devagar no solo.
      v = 1.00 * Math.pow(mass, 0.15);
    } else if (mec === 'VOO') {
      // Aves e morcegos: alometria de voo, independente da classe. Um
      // morcego de 15 g voa a ~7,5 m/s, não 2,5 m/s.
      v = 15 * Math.pow(mass, 0.15);
    } else if (classe === 'Mammalia' && mod) {
      const c = mod.coeficientes || {};
      const y = (+mod.intercepto || 0)
        + (+c.ln_mass || 0) * Math.log(mass)
        + (+c.hoppers || 0) * 0;
      v = Math.exp(y);
    } else if (classe === 'Aves') {
      v = 15 * Math.pow(mass, 0.15);
    } else {
      v = 2.5 * Math.pow(mass, 0.20);
    }
    AMZ.traitUsage.speed++;
    return clamp(v, 0.01, 30);
  }

  function refugeFor(sp, fire) {
    const base = REFUGE[sp.MEC] != null ? REFUGE[sp.MEC] : 0.15;
    const sev = clamp(+((fire || {}).sevP) || 0, 0, 1);
    // Fogo severo destrói parte do refúgio (copa, serapilheira, oco).
    return clamp(base * (1 - 0.5 * sev), 0, 1);
  }

  function escapeFor(fid, fire, sp, met, spread) {
    const v2 = AMZ.modelos.fuga_aves_v2 || {};
    const sev = clamp(+((fire || {}).sevP) || 0, 0, 1);
    // O FID previsto é uma distância de iniciação de fuga. A referência de
    // escape não é a mediana do FID: é o FID em que a fuga tem 50% de chance.
    // Em fogo mais severo o animal precisa iniciar a fuga mais cedo, então a
    // referência cresce com sevP. Os dois parâmetros foram calibrados com a
    // síntese de mortalidade direta de Jolly et al. (2021): ~3% em fogo leve
    // e ~7% em fogo severo na comunidade de Manaus.
    // A referência de escape não é a mediana do FID: é a distância em que a
    // fuga tem 50% de chance. Para aves e mamíferos, 0,5 m é irreal (o animal
    // praticamente já está no fogo). Usamos 5 m como referência basal.
    // Referência de escape: 3 m é mais realista que 5 m para a distância em
    // que a fuga tem 50% de chance. Com sevGain 2,5, em S=1 a referência
    // sobe para 10,5 m, exigindo FIDs maiores para escapar.
    // Referência de escape: 2 m é a distância em que a fuga tem 50% de chance.
    // Com sevGain 1,5, em S=1 a referência sobe para 5 m, que é compatível
    // com FIDs de aves (mediana ~8 m). Escala 0,6 reflete a dispersão
    // observada nos FIDs de Bulla et al.
    const refBase = Math.max(0.05, +v2.fid_escape_ref_m || 2.0);
    const sevGain = Math.max(0, +v2.fid_escape_sev_gain || 1.5);
    const ref = Math.max(0.05, refBase * (1 + sevGain * sev));
    const scale = Math.max(0.05, +v2.fid_scale_ln || 0.6);
    const pFid = clamp(sigmoid((Math.log(Math.max(0.01, fid)) - Math.log(ref)) / scale), 0, 0.999);
    if (!sp) return pFid;
    const phys = firePhysics(fire, spread);
    const rosMs = Math.max(0.0001, phys.ros / 60);
    const v = speedFor(sp, met, fire, spread);
    const mod = (((AMZ.tracosPlantas || {}).modelos || {}).velocidade_mamiferos) || {};
    const sigma = Math.max(0.15, +mod.sigma_ln || 0.64);
    const pSpeed = clamp(sigmoid((Math.log(v + 1e-6) - Math.log(rosMs + 1e-6)) / sigma), 0, 0.999);
    const pRef = refugeFor(sp, fire);
    // Fuga ativa e refúgio são rotas alternativas, não penalidades
    // multiplicativas. A probabilidade de escapar é a união das duas:
    // 1 - (1 - pFID·pVelocidade)·(1 - pRefúgio). Assim uma ave que voa não é
    // penalizada por ter baixo refúgio terrestre, e um animal fossorial não
    // depende de correr mais que a frente de fogo.
    return clamp(1 - (1 - pFid * pSpeed) * (1 - pRef), 0, 0.999);
  }

  function safeLog(x) {
    const v = +x;
    return Number.isFinite(v) && v > 0 ? Math.log(v) : null;
  }

  // Constrói o vetor de traços de uma espécie para um modelo específico.
  // Traços observados no PanTHERIA v2 têm prioridade; o que falta é preenchido
  // pela mediana de imputação do próprio modelo, nunca por um número escolhido
  // no JavaScript. Assim todos os termos do modelo ficam definidos.
  function traitVars(sp, model) {
    const p = sp.pantheria || {};
    const mass = Math.max(0.001, +sp.Mkg || (+p.mass_g / 1000) || 0.05);
    const lnMass = Number.isFinite(+p.ln_mass) ? +p.ln_mass : Math.log(mass);
    const guild = Number.isFinite(+sp.guild) ? +sp.guild
      : (Number.isFinite(+p.trof) ? +p.trof : 2);
    const habBreadth = Number.isFinite(+p.hab_breadth) ? +p.hab_breadth
      : (sp.hab === 'terrestre' ? 1.0 : 0.8);
    const terrestriality = Number.isFinite(+p.terrestriality) ? +p.terrestriality
      : (sp.hab === 'terrestre' ? 1 : 0);
    const vars = {
      ln_mass: lnMass, trof: guild, hab_breadth: habBreadth, terrestriality: terrestriality
    };
    const add = function (k, v) {
      if (v != null && Number.isFinite(+v)) vars[k] = +v;
    };
    const get = function (k, alt) {
      if (Number.isFinite(+p[k])) return +p[k];
      if (alt) return safeLog(p[alt]);
      return null;
    };
    add('diet_breadth', p.diet_breadth);
    add('ln_home', get('ln_home', 'home_km2'));
    add('ln_group_size', get('ln_group_size', 'group_size'));
    add('ln_gr_area', get('ln_gr_area', 'gr_area_km2'));
    add('ln_dens_n', get('ln_dens_n', 'dens_n_km2'));
    add('ln_litter', get('ln_litter', 'litter'));
    add('ln_long_m', get('ln_long_m', 'long_m'));
    add('ln_mat', get('ln_mat', 'mat_d'));
    add('ln_ibi', get('ln_ibi', 'ibi_d'));
    add('ln_neo', get('ln_neo', 'neo_g'));
    add('ln_wean', get('ln_wean', 'wean_d'));
    add('ln_gestation', get('ln_gestation', 'gestation_d'));
    add('ln_litters_year', get('ln_litters_year', 'litters_year'));
    add('ln_disp_age', get('ln_disp_age', 'disp_age_d'));
    add('precip_mm', p.precip_mm);
    add('temp_c', p.temp_c);
    add('aet_mm', p.aet_mm);
    add('pet_mm', p.pet_mm);
    vars.ln_mass_sq = lnMass * lnMass;
    if (vars.ln_home != null) vars.ln_home_sq = vars.ln_home * vars.ln_home;
    if (vars.precip_mm != null) vars.precip_mm_sq = vars.precip_mm * vars.precip_mm;
    if (vars.temp_c != null) vars.temp_c_sq = vars.temp_c * vars.temp_c;
    if (vars.ln_home != null) vars.mass_home = lnMass * vars.ln_home;
    if (vars.temp_c != null) vars.mass_temp = lnMass * vars.temp_c;
    if (vars.precip_mm != null) vars.mass_precip = lnMass * vars.precip_mm;
    (model && model.numericas || []).forEach(function (t) {
      if (!Object.prototype.hasOwnProperty.call(vars, t.var)) {
        vars[t.var] = t.imputacao != null ? +t.imputacao : +t.media;
      }
    });
    return vars;
  }

  function predictDispersalAgeDays(sp) {
    const p = sp.pantheria || {};
    const observed = Number.isFinite(+p.ln_disp_age) ? Math.exp(+p.ln_disp_age)
      : (Number.isFinite(+p.disp_age_d) ? +p.disp_age_d : null);
    const m = (AMZ.modelos || {}).dispersao_mamiferos;
    let pred = null;
    if (m && m.modelo && String(sp.classe || '') === 'Mammalia') {
      const vars = traitVars(sp, m.modelo);
      pred = Math.exp(linearModelValue(m.modelo, vars, {}, 'dispersao_mamiferos'));
    }
    const v = observed != null ? observed : pred;
    return v != null && Number.isFinite(v) ? clamp(v, 1, 3650) : null;
  }

  // Distância máxima: Santini et al. (2013), Tabela 2. Não é o ln_disp do
  // PanTHERIA (esse é idade de dispersão). O corpo e o home range entram em kg
  // e km², respectivamente. Para não-mamíferos, a equação corpo-massa de
  // Santini é usada como prior cross-taxon explícito; não é um ajuste próprio
  // para aves, répteis ou anfíbios.
  function predictDispersalKm(sp) {
    const classe = String(sp.classe || '');
    const mass = Math.max(0.001, +sp.Mkg || 0.05);
    // Morcegos (Mammalia + VOO) usam a equação de Santini para mamífero
    // pequeno (~0,4–1 km), mas o alcance real de voo é dezenas de km —
    // insuficiente para chegar a outra mancha. Aplicamos um piso de 30 km
    // antes de qualquer outra equação (aves e demais mamíferos voadores).
    if (classe === 'Mammalia' && String(sp.MEC || '').toUpperCase() === 'VOO') {
      return clamp(Math.max(30, 20 * Math.pow(mass, 0.05)), 30, 500);
    }
    const dm = (AMZ.modelos || {}).dispersao_max;
    if (dm && dm.equacoes) {
      const p = sp.pantheria || {};
      const home = Number.isFinite(+p.home_km2) && +p.home_km2 > 0 ? +p.home_km2
        : (Number.isFinite(+p.ln_home) ? Math.exp(+p.ln_home) : null);
      const guild = Number.isFinite(+sp.guild) ? +sp.guild : (+p.trof || 2);
      const e = dm.equacoes;
      let km;
      if (classe === 'Mammalia' && guild === 3 && e.max_carnivoro) {
        km = (+e.max_carnivoro.cf || 1.22) * 34.81 * Math.pow(mass, 0.63);
      } else if (classe === 'Mammalia' && home != null && home > 0 && e.max_corpo_home) {
        km = (+e.max_corpo_home.cf || 1.13) * 13.11 * Math.pow(mass, 0.34) * Math.pow(home, 0.27);
      } else if (e.max_corpo) {
        km = (+e.max_corpo.cf || 1.14) * 5.97 * Math.pow(mass, 0.60);
      }
      if (Number.isFinite(km)) {
        // Santini ajusta mamíferos com dados de dispersão NATAL. Aplicada a
        // uma ave de 20 g, devolve <1 km — mediana natal, não alcance de
        // voo/migração. Para não-mamíferos, o alcance máximo inclui voo de
        // fuga e migração, 10-100× maior (ver Jahn et al. 2010; Wikelski
        // et al. 2003 para aves, e literatura de répteis/anfíbios).
        if (classe !== 'Mammalia') {
          const floor = classe === 'Aves' ? 100
            : (classe === 'Reptilia' ? 5 : (classe === 'Amphibia' ? 2 : 5));
          km = Math.max(km, floor);
        }
        // Teto por MEC: Santini max_corpo_home com CF=1,13 extrapola para
        // home ranges grandes (onça: 692 km, puma: 524 km). Jaguar real
        // dispersa ≤300 km; tamanduá ≤30; sucuri ≤20. Caps:
        const mecCap = String(sp.MEC || '').toUpperCase();
        // Teto de dispersão alinhado à validação e a Santini et al. (2013):
        // LENTO (tamanduá, bicho-preguiça) não deve passar de 20 km; REFUGIO
        // (sucuri) não deve passar de 30 km. Os valores anteriores (30/50)
        // faziam a validação marcar DISP_OUT e superestimavam o alcance.
        const cap = mecCap === 'VOO' ? 2000
          : (mecCap === 'AQUATICO' ? 2000
          : (mecCap === 'CURSORIAL' ? 300
          : (mecCap === 'ARBORICOLA' ? 50
          : (mecCap === 'REFUGIO' ? 30
          : (mecCap === 'LENTO' ? 20
          : (mecCap === 'ABRIGO' ? 30 : 20))))));
        km = Math.min(km, cap);
        return clamp(km, 0.01, 2000);
      }
    }
    return clamp(DISPERSAO_KM[sp.MEC] || 10, 0.05, 2000);
  }

  // Distância mediana: equação Med-BS da Tabela S4 de Santini et al. (2013).
  // É usada como escala do kernel, não como alcance máximo. A mesma equação
  // corpo-massa é aplicada como prior aos não-mamíferos.
  function predictMedianDispersalKm(sp) {
    const maxKm = predictDispersalKm(sp);
    const mass = Math.max(0.001, +sp.Mkg || 0.05);
    const dm = (AMZ.modelos || {}).dispersao_max || {};
    const e = dm.equacoes || {};
    const p = sp.pantheria || {};
    const home = Number.isFinite(+p.home_km2) && +p.home_km2 > 0 ? +p.home_km2
      : (Number.isFinite(+p.ln_home) ? Math.exp(+p.ln_home) : null);
    let med;
    if (String(sp.classe || '') === 'Mammalia' && home != null && home > 0 && e.mediana_home) {
      med = Math.pow(10, 0.69) * Math.pow(home, 0.50);
    } else {
      med = Math.pow(10, 0.22) * Math.pow(mass, 0.64);
    }
    // A alometria corpo-massa de Santini produz medianas muito baixas para
    // aves pequenas (<0,5 km). A literatura de dispersão natal em aves de
    // sub-bosque tropical mostra medianas ~0,8 km. Aplicamos um piso de
    // 0,5 km apenas à mediana (o máximo continua vindo de Santini).
    // A alometria corpo-massa de Santini produz medianas muito baixas para
    // aves pequenas. A literatura de dispersão natal em aves de sub-bosque
    // tropical mostra mediana ~800 m (Van Houtan et al. 2012; ~90% < 1,5 km).
    // Aplicamos um piso de 0,8 km apenas à mediana (o máximo continua de Santini).
    if (String(sp.classe || '') === 'Aves') med = Math.max(med, 0.8);
    return clamp(Math.min(med, maxKm), 0.01, 2000);
  }

  function vitalRate(sp, key, field) {
    const p = sp.pantheria || {};
    const ipm = AMZ.modelos.ipm || {};
    const m = ipm[key];
    if (!m || !m.modelo) return null;
    const vars = traitVars(sp, m.modelo);
    const pred = linearModelValue(m.modelo, vars, {}, 'ipm_' + key);
    const observed = Number.isFinite(+p[field]);
    let raw = observed ? +p[field] : pred;
    // O modelo é bom dentro da faixa de treino. Para ordens com poucos
    // registros (Chiroptera, Cetacea), a previsão pode cair fora do intervalo
    // observado da própria ordem. Nesse caso usamos a mediana observada da
    // ordem em PanTHERIA, não um valor inventado.
    const order = String(sp.ordem || sp.order || '');
    const prior = (((ipm.priors_ordem || {})[order] || {})[m.alvo || '']) || null;
    if (!observed && prior && (raw < prior.p05 || raw > prior.p95)) raw = prior.p50;
    // PanTHERIA: longevidade em meses; maturidade e IBI em dias.
    let years = Math.exp(raw);
    if (key === 'ln_longevidade') years /= 12;
    else if (key === 'ln_maturidade' || key === 'ln_ibi') years /= 365;
    return Math.max(0.05, years);
  }

  function climateSuitFor(sp, ctx) {
    const p = sp.pantheria || {};
    const par = (((AMZ.modelos || {}).estresse || {}).parametros) || {};
    // PanTHERIA grava temp_c em décimos de °C (ex.: 236,85 = 23,685 °C).
    // O valor bruto não pode ser usado como Topt em °C.
    const tOpt = Number.isFinite(+p.temp_c)
      ? (+p.temp_c / 10)
      : +sucessaoParam('temp_otima_c', 26);
    const sigma = Math.max(0.5, +par.sigma_temp_c || 5);
    const normal = (ctx && ctx.normal) || (ctx && ctx.cur) || {};
    const actual = (ctx && ctx.actual) || normal;
    const tBase = Number.isFinite(+normal.tmed) ? +normal.tmed : tOpt;
    const tNow = Number.isFinite(+actual.tmed) ? +actual.tmed : tBase;
    // A adequação de base (usada em K_eff) é climática, não meteorológica: uma
    // única onda de calor/seca não pode reduzir a capacidade de suporte por 10
    // anos. O estresse do ano corrente é calculado à parte e alimenta o
    // deslocamento (saída da mancha), não um desconto permanente em K.
    const tempSuitBase = Math.exp(-0.5 * Math.pow((tBase - tOpt) / sigma, 2));
    const aquatic = isAquatic(sp);
    // O estresse térmico do ano é a anomalia em relação à climatologia local,
    // não a diferença absoluta para um "Topt" global. Usar T absoluto fazia
    // espécies observadas na Amazônia com Topt temperado (ex.: Canis lupus)
    // ficarem com 2% de adequação o ano inteiro. Ref=p90 e escala=p90-p50 das
    // anomalias de 9.180 localidade-ano-mês da série do dashboard.
    const tempAnom = tNow - tBase;
    const tAnomRef = +par.temp_anom_ref_c || 1.429;
    const tAnomScale = Math.max(0.1, +par.temp_anom_scale_c || 1.576);
    const tempSuitNow = aquatic
      ? 1
      : Math.exp(-Math.max(0, tempAnom - tAnomRef) / tAnomScale);
    const vpdAnom = Math.max(0, +(ctx && ctx.vpdAnom) || 0);
    const vpdRef = +par.vpd_anom_ref_kpa || 0.406;
    const vpdScale = Math.max(0.05, +par.vpd_anom_scale_kpa || 0.426);
    // VPD do ar não é estresse direto para espécies aquáticas; a seca
    // (déficit hídrico) ainda pode baixar o nível dos rios.
    const vpdSuit = aquatic ? 1 : Math.exp(-Math.max(0, vpdAnom - vpdRef) / vpdScale);
    const defAnom = Math.max(0, +(ctx && ctx.deficitAnom) || 0);
    const defRef = +par.deficit_anom_ref_mm || 98.7;
    const defScale = Math.max(1, +par.deficit_anom_scale_mm || 98.7);
    const droughtSuit = 1 / (1 + Math.max(0, defAnom - defRef) / defScale);
    // Cada termo é "castigado" pela anomalia do ano, mas a multiplicação dos
    // três pode levar K_eff a 2–4% do K0 num único ano de seca (2024 El Niño).
    // Pisar cada fator em 0.40 e o produto em 0.30 evita que uma anomalia
    // isolada (VPD alto, seca, calor) zere a capacidade de suporte.
    // Num ano normal (anomalias < p90) o produto fica próximo de 1.
    const tS = Math.max(0.40, tempSuitNow);
    const vS = Math.max(0.40, vpdSuit);
    const dS = Math.max(0.40, droughtSuit);
    const climateSuit = aquatic
      ? clamp(tS * dS, 0.30, 1)
      : clamp(tS * vS * dS, 0.30, 1);
    // K0 é a densidade OBSERVADA na mancha: ela já incorpora o clima local
    // realizado. Usar a diferença entre a temperatura normal e um "Topt"
    // global reduzia K de espécies observadas no local (ex.: Canis lupus,
    // Topt temperado, Amazônia 29 °C) para 2% e as extinguia sem fogo. O
    // clima entra como anomalia do ano (estresse/deslocamento), não como
    // desconto permanente em K.
    const climateBase = 1;
    return {
      tempSuit: tempSuitNow, tempSuitBase: tempSuitBase,
      vpdSuit: vpdSuit, droughtSuit: droughtSuit,
      climateSuit: climateSuit, climateBase: climateBase,
      stress: 1 - climateSuit,
      // Deslocamento combina temperatura, VPD e seca; para espécies aquáticas
      // o VPD e a temperatura do ar não entram, mas a seca fluvial entra.
      displacement: 1 - Math.min(tempSuitNow, vpdSuit, droughtSuit), tempOpt: tOpt
    };
  }

  function animalMetrics(sp, ctx, fire, spread) {
    if (!sp || sp.tipo === 'planta') return null;
    const mass = Math.max(0.001, +sp.Mkg || 0.05);
    const lnMass = Math.log(mass);
    const classe = String(sp.classe || sp.grupo || '');
    const mec = sp.MEC || 'CURSORIAL';
    AMZ.traitUsage.bmr++;
    AMZ.traitUsage.density++;
    const fid = predictFIDv2(sp, ctx);
    let bmr;
    if (classe === 'Mammalia') {
      bmr = Math.exp(modelValue(AMZ.modelos.respiracao.modelo, { ln_mass: lnMass }, 'respiracao'));
    } else {
      bmr = Math.exp(4.5 + 0.70 * lnMass);
    }
    let litter;
    if (classe === 'Mammalia' && AMZ.modelos.ninhada && AMZ.modelos.ninhada.modelo) {
      const vars = traitVars(sp, AMZ.modelos.ninhada.modelo);
      const pred = Math.exp(linearModelValue(AMZ.modelos.ninhada.modelo, vars, {}, 'ninhada'));
      litter = sp.ninhada != null ? +sp.ninhada : pred;
    } else if (sp.ninhada != null) {
      litter = +sp.ninhada;
    } else {
      // Não-mamíferos: alometria de fecundidade por classe, em vez de 2,5
      // uniforme (que achatava de anfíbios com milhares de ovos a
      // psitacídeos com 2). A ordem entra porque psitacídeos, rapinantes
      // e urubus têm postura fixa baixa.
      const massN = Math.max(0.001, +sp.Mkg || 0.05);
      if (classe === 'Aves') {
        const ordem = String(sp.ordem || '');
        if (/Psittaciformes|Accipitriformes|Strigiformes|Cathartiformes/i.test(ordem)) {
          litter = 2;
        } else if (/Anseriformes|Galliformes/i.test(ordem)) {
          litter = Math.max(3, Math.min(12, 8 * Math.pow(mass, -0.10)));
        } else {
          litter = Math.max(1, Math.min(8, 3 * Math.pow(mass, -0.10)));
        }
      } else if (classe === 'Reptilia') {
        const ordem = String(sp.ordem || '');
        if (/Squamata/i.test(ordem)) {
          litter = Math.max(2, Math.min(30, 6 * Math.pow(mass, -0.15)));
        } else {
          litter = Math.max(2, Math.min(30, 5 * Math.pow(mass, -0.10)));
        }
      } else if (classe === 'Amphibia') {
        litter = Math.max(20, Math.min(5000, 500 * Math.pow(mass, -0.20)));
      } else {
        litter = 2.5;
      }
    }
    const capMax = (classe === 'Amphibia') ? 5000 : (classe === 'Reptilia' ? 100 : 12);
    litter = clamp(litter, 1, capMax);
    let density = +sp.densidade_ind_km2 || 0;
    if (!density) {
      if (classe === 'Mammalia' && AMZ.modelos.densidade && AMZ.modelos.densidade.modelo) {
        const vars = traitVars(sp, AMZ.modelos.densidade.modelo);
        density = Math.exp(linearModelValue(AMZ.modelos.densidade.modelo, vars, {}, 'densidade'));
      } else {
        // Alometria de densidade (Damuth 1981, ~M^-0.75 com offset). A versão
        // anterior (12·M^-0.30, teto 80) subestimava pequenos vertebrados:
        // roedores e lagartos amazônicos têm 100-1000 ind/km², enquanto top
        // predators ficam em 0,01-1 ind/km². O teto anterior de 80 achatava a
        // pirâmide trófica e escondia predadores. Agora o teto é 400 para
        // pequenos (mass<100g) e cai para 20 em mass>100kg.
        const coef = 45;
        density = clamp(coef * Math.pow(Math.max(0.001, mass), -0.55), 0.05, 400);
      }
    }
    const escape = escapeFor(fid, fire, sp, { mass: mass }, spread);
    const phys = firePhysics(fire, spread);
    // Calibração Jolly et al. (2021): a mortalidade direta média é ~3% (IC 1-9%),
    // e apenas a severidade afeta o resultado. Quem escapa da frente também
    // evita parte da exposição à fumaça, por isso a dose efetiva é ponderada
    // pela fração que não escapou. Sem esse fator, a mortalidade subia para
    // ~28% em fogo leve e ~63% em severo — 10-20× acima do observado.
    const smoke = smokeMortality(SMOKE_SENS[mec] != null ? SMOKE_SENS[mec] : 0.5,
      phys.smokeDose * (1 - escape));
    const surviveFire = clamp(escape * (1 - smoke), 0, 0.99);
    const perdaNinho = sucessaoParam('perda_ninho_fogo', {});
    const nestBase = perdaNinho[mec] != null ? perdaNinho[mec] : 0.4;
    const nestLoss = clamp(nestBase * (0.40 + 0.60 * fire.sevP), 0, 1);
    const dispersalKm = predictDispersalKm(sp);
    const medianDispKm = predictMedianDispersalKm(sp);
    const dispersalAgeDays = predictDispersalAgeDays(sp);
    const rangeKm = AMZ.espRangeKm[binomial(sp.nome)] || AMZ.espRangeKm[normName(sp.nome)] || null;
    // Propensão a sair é um prior por modo de movimento; a distância máxima
    // entra no kernel de chegada, não na decisão de sair.
    // `MIG[mec] || 0.12` transformava AQUATICO (valor 0) em 0.12 porque 0
    // é falsy. Isso fazia cetáceos "migrarem" 20 km por rota de fogo
    // terrestre. O `!= null` preserva o zero intencional.
    const migBase = (MIG[mec] != null) ? MIG[mec] : 0.12;
    const mig = (mec === 'AQUATICO') ? 0 : clamp(migBase, 0.01, 0.95);
    // Escala do kernel = máximo entre a mediana de dispersão natal
    // (Santini Med-BS/Med-HR) e a escala de fuga por MEC. Sem a segunda
    // parcela, aves pequenas (mediana ~0,8 km) tinham exp(-20/0.8) ≈ 0 e
    // nenhuma chegava a 20 km, mesmo podendo voar 100+ km.
    const escala = Math.max(0.05, medianDispKm, ESCAPE_KM[mec] || 5);
    const climate = climateSuitFor(sp, ctx);
    const longevidade = vitalRate(sp, 'ln_longevidade', 'ln_long');
    const maturidade = vitalRate(sp, 'ln_maturidade', 'ln_mat');
    const ibi = vitalRate(sp, 'ln_ibi', 'ln_ibi');
    const speed = speedFor(sp, { mass: mass }, fire, spread);
    const refuge = refugeFor(sp, fire);
    AMZ.traitUsage.smoke++;
    return {
      mass: mass, fid: fid, bmr: bmr, litter: litter, density: density,
      escape: escape, surviveFire: surviveFire, nestLoss: nestLoss,
      smokeDose: phys.smokeDose, smokeMortality: smoke,
      durationSec: phys.durationSec, speed: speed, refuge: refuge,
      offspringSurv: litter * (1 - nestLoss), mec: mec, classe: classe,
      dispersalKm: dispersalKm, medianDispKm: medianDispKm, dispersalAgeDays: dispersalAgeDays,
      rangeKm: rangeKm, mig: mig, escala: escala,
      longevidade: longevidade, maturidade: maturidade, ibi: ibi,
      climateSuit: climate.climateSuit, climateBase: climate.climateBase,
      stress: climate.stress,
      displacement: climate.displacement, tempOpt: climate.tempOpt
    };
  }

  /* ------------------------------------------------------------- forecast UI */
  function renderHeroStats() {
    const e = q('amzHeroStats');
    if (!e) return;
    const nLoc = Object.keys(AMZ.locais).length;
    const nMan = Object.keys(AMZ.manchas).length;
    const nFab = Object.keys(AMZ.manchas).filter(function (k) { return mancha(k).fabrica; }).length;
    e.innerHTML = '<span class="amz-hero-chip"><b>' + nLoc + '</b> localidades</span>'
      + '<span class="amz-hero-chip"><b>' + nMan + '</b> manchas ativas</span>'
      + '<span class="amz-hero-chip"><b>' + AMZ.nEspeciesUnicas + '</b> espécies únicas</span>'
      + '<span class="amz-hero-chip"><b>' + nFab + '</b> de fábrica</span>';
  }

  function forecastFor(key) {
    const m = mancha(key) || mancha(AMZ.forecastKey) || mancha(AMZ.origem);
    if (!m) return null;
    const ctx = buildContext(m.local_id);
    const fire = predictFire(ctx, m);
    let nextRain = null;
    ctx.rain.forEach(function (r) { if (!nextRain && (r.mm >= 1 || r.p >= 0.5)) nextRain = r; });
    return { m: m, ctx: ctx, fire: fire, nextRain: nextRain };
  }

  function renderForecast() {
    const f = forecastFor(AMZ.forecastKey);
    if (!f) return;
    AMZ.lastForecast = f;
    const m = f.m, ctx = f.ctx, fire = f.fire, loc = ctx.loc;
    const title = q('amzForecastTitle');
    if (title) {
      title.innerHTML = '<div><b>' + esc(loc.nome) + ' · ' + esc(m.tag) + '</b>'
        + '<span class="amz-chip ' + (m.fabrica ? 'ok' : '') + '">' + (m.fabrica ? 'fábrica' : 'sua mancha') + '</span>'
        + '<span class="amz-chip">' + esc(loc.uf) + '</span>'
        + '<span class="amz-chip">' + fmtArea(m.area_km2) + '</span></div>'
        + '<small>' + esc(loc.bioma) + ' · ' + esc(loc.tipo) + ' · ' + (+loc.n_especies || 0) + ' espécies registradas</small>';
    }
    const nextTxt = f.nextRain ? ('D+' + f.nextRain.d) : ('sem chuva ≥1 mm em 15d');
    const deficit = ctx.deficit90;
    const resumo = q('amzResumo');
    if (resumo) {
      resumo.innerHTML = [
        card('Seca acumulada', num(deficit, 0) + ' mm', 'déficit hídrico 90 dias'),
        card('Próxima chuva', nextTxt, f.nextRain ? (num(f.nextRain.mm, 1) + ' mm previstos') : 'clima seco'),
        card('Chuva 15 dias', num(ctx.fwd15, 0) + ' mm', 'acumulado D+1 a D+15'),
        card('Risco de fogo', pct(fire.risk), 'P(severo) ' + pct(fire.sevP)),
        card('Área prevista', fmtArea(fire.area), (fire.severe ? 'SEVERO' : 'SIMPLES') + ' · bioma'),
        card('Área na mancha', fmtArea(fire.areaMancha), 'alocação espacial'),
        card('Recorrência UF', fire.recorrencia && fire.recorrencia.mediana_anos != null
          ? num(fire.recorrencia.mediana_anos, 0) + ' anos' : '—',
          'grandes anos; não imposta na projeção')
      ].join('');
    }
    const rainTxt = q('amzRainSummary');
    if (rainTxt) {
      const wet = ctx.rain.filter(function (r) { return r.mm >= 1; }).length;
      rainTxt.innerHTML = '<b>Chuva:</b> ' + (f.nextRain ? 'a próxima chuva relevante é em <b>D+' + f.nextRain.d + '</b>.' : 'nenhuma chuva relevante nos próximos 15 dias.')
        + ' <b>' + wet + ' dias</b> com pelo menos 1 mm. '
        + 'Seca de 90 dias: <b>' + num(deficit, 0) + ' mm</b>; dias secos no mês: <b>' + num(ctx.cur.dias_secos, 0) + '</b>.';
    }
    if (typeof barras === 'function' && q('amzChuva')) {
      const maxv = Math.max(1, Math.max.apply(null, ctx.rain.map(function (r) { return r.mm; })) * 1.15);
      barras('amzChuva', ctx.rain.map(function (r) { return 'D+' + r.d; }), [
        { v: ctx.rain.map(function (r) { return r.mm; }), n: 'mm', c: '#4ea8ff' }
      ], maxv, true);
    }
    const chuvaTxt = q('amzChuvaTxt');
    if (chuvaTxt) {
      chuvaTxt.innerHTML = ctx.rain.slice(0, 8).map(function (r) {
        return '<span class="amz-chip">D+' + r.d + ' · ' + r.mm.toFixed(1) + ' mm · ' + Math.round(r.p * 100) + '%</span>';
      }).join('') + '<div class="amz-note">Equações v5 (P, mm e horas) para D+1 a D+15.</div>';
    }
    const inputs = q('amzModelInputs');
    if (inputs) {
      inputs.innerHTML = 'Chuva antecedente 10/30/60/90: <b>' + num(ctx.vars.chuva_ant_10, 0) + ' / ' + num(ctx.vars.chuva_ant_30, 0)
        + ' / ' + num(ctx.vars.chuva_ant_60, 0) + ' / ' + num(ctx.vars.chuva_ant_90, 0) + ' mm</b> · '
        + 'API <b>' + num(ctx.vars.api_fim, 0) + '</b> · dias secos <b>' + num(ctx.cur.dias_secos, 0) + '</b> · '
        + 'UR <b>' + num(ctx.cur.ur, 0) + '%</b> · VPD <b>' + num(ctx.cur.vpd, 2) + '</b> · '
        + 'ETo mensal <b>' + num(ctx.cur.et0_mes, 0) + ' mm</b> · umidade do solo <b>'
        + num(0.12 + 0.42 * (+ctx.cur.p_chuva), 2) + '</b>';
    }
    const note = q('amzPrevisaoNota');
    if (note) {
      const rec = fire.recorrencia;
      const recTxt = rec && rec.mediana_anos != null
        ? (' Recorrência observada de grandes anos de fogo na UF: <b>' + num(rec.mediana_anos, 0)
          + ' anos</b> (intervalos ' + (rec.intervalos_anos || []).join(', ')
          + '; anos ' + (rec.anos_grandes || []).join(', ') + ').')
        : '';
      note.innerHTML = 'Seca = soma do déficit (ETo − chuva) dos últimos 3 meses. '
        + 'Risco de fogo = 55% da posição da área prevista frente ao percentil 75 histórico + 45% da probabilidade de fogo severo. '
        + 'Área e severidade vêm dos modelos DataForge (INPE AQ1KM); a área por UF usa o modelo hierárquico com intercepto aleatório por UF. '
        + recTxt + ' <b>Essa recorrência é descritiva e não agenda fogo futuro na projeção.</b>';
    }
    renderHeroStats();
  }

  function renderAll() {
    syncControls();
    renderHeroStats();
    renderForecast();
    renderLocTable();
  }

  /* ------------------------------------------------------------- simulation */
  function scheduleSimulation() {
    if (!AMZ.booted || !AMZ.modelos) return;
    clearTimeout(AMZ.simTimer);
    AMZ.simTimer = setTimeout(function () { runSimulation(false); }, 220);
  }

  function sucessaoParam(key, fallback) {
    const p = (AMZ.modelos.sucessao || {}).parametros || {};
    AMZ.successionUsage[key] = (AMZ.successionUsage[key] || 0) + 1;
    return p[key] != null ? p[key] : fallback;
  }

  function limiar(key, fallback) {
    const l = (AMZ.modelos.limiares || {});
    AMZ.limitUsage[key] = (AMZ.limitUsage[key] || 0) + 1;
    return l[key] != null ? l[key] : fallback;
  }

  function plantTraits(sp) {
    const meta = (AMZ.tracosPlantas || {}).meta || {};
    const defs = meta.medianas || {};
    const key = binomial(sp && sp.nome);
    const t = ((AMZ.tracosPlantas || {}).especies || {})[key] || {};
    AMZ.traitUsage.plants++;
    return {
      bark_mm: Math.max(0.1, +t.bark_mm || +defs.bark_mm || 3),
      wood_density: Math.max(0.05, +t.wood_density || +defs.wood_density || 0.6),
      dbh_cm: Math.max(0.5, +t.dbh_cm || +defs.dbh_cm || 24),
      resprout: clamp(+t.resprout != null ? +t.resprout : (+defs.resprout || 0.5), 0, 1),
      seed_bank: clamp(+t.seed_bank != null ? +t.seed_bank : (+defs.seed_bank || 0.4), 0, 1),
      fonte_casca: t.fonte_casca || 'mediana global',
      fonte_madeira: t.fonte_madeira || 'mediana global',
      fonte_dbh: t.fonte_dbh || 'mediana Yasuni',
      fonte_rebrota: t.fonte_rebrota || 'prior por família',
      fonte_semente: t.fonte_semente || 'prior por família'
    };
  }

  // Física do fogo para a mancha: tempo de residência da frente (s) e dose de
  // fumaça adimensional. A dose combina área queimada e tempo de residência,
  // ambos normalizados por medianas calculadas com as manchas reais.
  function firePhysics(fire, spread) {
    const f = fire || {};
    const fuel = f.fuel || MODEL['transicao'];
    const ros = Math.max(0.0001, +((spread || {}).ros) || 5.65);
    const tResSec = 60 * Math.max(0.01, +fuel.prof || 0.3) / ros;
    const area = Math.max(0, +f.areaMancha || 0);
    const refs = AMZ.fireRefs || { areaKm2: 1, durationSec: 10 };
    const areaSat = area / (area + Math.max(0.01, +refs.areaKm2 || 1));
    const durSat = tResSec / (tResSec + Math.max(0.1, +refs.durationSec || 10));
    const smokeDose = clamp((+f.sevP || 0) * areaSat * durSat, 0, 1);
    return {
      ros: ros, durationSec: tResSec, areaSat: areaSat, durSat: durSat,
      smokeDose: smokeDose, wind: +((spread || {}).wind) || 0
    };
  }

  function smokeMortality(sens, dose) {
    return clamp(1 - Math.exp(-clamp(sens, 0, 1) * clamp(dose, 0, 1)), 0, 1);
  }

  function plantSurvival(sp, fire, spread) {
    const t = plantTraits(sp);
    const pm = (AMZ.modelos || {}).planta_fogo || {};
    const c = pm.coeficientes || {};
    const sevRaw = +(fire && fire.sevP);
    const sev = clamp(Number.isFinite(sevRaw) ? sevRaw : 0, 0, 1);
    // Logística ajustada à FTM (10_planta_fogo.py): P(morte) =
    // sigmoid(b0 + b1*ln(DBH) + b2*CVS). A FTM não tem espessura de casca;
    // casca/madeira/rebrota ficam descritivas em vez de pesos multiplicativos
    // arbitrários. DBH vem do Yasuni quando existe; senão, mediana medida.
    const dbh = Math.max(0.5, +t.dbh_cm || +pm.dbh_mediana_cm || 24);
    const eta = (+pm.intercepto || 0)
      + (+c.ln_dbh || 0) * Math.log(dbh)
      + (+c.cvs || 0) * sev;
    const pDead = 1 / (1 + Math.exp(-clamp(eta, -30, 30)));
    return clamp(1 - pDead, 0, 0.999);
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

  function isPlantSpecies(sp) {
    return !!sp && (sp.tipo === 'planta' || (!sp.MEC && !sp.Mkg));
  }

  function massOf(sp) {
    return Math.max(0.001, +((sp || {}).Mkg) || 0.05);
  }

  // Efeito de uma chegada sobre uma residente. Separa competição, predação e
  // herbivoria de alimento novo: uma presa que chega pode AUMENTAR o K da
  // residente predadora, enquanto um competidor reduz. A força é um índice
  // mecanístico (massa, guilda, habitat e estabelecimento), não consumo
  // observado. A decisão final usa o estabelecimento esperado do migrante.
  function interactionEffect(residentSp, arrivalSp) {
    const zero = { competition: 0, predation: 0, herbivory: 0, food: 0, kind: null, strength: 0 };
    if (!residentSp || !arrivalSp) return zero;
    const rPlant = isPlantSpecies(residentSp);
    const aPlant = isPlantSpecies(arrivalSp);
    const habMatch = (residentSp.hab && arrivalSp.hab && residentSp.hab === arrivalSp.hab) ? 1 : 0.55;
    if (rPlant) {
      if (!aPlant && +arrivalSp.guild === 1) {
        const v = clamp(0.55 * habMatch, 0, 1);
        return { competition: 0, predation: 0, herbivory: v, food: 0, kind: 'herbivoria', strength: v };
      }
      return zero;
    }
    if (aPlant) {
      if (+residentSp.guild === 1) {
        const v = clamp(0.45 * habMatch, 0, 1);
        return { competition: 0, predation: 0, herbivory: 0, food: v, kind: 'alimento', strength: v };
      }
      return zero;
    }
    if (isAquatic(residentSp) !== isAquatic(arrivalSp)) return zero;
    const mr = massOf(residentSp), ma = massOf(arrivalSp);
    const ratio = ma / mr;
    const opt = 0.1, sigma = 1.2;
    const sel = Math.exp(-0.5 * Math.pow((Math.log(ratio) - Math.log(opt)) / sigma, 2));
    const rPred = isActivePredator(residentSp);
    const aPred = isActivePredator(arrivalSp);
    if (rPred && !aPred && +arrivalSp.guild < 3 && ratio >= 0.005 && ratio <= 0.8) {
      const v = clamp(sel * (0.55 + 0.45 * habMatch), 0, 1);
      return { competition: 0, predation: 0, herbivory: 0, food: v, kind: 'alimento', strength: v };
    }
    if (aPred && !rPred && +residentSp.guild < 3 && ratio >= 1.25) {
      const selPrey = Math.exp(-0.5 * Math.pow((Math.log(1 / ratio) - Math.log(opt)) / sigma, 2));
      const v = clamp(selPrey * (0.55 + 0.45 * habMatch), 0, 1);
      return { competition: 0, predation: v, herbivory: 0, food: 0, kind: 'predacao', strength: v };
    }
    const ov = nicheOverlap(residentSp, arrivalSp);
    const sameGuild = +residentSp.guild > 0 && +residentSp.guild === +arrivalSp.guild;
    const v = clamp(ov * (sameGuild ? 0.75 : 0.35), 0, 1);
    if (v > 0) return { competition: v, predation: 0, herbivory: 0, food: 0, kind: 'competicao', strength: v };
    return zero;
  }

  // Cadeia de Markov de recuperação da vegetação. O fogo inicial escolhe o
  // estado (solo exposto se severo, regeneração se simples); não há fogo
  // futuro imposto. As transições vêm de 1/recuperação_anos.
  function markovFood(role, t, ctx, fire) {
    if (role !== 'origem') return 1;
    const mk = AMZ.modelos.markov || {};
    const tipo = (ctx && ctx.loc && ctx.loc.tipo) || 'transicao';
    const tr = (mk.transicoes || {})[tipo] || (mk.transicoes || {}).transicao;
    if (!tr || !Array.isArray(tr.P)) {
      const recMap = sucessaoParam('recuperacao_vegetal_anos', {});
      const recYears = Math.max(1, +recMap[tipo] || 8);
      return 0.35 + 0.65 * Math.min(1, t / recYears);
    }
    AMZ.successionUsage.markov = (AMZ.successionUsage.markov || 0) + 1;
    let dist = fire && fire.severe ? [1, 0, 0] : [0, 1, 0];
    for (let y = 0; y < t; y++) {
      const nd = [0, 0, 0];
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) nd[j] += dist[i] * (+tr.P[i][j] || 0);
      }
      dist = nd;
    }
    const food = tr.alimento || [0.15, 0.55, 1.0];
    return clamp(dist[0] * (+food[0] || 0) + dist[1] * (+food[1] || 0) + dist[2] * (+food[2] || 0), 0.02, 1);
  }

  // Resposta funcional de Holling tipo II e índices mecanísticos de predação,
  // competição e capacidade de suporte. N_presas usa densidades PanTHERIA/GBIF;
  // não é consumo observado, é um proxy explícito.
  //
  // Predação: kill_ij = BMR_j / (7 kJ/g * 1000 * massa_i), com seletividade
  // log-normal em torno de presa ~10% da massa do predador. O risco anual é
  // 1 - exp(-365 * pressão / densidade_i), sem piso arbitrário.
  //
  // Competição: C_i = C_intra + C_inter + C_food. C_intra é a densidade
  // relativa da própria espécie; C_inter é a soma das sobreposições de nicho
  // ponderadas pela densidade relativa; C_food é 1 - alimento disponível.
  // K_eff = K0 * alimento * clima / (1 + C_inter + C_food).
  //
  // Um guild 3 nem sempre é predador ativo: urubus são carniceiros e cetáceos
  // são aquáticos. Ambos entram na lista de espécies, mas não devem gerar
  // risco de predação para a comunidade terrestre.
  function isActivePredator(sp) {
    if (!sp || sp.tipo === 'planta') return false;
    if (+sp.guild !== 3) return false;
    const niche = String(((sp.avonet || {}).trophic_niche) || '').toLowerCase();
    if (niche.indexOf('scaveng') >= 0) return false;
    return true;
  }
  function isAquatic(sp) {
    return String((sp || {}).MEC || '').toUpperCase() === 'AQUATICO';
  }

  function sameRealm(a, b) {
    return isAquatic(a.sp) === isAquatic(b.sp);
  }
  function hollingFor(speciesList, ctx, fire, spread, areaKm2) {
    const area = Math.max(0, +areaKm2 || 0);
    const rows = (speciesList || []).map(function (sp) {
      const isPlant = sp.tipo === 'planta' || (!sp.MEC && !sp.Mkg);
      const met = isPlant ? null : animalMetrics(sp, ctx, fire, spread);
      return {
        sp: sp, isPlant: isPlant, met: met,
        density: met ? Math.max(0, +met.density || 0) : 0,
        guild: isPlant ? 0 : +(sp.guild || 2),
        predator: isActivePredator(sp), aquatic: isAquatic(sp),
        mass: Math.max(0.001, +sp.Mkg || 1)
      };
    });
    const burned = fire && (+fire.sevP > 0 || fire.severe);
    const foodBase = burned ? markovFood('origem', 0, ctx, fire) : 1;
    // Holling II para carnívoros. Carniceiros também recebem f: ele entra como
    // proxy de carcaça disponível, mas não geram risco de predação ativa.
    rows.forEach(function (r) {
      if (r.isPlant || r.guild !== 3) return;
      const prey = rows.filter(function (p) {
        return !p.isPlant && p !== r && p.guild < 3 && sameRealm(r, p)
          && p.mass >= r.mass * 0.005 && p.mass <= r.mass * 0.8;
      });
      const N = prey.reduce(function (a, p) { return a + p.density; }, 0);
      const K = median(prey.map(function (p) { return p.density; })) || 1;
      r.preyN = N;
      r.K = K;
      // Ausência de presas NA LISTA não é evidência de fome zero: a espécie
      // foi observada na mancha, então há presas não amostradas. Usar f=0
      // zerava K e extinguia carnívoros residentes em 1-2 anos.
      r.foodData = prey.length > 0;
      r.f = r.foodData ? clamp(N / (N + K), 0, 1) : 1;
    });
    // Competição e K efetivo. A densidade relativa é densidade_i / soma das
    // densidades DO MESMO REINO, não da comunidade inteira: um golfinho não
    // compete com árvores nem com roedores terrestres.
    //
    // K0 vem do modelo de densidade (densidade observada). Essa densidade já
    // embute a competição média da comunidade; usar C_inter absoluto em
    // 1/(1+C) reduziria K para ~50% mesmo numa mancha intacta. Por isso a
    // competição entra como excesso sobre a mediana DO MESMO REINO: a mancha
    // observada fica no seu K realizado, e só a competição acima do padrão
    // (ou a pressão de migrantes, aplicada depois) reduz K.
    rows.forEach(function (r) {
      if (r.isPlant) return;
      r.sumRealm = Math.max(0.0001, rows.reduce(function (a, o) {
        return a + ((!o.isPlant && sameRealm(r, o)) ? o.density : 0);
      }, 0));
      let inter = 0;
      rows.forEach(function (o) {
        if (o === r || o.isPlant || !sameRealm(r, o)) return;
        inter += nicheOverlap(r.sp, o.sp) * clamp(o.density / r.sumRealm, 0, 1);
      });
      r.inter = clamp(inter, 0, 1);
    });
    const medianInter = function (aquatic) {
      return median(rows.filter(function (r) {
        return !r.isPlant && !!r.aquatic === !!aquatic;
      }).map(function (r) { return +r.inter || 0; })) || 0;
    };
    const interRefAquatic = medianInter(true);
    const interRefTerrestrial = medianInter(false);
    rows.forEach(function (r) {
      if (r.isPlant) {
        // Plantas não têm Holling tipo II, mas participam da competição por
        // espaço/luz e do estresse climático (abertura de dossel + seca).
        // Sem isso, a projeção de plantas ficava neutra (K0=0, Keff=0) e o
        // status mostrava "estável" mesmo com seca de 96%. O K0 vem da
        // densidade por hectare do catálogo; sem ela, usa 100 ind/km² (1
        // ind/ha) como default conservador.
        let plantInter = 0;
        rows.forEach(function (o) {
          if (!o.isPlant || o === r) return;
          plantInter += nicheOverlap(r.sp, o.sp);
        });
        const nOtherPlant = rows.filter(function (o) { return o.isPlant && o !== r; }).length;
        const meanInter = nOtherPlant > 0 ? plantInter / nOtherPlant : 0;
        const climate = climateSuitFor(r.sp, ctx);
        const food = burned ? markovFood('origem', 0, ctx, fire) : 1;
        let density = +((r.sp || {}).densidade_ind_ha) || 0;
        if (density > 0) density = density * 100;
        else density = 100;
        r.food = food; r.foodComp = 1 - food;
        r.intra = 0;
        r.inter = meanInter;
        r.interExcess = 0;
        r.interRef = 0;
        r.competition = meanInter + (1 - food);
        r.climateSuit = climate.climateSuit;
        r.climateBase = climate.climateSuit;
        r.stress = climate.stress;
        r.K0 = density;
        // Mesmo piso do animal: clima×competição não pode reduzir K abaixo
        // de 55% do K0 em mancha preservada (fogo entra via food).
        const plantClimateFactor = Math.max(0.55, climate.climateSuit / (1 + meanInter));
        r.Keff = density * food * plantClimateFactor;
        r.K0abs = density * area;
        r.Kabs = r.Keff * area;
        return;
      }
      const rel = clamp(r.density / r.sumRealm, 0, 1);
      const inter = clamp(+r.inter || 0, 0, 1);
      const interRef = r.aquatic ? interRefAquatic : interRefTerrestrial;
      const interExcess = Math.max(0, inter - interRef);
      let food;
      if (r.guild === 3) {
        // Com presas amostradas, f é a resposta funcional; sem presas na
        // lista, a presença observada da espécie implica presas disponíveis.
        food = r.foodData ? clamp(+r.f || 0, 0, 1) : 1;
      } else {
        // Fogo e vegetação terrestre não reduzem o alimento de espécies
        // aquáticas.
        food = r.aquatic ? 1 : clamp(foodBase, 0, 1);
      }
      const foodComp = 1 - food;
      const intra = rel;
      const competition = clamp(intra + inter + foodComp, 0, 5);
      const climateSuit = clamp(r.met ? r.met.climateSuit : 1, 0.02, 1);
      // `climateBase = 1` era hardcoded: o estresse exibido (1 - climateSuit)
      // chegava a 96% mas não mexia em K_eff, e a população persistia mesmo
      // sob seca extrema. Agora K_eff usa a anomalia do ano: anos normais
      // (anomalia < p90) mantêm climateSuit=1 e K_eff=K0; anos extremos
      // reduzem K_eff proporcionalmente. K0 continua sendo a densidade
      // observada em condição média, então não há dupla contagem.
      const climateBase = r.met ? clamp(r.met.climateSuit, 0.02, 1) : 1;
      const K0 = r.density;
      // O alimento já entra no numerador. Colocá-lo também como (1-food) no
      // denominador descontava a mesma escassez duas vezes e derrubava aves
      // comuns para ~6% de K depois de fogo severo.
      //
      // Piso em 0.55 no componente clima×competição. Um ano de El Niño
      // (set/2024 em Manaus: 280 mm de déficit de 3 meses) não pode reduzir
      // K de uma espécie observada pelo GBIF a 30% do K0: se ela está lá, é
      // porque a capacidade realizada está perto do K0. O fogo (food) fica
      // de fora do piso — pós-fogo pode cair abaixo, como esperado.
      const climateFactor = Math.max(0.55, climateBase / (1 + interExcess));
      const Keff = K0 * food * climateFactor;
      r.food = food; r.foodComp = foodComp; r.intra = intra; r.inter = inter;
      r.interExcess = interExcess; r.interRef = interRef;
      r.competition = competition; r.climateSuit = climateSuit;
      r.climateBase = climateBase;
      r.stress = 1 - climateSuit;
      r.K0 = K0; r.Keff = Keff; r.K0abs = K0 * area; r.Kabs = Keff * area;
    });
    // Predação mecanística, incluindo predadores maiores que a própria presa.
    const pp = ((AMZ.modelos || {}).predacao || {}).parametros || {};
    const energyKjG = Math.max(0.1, +pp.energia_presa_kj_g || 7.0);
    const optFrac = Math.max(0.001, +pp.massa_presa_otima_frac || 0.1);
    // Sigma 1.2 alarga a seletividade, reduzindo a pressão sobre uma única
    // presa e evitando que o risco sature em 97,8% no P99.
    const sigma = Math.max(0.05, +pp.sigma_ln_massa || 1.2);
    // A taxa de predação em primatas tropicais é ~6,7% ao ano (Neotrópicos) e
    // ~7,2% em áreas com onças (Wright et al. 2009). O P99 de 97,8% era
    // irreal. Limiar 0,60 evita a saturação, mantendo risco alto para presas
    // pequenas sem extinguir a população.
    const limiar = Math.max(0.01, +pp.limiar_risco || 0.60);
    // Eficiência trófica ~10% (Lindeman): a biomassa de predadores não pode
    // ser maior que a fração de biomassa de presas que o sistema sustenta.
    // Sem esse balanço, densidades previstas por traços (não censos) geravam
    // pressão de predação impossível e risco de 99% para morcegos.
    const trophicEff = Math.max(0.01, +pp.eficiencia_trofica || 0.10);
    const animalRows = rows.filter(function (r) { return !r.isPlant; });
    rows.forEach(function (r) {
      if (r.isPlant) { r.trophicScale = 1; return; }
      const same = animalRows.filter(function (o) { return sameRealm(r, o); });
      const preyMass = same.reduce(function (a, o) {
        return a + (o.guild >= 3 ? 0 : o.density * o.mass);
      }, 0);
      const predMass = same.reduce(function (a, o) {
        return a + (o.predator ? o.density * o.mass : 0);
      }, 0);
      r.trophicScale = (predMass > 0 && preyMass > 0)
        ? clamp(trophicEff * preyMass / predMass, 0.01, 1)
        : 1;
    });
    rows.forEach(function (r, i) { r.idx = i; });
    // Seletividade por massa: pico em presas ~10% da massa do predador. A
    // normalização usa max(1, soma), não a soma: se há muitas presas, a
    // pressão total é dividida entre elas; se há uma única presa fora do
    // ótimo (ex.: Inia > Sotalia), ela NÃO recebe 100% da pressão. Normalizar
    // pela soma dava risco 99% e extinção falsa de golfinhos.
    rows.filter(function (c) { return c.predator; }).forEach(function (c) {
      c.sel = rows.map(function (r) {
        if (r === c || r.isPlant || r.guild >= 3 || !sameRealm(c, r)) return 0;
        const ratio = Math.log(r.mass / c.mass);
        return Math.exp(-0.5 * Math.pow((ratio - Math.log(optFrac)) / sigma, 2));
      });
      const sum = c.sel.reduce(function (a, v) { return a + v; }, 0);
      c.selNorm = c.sel.map(function (v) { return v / Math.max(1, sum); });
    });
    rows.forEach(function (r) {
      // Plantas e predadores não entram como presas do modelo: a lista de
      // presas do Holling já usa guild < 3, mas o risco aceitava qualquer
      // guild e fazia Inia (121 kg) predar Sotalia (43 kg), derrubando o
      // golfinho a ~1,5% em 3 anos sem observação de predação entre cetáceos.
      if (r.isPlant || r.guild >= 3) { r.risk = 0; return; }
      let pressure = 0;
      rows.forEach(function (c) {
        if (c === r || !c.predator || !sameRealm(c, r)) return;
        if (c.mass <= r.mass * 1.2) return;
        const kill = Math.max(0, +((c.met || {}).bmr || 0) / (energyKjG * 1000 * r.mass));
        pressure += kill * c.density * clamp(+c.f || 0, 0, 1) * (+c.trophicScale || 1)
          * nicheOverlap(r.sp, c.sp) * (+c.selNorm[r.idx] || 0);
      });
      r.risk = r.density > 0
        ? clamp(1 - Math.exp(-365 * pressure / Math.max(r.density, 0.01)), 0, limiar)
        : 0;
    });
    const out = {};
    rows.forEach(function (r) {
      out[binomial(r.sp.nome)] = {
        f: +r.f || 0, preyN: +r.preyN || 0, K: +r.K || 0,
        foodData: !!r.foodData, aquatic: !!r.aquatic,
        risk: r.isPlant ? 0 : (+r.risk || 0), guild: r.guild,
        food: +r.food || 0, foodComp: +r.foodComp || 0,
        intra: +r.intra || 0, inter: +r.inter || 0,
        interExcess: +r.interExcess || 0, interRef: +r.interRef || 0,
        competition: +r.competition || 0, climateSuit: +r.climateSuit || 1,
        climateBase: +r.climateBase || 1,
        stress: +r.stress || 0, K0: +r.K0 || 0, Keff: +r.Keff || 0,
        K0abs: +r.K0abs || 0, Kabs: +r.Kabs || 0
      };
    });
    return out;
  }

  // Competição de uma espécie que ainda não é residente (migrante). Não há
  // C_intra; entram C_inter (sobreposição com residentes) e C_food (alimento).
  function competitionForSpecies(sp, rows, ctx, fire) {
    const target = { sp: sp };
    const sumD = Math.max(0.0001, (rows || []).reduce(function (a, r) {
      return a + ((!r.isPlant && sameRealm(target, r)) ? r.density : 0);
    }, 0));
    let inter = 0;
    (rows || []).forEach(function (o) {
      if (!o || o.isPlant || !sameRealm(target, o)) return;
      inter += nicheOverlap(sp, o.sp) * clamp(o.density / sumD, 0, 1);
    });
    inter = clamp(inter, 0, 1);
    const burned = fire && (+fire.sevP > 0 || fire.severe);
    let food = (isAquatic(sp) ? 1 : (burned ? markovFood('origem', 0, ctx, fire) : 1));
    if (+sp.guild === 3) {
      const prey = (rows || []).filter(function (p) {
        return !p.isPlant && sameRealm(target, p) && p.guild < 3 &&
          p.mass >= (+sp.Mkg || 1) * 0.005 && p.mass <= (+sp.Mkg || 1) * 0.8;
      });
      const N = prey.reduce(function (a, p) { return a + p.density; }, 0);
      const K = median(prey.map(function (p) { return p.density; })) || 1;
      // Sem presas amostradas, a presença do predador implica presas
      // disponíveis; f=0 aqui impedia qualquer estabelecimento.
      food = prey.length ? (N > 0 ? clamp(N / (N + K), 0, 1) : 0) : 1;
    }
    return clamp(inter + (1 - clamp(food, 0, 1)), 0, 5);
  }

  function dominantEigenvalue(A) {
    const n = A.length;
    let v = new Array(n).fill(1 / n);
    let lam = 1;
    for (let it = 0; it < 80; it++) {
      const nv = new Array(n).fill(0);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) nv[i] += A[i][j] * v[j];
      }
      const s = nv.reduce(function (a, x) { return a + x; }, 0);
      if (!(s > 0)) return { lambda: 0, stable: v };
      lam = s;
      v = nv.map(function (x) { return x / s; });
    }
    return { lambda: lam, stable: v };
  }

  // IPM determinístico de 5 classes de tamanho. A matriz combina
  // sobrevivência, crescimento e fecundidade derivados de PanTHERIA; o fogo
  // inicial atua por classe via FID previsto para a massa da classe.
  function ipmProject(item, role, N0, ctx, predBase, competition, spread, fire, applyFire) {
    const ipm = AMZ.modelos.ipm || {};
    const sizes = Array.isArray(ipm.tamanhos_rel) ? ipm.tamanhos_rel : [0.10, 0.30, 0.60, 0.90, 1.00];
    const n = sizes.length;
    const met = item.met || {};
    const holl = item.holling || {};
    const longevidade = Math.max(0.5, +met.longevidade || 8);
    const maturidade = Math.max(0.25, +met.maturidade || 1.5);
    const ibi = Math.max(0.25, +met.ibi || 1.5);
    const offspring = Math.max(0, +met.offspringSurv || 1);
    // O markovFood em t=0 (pós-fogo) devolve 0,55 (regeneração). Se usar esse
    // valor fixo na matriz do IPM por 10 anos, o λ dos morcegos e das
    // espécies de vida longa cai a 0,5-0,7 (97 spp com λ<1). A vegetação
    // recupera nos 10 anos seguintes; a média projetada fica ~0,85. Piso em
    // 0,75 é conservador (permite algum estresse) e evita o colapso
    // artificial de quem se alimenta de insetos/folhas.
    const foodFactor = clamp(holl.food != null
      ? Math.max(0.75, +holl.food)
      : (+holl.guild === 3 ? +holl.f || 0 : 1), 0, 1);
    // K0 é a densidade observada: já inclui a predação de fundo. Aplicar
    // novamente o risco aos residentes os extinguia em 1-2 anos (morcegos,
    // por exemplo) mesmo sem migrantes. O risco explícito vale para quem
    // chega/sai da mancha após o fogo (origem e migrantes).
    const explicitRisk = role === 'residente' ? 0 : clamp(+holl.risk || 0, 0, 1);
    const riskFactor = clamp(1 - explicitRisk, 0, 1);
    const climateFactor = clamp(holl.climateSuit != null ? +holl.climateSuit : 1, 0, 1);
    // Competição local entra na capacidade de suporte (Beverton-Holt); o
    // fator 1/(1+C) é apenas o indicador exibido, não um desconto duplicado.
    const comp = clamp(+competition || 0, 0, 5);
    const compFactor = 1 / (1 + comp);
    // Capacidade relativa: K_eff/K0. A competição e o alimento entram no
    // equilíbrio (Beverton-Holt), não como um desconto duplicado nas taxas.
    // O teto 1,5 permite o subsídio de presas novas para uma residente
    // predadora; o piso continua permitindo colapso por competição/predição.
    const Krel = (+holl.K0 > 0)
      ? clamp((+holl.Keff || 0) / +holl.K0, 0.001, 1.5)
      : 1;
    const s = [], g = [], f = [];
    // Um IPM de 5 classes com reprodução só na última exige ~4 transições
    // até a primeira cria. Espécies que maturam em <=1,5 ano (morcegos,
    // pequenos roedores) ficavam presas nesse atraso: 4 anos de maturação
    // artificial, λ cai para ~0,49, 166 mamíferos iam a extinção em 10 anos
    // por artefato do modelo. A tentativa anterior de distribuir fecundidade
    // entre classes não funcionou porque a matriz só somava f[n-1]; a
    // correção estrutural é deixar a maturação rápida "pular" as classes
    // intermediárias: em 1 passo o recém-nascido vira adulto (como na
    // biologia real, em que morcegos reproduzem no 1º ano de vida).
    // Chiroptera (VOO) tem maturidade ainda mais precoce (3–12 meses) e
    // IBI ~1 ano; por isso o limiar de fastMature sobe para 2,0 em VOO.
    const fastMature = met.mec === 'VOO' ? maturidade <= 2.0 : maturidade <= 1.5;
    // fTotal=20 com matriz de passo único gera λ=√(f·s)≈4,1 — nenhum mamífero
    // cresce 4,4×/ano (max real ~2,5 para voles). Cap em 8 limita λ_max a
    // ~2,7 sem penalizar os pequenos roedores reais (que têm f~6-10).
    // Morcegos pequenos têm ninhada 1 e IBI ~1 ano; com cap 8 o λ fica
    // abaixo de 1 por artefato. Em VOO o cap sobe para 12, compatível com
    // a biologia de Chiroptera (PanTHERIA: maturidade precoce e IBI curto).
    const fCap = met.mec === 'VOO' ? 12 : 8;
    const fTotal = clamp((offspring / ibi) * foodFactor, 0, fCap);
    for (let i = 0; i < n; i++) {
      const z = +sizes[i] || 0.5;
      s[i] = clamp(Math.exp(-1 / (longevidade * (0.4 + 0.6 * z))) * riskFactor, 0, 0.99);
      // fastMature: g=1 força o pulo para adulto em 1 passo; a matriz
      // abaixo trata o pulo como A[n-1][i] em vez de A[i+1][i]. Espécies
      // de maturação lenta mantêm a progressão normal por classes.
      g[i] = fastMature
        ? (i < n - 1 ? 1 : 0)
        : (i < n - 1 ? clamp(1 / Math.max(1, maturidade / 4), 0.02, 0.90) : 0);
      f[i] = i === n - 1 ? fTotal : 0;
    }
    const A = [];
    for (let i = 0; i < n; i++) A.push(new Array(n).fill(0));
    for (let i = 0; i < n; i++) {
      A[i][i] += s[i] * (1 - g[i]);
      if (fastMature && i < n - 1) {
        // Maturação rápida: recém-nascido (classe 1) vai direto para adulto.
        A[n - 1][i] += s[i] * g[i];
      } else if (i + 1 < n) {
        A[i + 1][i] += s[i] * g[i];
      }
    }
    A[0][n - 1] += f[n - 1];
    const eig = dominantEigenvalue(A);
    const evento0 = applyFire ? 'fogo inicial' : 'sem fogo inicial';
    const fogo = fire || (AMZ.lastSim && AMZ.lastSim.fire) || { sevP: 0, severe: false };
    const phys = firePhysics(fogo, spread);
    const smokeStages = [];
    const fireSurv = sizes.map(function (z) {
      const mass = Math.max(0.001, (+met.mass || 1) * (+z || 1));
      const fid = predictFIDv2(item.sp, ctx, mass);
      const esc = escapeFor(fid, fogo, item.sp, { mass: mass }, spread);
      const smoke = smokeMortality(SMOKE_SENS[met.mec] != null ? SMOKE_SENS[met.mec] : 0.5,
        phys.smokeDose * (1 - esc));
      smokeStages.push(smoke);
      return clamp(esc * (1 - smoke), 0, 0.99);
    });
    const smoke = smokeStages.reduce(function (a, x) { return a + x; }, 0) / Math.max(1, smokeStages.length);
    let N = eig.stable.map(function (x, i) { return x * (applyFire ? fireSurv[i] : 1); });
    let total = N.reduce(function (a, x) { return a + x; }, 0);
    if (!(total > 0) || !(N0 > 0)) {
      return {
        model: 'IPM', anos: 10, vals: [0].concat(new Array(10).fill(0)),
        eventos: [{ ano: 0, texto: evento0 }], exclusionYear: 0,
        growth: Math.log(Math.max(0.01, eig.lambda)), mortality: 1 - s.reduce(function (a, x) { return a + x; }, 0) / n,
        competition: comp, competitionEffect: compFactor, fireSurv: 0, predation: 0, role: role,
        lambda: eig.lambda, stage: eig.stable, fireSurvStage: fireSurv, N0: N0,
        climateSuit: climateFactor,
        climateBase: +(holl.climateBase != null ? holl.climateBase : climateFactor),
        stress: 1 - climateFactor, food: foodFactor,
        K0: +holl.K0 || 0, Keff: +holl.Keff || 0, Kabs: +holl.Kabs || 0, Krel: Krel,
        fireScenario: !!AMZ.fireScenario, fireInterval: +AMZ.fireInterval || 5
      };
    }
    N = N.map(function (x) { return x * N0 / total; });
    const vals = [1];
    const eventos = [{ ano: 0, texto: evento0 }];
    // N0 baixo só é extinção no ano 0 quando o fogo inicial realmente age.
    // Para migrantes, N0 é a chance de estabelecer, não sobrevivência ao fogo.
    let ext = (applyFire && N0 < 0.01) ? 0 : null;
    for (let t = 1; t <= 10; t++) {
      // Depois da extinção a população é 0 por definição. O loop antigo
      // continuava empilhando 0,005, 0,002… em vals[t], o que fazia o
      // gráfico "descer devagar" depois de já ter cruzado 1% e contradizia
      // o rótulo de exclusão. Uma vez extinta, a espécie não volta.
      if (ext != null && t >= ext) {
        vals.push(0);
        continue;
      }
      const nv = new Array(n).fill(0);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) nv[i] += A[i][j] * N[j];
      }
      let tot = nv.reduce(function (a, x) { return a + x; }, 0);
      // Beverton-Holt explícito: N_(t+1) = A N_t / (1 + max(0,λ-1)·N_t/K_rel).
      // Em N/K_rel=1 o crescimento líquido é zero; não há teto arbitrário nem
      // população negativa.
      const dd = 1 / (1 + Math.max(0, eig.lambda - 1) * Math.max(0, tot) / Krel);
      N = nv.map(function (x) { return x * dd; });
      if (AMZ.fireScenario && AMZ.fireInterval > 0 && t % AMZ.fireInterval === 0) {
        N = N.map(function (x, i) { return x * fireSurv[i]; });
        eventos.push({ ano: t, texto: 'fogo futuro (cenário)' });
      }
      tot = N.reduce(function (a, x) { return a + x; }, 0);
      const relN = Math.max(0, tot);
      vals.push(+(N0 > 0 ? relN / N0 : 0).toFixed(4));
      if (ext == null && relN < 0.01) {
        ext = t;
        eventos.push({ ano: t, texto: 'exclusão' });
      }
    }
    return {
      model: 'IPM', anos: 10, vals: vals, eventos: eventos, exclusionYear: ext,
      growth: Math.log(Math.max(0.01, eig.lambda)),
      mortality: 1 - s.reduce(function (a, x) { return a + x; }, 0) / n,
      competition: comp, competitionEffect: compFactor,
      fireSurv: fireSurv.reduce(function (a, x) { return a + x; }, 0) / n,
      predation: role === 'residente' ? 0 : clamp(+holl.risk || 0, 0, 1),
      role: role, lambda: eig.lambda, stage: eig.stable,
      fireSurvStage: fireSurv, N0: N0, longevity: longevidade, maturity: maturidade, ibi: ibi,
      climateSuit: climateFactor,
      climateBase: +(holl.climateBase != null ? holl.climateBase : climateFactor),
      stress: 1 - climateFactor, food: foodFactor,
      K0: +holl.K0 || 0, Keff: +holl.Keff || 0, Kabs: +holl.Kabs || 0, Krel: Krel,
      competitionParts: {
        intra: +holl.intra || 0, inter: +holl.inter || 0, food: +holl.foodComp || 0
      },
      fireScenario: !!AMZ.fireScenario, fireInterval: +AMZ.fireInterval || 5,
      smokeDose: phys.smokeDose, smokeMortality: smoke, durationSec: phys.durationSec
    };
  }

  function routeFor(src, dst) {
    const ctx = buildContext(src.local_id);
    const fire = predictFire(ctx, src);
    const spread = predictSpread(ctx, fire, src, dst);
    return { ctx: ctx, fire: fire, spread: spread };
  }

  // Medianas de área queimada e tempo de residência calculadas com todas as
  // manchas carregadas. São usadas apenas para normalizar a dose de fumaça,
  // não para impor fogo. Se o cálculo falhar, mantém referências conservadoras.
  function computeFireRefs() {
    const areas = [], durations = [];
    Object.keys(AMZ.manchas).forEach(function (k) {
      const m = AMZ.manchas[k];
      if (!m || !m.local_id) return;
      try {
        const ctx = buildContext(m.local_id);
        const fire = predictFire(ctx, m);
        const spread = predictSpread(ctx, fire, m, m);
        const fuel = fire.fuel || MODEL['transicao'];
        const ros = Math.max(0.0001, +spread.ros || 5.65);
        areas.push(Math.max(0, +fire.areaMancha || 0));
        durations.push(60 * Math.max(0.01, +fuel.prof || 0.3) / ros);
      } catch (e) {}
    });
    const a = areas.filter(function (x) { return x > 0; });
    const d = durations.filter(function (x) { return x > 0; });
    AMZ.fireRefs = {
      areaKm2: a.length ? median(a) : 1,
      durationSec: d.length ? median(d) : 10
    };
  }

  function countStatuses(itens) {
    return {
      todos: itens.length,
      chegou: itens.filter(function (x) { return x.status === 'chegou'; }).length,
      talvez: itens.filter(function (x) { return x.status === 'talvez'; }).length,
      ficou: itens.filter(function (x) { return x.status === 'ficou'; }).length,
      perdido: itens.filter(function (x) { return x.status === 'perdido'; }).length,
      foraAlcance: itens.filter(function (x) { return x.leave > 0 && x.canReach === false; }).length,
      morto: itens.filter(function (x) { return x.status === 'morto'; }).length,
      cond: itens.filter(function (x) { return x.status === 'cond'; }).length,
      planta: itens.filter(function (x) { return x.isPlant; }).length
    };
  }

  async function runSimulation(scroll) {
    if (!AMZ.modelos) return;
    const simStatus = q('amzSimStatus');
    if (simStatus) simStatus.textContent = 'Calculando...';
    let srcKey = AMZ.origem;
    let dstKey = AMZ.mode === 'global' ? globalDestinationKey() : AMZ.destino;
    if (AMZ.mode === 'global' && dstKey) AMZ.destino = dstKey;
    const src = mancha(srcKey), dst = mancha(dstKey);
    if (!src) {
      if (simStatus) simStatus.textContent = 'Escolha uma mancha de origem.';
      return;
    }
    if (!dst) {
      if (simStatus) simStatus.textContent = 'Escolha uma mancha de destino.';
      return;
    }
    await ensureLocalLoaded(src.local_id);
    if (dst.local_id !== src.local_id) await ensureLocalLoaded(dst.local_id);

    const route = routeFor(src, dst);
    const ctx = route.ctx, fire = route.fire, spread = route.spread;
    const same = keyOf(src) === keyOf(dst);
    // Animais fogem CONTRA o vento (upwind), enquanto o fogo se espalha A
    // FAVOR do vento. O fator de chegada ao destino deve usar o alinhamento
    // INVERSO do fogo: destino upwind (a salvo) recebe mais migrantes;
    // destino downwind (na direção da chama, prestes a queimar) recebe
    // menos. Antes o modelo premiava destinos que estavam queimando.
    const alignAnimalPos = same ? 0 : clamp((1 - spread.align) / 2, 0, 1);
    const alignFactor = same ? 0 : 0.5 + 0.5 * alignAnimalPos;
    const originSpecies = speciesForMancha(srcKey).filter(function (s) { return s && s.nome; });
    const destSpecies = same ? originSpecies : speciesForMancha(dstKey).filter(function (s) { return s && s.nome; });
    const destCtx = same ? ctx : buildContext(dst.local_id);
    const originHolling = hollingFor(originSpecies, ctx, fire, spread, src.area_km2);
    const destHolling = hollingFor(destSpecies, destCtx, same ? fire : { sevP: 0, severe: false }, null, dst.area_km2);

    const itens = originSpecies.map(function (sp) {
      const isPlant = sp.tipo === 'planta' || (!sp.MEC && !sp.Mkg);
      const met = isPlant ? null : animalMetrics(sp, ctx, fire, spread);
      const holl = originHolling[binomial(sp.nome)] || {};
      let survive = isPlant ? plantSurvival(sp, fire, spread) : met.surviveFire;
      // Nota: a coluna "Ninhada" mostra offspringSurv (juvenis viáveis/ano),
      // não a desova crua. Para anfíbios (500-5000 ovos) e répteis (2-30
      // ovos) a desova não é comparável a mamíferos, por isso a exibição usa
      // o recrutamento capado em 50 em vez do valor de litter. Ver renderSimTable.
      let leave = 0, reach = 0, mig = 0, escala = 0, stressMove = 0, moveProb = 0;
      let maxKm = 0, canReach = true, reachProb = 0;
      if (!isPlant && !same) {
        mig = met.mig;
        escala = met.escala;
        // Alcance máximo documentado (Santini/prior corpo-massa). A rota só
        // pode ser vencida se a distância couber nesse alcance. Isso separa
        // "saiu e não chegou" (fora de alcance) de "saiu com X% de chance"
        // (distância possível, chegada probabilística).
        maxKm = Math.max(0.05, +met.dispersalKm || +met.escala || 0);
        canReach = spread.dist <= maxKm;
        if (met.mec === 'AQUATICO' || mig === 0) {
          // Espécies aquáticas não fogem do fogo por terra. Elas mergulham
          // e ficam no rio/lagoa; a "migração" por rota de fogo não faz
          // sentido. Sem esta regra, Inia geoffrensis migrava 20 km por
          // floresta e "competia" com aves e primatas na mancha destino.
          leave = 0;
          reach = 0;
        } else {
          // Fome (1 - alimento) e estresse climático (temperatura, VPD e
          // seca) entram como uma união de probabilidades, não como pesos
          // inventados. A saída por estresse é contabilizada como
          // deslocamento para fora da rota; só a propensão basal de
          // dispersão entra no destino, para que uma seca não seja
          // convertida em pressão artificial de migrantes.
          const food = holl.food != null ? clamp(+holl.food, 0, 1) : 1;
          const foodStress = clamp(1 - food, 0, 1);
          const climateStress = clamp(+(met.displacement || 0), 0, 1);
          stressMove = clamp(1 - (1 - foodStress) * (1 - climateStress), 0, 1);
          const migBase = clamp(mig * alignFactor, 0, 1);
          moveProb = clamp(1 - (1 - migBase) * (1 - stressMove), 0, 1);
          leave = clamp(survive * moveProb, 0, survive);
          reachProb = clamp(mig * alignFactor
            * Math.exp(-spread.dist / Math.max(0.05, escala))
            * (0.5 + 0.5 * spread.risk), 0, 1);
          reach = canReach ? clamp(survive * reachProb, 0, leave) : 0;
        }
      }
      const stay = Math.max(0, survive - leave);
      const lost = Math.max(0, leave - reach);
      const dead = Math.max(0, 1 - survive);
      const reachGivenLeave = leave > 0 ? clamp(reach / leave, 0, 1) : 0;
      // Desfecho mais provável para a espécie (as probabilidades somam 1).
      const desfechos = isPlant
        ? [['morto', dead], ['ficou', stay]]
        : [['morto', dead], ['perdido', lost], ['chegou', reach], ['ficou', stay]];
      let status = desfechos.reduce(function (a, b) { return b[1] > a[1] ? b : a; })[0];
      if (!isPlant) {
        if (dead > 0.5 && dead >= Math.max(leave, stay)) status = 'morto';
        else if (leave > 0 && !canReach) status = 'perdido';
        else if (leave > 0) status = (reachGivenLeave >= 0.5 && reach > 0) ? 'chegou' : 'talvez';
        else if (survive > 0) status = 'ficou';
        else status = 'morto';
      }
      return {
        sp: sp, met: met, isPlant: isPlant, survive: survive, leave: leave, reach: reach,
        stay: stay, lost: lost, dead: dead, status: status, mig: mig, escala: escala,
        stressMove: stressMove, moveProb: moveProb,
        maxKm: maxKm, canReach: canReach, reachProb: reachProb,
        reachGivenLeave: reachGivenLeave,
        holling: holl, plantTraits: isPlant ? plantTraits(sp) : null,
        grupo: sp.grupo || sp.classe || (isPlant ? 'Plantae' : 'Animalia'),
        mec: isPlant ? '—' : (sp.MEC || 'CURSORIAL')
      };
    });

    const n = itens.length;
    const soma = function (fn) { return itens.reduce(function (a, x) { return a + fn(x); }, 0); };
    const expected = {
      stay: soma(function (x) { return x.stay; }),
      leave: soma(function (x) { return x.leave; }),
      reach: soma(function (x) { return x.reach; }),
      lost: soma(function (x) { return x.lost; }),
      dead: soma(function (x) { return x.dead; })
    };
    let counts = countStatuses(itens);

    const arrivalThreshold = clamp(+AMZ.limiarChegada, 0, 1);
    const arrivedAll = itens.filter(function (x) { return !x.isPlant && x.reach > 0; })
      .sort(function (a, b) { return b.reach - a.reach; });

    // Pressão de propágulos no destino: cada espécie que chega carrega uma
    // probabilidade, não um indivíduo. Por isso a pressão é normalizada pelo
    // tamanho da comunidade residente; antes disso, 2,5 chegadas esperadas
    // saturam 60 residentes e classificam todos como "pressionados".
    const destRows = destSpecies.map(function (sp) {
      const isPlant = sp.tipo === 'planta' || (!sp.MEC && !sp.Mkg);
      const h = destHolling[binomial(sp.nome)] || {};
      return {
        sp: sp, isPlant: isPlant, guild: isPlant ? 0 : +(sp.guild || 2),
        mass: Math.max(0.001, +sp.Mkg || 1), density: +h.K0 || 0
      };
    });
    const arrivalsAll = arrivedAll.map(function (a) {
      let overlap = 0;
      destSpecies.forEach(function (sp) {
        const ov = nicheOverlap(a.sp, sp);
        if (ov > overlap) overlap = ov;
      });
      // Beverton-Holt com competição explícita: P(estabelece) = P(chega)/(1+C).
      const comp = competitionForSpecies(a.sp, destRows, destCtx, same ? fire : { sevP: 0, severe: false });
      const establish = clamp(a.reach / (1 + comp), 0, a.reach);
      const excluded = Math.max(0, a.reach - establish);
      let statusDest = 'excluído';
      if (establish >= a.reach * 0.55) statusDest = 'estabelece';
      else if (establish >= a.reach * 0.25) statusDest = 'pressionado';
      return Object.assign({}, a, {
        overlap: overlap, competition: comp, establish: establish, excluded: excluded, statusDest: statusDest,
        holling: destHolling[binomial(a.sp.nome)] || {}
      });
    }).sort(function (a, b) { return b.establish - a.establish; });

    // O limiar é aplicado ANTES do estabelecimento, da pressão sobre K_eff,
    // do v4 e do payload da cadeia trófica. Assim, espécies abaixo do valor
    // escolhido não entram na contabilidade de chegada nem nos cálculos
    // dependentes dela; a probabilidade individual de cada espécie na tabela
    // de origem permanece intacta.
    const arrivals = arrivalsAll.filter(function (a) { return a.reach >= arrivalThreshold; });
    const nArrivalsAll = arrivalsAll.length;
    const nArrivalsExcluded = Math.max(0, nArrivalsAll - arrivals.length);
    const expectedReachAll = arrivalsAll.reduce(function (s, a) { return s + a.reach; }, 0);
    const expectedReachFiltered = arrivals.reduce(function (s, a) { return s + a.reach; }, 0);

    const expectedEstablish = arrivals.reduce(function (s, a) { return s + a.establish; }, 0);
    const residentN = Math.max(1, destSpecies.length);
    const destResidents = destSpecies.map(function (sp) {
      const isPlant = sp.tipo === 'planta' || (!sp.MEC && !sp.Mkg);
      const met = isPlant ? null : animalMetrics(sp, destCtx, same ? fire : { sevP: 0, area: 0, areaMancha: 0 }, same ? spread : null);
      let compImpact = 0, predImpact = 0, herbImpact = 0, foodImpact = 0, top = [];
      arrivals.forEach(function (a) {
        const e = interactionEffect(sp, a.sp);
        const w = clamp(+a.establish || 0, 0, 1);
        if (!e.kind || w <= 0) return;
        if (e.competition) compImpact += e.competition * w;
        if (e.predation) predImpact += e.predation * w;
        if (e.herbivory) herbImpact += e.herbivory * w;
        if (e.food) foodImpact += e.food * w;
        top.push({ nome: a.sp.nome, p: e.strength * w, kind: e.kind });
      });
      const impactScale = 1.8 / Math.sqrt(residentN);
      const pressure = clamp((compImpact + predImpact + herbImpact) * impactScale, 0, 1.5);
      const foodGain = clamp(foodImpact * impactScale, 0, 1.5);
      // O K de base é o K0 observado antes da chegada. A chegada pode reduzir
      // (competição, predação, herbivoria) ou aumentar (presa nova para uma
      // residente predadora). O status segue o efeito líquido, não só a
      // sobreposição de nicho.
      let status = 'estável';
      if (foodGain > pressure + 0.005 && foodGain > 0.005) status = 'aumenta';
      else if (pressure >= 0.28) status = 'pressionada';
      else if (pressure >= 0.18) status = 'competindo';
      const h = destHolling[binomial(sp.nome)] || {};
      // Plantas não passam pelo hollingFor (guilda 0) e ficavam com todos os
      // campos zerados — "estável" com estresse 96%. Calculamos competição
      // com outras plantas via nicheOverlap, estresse via climateSuitFor e
      // K_eff via Markov e competição. Sem isso, a comunidade vegetal de C2
      // era um painel em branco.
      let plantComp = 0, plantStress = 0, plantKeff = 0, plantClimateSuit = 1;
      if (isPlant) {
        let sumOv = 0, nOther = 0;
        destSpecies.forEach(function (o) {
          if (o === sp) return;
          const oIsPlant = isPlantSpecies(o);
          if (!oIsPlant) return;
          sumOv += nicheOverlap(sp, o);
          nOther++;
        });
        plantComp = nOther > 0 ? sumOv / nOther : 0;
        const plantClimate = climateSuitFor(sp, destCtx);
        plantStress = clamp(plantClimate.stress, 0, 1);
        plantClimateSuit = clamp(plantClimate.climateSuit, 0.02, 1);
        const plantFood = markovFood('residente', 0, destCtx, { sevP: 0, severe: false });
        plantKeff = plantFood * (1 + foodGain) / (1 + plantComp + pressure);
        // Status separa explicitamente "estresse" (seca/VPD) de "competição"
        // (migrantes + espaço). Pressão de migrantes domina; se só o estresse
        // está alto, o rótulo é "estresse", não "pressionada".
        if (foodGain > pressure + 0.005 && foodGain > 0.005) status = 'aumenta';
        else if (pressure >= 0.28) status = 'pressionada';
        else if (plantStress > 0.5) status = 'estresse';
        else if (pressure >= 0.18 || plantStress > 0.3) status = 'competindo';
        else status = 'estável';
      } else {
        // Animais residentes: mesma lógica. Um residente com predação de fundo
        // já em K0 e estresse de 96% não é "pressionado por competição"; é
        // estressado pelo clima do ano. Usamos h.stress (não hAdj.stress)
        // porque hAdj só é criado logo abaixo, e o Object.assign do ramo
        // animal não altera stress — os dois valores são idênticos.
        const animalStress = +h.stress || 0;
        if (status !== 'aumenta' && animalStress > 0.5 && pressure < 0.10 && foodGain < 0.01) status = 'estresse';
      }
      // Teto de 1,5×K0: o subsídio de presas novas pode subir K, mas não
      // ilimitadamente. É um limite de modelagem, não um valor empírico.
      const k0 = +h.K0 || 0;
      const kCap = k0 > 0 ? k0 * 1.5 : Infinity;
      const rawKeff = isPlant ? plantKeff : (+h.Keff || 0) * (1 + foodGain) / (1 + pressure);
      const rawKabs = isPlant ? plantKeff * (dst.area_km2 || 1)
        : (+h.Kabs || 0) * (1 + foodGain) / (1 + pressure);
      const k0abs = +h.K0abs || 0;
      const kAbsCap = k0abs > 0 ? k0abs * 1.5 : Infinity;
      const hAdj = Object.assign({}, h, {
        Keff: Math.min(rawKeff, kCap),
        Kabs: Math.min(rawKabs, kAbsCap),
        competition: isPlant ? plantComp + compImpact * impactScale : clamp((+h.competition || 0) + compImpact * impactScale, 0, 5),
        predation: predImpact * impactScale,
        herbivory: herbImpact * impactScale,
        foodGain: foodGain,
        stress: isPlant ? plantStress : (+h.stress || 0),
        climateSuit: isPlant ? plantClimateSuit : (+h.climateSuit || 1)
      });
      return {
        sp: sp, isPlant: isPlant, met: met, pressure: pressure, foodGain: foodGain,
        netEffect: foodGain - pressure, status: status,
        holling: hAdj, competition: +hAdj.competition || 0,
        predation: +hAdj.predation || 0, predationBackground: +h.risk || 0,
        herbivory: +hAdj.herbivory || 0,
        stress: +hAdj.stress || 0,
        Keff: +hAdj.Keff || 0, Kabs: +hAdj.Kabs || 0,
        K0: +h.K0 || 0, Kpre: +h.Keff || 0,
        climateSuit: +hAdj.climateSuit || 1,
        top: top.sort(function (a, b) { return b.p - a.p; }).slice(0, 5)
      };
    });
    const destination = destResidents.map(function (r) { return r; });

    // Camada v4: probabilidades empiricas de elo trofico forte e de declinio
    // para pares migrante-residente. Nao altera K_eff, IPM, status mecanico
    // nem a projecao de 10 anos; e um risco relativo de triagem.
    let v4Summary = null;
    if (window.InvasionV4 && window.InvasionV4.ready()) {
      const v4 = window.InvasionV4.communityRisk(arrivals, destination, {
        ctx: destCtx,
        fire: same ? fire : { sevP: 0, severe: false },
        nArrivals: arrivals.length
      });
      if (v4) {
        arrivals.forEach(function (a) {
          a.v4 = v4.byArrival[a.sp.nome] || null;
        });
        destination.forEach(function (r) {
          r.v4 = v4.byResident[r.sp.nome] || null;
        });
        v4Summary = v4.summary;
      }
    }

    AMZ.lastSim = {
      src: src, dst: dst, srcKey: srcKey, dstKey: dstKey, same: same,
      ctx: ctx, destCtx: destCtx, fire: fire, spread: spread, itens: itens, counts: counts, expected: expected,
      arrivedAll: arrivedAll, arrivalsAll: arrivalsAll, arrivals: arrivals, destResidents: destination,
      arrivalThreshold: arrivalThreshold, nArrivalsAll: nArrivalsAll, nArrivalsExcluded: nArrivalsExcluded,
      expectedReachAll: expectedReachAll, expectedReachFiltered: expectedReachFiltered,
      expectedEstablish: expectedEstablish, n: n, v4: v4Summary
    };
    // O desfecho "morto" do argmax pode ser só mortalidade inicial. Projetamos
    // sem impor fogo futuro: se N0 > 1% e a população persiste 10 anos, o
    // rótulo é "Sobrevive 10 anos"; se cruza 1%, mostramos "Morre em X anos".
    AMZ.lastSim.itens.forEach(function (x) {
      const p = projectSpecies('origem', x);
      x.exclusionYear = p.exclusionYear;
      x.projectionModel = p.model;
      x.persist10 = p.exclusionYear == null;
      if (x.status !== 'morto' && x.status !== 'cond') return;
      if (x.survive <= 0.01) x.status = 'morto';
      else if (p.exclusionYear == null) x.status = 'cond';
      else x.status = 'morto';
    });
    counts = countStatuses(AMZ.lastSim.itens);
    AMZ.lastSim.counts = counts;
    renderSimulation();
    if (simStatus) simStatus.textContent = 'Simulação concluída · ' + n + ' espécies na origem.';
    if (scroll) {
      const el = q('amzSimResumo');
      if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function renderSimulation() {
    renderSimSummary();
    renderSimRoute();
    renderSimTabs();
    renderSimTable();
    renderDestination();
    renderSimCharts();
  }

  /* ---------------------------------------------------------- limiar visual
     O limiar de exibição é só de tela. Ele não recalcula nada, não mexe no
     K_eff, no estabelecimento nem no payload da cadeia trófica: o chegante
     continua existindo na simulação e no DOM, apenas recebe .amz-oculto
     (display:none) enquanto o slider estiver acima da sua P(chegar). Ao
     baixar o slider, a linha reaparece sem nova simulação. */
  function limiarExibir() { return clamp(+AMZ.limiarExibir || 0, 0, 1); }
  function ehChegante(x) { return !!x && !x.isPlant && +x.reach > 0; }
  // O slider pode medir a probabilidade incondicional de chegar ou a
  // condicional "chegar | saiu". A incondicional é sempre menor (inclui a
  // chance de sair), então a condicional deixa o limiar em escala útil.
  function limiarNome() { return AMZ.limiarModo === 'cond' ? 'P(chegar | saiu)' : 'P(chegar)'; }
  function chegadaValor(x) {
    if (!x) return 0;
    return AMZ.limiarModo === 'cond' ? +x.reachGivenLeave || 0 : +x.reach || 0;
  }
  function chegadaVisivel(x) {
    const thr = limiarExibir();
    if (!(thr > 0)) return true;
    if (!ehChegante(x)) return true;
    return chegadaValor(x) >= thr;
  }
  function limiarModelo(s) {
    return s && s.arrivalThreshold != null ? clamp(+s.arrivalThreshold, 0, 1) : 0.01;
  }
  function limiarGrafico(s) {
    // Na métrica condicional o limiar do modelo (incondicional) não é
    // comparável: usa-se só o limiar de tela.
    return AMZ.limiarModo === 'cond' ? limiarExibir() : Math.max(limiarModelo(s), limiarExibir());
  }
  function aplicacoesExibidas(s) {
    const base = s && s.arrivalsAll && s.arrivalsAll.length ? s.arrivalsAll
      : (s && s.arrivals ? s.arrivals : []);
    return base.filter(function (a) {
      return (AMZ.limiarModo === 'cond' || a.reach >= limiarModelo(s)) && chegadaVisivel(a);
    });
  }
  function redrawLimiarVisual() {
    const nome = q('amzExibirChegantesNome');
    if (nome) nome.textContent = limiarNome();
    renderSimTabs();
    renderSimTable();
    renderDestination();
    renderSimCharts();
  }

  function renderSimSummary() {
    const s = AMZ.lastSim;
    const e = q('amzSimResumo');
    if (!s || !e) return;
    const n = Math.max(1, s.n);
    const d = s.ctx.loc.nome + ' ' + s.dst.tag;
    const arrivalThreshold = s.arrivalThreshold != null ? s.arrivalThreshold : 0.01;
    const nArrivalsAll = s.nArrivalsAll != null ? s.nArrivalsAll : s.arrivals.length;
    const nArrivalsExcluded = s.nArrivalsExcluded != null ? s.nArrivalsExcluded : 0;
    const reachCounted = s.expectedReachFiltered != null ? s.expectedReachFiltered : s.expected.reach;
    const animals = s.itens.filter(function (x) { return !x.isPlant && x.holling; });
    const avgH = function (k) {
      return animals.length ? animals.reduce(function (a, x) { return a + (+x.holling[k] || 0); }, 0) / animals.length : 0;
    };
    const cards = [
      card('Origem do fogo', (AMZ.locais[s.src.local_id] || {}).nome + ' ' + s.src.tag, s.n + ' espécies na mancha'),
      card('Sobrevivência ao fogo', pct(1 - s.expected.dead / n, 0), 'N0 médio; não é persistência'),
      card('Morte no fogo', pct(s.expected.dead / n, 0), 'mortalidade imediata esperada'),
      card('Saída da mancha', pct(s.expected.leave / n, 0), 'probabilidade esperada'),
      card('Chegadas contabilizadas', pct(reachCounted / n, 0), 'P(chegar) ≥ ' + pct(arrivalThreshold) + ' · ' + s.arrivals.length + ' de ' + nArrivalsAll + ' spp. · ' + d),
      card('Saíram com chance', s.counts.talvez + '/' + n, 'distância dentro do alcance; P(chegar) condicional'),
      card('Fora de alcance', s.counts.foraAlcance + '/' + n, 'saiu, mas não chegou'),
      card('Saída sem chegada', pct(s.expected.lost / n, 0), 'inclui fora de alcance e chegada probabilística não realizada'),
      card('Persistem 10 anos', s.itens.filter(function (x) { return x.persist10; }).length + '/' + n, 'N/K > 1% e sem extinção'),
      card('K efetivo médio', num(avgH('Keff'), 2), 'ind/km² após competição e clima'),
      card('Predação média', pct(avgH('risk')), 'risco anual mecanístico'),
      card('Competição média', num(avgH('competition'), 2), 'intra + inter + alimento'),
      card('Estresse médio', pct(avgH('stress')), 'temperatura, VPD e seca'),
      card('Destino', s.dst.tag + ' · ' + (AMZ.locais[s.dst.local_id] || {}).uf, num(s.spread.dist, 0) + ' km · ' + (s.same ? 'mesma mancha' : 'rota do fogo'))
    ];
    if (s.v4) {
      cards.push(card('Elo forte v4', s.v4.nLinkAlto + '/' + s.v4.nPares,
        'pares com P ≥ 50% · máx. ' + pct(s.v4.maxLink)));
      cards.push(card('Declínio v4', s.v4.nNegAlto + '/' + s.v4.nPares,
        'pares com P ≥ 50% · máx. ' + pct(s.v4.maxNeg)));
    }
    e.innerHTML = cards.join('');
    const info = q('amzOrigemInfo');
    if (info) info.textContent = s.counts.todos + ' espécies · clique para abrir a projeção de 10 anos';
    const nota = q('amzSimNota');
    if (nota) {
      nota.innerHTML = '<b>Como ler:</b> os cartões somam <b>probabilidades esperadas</b>; as abas classificam cada espécie pelo '
        + '<b>desfecho condicional</b>. A coluna <b>N0</b> é a fração que sobrevive ao fogo inicial e a coluna <b>Morre no fogo</b> é 1 − N0. '
        + 'Se N0 &gt; 1% e a projeção de 10 anos não extingue a espécie, o rótulo é <b>“Sobrevive 10 anos · N0 x%”</b>, mesmo que a morte no fogo seja o desfecho mais provável. '
        + 'A aba <b>“Morte certa / extinção”</b> só recebe N0 ≤ 1% ou extinção projetada; se a projeção cruza 1%, a situação mostra <b>“Morre em X anos · N0 x%”</b>. '
        + '<b>Limiar de chegada:</b> só espécies com <b>P(chegar) ≥ ' + pct(arrivalThreshold) + '</b> entram na contagem de chegadas, no estabelecimento, no K_eff e na cadeia trófica. '
        + 'Neste cenário, <b>' + num(reachCounted, 1) + ' chegadas contabilizadas</b> e <b>' + num(s.expectedEstablish, 1)
        + ' estabelecimentos esperados</b> em <b>' + s.arrivals.length + ' de ' + nArrivalsAll + '</b> espécies com P(chegar) &gt; 0. '
        + (nArrivalsExcluded > 0
          ? nArrivalsExcluded + ' espécie(s) ficaram abaixo do limiar e não contribuem para esses cálculos; elas continuam visíveis na tabela de origem com a marca <b>fora</b>. '
          : 'Todas as espécies com P(chegar) &gt; 0 entram nos cálculos. ')
        + 'A situação <b>“Saiu · X% de chance de chegar”</b> (azul) só aparece quando a distância da rota cabe no alcance máximo; '
        + 'se não cabe, é <b>“Saiu, mas não chegou · fora de alcance”</b>. '
        + (AMZ.fireScenario
          ? '<b>Cenário ativo:</b> fogo futuro a cada ' + AMZ.fireInterval + ' anos, usando a recorrência observada. Não é previsão.'
          : 'A projeção padrão não impõe fogo futuro.')
        + (s.v4
          ? ' <b>v4:</b> “Elo forte” e “Declínio” são probabilidades empíricas de modelos de invasão (18 estudos, 120 registros) '
            + 'aplicadas como <b>risco relativo de triagem</b> aos pares migrante-residente. Elas não alteram K_eff, IPM, status mecanístico '
            + 'ou a projeção; a transferência para a Amazônia pós-fogo não foi validada.'
          : '');
    }
  }

  function renderSimRouteOnly() {
    if (AMZ.lastSim) {
      const src = mancha(AMZ.origem);
      const dst = mancha(AMZ.mode === 'global' ? globalDestinationKey() : AMZ.destino);
      if (src && dst) {
        const r = routeFor(src, dst);
        AMZ.lastSim.src = src; AMZ.lastSim.dst = dst; AMZ.lastSim.srcKey = keyOf(src); AMZ.lastSim.dstKey = keyOf(dst);
        AMZ.lastSim.ctx = r.ctx; AMZ.lastSim.fire = r.fire; AMZ.lastSim.spread = r.spread;
        renderSimRoute();
      }
    } else {
      const src = mancha(AMZ.origem);
      const dst = mancha(AMZ.mode === 'global' ? globalDestinationKey() : AMZ.destino);
      const box = q('amzSimRota');
      if (box && src && dst) {
        const r = routeFor(src, dst);
        box.innerHTML = '<b>' + esc((AMZ.locais[src.local_id] || {}).nome) + ' ' + esc(src.tag) + ' → '
          + esc((AMZ.locais[dst.local_id] || {}).nome) + ' ' + esc(dst.tag) + '</b> · '
          + num(r.spread.dist, 0) + ' km · risco de atingir o destino <b>' + pct(r.spread.risk) + '</b>';
      }
    }
  }

  function renderSimRoute() {
    const s = AMZ.lastSim;
    const e = q('amzSimRota');
    if (!s || !e) return;
    const sp = s.spread, fire = s.fire, ctx = s.ctx;
    const phys = firePhysics(fire, sp);
    e.innerHTML = '<b>' + esc((AMZ.locais[s.src.local_id] || {}).nome) + ' ' + esc(s.src.tag)
      + ' → ' + esc((AMZ.locais[s.dst.local_id] || {}).nome) + ' ' + esc(s.dst.tag) + '</b>'
      + '<span class="amz-chip">' + num(sp.dist, 0) + ' km</span>'
      + '<span class="amz-chip">vento ' + num(sp.wind, 1) + ' km/h · ' + num(sp.windDir, 0) + '°</span>'
      + '<span class="amz-chip">velocidade ' + num(sp.kmDia, 2) + ' km/dia</span>'
      + '<span class="amz-chip">chegada ' + (sp.dist > 0 ? num(sp.days, 1) + ' dias' : 'mesma mancha') + '</span>'
      + '<span class="amz-chip">residência ' + num(phys.durationSec, 1) + ' s</span>'
      + '<span class="amz-chip">dose de fumaça ' + pct(phys.smokeDose) + '</span>'
      + '<span class="amz-chip ' + (fire.severe ? 'sev' : 'ok') + '">' + (fire.severe ? 'fogo severo' : 'fogo simples') + '</span>'
      + '<span class="amz-chip">risco ' + pct(sp.risk) + '</span>'
      + '<div class="amz-note">Área prevista no bioma <b>' + fmtArea(fire.area) + '</b> · na mancha <b>' + fmtArea(fire.areaMancha)
      + '</b> · P(severo) <b>' + pct(fire.sevP) + '</b> · umidade do combustível <b>' + pct(sp.moisture) + '</b>. '
      + 'Tempo de residência = profundidade do combustível / velocidade da frente; a dose combina área e residência. '
      + (AMZ.fireScenario
        ? '<b>Cenário:</b> fogo futuro a cada ' + AMZ.fireInterval + ' anos (recorrência observada; não é previsão).'
        : 'Nenhum fogo futuro é imposto na projeção padrão.') + '</div>';
  }

  function renderSimTabs() {
    const s = AMZ.lastSim;
    const e = q('amzSimTabs');
    if (!s || !e) return;
    // As abas contam o que a tabela realmente mostra. O limiar visual só
    // esconde linhas: o total do modelo continua em s.counts, inalterado.
    const vis = s.itens.filter(chegadaVisivel);
    const c = countStatuses(vis);
    const ocultas = s.itens.length - vis.length;
    const items = [
      ['todos', 'Todos', c.todos],
      ['chegou', 'Chegaram (provável)', c.chegou],
      ['talvez', 'Saíram com chance', c.talvez],
      ['ficou', 'Ficaram (provável)', c.ficou],
      ['cond', 'Sobrevive 10 anos · N0>1%', vis.filter(function (x) { return x.persist10; }).length],
      ['perdido', 'Fora de alcance', c.perdido],
      ['morto', 'Morte certa / extinção', c.morto],
      ['planta', 'Plantas', c.planta]
    ];
    e.innerHTML = items.map(function (it) {
      return '<button type="button" data-filter="' + it[0] + '" class="' + (AMZ.simFilter === it[0] ? 'on' : '') + '">'
        + esc(it[1]) + ' <b>' + it[2] + '</b></button>';
    }).join('')
      + (ocultas > 0 && limiarExibir() > 0
        ? '<span class="amz-chip" title="Escondidas pelo limiar visual; continuam na simulação e no payload da cadeia trófica.">'
          + ocultas + ' ocultada(s) pelo slider</span>'
        : '');
    e.querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () {
        AMZ.simFilter = b.getAttribute('data-filter');
        renderSimTabs();
        renderSimTable();
      });
    });
  }

  function renderSimTable() {
    const s = AMZ.lastSim;
    const e = q('amzSimTabela');
    if (!s || !e) return;
    const term = normName(AMZ.simBusca || '');
    let arr = s.itens.slice();
    if (AMZ.simFilter !== 'todos') {
      if (AMZ.simFilter === 'planta') arr = arr.filter(function (x) { return x.isPlant; });
      // "Sobrevive 10 anos" deve incluir todas as espécies que persistem,
      // independentemente do status argmax (chegou/ficou/cond). Usar
      // x.persist10 alinha a aba com o cartão "Persistem 10 anos" do resumo,
      // que era a fonte da inconsistência 18 vs 21 apontada no relatório.
      else if (AMZ.simFilter === 'cond') arr = arr.filter(function (x) { return x.persist10; });
      else arr = arr.filter(function (x) { return x.status === AMZ.simFilter; });
    }
    if (term) {
      arr = arr.filter(function (x) {
        return normName(x.sp.nome).indexOf(term) >= 0
          || normName(x.grupo).indexOf(term) >= 0
          || normName(x.mec).indexOf(term) >= 0;
      });
    }
    arr.sort(function (a, b) {
      const ord = { chegou: 0, talvez: 1, perdido: 2, cond: 3, ficou: 4, morto: 5 };
      return (ord[a.status] - ord[b.status]) || (b.reach - a.reach) || (b.survive - a.survive);
    });
    if (!arr.length) {
      e.innerHTML = '<div class="amz-empty">Nenhuma espécie neste filtro.</div>';
      return;
    }
    const show = arr;
    const arrivalThreshold = limiarModelo(s);
    const thrExibir = limiarExibir();
    let html = '<table class="amz-table"><thead><tr><th>Espécie</th><th>Grupo</th><th>MEC</th><th>Ninhada</th><th>N0 (vive fogo)</th><th>Morre no fogo</th><th>P sai</th><th>Alcance</th><th>P chega</th><th>P chega | saiu</th><th>K ef.</th><th>Pred.</th><th>Comp.</th><th>Estresse</th><th>Persiste 10a</th><th>Ano</th><th>Situação</th></tr></thead><tbody>';
    show.forEach(function (x) {
      const cor = CLASSE_COR[x.grupo] || '#93a0bf';
      const belowThreshold = !x.isPlant && x.reach > 0 && x.reach < arrivalThreshold;
      // Recrutamento exibido (juvenis/ano), não a desova crua. Anfíbios
      // depositam 500-5000 ovos, mas só ~1-5 juvenis sobrevivem à
      // metamorfose; a coluna "Ninhada" deve ser comparável entre táxons.
      const litterShow = x.met ? Math.min(50, Math.max(0.01, +x.met.offspringSurv || 0)) : 0;
      const title = x.met
        ? ('FID ' + num(x.met.fid, 1) + ' m · BMR ' + num(x.met.bmr, 1) + ' kJ/dia · recrutamento ' + num(litterShow, 2)
          + ' · densidade ' + num(x.met.density, 2) + ' ind/km² · guilda ' + num(x.sp.guild, 0)
          + ' · fuga ' + num(x.met.speed, 1) + ' m/s · refúgio ' + pct(x.met.refuge)
          + ' · fumaça ' + pct(x.met.smokeMortality)
          + ' · dispersão máx. ' + num(x.met.dispersalKm, 0) + ' km'
          + (x.met.dispersalAgeDays ? ' · idade de dispersão ' + num(x.met.dispersalAgeDays, 0) + ' dias' : '')
          + ' · K ef. ' + num(x.holling.Keff, 2) + ' ind/km²'
          + ' · predação ' + pct(x.holling.risk)
          + ' · competição ' + num(x.holling.competition, 2)
          + ' · estresse ' + pct(x.holling.stress)
          + ' · deslocamento por estresse ' + pct(x.stressMove))
        : (x.plantTraits
          ? ('DBH ' + num(x.plantTraits.dbh_cm, 1) + ' cm (' + x.plantTraits.fonte_dbh + ')'
            + ' · sobrevivência ao fogo pelo modelo FTM (DBH + severidade)'
            + ' · casca ' + num(x.plantTraits.bark_mm, 2) + ' mm (descritivo)'
            + ' · madeira ' + num(x.plantTraits.wood_density, 2) + ' g/cm³ (descritivo)'
            + ' · rebrota ' + pct(x.plantTraits.resprout) + ' (descritivo)'
            + ' · banco de sementes ' + pct(x.plantTraits.seed_bank) + ' (descritivo)')
          : 'Planta');
      const statusTitle = x.status === 'cond'
        ? 'Sobreviveu ao fogo inicial (N0 ' + pct(x.survive) + ') e persiste 10 anos sem nova queimada; a recorrência observada da UF é contexto, não fogo imposto.'
        : (x.status === 'talvez'
          ? 'Saiu da mancha e a distância da rota (' + num(s.spread.dist, 0) + ' km) cabe no alcance máximo ('
            + num(x.maxKm, 0) + ' km). P(chegar | saiu) = ' + pct(x.reachGivenLeave) + '.'
          : (x.status === 'perdido'
            ? (x.canReach === false
              ? 'Saiu, mas a rota (' + num(s.spread.dist, 0) + ' km) excede o alcance máximo ('
                + num(x.maxKm, 0) + ' km): saiu e não chegou.'
              : 'Saiu, mas a chegada não se concretizou nesta simulação.')
            : (x.status === 'morto' && x.survive <= 0.01
              ? 'Mortalidade no fogo inicial: N0 ' + pct(x.survive) + '.'
              : (x.status === 'morto' && x.exclusionYear != null && x.exclusionYear > 0
                ? 'Sobreviveu ao fogo inicial (N0 ' + pct(x.survive) + '), mas a projeção sem nova queimada cruza 1% no ano ' + x.exclusionYear + '.'
                : ''))));
      html += '<tr class="amz-click' + (chegadaVisivel(x) ? '' : ' amz-oculto') + '" data-amz-role="origem" data-amz-key="' + esc(binomial(x.sp.nome))
        + '" title="' + esc(title + ' · clique para ver a projeção de 10 anos') + '">'
        + '<td><span class="amz-esp-nome" style="border-left-color:' + cor + '" title="' + esc(x.sp.nome) + '">' + esc(x.sp.nome) + '</span></td>'
        + '<td><span class="amz-chip">' + esc(x.grupo) + '</span></td>'
        + '<td>' + esc(x.mec) + '</td>'
        + '<td>' + (x.met ? num(litterShow, 2) : '—') + '</td>'
        + '<td>' + num(x.survive, 3) + '</td>'
        + '<td>' + num(x.dead, 3) + '</td>'
        + '<td>' + num(x.leave, 3) + '</td>'
        + '<td title="distância da rota ' + num(s.spread.dist, 0) + ' km">' + (x.isPlant ? '—' : num(x.maxKm, 0) + ' km') + '</td>'
        + '<td title="' + (belowThreshold
          ? 'P(chegar) abaixo do limiar de ' + pct(arrivalThreshold) + ': não entra na contagem de chegadas, no estabelecimento, no K_eff nem na cadeia trófica.'
          : 'P(chegar) individual; acima do limiar de ' + pct(arrivalThreshold) + '.') + '"><b>' + num(x.reach, 3) + '</b>'
          + (belowThreshold ? ' <span class="amz-mini">fora</span>' : '') + '</td>'
        + '<td>' + (x.isPlant ? '—' : pct(x.reachGivenLeave)) + '</td>'
        + '<td>' + (x.isPlant ? '—' : num(x.holling.Keff, 2)) + '</td>'
        + '<td>' + (x.isPlant ? '—' : pct(x.holling.risk)) + '</td>'
        + '<td>' + (x.isPlant ? '—' : num(x.holling.competition, 2)) + '</td>'
        + '<td>' + (x.isPlant ? '—' : pct(x.holling.stress)) + '</td>'
        + '<td>' + (x.persist10 ? 'sim' : 'não') + '</td>'
        + '<td>' + (x.exclusionYear == null ? '10+' : x.exclusionYear) + '</td>'
        + '<td><span class="amz-status-dot ' + esc(x.status) + '" role="img" aria-label="' + esc(statusLabel(x))
        + '" title="' + esc(statusTitle || statusLabel(x)) + '"></span></td>'
        + '</tr>';
    });
    html += '</tbody></table>';
    const escondidas = show.filter(function (x) { return !chegadaVisivel(x); }).length;
    if (escondidas > 0) {
      html += '<div class="amz-filt-note">' + escondidas + ' chegante(s) com '
        + limiarNome() + ' &lt; ' + pct(thrExibir) + ' estão ocultas nesta tabela. Nada foi recalculado nem removido: '
        + 'baixe o slider <b>Mostrar só os chegantes</b> e elas voltam.</div>';
    }
    e.innerHTML = html;
  }

  function renderDestination() {
    const s = AMZ.lastSim;
    const info = q('amzDestinoInfo');
    const e = q('amzDestinoTabela');
    if (!s || !e) return;
    const resLabels = {
      aumenta: 'Aumenta com alimento', pressionada: 'Pressionada',
      competindo: 'Competindo', estresse: 'Estresse', 'estável': 'Estável'
    };
    const destLabels = {
      estabelece: 'Estabelece', pressionado: 'Pressionado', 'excluído': 'Excluído'
    };
    const loc = AMZ.locais[s.dst.local_id] || {};
    const arrivalThreshold = limiarModelo(s);
    const thrExibir = limiarExibir();
    // A tabela de migrantes é montada sobre a lista completa (arrivalsAll),
    // assim o slider de exibição pode revelar inclusive o que o limiar do
    // modelo deixou de contabilizar — marcado como "fora", nunca apagado.
    const chegView = (s.arrivalsAll && s.arrivalsAll.length ? s.arrivalsAll : s.arrivals);
    const exibidas = chegView.filter(chegadaVisivel).length;
    const maxReach = chegView.reduce(function (m, a) { return Math.max(m, chegadaValor(a)); }, 0);
    const nArrivalsAll = s.nArrivalsAll != null ? s.nArrivalsAll : chegView.length;
    const nArrivalsExcluded = s.nArrivalsExcluded != null ? s.nArrivalsExcluded : 0;
    const reachCounted = s.expectedReachFiltered != null ? s.expectedReachFiltered : s.expected.reach;
    if (info) info.textContent = loc.nome + ' · ' + s.dst.tag + ' · ' + s.destResidents.length
      + ' residentes · ' + s.arrivals.length + ' de ' + nArrivalsAll + ' migrantes com P(chegar) ≥ '
      + pct(arrivalThreshold) + (thrExibir > 0 ? ' · exibindo ' + exibidas + ' (' + limiarNome() + ' ≥ ' + pct(thrExibir) + ')' : '');
    let html = '<div class="amz-dest-resumo">'
      + '<span class="amz-chip">' + s.destResidents.length + ' residentes</span>'
      + '<span class="amz-chip">' + s.arrivals.length + ' de ' + nArrivalsAll + ' com P(chegar) ≥ ' + pct(arrivalThreshold) + '</span>'
      + (thrExibir > 0
        ? '<span class="amz-chip" title="Filtro apenas de tela: os chegantes continuam no modelo, no K_eff e no payload da cadeia trófica.">'
          + 'tela: ' + exibidas + ' de ' + chegView.length + ' com ' + limiarNome() + ' ≥ ' + pct(thrExibir) + '</span>'
        : '')
      + '<span class="amz-chip ok">' + num(reachCounted, 1) + ' chegadas contabilizadas</span>'
      + '<span class="amz-chip ok">' + num(s.expectedEstablish, 1) + ' estabelecimentos esperados</span>'
      + (s.v4 ? '<span class="amz-chip">v4: elo ' + s.v4.nLinkAlto + '/' + s.v4.nPares + ' · declínio ' + s.v4.nNegAlto + '/' + s.v4.nPares + '</span>' : '')
      + '</div>';

    html += '<h4>Residentes da mancha destino</h4>';
    if (!s.destResidents.length) {
      html += '<div class="amz-empty">Sem residentes cadastrados nesta mancha.</div>';
    } else {
      html += '<table class="amz-table"><thead><tr><th>Espécie</th><th>Ninhada</th><th>P vive (se fogo)</th><th>Efeito líq.</th><th>Alimento +</th><th>Pressão</th><th>K pré</th><th>K pós</th><th>Pred.</th><th>Herb.</th><th>Comp.</th><th>Estresse</th><th>Elo v4</th><th>Decl. v4</th><th>Situação</th></tr></thead><tbody>';
      s.destResidents.slice().sort(function (a, b) { return (b.netEffect || 0) - (a.netEffect || 0); }).forEach(function (r) {
        const cor = r.status === 'aumenta' ? 'aumenta'
          : (r.status === 'pressionada' ? 'morto'
          : (r.status === 'estresse' ? 'perdido'
          : (r.status === 'competindo' ? 'perdido' : 'ficou')));
        const v4 = r.v4 || {};
        const net = +r.netEffect || 0;
        const resStatus = resLabels[r.status] || r.status;
        const resTitle = resStatus + ' · K pré ' + num(r.Kpre, 2) + ' → pós ' + num(r.Keff, 2)
          + ' · efeito líquido ' + (net >= 0 ? '+' : '') + num(net, 3);
        html += '<tr class="amz-click" data-amz-role="residente" data-amz-key="' + esc(binomial(r.sp.nome))
          + '" title="Clique para ver a projeção de 10 anos de ' + esc(r.sp.nome)
          + ' · K pré ' + num(r.Kpre, 2) + ' → pós ' + num(r.Keff, 2) + '">'
          + '<td><span class="amz-esp-nome" title="' + esc(r.sp.nome) + '">' + esc(r.sp.nome) + '</span></td>'
        + '<td>' + (r.met ? num(Math.min(50, Math.max(0.01, +r.met.offspringSurv || 0)), 2) : '—') + '</td>'
          + '<td>' + (r.met ? num(r.met.surviveFire, 3) : '—') + '</td>'
          + '<td style="color:' + (net >= 0 ? '#9ae6a6' : '#ffb3b5') + '"><b>' + (net >= 0 ? '+' : '') + num(net, 3) + '</b></td>'
          + '<td>' + num(r.foodGain, 3) + '</td>'
          + '<td>' + num(r.pressure, 3) + '</td>'
          + '<td>' + num(r.Kpre, 2) + '</td>'
          + '<td><b>' + num(r.Keff, 2) + '</b></td>'
          + '<td>' + (r.isPlant ? '—' : pct(r.predation)) + '</td>'
          + '<td>' + (r.isPlant ? pct(r.herbivory) : '—') + '</td>'
          + '<td>' + (r.competition != null ? num(r.competition, 2) : '—') + '</td>'
          + '<td>' + (r.stress != null ? pct(r.stress) : '—') + '</td>'
          + '<td>' + (v4.link_forte != null ? pct(v4.link_forte) : '—') + '</td>'
          + '<td>' + (v4.neg != null ? pct(v4.neg) : '—') + '</td>'
          + '<td><span class="amz-status-dot ' + cor + '" role="img" aria-label="' + esc(resStatus)
          + '" title="' + esc(resTitle) + '"></span></td></tr>';
      });
      html += '</tbody></table>';
    }

    html += '<h4>Migrantes potenciais</h4>';
    if (!chegView.length) {
      html += '<div class="amz-empty">Nenhuma espécie da origem atinge P(chegar) &gt; 0 neste destino.'
        + ' Aumente a distância, escolha uma origem com boas dispersoras ou reduza o limiar de chegada.</div>';
    } else {
      html += '<table class="amz-table"><thead><tr><th>Espécie</th><th>Ninhada</th><th>P chega</th><th>P chega | saiu</th><th>Alcance × rota</th><th>Competição</th><th>P estabelece</th><th>K ef.</th><th>Elo v4</th><th>Impacto v4</th><th>Situação</th></tr></thead><tbody>';
      chegView.forEach(function (a) {
        const cls = a.statusDest === 'estabelece' ? 'ficou' : (a.statusDest === 'excluído' ? 'morto' : 'perdido');
        const v4 = a.v4 || {};
        const destStatus = destLabels[a.statusDest] || a.statusDest;
        const foraModelo = a.reach < arrivalThreshold;
        const destTitle = destStatus + ' · P(chega) ' + num(a.reach, 3)
          + ' · P(estabelece) ' + num(a.establish, 3)
          + ' · competição ' + num(a.competition, 2)
          + (foraModelo ? ' · abaixo do limiar do modelo: não contabilizada' : '');
        html += '<tr class="amz-click' + (chegadaVisivel(a) ? '' : ' amz-oculto')
          + '" data-amz-role="migrante" data-amz-key="' + esc(binomial(a.sp.nome))
          + '" title="Clique para ver a projeção de 10 anos de ' + esc(a.sp.nome) + '">'
        + '<td><span class="amz-esp-nome" title="' + esc(a.sp.nome) + '">' + esc(a.sp.nome) + '</span></td>'
          + '<td>' + (a.met ? num(Math.min(50, Math.max(0.01, +a.met.offspringSurv || 0)), 2) : '—') + '</td>'
          + '<td><b>' + num(a.reach, 3) + '</b>' + (foraModelo ? ' <span class="amz-mini">fora</span>' : '') + '</td>'
          + '<td>' + pct(a.reachGivenLeave) + '</td>'
          + '<td title="' + (a.canReach === false ? 'fora de alcance' : 'distância possível') + '">'
            + num(a.maxKm, 0) + ' × ' + num(s.spread.dist, 0) + ' km</td>'
          + '<td>' + num(a.competition, 2) + '</td><td>' + num(a.establish, 3) + '</td>'
          + '<td>' + (a.holling ? num(a.holling.Keff, 2) : '—') + '</td>'
          + '<td>' + (v4.link_forte != null ? pct(v4.link_forte) : '—') + '</td>'
          + '<td>' + (v4.neg != null ? pct(v4.neg) : '—') + '</td>'
          + '<td><span class="amz-status-dot ' + cls + '" role="img" aria-label="' + esc(destStatus)
          + '" title="' + esc(destTitle) + '"></span></td></tr>';
      });
      html += '</tbody></table>';
      if (thrExibir > 0) {
        html += '<div class="amz-filt-note">Mostrando <b>' + exibidas + '</b> de <b>' + chegView.length
          + '</b> chegantes com ' + limiarNome() + ' ≥ ' + pct(thrExibir)
          + '. Nada foi recalculado nem removido do resultado: abaixe o slider — ou use <b>mostrar todos</b> — e as '
          + (chegView.length - exibidas) + ' linha(s) voltam.</div>';
        if (!exibidas) {
          html += '<div class="amz-empty">Nenhum chegante atinge ' + limiarNome() + ' ≥ ' + pct(thrExibir)
            + ' neste destino. O maior valor da simulação é ' + num(maxReach, 3) + '.</div>';
        }
      }
    }
    html += '<div class="amz-note"><b>Chegada sem fogo:</b> migrantes chegam depois do fogo inicial e não sofrem mortalidade pelo fogo na mancha destino. '
      + 'A residente parte do <b>K pré</b> (equilíbrio do modelo antes das chegadas; K0 observado é a densidade de base) e o <b>K pós</b> responde só à interação: competição/predação/herbivoria reduzem; '
      + 'presa nova para uma residente predadora pode aumentar (alimento +). “Efeito líq.” = alimento − pressão. '
      + 'Predação e estresse são índices mecanísticos, não censos; a predação de fundo já está em K0 e não é descontada de novo. '
      + 'Migrantes: “P estabelece” é P(chega)/(1+competição), não o número de indivíduos. Clique em qualquer espécie para ver a projeção temporal. '
      + '<b>Limiar de chegada (modelo):</b> P(chegar) ≥ ' + pct(arrivalThreshold) + '; '
      + (nArrivalsExcluded > 0
        ? nArrivalsExcluded + ' espécie(s) abaixo dele aparecem marcadas com <b>fora</b> e não contam para o estabelecimento, o K_eff nem a cadeia trófica.'
        : 'todas as espécies com P(chegar) > 0 entram nos cálculos.')
      + (thrExibir > 0
        ? ' <b>Limiar de tela:</b> ' + limiarNome() + ' ≥ ' + pct(thrExibir) + ' — só esconde '
          + (chegView.length - exibidas) + ' linha(s); nada é recalculado nem removido do resultado ou do payload da cadeia trófica.'
        : ' <b>Limiar de tela:</b> desligado, todos os chegantes aparecem.')
      + (s.v4
        ? ' <b>v4:</b> “Elo” é a maior P(elo trófico forte) do par migrante-residente; “Decl.” é a maior P(resposta negativa/declínio) '
          + 'da residente e “Impacto” é a maior P(declínio) que aquele migrante impõe a alguma residente. São riscos relativos de modelos '
          + 'empíricos de invasão, não previsões para a Amazônia; não alteram K_eff nem a projeção.'
        : '')
      + '</div>';
    e.innerHTML = html;
  }

  function renderSimCharts() {
    const s = AMZ.lastSim;
    if (!s) return;
    const n = Math.max(1, s.n);
    const thrGrafico = limiarGrafico(s);
    const reachCounted = s.expectedReachFiltered != null ? s.expectedReachFiltered : s.expected.reach;
    if (typeof barras === 'function' && q('amzGrafOrigem')) {
      barras('amzGrafOrigem', ['Morre no fogo', 'Ficam', 'Saem sem chegar', 'Chegadas contabilizadas'], [
        {
          v: [s.expected.dead / n * 100, s.expected.stay / n * 100, s.expected.lost / n * 100, reachCounted / n * 100],
          n: '% esperado da comunidade', c: '#ff9f1c'
        }
      ], 100, true);
    }
    if (typeof barras === 'function' && q('amzGrafGrupos')) {
      const grupos = ['Aves', 'Mammalia', 'Reptilia', 'Amphibia', 'Plantae'];
      const calc = function (g, fn) {
        const arr = s.itens.filter(function (x) { return x.grupo === g; });
        return arr.length ? arr.reduce(function (a, x) { return a + fn(x); }, 0) / arr.length * 100 : 0;
      };
      barras('amzGrafGrupos', grupos, [
        { v: grupos.map(function (g) { return calc(g, function (x) { return x.leave; }); }), n: 'saiu', c: '#4ea8ff' },
        { v: grupos.map(function (g) {
          return calc(g, function (x) { return ehChegante(x) && chegadaValor(x) >= thrGrafico ? chegadaValor(x) : 0; });
        }), n: 'chegou (' + limiarNome() + ' ≥ ' + pct(thrGrafico) + ')', c: '#3fb950' }
      ], 100, true);
    }
    if (typeof barras === 'function' && q('amzGrafDestino')) {
      const exib = aplicacoesExibidas(s);
      const est = exib.filter(function (a) { return a.statusDest === 'estabelece'; }).length;
      const exc = exib.filter(function (a) { return a.statusDest === 'excluído'; }).length;
      const press = exib.length - est - exc;
      barras('amzGrafDestino', ['Residentes', 'Estabelecem', 'Pressionados', 'Excluídos'], [
        { v: [s.destResidents.length, est, press, exc], n: 'espécies exibidas', c: '#3fb950' }
      ], Math.max(1, s.destResidents.length, est, press, exc), true);
    }
  }

  /* ------------------------------------------- detalhe temporal por espécie */
  function simItemByRole(role, key) {
    const s = AMZ.lastSim;
    if (!s) return null;
    const alvo = binomial(key);
    const same = function (x) { return x && binomial(x.sp && x.sp.nome) === alvo; };
    if (role === 'origem') return s.itens.find(same) || null;
    if (role === 'residente') return s.destResidents.find(same) || null;
    // O migrante pode estar abaixo do limiar do modelo (marca "fora") e ainda
    // assim ser clicado na tabela: procurar primeiro na lista contabilizada e
    // depois na completa, sem alterar nada do resultado.
    if (role === 'migrante') {
      return s.arrivals.find(same)
        || (s.arrivalsAll ? s.arrivalsAll.find(same) : null)
        || null;
    }
    return null;
  }

function growthRateFor(item, role, t, ctx) {
    // Base: 0,35 é o valor para 1 kg de massa. Para animais grandes (anta,
    // onça), reduz pela lei de escala metabólica (~M^-0,20): sem isso um
    // tapir (250 kg) crescia a r≈0,24/ano e compensava a emigração em 1–2
    // anos, ao contrário do que a biologia de grandes mamíferos permite.
    // Plantas têm base fixa ~0,10: r de árvores é 10–100× menor que o de
    // pequenos mamíferos (pioneiras ~0,10–0,20; clímax ~0,01–0,03).
    let base = clamp(+sucessaoParam('crescimento_base', 0.35), 0.05, 1.5);
    if (item.isPlant) {
      base = 0.10;
    } else {
      const mass = Math.max(0.001, +((item.sp || {}).Mkg) || 0.05);
      base = clamp(base * Math.pow(Math.max(1, mass), -0.20), 0.05, 1.5);
    }
    const tempOpt = +sucessaoParam('temp_otima_c', 26);
    const urOpt = +sucessaoParam('ur_otima_pct', 78);
    const cur = (ctx && ctx.cur) || {};
    const tempSuit = clamp(1 - Math.abs((+cur.tmed || tempOpt) - tempOpt) / 35, 0.35, 1);
    const urSuit = clamp(1 - Math.abs((+cur.ur || urOpt) - urOpt) / 80, 0.35, 1);
    const holl = item.holling || {};
    const climate = holl.climateSuit != null
      ? clamp(+holl.climateSuit, 0.02, 1)
      : 0.5 * (tempSuit + urSuit);
    let repro = 0.80, metabolic = 0, crowding = 0;
    if (!item.isPlant) {
      const met = item.met || {};
      const offspring = Math.max(0.1, +met.offspringSurv
        || ((+met.litter || 2.5) * (1 - (+met.nestLoss || 0))));
      repro = clamp(0.45 + 0.55 * Math.log1p(offspring) / Math.log1p(6), 0.45, 1.15);
      // BMR e densidade também entram na medição: BMR alto encarece a
      // manutenção e densidade alta aumenta a competição intraespecífica.
      const mass = Math.max(0.001, +item.sp.Mkg || 0.05);
      AMZ.traitUsage.bmr++;
      AMZ.traitUsage.density++;
      metabolic = clamp(Math.log1p((+met.bmr || 0) / mass) / Math.log1p(10000), 0, 1);
      crowding = clamp(Math.log1p(+met.density || 0) / Math.log1p(1000), 0, 1);
    } else {
      // Pioneiras (baixa densidade de madeira) respondem mais rápido ao
      // clareamento do dossel; clímax (alta densidade) crescem devagar.
      // O multiplicador entra no r via repro, sem alterar K, para não
      // duplicar o efeito do Markov.
      const pt = item.plantTraits || {};
      const wd = +pt.wood_density || 0.6;
      repro = wd < 0.50 ? 1.15 : (wd < 0.65 ? 0.95 : 0.70);
    }
    const fire = (AMZ.lastSim && AMZ.lastSim.fire) || { sevP: 0, severe: false };
    // A comida pós-fogo NÃO é fixa no valor do ano 0: a vegetação e as presas
    // recuperam pela cadeia de Markov. Usar holl.food fixo deixava K_rel em
    // ~6% durante os 10 anos e fazia aves comuns caírem 95% após fogo severo.
    const aquatic = !item.isPlant && isAquatic(item.sp);
    let food;
    if (role !== 'origem') {
      food = holl.food != null ? clamp(+holl.food, 0.02, 1) : 1;
    } else if (aquatic) {
      // Fogo terrestre não altera o alimento de espécies aquáticas.
      food = (holl.guild === 3 && holl.foodData) ? clamp(+holl.f || 0, 0, 1) : 1;
    } else if (holl.guild === 3) {
      // Holling tipo II: presas disponíveis. Sem presas amostradas, a
      // presença do predador implica presas; não aplicar fome zero.
      if (!holl.foodData) food = 1;
      else {
        const f0 = markovFood('origem', 0, ctx, fire);
        food = clamp(+holl.f * (markovFood('origem', t, ctx, fire) / Math.max(0.02, f0)), 0, 1);
      }
    } else {
      food = markovFood('origem', t, ctx, fire);
    }
    // Competição não entra em r: ela já está em K_eff/K_rel. Um segundo
    // desconto em r reduziria a taxa duas vezes e, junto com a mortalidade
    // direta, fazia espécies sem predação caírem a zero.
    const r = base * (0.70 + 0.30 * climate) * (0.55 + 0.45 * repro)
      * (1 - 0.10 * metabolic - 0.08 * crowding)
      * (0.55 + 0.45 * food);
    return clamp(r, 0.08, 1.2);
  }

  // Projeção de 10 anos. Animais usam IPM de 5 classes; plantas usam a
  // logística com a cadeia de Markov. Não há fogo futuro imposto: o fogo
  // inicial já está em N0 e a recorrência observada é apenas contexto.
  function projectSpecies(role, item) {
    const s = AMZ.lastSim;
    const ctx = role === 'residente'
      ? ((s && s.destCtx) || (s && s.ctx) || {})
      : ((s && s.ctx) || {});
    const anos = 10;
    const fireApplies = role === 'origem' || (role === 'residente' && !!(s && s.same));
    const fire = fireApplies
      ? ((s && s.fire) || { sevP: 0, severe: false })
      : { sevP: 0, severe: false };
    const spread = (s && s.spread) || null;
    const predBase = clamp(+sucessaoParam('predacao_base', 0.16), 0, 1);
    const holl = item.holling || {};
    const risk = clamp(+holl.risk || 0, 0, 1);
    const compHoll = clamp(+holl.competition || 0, 0, 5);
    const climate = clamp(holl.climateSuit != null ? +holl.climateSuit : 1, 0.02, 1);
    const fireSurv = fireApplies
      ? clamp(item.isPlant
        ? plantSurvival(item.sp || {}, fire, spread)
        : ((item.met && item.met.surviveFire) != null ? item.met.surviveFire : item.survive), 0, 0.99)
      : 1;
    let N = 0, mortalidade = 0.02, competicao = 0;
    if (role === 'origem') {
      // A projeção local parte de quem sobreviveu ao fogo E ficou na mancha.
      // Os que emigraram (leave) fazem parte da metapopulação e não devem
      // inflar o K local. Sem isso, uma espécie com P_sai=80% continuava
      // mostrando 100% de persistência, como se ninguém tivesse saído.
      N = clamp(item.stay != null ? item.stay : item.survive, 0, 1);
      // Mortalidade de fundo de 12% ao ano é compatível com pequenos mamíferos
      // e aves tropicais (sobrevivência anual ~85-90%). Para plantas,
      // senescência + herbivoria são menores (6%/ano).
      mortalidade = item.isPlant ? 0.06 : 0.12;
      competicao = compHoll;
    } else if (role === 'residente') {
      N = (s && s.same) ? clamp(fireSurv, 0, 1) : 1;
      // A competição projetada é a competição (com migrantes), não a pressão
      // total: pressão também inclui predação e herbivoria. Usar pressure aqui
      // descontava predação como se fosse competição.
      competicao = clamp(Math.max(+item.competition || 0, compHoll), 0, 5);
      // Mortalidade de fundo, não 1,35×C. A competição já reduz K_rel; usá-la
      // também como mortalidade direta matava quase toda a comunidade
      // residente em 1-2 anos mesmo sem predação e sem migrantes.
      mortalidade = 0.02;
    } else {
      N = clamp(item.establish, 0, 1);
      competicao = clamp(item.competition != null ? +item.competition : +item.overlap || 0, 0, 5);
      mortalidade = 0.035;
    }
    if (N < 0.001) N = 0;
    // MVD (Minimum Viable Density): populações absolutas locais abaixo do
    // mínimo viável entram em vórtice de extinção. Aplica só a populações já
    // estabelecidas (origem e residente); migrantes têm N0 baixo por
    // definição e precisam do vórtice só depois de estabelecer. Plantas
    // rebrotam de qualquer remanescente e não entram no MVD.
    let mvdViolation = false;
    if (role !== 'migrante' && N > 0 && !item.isPlant) {
      const hh = item.holling || {};
      const K0absItem = +hh.K0abs || 0;
      const KabsItem = +hh.Kabs || 0;
      // A checagem anterior usava só K0abs (capacidade pré-fogo). Depois que o
      // fogo destrói o habitat e o estresse reduz K_eff, a capacidade de
      // suporte cai — mas K0abs continua grande e o MVD não disparava. Por
      // isso 76 espécies "persistiam" com K_ef=0,42 ind/km². Agora usamos o
      // MENOR entre a população atual (N·K0abs) e a capacidade pós-fogo
      // (Kabs): qualquer um dos dois abaixo do MVD entra em vórtice.
      const currentPop = N * K0absItem;
      const longTermCap = KabsItem > 0 ? Math.min(currentPop, KabsItem) : currentPop;
      if (longTermCap > 0) {
        const mspMass = Math.max(0.001, +((item.sp || {}).Mkg) || 0.05);
        const mspGuild = +((item.sp || {}).guild) || 2;
        // MVD por guilda: pequenos vertebrados ~50 ind; top predators ~250
        // (território grande, baixa densidade natural).
        const mvdBase = 50 * Math.pow(mspMass, 0.10);
        const mvd = mspGuild === 3 ? mvdBase * 5 : mvdBase;
        if (longTermCap < mvd) mvdViolation = true;
      }
    }
    // IPM para animais com taxas vitais disponíveis.
    if (!item.isPlant && item.met && item.met.classe === 'Mammalia' && N > 0 && AMZ.modelos.ipm) {
      const ipm = ipmProject(item, role, N, ctx, predBase, competicao, spread, fire, fireApplies);
      if (ipm && Array.isArray(ipm.vals) && ipm.vals.length === anos + 1) {
        ipm.fireSurv = fireSurv;
        ipm.predation = role === 'origem' ? risk : 0;
        ipm.competition = competicao;
        ipm.competitionEffect = 1 / (1 + Math.max(0, competicao));
        ipm.climateSuit = climate;
        ipm.stress = 1 - climate;
        ipm.K0 = +holl.K0 || 0;
        ipm.Keff = +holl.Keff || 0;
        ipm.Kabs = +holl.Kabs || 0;
        ipm.fireScenario = !!AMZ.fireScenario;
        ipm.fireInterval = +AMZ.fireInterval || 5;
        return ipm;
      }
    }
    // Logística relativa: vals são N/N0, não um censo. Não há teto artificial
    // em 1,2; a série pode crescer e o gráfico usa N absoluto = N0 × vals.
    const N0 = N;
    const vals = N0 > 0 ? [1] : [0];
    const eventos = [{ ano: 0, texto: fireApplies ? 'fogo inicial' : 'sem fogo inicial' }];
    const r1 = growthRateFor(item, role, 1, ctx);
    // K relativo também na logística: K_eff/K0. rel = N/N0; relK = K/N0.
    // Plantas agora usam K_eff/K0: com competição e estresse climático
    // pós-fogo, a capacidade de suporte da comunidade vegetal é menor que a
    // pré-fogo. Sem isso, a projeção de plantas crescia sem teto (Krel=1).
    // K_eff pode ultrapassar K0 quando a chegada de presas aumenta o alimento
    // de uma residente predadora. O teto de 1,5 evita subsidio ilimitado; o
    // piso continua permitindo o colapso por competição/predição.
    const Krel = (+holl.K0 > 0)
      ? clamp(+holl.Keff / +holl.K0, 0.001, 1.5) : 1;
    const relK = N0 > 0 ? Krel / N0 : 0;
    // K também se recupera: o fator de comida do ano t repõe parte do K
    // perdido no fogo. O teto 1/N0 impede que a recuperação ultrapasse o K0
    // pré-fogo (K_rel=1).
    const aquatic = !item.isPlant && isAquatic(item.sp);
    const food0 = (role === 'origem' && !aquatic) ? markovFood('origem', 0, ctx, fire) : 1;
    let rel = N0 > 0 ? 1 : 0;
    for (let t = 1; t <= anos; t++) {
      if (rel <= 0) { vals.push(0); continue; }
      const r = growthRateFor(item, role, t, ctx);
      const pred = (role !== 'residente' && !item.isPlant) ? risk : 0;
      const foodT = (role === 'origem' && !aquatic) ? markovFood('origem', t, ctx, fire) : 1;
      const relKt = Math.min(1.5 / Math.max(1e-6, N0),
        relK * (foodT / Math.max(0.02, food0)));
      // Allee effect: populações abaixo de 30% de K perdem reprodução por
      // dificuldade de encontrar parceiros. Antes o modelo projetava
      // persistência mesmo com N0 baixo, porque a única mortalidade era de
      // fundo. A forma linear satura em 0,15 e é 0 acima de 30% de K.
      const nKratio = relKt > 0 ? Math.max(0, rel / relKt) : 0;
      const allee = nKratio < 0.30 ? 0.15 * (1 - nKratio / 0.30) : 0;
      // Herbivoria e microclima pós-fogo em plantas: enquanto o dossel está
      // aberto, plântulas e sementes sofrem mais predação e desidratação.
      // Não se aplica a residentes nem a migrantes (eles não estão na mancha
      // queimada); só à mancha de origem.
      const plantStress = item.isPlant && role === 'origem'
        ? 0.04 * (1 - foodT) + (t <= 3 ? 0.03 : 0)
        : 0;
      // Beverton-Holt discreto: N(t+1) = N(t)·(1+r-predação-Allee) /
      // (1+r·N(t)/K). A logística de Euler explodia quando N/K>1 (ex.: K_rel
      // 0,16 e N/N0=1), produzindo extinção em um passo. BH converge para K
      // sem ultrapassar e sem teto artificial.
      let net = Math.max(-0.95, r - pred - allee - plantStress);
      // MVD: abaixo do mínimo viável a população entra em vórtice. Forçar
      // pelo menos 55% de queda anual simula a depressão por endogamia,
      // estocasticidade demográfica e dificuldade de encontrar parceiros.
      if (mvdViolation) net = Math.min(net, -0.55);
      rel = rel * Math.max(0, 1 + net) / (1 + Math.max(0, r) * rel / Math.max(1e-6, relKt));
      if (AMZ.fireScenario && AMZ.fireInterval > 0 && t % AMZ.fireInterval === 0) {
        rel *= fireSurv;
        eventos.push({ ano: t, texto: 'fogo futuro (cenário)' });
      }
      if (rel < 0.01 * relKt) { rel = 0; eventos.push({ ano: t, texto: 'exclusão' }); }
      vals.push(+(Math.max(0, rel)).toFixed(4));
    }
    let ext = vals[0] <= 0 ? 0 : null;
    if (ext == null) {
      for (let i = 1; i < vals.length; i++) { if (vals[i] <= 0) { ext = i; break; } }
    }
    return {
      model: 'logistico+markov', anos: anos, vals: vals, eventos: eventos, exclusionYear: ext,
      mvdViolation: mvdViolation,
      growth: r1, mortality: mortalidade, competition: competicao,
      competitionEffect: 1 / (1 + Math.max(0, competicao)), fireSurv: fireSurv,
      predation: (role !== 'residente' && !item.isPlant) ? risk : 0,
      role: role, N0: N0,
      climateSuit: climate, climateBase: +(holl.climateBase != null ? holl.climateBase : climate),
      stress: 1 - climate,
      K0: +holl.K0 || 0, Keff: +holl.Keff || 0, Kabs: +holl.Kabs || 0, Krel: Krel,
      competitionParts: {
        intra: +holl.intra || 0, inter: +holl.inter || 0, food: +holl.foodComp || 0
      },
      fireScenario: !!AMZ.fireScenario, fireInterval: +AMZ.fireInterval || 5
    };
  }

  function openSpeciesDetail(role, key) {
    const item = simItemByRole(role, key);
    if (!item) { toast('Espécie não encontrada nesta simulação', 'err'); return; }
    const s = AMZ.lastSim;
    const proj = projectSpecies(role, item);
    // n0 é usado cedo (nota) e tarde (gráfico, tabela). Declaramos logo após
    // proj para não cair na temporal dead zone do const: o bloco de nota roda
    // ANTES da linha original onde n0 era declarado.
    const n0 = Math.max(0, +proj.N0 || 0);
    AMZ.lastEsp = { role: role, item: item, proj: proj };
    const modal = q('amzEspModal');
    if (!modal) return;
    const locS = AMZ.locais[s.src.local_id] || {};
    const locD = AMZ.locais[s.dst.local_id] || {};
    const context = role === 'origem'
      ? ('Comunidade queimada · ' + locS.nome + ' ' + s.src.tag)
      : (role === 'residente'
        ? ('Residente do destino · ' + locD.nome + ' ' + s.dst.tag)
        : ('Migrante potencial · ' + locS.nome + ' → ' + locD.nome));
    q('amzEspTitle').textContent = item.sp.nome;
    q('amzEspSub').textContent = context + ' · projeção de 10 anos';
    const tempo = proj.exclusionYear == null
      ? (role === 'migrante' ? 'sobrevive 10 anos (se estabelecer)' : 'sobrevive 10 anos')
      : (proj.exclusionYear === 0
        ? (role === 'origem' ? 'morre no fogo inicial' : 'não persiste')
        : 'morre em ' + anosTxt(proj.exclusionYear));
    let kpis = '';
    if (role === 'origem') {
      kpis = card('N0 · vive o fogo', num(item.survive, 3), 'fração que inicia a projeção')
        + card('Morre no fogo', num(item.dead, 3), '1 − N0; mortalidade imediata')
        + card('P fica na mancha', num(item.stay, 3), 'sobrevive e não sai')
        + card('P chega ao destino', num(item.reach, 3), 'P(sair e chegar), não condicional')
        + card('P chegar | saiu', item.leave > 0 ? pct(item.reachGivenLeave) : '—',
          item.canReach === false ? 'fora de alcance' : 'rota dentro do alcance')
        + card('Alcance × rota', item.met ? num(item.maxKm, 0) + ' × ' + num(s.spread.dist, 0) + ' km' : '—',
          item.canReach === false ? 'não há como chegar' : 'distância possível')
        + card('Dispersão máx.', item.met ? num(item.met.dispersalKm, 1) + ' km' : '—',
          item.met && item.met.dispersalAgeDays ? 'idade ' + num(item.met.dispersalAgeDays, 0) + ' dias' : 'Santini / prior corpo-massa')
        + card('K efetivo', item.holling ? num(item.holling.Keff, 2) + ' ind/km²' : '—', 'alimento × clima ÷ competição')
        + card('Predação', item.holling ? pct(item.holling.risk) : '—', 'risco anual mecanístico')
        + card('Competição', item.holling ? num(item.holling.competition, 2) : '—', 'intra + inter + alimento')
        + card('Estresse do ano', item.holling ? pct(item.holling.stress) : '—', 'temperatura, VPD e seca')
        + card('Clima local (K)', pct(proj.climateBase), 'K0 observado já inclui o clima; não desconta de novo')
        + card('Tempo estimado', tempo, proj.model === 'IPM' ? 'IPM 5 classes' : 'logística + Markov');
    } else if (role === 'residente') {
      kpis = card('Efeito dos migrantes', (item.netEffect >= 0 ? '+' : '') + num(item.netEffect, 3),
          'alimento +' + num(item.foodGain, 3) + ' · pressão ' + num(item.pressure, 3))
        + card('K antes → depois', num(item.Kpre, 2) + ' → ' + num(item.Keff, 2) + ' ind/km²',
          'K0 ' + num(item.K0, 2) + ' · efeito da chegada')
        + card('P sobrevive ao fogo', item.met ? num(item.met.surviveFire, 3) : '—', 'só se o fogo atingir o destino')
        + card('Competição no IPM', num(proj.competition, 2), 'fator ' + num(proj.competitionEffect, 2))
        + card('Predação de fundo', pct(item.predationBackground), 'já incluída em K0; não é descontada de novo')
        + (item.predation ? card('Predação dos migrantes', pct(item.predation), 'risco adicional de quem chega') : '')
        + (item.herbivory ? card('Herbivoria dos migrantes', pct(item.herbivory), 'consumo sobre a planta') : '')
        + card('Estresse do ano', pct(item.stress), 'temperatura, VPD e seca')
        + card('Clima local (K)', pct(proj.climateBase), 'K0 observado já inclui o clima; não desconta de novo')
        + card('Crescimento r', num(proj.growth, 2), proj.model === 'IPM' ? 'λ do IPM' : 'Markov + traços')
        + card('Mortalidade anual', pct(proj.mortality), proj.model === 'IPM' ? 'IPM (sobrevivência por classe)' : 'fundo; competição já em K')
        + (item.v4 ? card('Elo forte v4', pct(item.v4.link_forte), 'maior P com um migrante') : '')
        + (item.v4 ? card('Declínio v4', pct(item.v4.neg), 'resposta negativa prevista') : '')
        + card('Tempo estimado', tempo, 'projeção de 10 anos');
    } else {
      kpis = card('P chega ao destino', num(item.reach, 3), 'P(sair e chegar), não condicional')
        + card('P chegar | saiu', item.leave > 0 ? pct(item.reachGivenLeave) : '—',
          item.canReach === false ? 'fora de alcance' : 'rota dentro do alcance')
        + card('P estabelece', num(item.establish, 3), 'P(chega)/(1+competição)')
        + card('Alcance × rota', item.met ? num(item.maxKm, 0) + ' × ' + num(s.spread.dist, 0) + ' km' : '—',
          item.canReach === false ? 'não há como chegar' : 'distância possível')
        + card('Dispersão máx.', item.met ? num(item.met.dispersalKm, 1) + ' km' : '—', 'Santini / prior corpo-massa')
        + card('Competição local', num(item.competition, 2), 'inter + alimento; fator ' + num(proj.competitionEffect, 2))
        + card('K efetivo', item.holling ? num(item.holling.Keff, 2) + ' ind/km²' : '—', 'alimento × clima ÷ competição')
        + card('Estresse do ano', item.holling ? pct(item.holling.stress) : '—', 'temperatura, VPD e seca')
        + card('Clima local (K)', pct(proj.climateBase), 'K0 observado já inclui o clima; não desconta de novo')
        + card('Crescimento r', num(proj.growth, 2), proj.model === 'IPM' ? 'λ do IPM' : 'Markov + traços')
        + (item.v4 ? card('Elo forte v4', pct(item.v4.link_forte), 'maior P com uma residente') : '')
        + (item.v4 ? card('Impacto v4', pct(item.v4.neg), 'maior P de declínio em residente') : '')
        + card('Tempo estimado', tempo, 'projeção de 10 anos');
    }
    q('amzEspKpis').innerHTML = kpis;
    const nota = q('amzEspNota');
    if (nota) {
      const rec = s.fire && s.fire.recorrencia;
      const recNota = rec && rec.mediana_anos != null
        ? '; recorrência observada de grandes anos de fogo na UF = ' + num(rec.mediana_anos, 0) + ' anos (contexto, não imposta)'
        : '';
      const fogoNota = (role === 'migrante'
        ? '; a chegada ocorre depois do fogo inicial'
        : (role === 'residente' && !s.same
          ? '; o destino não queimou no ano 0 e a chegada não sofre mortalidade pelo fogo'
          : '; fogo inicial único (sobrevivência ' + pct(proj.fireSurv) + ')'))
        + (proj.fireScenario
          ? '; <b>cenário ativo</b> com fogo a cada ' + proj.fireInterval + ' anos (recorrência observada; não é previsão)'
          : '; nenhum fogo futuro é imposto')
        + '. <b>Eixo y do gráfico:</b> N / N0 pós-fogo (D+0 = 1). A queda até N0 = '
        + (n0 > 0 ? pct(n0, 1) : '—') + ' é a mortalidade do fogo e está no cartão "N0 · vive o fogo". '
        + 'A trajetória mostrada começa DEPOIS desse ponto.'
        + (role === 'origem' && item && item.met && item.met.classe === 'Aves'
          ? ' <b>Nota de consistência:</b> a mortalidade direta de aves no modelo em S=1 ' +
            'é ~27%, acima de Jolly et al. (2021) (~7% em fogo severo), porque inclui ' +
            'fumaça e perda indireta; é limitação documentada, não erro de calibração.'
          : '');
      nota.innerHTML = '<b>Como estimamos o tempo:</b> '
        + (proj.model === 'IPM' ? 'IPM determinístico de 5 classes de tamanho (λ = ' + num(proj.lambda, 3) + ')' : 'projeção logística + cadeia de Markov de recuperação')
        + ', crescimento ' + num(proj.growth, 2) + ', mortalidade anual ' + pct(proj.mortality)
        + (proj.competition ? ' e competição ' + num(proj.competition, 2) + ' (fator ' + num(proj.competitionEffect, 2) + ')' : '')
        + (proj.predation ? '; predação via Holling ' + pct(proj.predation) : '')
        + (proj.Keff ? '; K efetivo ' + num(proj.Keff, 2) + ' ind/km²' : '')
        + (proj.stress ? '; estresse ' + pct(proj.stress) : '')
        + '; dispersão máxima por Santini et al. (2013) em mamíferos e prior corpo-massa nos demais táxons'
        + (item.met && item.met.dispersalAgeDays ? '; idade de dispersão observada/prevista ' + num(item.met.dispersalAgeDays, 0) + ' dias' : '')
        + fogoNota + recNota
        + '. <b>É uma estimativa condicional do modelo, não um tempo de extinção observado.</b> '
        + (item.isPlant
          ? 'N0 de plantas vem do modelo logístico ajustado à FTM (DBH e severidade da copa); '
            + 'casca, madeira, rebrota e banco de sementes são descritivos, não multiplicadores. '
            + 'A FTM é majoritariamente temperada; a transferência para a Amazônia é um prior cross-taxon documentado. '
          : 'N0 e sobrevivência ao fogo são screening mecanístico (FID, velocidade, refúgio, fumaça e traços); '
            + 'não há censo pós-fogo por espécie para calibrar esse valor. ')
        + 'O ano indicado é quando N/K cai abaixo de 1%.';
      const pt = item.plantTraits || (item.isPlant ? plantTraits(item.sp) : null);
      const traitBits = item.isPlant
        ? ['planta (sem ninhada)',
          'DBH ' + num(pt.dbh_cm, 1) + ' cm (' + pt.fonte_dbh + ')',
          'sobrevivência ao fogo pelo modelo FTM (DBH + severidade)',
          'casca ' + num(pt.bark_mm, 2) + ' mm (' + pt.fonte_casca + '; descritivo)',
          'madeira ' + num(pt.wood_density, 2) + ' g/cm³ (' + pt.fonte_madeira + '; descritivo)',
          'rebrota ' + pct(pt.resprout) + ' (' + pt.fonte_rebrota + '; descritivo)',
          'banco de sementes ' + pct(pt.seed_bank) + ' (' + pt.fonte_semente + '; descritivo)',
          'modelo ' + proj.model]
        : ['ninhada ' + num(item.met.litter, 2) + ' filhotes',
          'BMR ' + num(item.met.bmr, 1) + ' kJ/dia',
          'densidade ' + num(item.met.density, 2) + ' ind/km²',
          'FID ' + num(item.met.fid, 1) + ' m',
          'velocidade ' + num(item.met.speed, 1) + ' m/s',
          'refúgio ' + pct(item.met.refuge),
          'fumaça ' + pct(item.met.smokeMortality) + ' (dose ' + pct(item.met.smokeDose) + ')',
          'residência ' + num(item.met.durationSec, 1) + ' s',
          'escala ' + num(item.met.escala, 0) + ' km',
          'guilda ' + num(item.sp.guild, 0) + (item.sp.guild == 3 ? ' (carnívoro)' : (item.sp.guild == 1 ? ' (herbívoro)' : ' (onívoro/insetívoro)'))];
      nota.innerHTML += '<br><b>Traços usados:</b> ' + traitBits.join(' · ') + '.';
      if (!item.isPlant && item.holling) {
        if (+item.sp.guild === 3) {
          nota.innerHTML += ' <b>Holling:</b> N presas = ' + num(item.holling.preyN, 2)
            + ', K = ' + num(item.holling.K, 2) + ', f = ' + num(item.holling.f, 3)
            + ' (proxy PanTHERIA/GBIF, não consumo observado).';
        } else {
          nota.innerHTML += ' <b>Pressão de predação (Holling):</b> ' + pct(item.holling.risk) + '.';
        }
      }
      if (proj.model === 'IPM' && proj.fireSurvStage) {
        nota.innerHTML += '<br><b>Sobrevivência ao fogo por classe:</b> '
          + proj.fireSurvStage.map(function (v) { return pct(v); }).join(' · ') + '.';
      }
      if (item.v4) {
        nota.innerHTML += '<br><b>Camada v4 (invasão):</b> elo forte ' + pct(item.v4.link_forte)
          + ', declínio ' + pct(item.v4.neg) + '. '
          + 'São probabilidades de modelos empíricos de invasão (18 estudos), usadas como risco relativo de triagem; '
          + 'não alteram K_eff, IPM, status mecanístico ou a projeção. A transferência para a Amazônia pós-fogo não foi validada.';
      }
      if (role === 'residente') {
        nota.innerHTML += '<br><b>Efeito da chegada no K:</b> K pré ' + num(item.Kpre, 2)
          + ' → K pós ' + num(item.Keff, 2) + ' ind/km² (alimento +' + num(item.foodGain, 3)
          + ', pressão ' + num(item.pressure, 3) + '). O K pré é o equilíbrio do modelo antes dos migrantes '
          + '(K0 observado = ' + num(item.K0, 2) + ' ind/km² é a densidade de base); '
          + 'a chegada não aplica fogo e o efeito vem só da interação na mancha.';
      }
      if (role === 'migrante') {
        nota.innerHTML += '<br><b>Chegada:</b> a espécie não sofre mortalidade pelo fogo na mancha destino; '
          + 'P(chegar | saiu) = ' + pct(item.reachGivenLeave)
          + (item.canReach === false
            ? '; a rota excede o alcance máximo de ' + num(item.maxKm, 0) + ' km.'
            : '; a rota de ' + num(s.spread.dist, 0) + ' km cabe no alcance máximo de ' + num(item.maxKm, 0) + ' km.');
      }
    }
    const fate = role === 'origem'
      ? [
        { n: 'Morreu no fogo', v: item.dead * 100, c: '#ff5a5f' },
        { n: 'Ficou', v: item.stay * 100, c: '#3fb950' },
        { n: 'Saiu sem chegar', v: item.lost * 100, c: '#ff9f1c' },
        { n: 'Chegou', v: item.reach * 100, c: '#4ea8ff' }
      ]
      : (role === 'residente'
        ? [
          { n: 'Alimento +', v: Math.min(100, item.foodGain * 100), c: '#3fb950' },
          { n: 'Pressão', v: Math.min(100, item.pressure * 100), c: '#ff9f1c' },
          { n: 'K pós / K pré', v: item.Kpre > 0 ? Math.min(100, item.Keff / item.Kpre * 100) : 0, c: '#4ea8ff' }
        ]
        : [
          { n: 'P chega', v: item.reach * 100, c: '#4ea8ff' },
          { n: 'P estabelece', v: item.establish * 100, c: '#3fb950' },
          { n: 'Perda', v: Math.max(0, (item.reach - item.establish) * 100), c: '#ff9f1c' }
        ]);
    const press = role === 'origem'
      ? [
        { n: 'Fogo', v: item.dead * 100, c: '#ff5a5f' },
        { n: 'Dispersão perdida', v: item.lost * 100, c: '#ff9f1c' },
        { n: 'Ficou', v: item.stay * 100, c: '#3fb950' }
      ]
      : (role === 'residente'
        ? [
          { n: 'Competição', v: Math.min(100, item.pressure * 100), c: '#ff9f1c' },
          { n: 'Mortalidade anual', v: Math.min(100, proj.mortality * 100), c: '#93a0bf' },
          { n: 'Crescimento', v: Math.min(100, proj.growth * 100), c: '#3fb950' }
        ]
        : [
          { n: 'Competição', v: item.competition * 100, c: '#ff9f1c' },
          { n: 'Não estabelece', v: Math.max(0, (item.reach - item.establish) * 100), c: '#ff5a5f' },
          { n: 'Estabelece', v: item.establish * 100, c: '#3fb950' }
        ]);
    modal.classList.add('on');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('amz-modal-open');
    // n0 já foi declarado no topo da função (evita temporal dead zone).
    // O gráfico mostra a trajetória RELATIVA ao N0 pós-fogo. Antes ele plotava
    // N0*vals[t] com um ponto "pré-fogo = 1" na frente: como N0 é pequeno
    // (ex.: 21% após o fogo), toda a trajetória ficava esmagada no fundo do
    // eixo e parecia "zero antes do ano 1". A mortalidade do fogo em si não
    // desaparece — ela continua explícita no cartão "N0 · vive o fogo" e no
    // subtítulo do gráfico. O eixo y passa a ser "N / N0 pós-fogo" (D+0 = 1).
    const temPreFogo = role !== 'migrante';
    const xs = (temPreFogo ? ['D+0'] : ['D+0'])
      .concat(proj.vals.slice(1).map(function (_, i) { return 'ano ' + (i + 1); }));
    const ys = proj.vals.slice(); // vals[0] = 1 = D+0 (relativo a N0)
    const ymax = Math.max(0.05, Math.max.apply(null, ys)) * 1.08;
    // Subtítulo: mostra N0 absoluto e a escala do eixo y.
    const notaSub = q('amzEspSub');
    if (notaSub) {
      const n0txt = (n0 > 0 ? num(n0, 3) : '—');
      notaSub.textContent = 'Projeção de 10 anos · eixo y = N / N0 pós-fogo · ' +
        'N0 (sobreviventes ao fogo) = ' + n0txt + (n0 > 0 ? ' (' + pct(n0, 1) + ')' : '');
    }
    setTimeout(function () {
      if (typeof linha === 'function' && q('amzEspTraj')) {
        linha('amzEspTraj', xs, [
          { n: item.sp.nome.split(' ')[0] + ' (N / N0 pós-fogo)', v: ys, c: '#4ea8ff' }
        ], ymax, true);
      }
      if (typeof barras === 'function' && q('amzEspBars')) {
        barras('amzEspBars', fate.map(function (x) { return x.n; }), [
          { v: fate.map(function (x) { return x.v; }), n: '%', c: '#4ea8ff' }
        ], 100, true);
      }
      if (typeof barras === 'function' && q('amzEspPress')) {
        barras('amzEspPress', press.map(function (x) { return x.n; }), [
          { v: press.map(function (x) { return x.v; }), n: '%', c: '#ff9f1c' }
        ], 100, true);
      }
    }, 40);
    // A tabela usa o mesmo critério do gráfico: N0 × vals, com zero a partir
    // do ano de exclusão. Assim tabela, gráfico e rótulo concordam.
    let tab = '<table class="amz-table"><thead><tr><th>Ano</th><th>N absoluto (N0 × vals)</th><th>N / N0 pós-fogo</th><th>Evento</th></tr></thead><tbody>';
    proj.vals.forEach(function (v, i) {
      const ev = proj.eventos.filter(function (e) { return e.ano === i; }).map(function (e) { return e.texto; }).join(', ');
      const rotulo = i === 0 ? (role === 'origem' ? 'D+0 (fogo)' : (role === 'residente' && s.same ? 'D+0 (fogo)' : 'D+0')) : 'ano ' + i;
      const vTab = (proj.exclusionYear != null && i >= proj.exclusionYear) ? 0 : v;
      const abs = vTab * n0;
      tab += '<tr><td>' + rotulo + '</td><td><b>' + num(abs, 4) + '</b></td><td>' + num(vTab, 3) + '</td><td>' + esc(ev || (i === 0 ? 'após o fogo' : '')) + '</td></tr>';
    });
    tab += '</tbody></table>';
    q('amzEspTabela').innerHTML = tab;
  }

  window.amzFecharEspecie = function () {
    const modal = q('amzEspModal');
    if (modal) {
      modal.classList.remove('on');
      modal.setAttribute('aria-hidden', 'true');
    }
    document.body.classList.remove('amz-modal-open');
  };

  /* --------------------------------------------------------------- trophic page */
  function openTrophicWeb() {
    const s = AMZ.lastSim;
    if (!s) {
      // Sem simulação, a página ainda abre o catálogo local (C1/C2). É útil
      // para inspecionar a comunidade antes de rodar o cenário.
      const m = mancha(AMZ.destino || AMZ.origem) || {};
      const local = m.local_id || Object.keys(AMZ.locais)[0] || 'manaus';
      const tag = m.tag || 'C1';
      const st = q('amzSimStatus');
      if (st) st.textContent = 'Abrindo catálogo local; simule para incluir migrantes e o elo v4.';
      window.open('cadeia_trofica.html?local=' + encodeURIComponent(local)
        + '&tag=' + encodeURIComponent(tag) + '&from=catalog', '_blank', 'noopener');
      return;
    }
    const loc = AMZ.locais[s.dst.local_id] || {};
    const srcLoc = AMZ.locais[s.src.local_id] || {};
    // A nova aba pode não herdar o sessionStorage (noopener, políticas do
    // navegador ou cota). Guardamos também no localStorage com um token na
    // URL, para a página da cadeia receber exatamente a simulação atual.
    const token = 'sim' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const payload = {
      version: 2,
      token: token,
      generatedAt: new Date().toISOString(),
      local: s.dst.local_id,
      tag: s.dst.tag,
      localName: loc.nome || s.dst.local_id,
      uf: loc.uf || '',
      origin: {
        local: s.src.local_id,
        tag: s.src.tag,
        localName: srcLoc.nome || s.src.local_id,
        uf: srcLoc.uf || ''
      },
      destination: {
        local: s.dst.local_id,
        tag: s.dst.tag,
        localName: loc.nome || s.dst.local_id,
        uf: loc.uf || ''
      },
      same: !!s.same,
      routeKm: +s.spread.dist || 0,
      // O destino só queima no ano 0 quando é a mesma mancha. Para outra
      // mancha, o v4 usa env_change = 0, igual ao runSimulation.
      fire: s.same
        ? (s.fire ? { sevP: +s.fire.sevP || 0, severe: !!s.fire.severe } : null)
        : { sevP: 0, severe: false },
      arrivalThreshold: s.arrivalThreshold != null ? +s.arrivalThreshold : 0.01,
      // Limiar apenas de tela, herdado do slider da página principal. Não
      // muda nenhum cálculo: a cadeia trófica recebe sempre a lista completa.
      visualThreshold: +limiarExibir() || 0,
      visualMetric: AMZ.limiarModo === 'cond' ? 'cond' : 'reach',
      nArrivalsAll: s.nArrivalsAll != null ? +s.nArrivalsAll : (s.arrivals || []).length,
      nArrivalsExcluded: s.nArrivalsExcluded != null ? +s.nArrivalsExcluded : 0,
      v4: s.v4 || null,
      residents: (s.destResidents || []).map(function (r) {
        return {
          sp: r.sp, isPlant: !!r.isPlant, role: 'residente',
          K0: +r.K0 || 0, Kpre: +r.Kpre || 0, Keff: +r.Keff || 0,
          pressure: +r.pressure || 0, foodGain: +r.foodGain || 0,
          netEffect: +r.netEffect || 0, status: r.status || '',
          competition: +r.competition || 0, predation: +r.predation || 0,
          herbivory: +r.herbivory || 0, stress: +r.stress || 0,
          v4: r.v4 || null, top: r.top || []
        };
      }),
      arrivals: (s.arrivalsAll || s.arrivals || []).map(function (a) {
        return {
          sp: a.sp, isPlant: !!a.isPlant, role: 'migrante',
          reach: +a.reach || 0, establish: +a.establish || 0,
          reachGivenLeave: +a.reachGivenLeave || 0,
          canReach: a.canReach !== false, maxKm: +a.maxKm || 0,
          competition: +a.competition || 0, statusDest: a.statusDest || '',
          v4: a.v4 || null
        };
      })
    };
    const json = JSON.stringify(payload);
    try { sessionStorage.setItem('amz_trophic_payload_v1', json); } catch (e) {}
    try {
      // Mantém só o payload da simulação atual; evita encher a cota do
      // localStorage depois de várias simulações.
      const prefix = 'amz_trophic_payload_';
      const keep = prefix + token;
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && key.indexOf(prefix) === 0 && key !== keep) localStorage.removeItem(key);
      }
      localStorage.setItem(keep, json);
    } catch (e) {}
    const url = 'cadeia_trofica.html?local=' + encodeURIComponent(s.dst.local_id)
      + '&tag=' + encodeURIComponent(s.dst.tag) + '&from=sim&sim=' + encodeURIComponent(token);
    window.open(url, '_blank');
  }

  /* --------------------------------------------------------------- persistence */
  async function api(action, payload, method) {
    let url = 'index.php?api=amazonia&action=' + encodeURIComponent(action);
    if (method === 'GET' && payload) {
      if (payload.local_id) url += '&local_id=' + encodeURIComponent(payload.local_id);
      if (payload.incluir_especies != null) url += '&incluir_especies=' + encodeURIComponent(payload.incluir_especies);
    }
    const opt = { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store' };
    if (opt.method !== 'GET') opt.body = JSON.stringify(payload || {});
    const r = await fetch(url, opt);
    const txt = await r.text();
    if (/^\s*<!doctype|^\s*<html/i.test(txt)) throw new Error('servidor devolveu HTML');
    let j;
    try { j = JSON.parse(txt); } catch (e) { throw new Error('resposta inválida do servidor'); }
    if (!j || j.ok === false) throw new Error((j && j.erro) || 'erro no servidor');
    return j;
  }

  function mergeManchas(list) {
    (list || []).forEach(function (m) {
      addMancha({
        local_id: m.local_id, tag: m.tag, nome: m.nome, lat: +m.lat, lon: +m.lon,
        raio_km: +m.raio_km, area_km2: +m.area_km2,
        fabrica: +m.fabrica === 1 || m.tag === 'C1' || m.tag === 'C2', saved: true
      }, true);
    });
  }

  async function syncServer() {
    try {
      const seed = await api('semear', {}, 'POST');
      const d = await api('carregar', { incluir_especies: 0 }, 'GET');
      mergeManchas(d.manchas || []);
      AMZ.server = true;
      fillManchaSelects();
      await loadLocalServer(AMZ.localId);
      setStatus(seed.cache ? 'Servidor conectado.' : 'Manchas de fábrica criadas no servidor.');
    } catch (e) {
      AMZ.server = false;
      setStatus('Modo local (servidor indisponível): ' + e.message, true);
    }
  }

  async function loadLocalServer(lid) {
    if (!AMZ.server || !lid) return;
    try {
      const d = await api('carregar', { local_id: lid }, 'GET');
      mergeManchas(d.manchas || []);
      const byKey = {};
      (d.colocacoes || []).forEach(function (row) {
        const key = row.local_id + '|' + row.mancha_tag;
        if (!byKey[key]) byKey[key] = [];
        byKey[key].push(Object.assign({}, row.dados || {}, {
          nome: row.nome, tipo: row.tipo || 'animal', fonte: row.fonte || 'servidor',
          _fabrica: +row.fabrica === 1
        }));
      });
      const localKeys = Object.keys(AMZ.manchas).filter(function (k) { return mancha(k).local_id === lid; });
      const hasAny = (d.colocacoes || []).length > 0;
      localKeys.forEach(function (k) {
        if (byKey[k]) AMZ.colocacoes[k] = byKey[k];
        else if (hasAny && mancha(k).fabrica) AMZ.colocacoes[k] = [];
      });
      AMZ.loadedLocals[lid] = true;
      fillManchaSelects();
    } catch (e) {
      setStatus('Não foi possível carregar espécies do servidor: ' + e.message, true);
    }
  }

  async function ensureLocalLoaded(lid) {
    if (!AMZ.server || !lid || AMZ.loadedLocals[lid]) return;
    await loadLocalServer(lid);
  }

  async function persistMancha(m) {
    if (!m) return false;
    try {
      await api('salvar_mancha', {
        local_id: m.local_id, tag: m.tag, nome: m.nome, lat: m.lat, lon: m.lon,
        raio_km: m.raio_km, area_km2: m.area_km2
      });
      computeFireRefs();
      return true;
    } catch (e) {
      setStatus('Mancha mantida localmente: ' + e.message, true);
      return false;
    }
  }

  async function persistSpecies(key) {
    const m = mancha(key);
    if (!m) return false;
    const arr = speciesForMancha(key);
    try {
      await api('salvar_lote', {
        local_id: m.local_id, manchas: [],
        colocacoes: arr.map(function (sp) {
          return {
            mancha_tag: m.tag, nome: sp.nome, tipo: sp.tipo || 'animal',
            fonte: sp.fonte || 'manual', dados: cleanSpecies(sp)
          };
        })
      });
      setStatus('Espécies de ' + m.tag + ' salvas no servidor.');
      return true;
    } catch (e) {
      setStatus('Espécies mantidas localmente: ' + e.message, true);
      return false;
    }
  }

  function cleanSpecies(sp) {
    const o = {};
    Object.keys(sp || {}).forEach(function (k) {
      if (k.charAt(0) !== '_' && k !== 'dados') o[k] = sp[k];
    });
    return o;
  }

  function addSpeciesToMancha(key, sp, fonte) {
    if (!sp || !sp.nome) return false;
    const arr = ensurePlacementList(key);
    const target = binomial(sp.nome);
    if (arr.some(function (x) { return binomial(x.nome) === target; })) return false;
    const copy = Object.assign({}, sp, { fonte: fonte || sp.fonte || 'manual' });
    arr.push(copy);
    return true;
  }

  function removeSpeciesFromMancha(key, nome) {
    const arr = ensurePlacementList(key);
    const target = binomial(nome);
    const before = arr.length;
    AMZ.colocacoes[key] = arr.filter(function (x) { return binomial(x.nome) !== target; });
    return AMZ.colocacoes[key].length !== before;
  }

  /* --------------------------------------------------------------- manage UI */
  function openManageTab(tab) {
    const modal = q('amzModal');
    if (!modal) return;
    modal.classList.add('on');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('amz-modal-open');
    const t = tab || 'manchas';
    qa('#amzModalTabs button').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-amz-tab') === t);
    });
    qa('.amz-modal-panel').forEach(function (p) {
      p.classList.toggle('on', p.getAttribute('data-panel') === t);
    });
    if (t === 'manchas') renderManchaManager();
    if (t === 'especies') refreshSpeciesLists();
    if (t === 'ia') refreshIaTargets();
    if (t === 'fontes') renderSources();
  }

  function closeManage() {
    const modal = q('amzModal');
    if (modal) {
      modal.classList.remove('on');
      modal.setAttribute('aria-hidden', 'true');
    }
    document.body.classList.remove('amz-modal-open');
  }

  window.amzAbrirGerenciar = function (tab) { openManageTab(tab || 'manchas'); };
  window.amzFecharGerenciar = closeManage;

  function renderManchaManager() {
    const sel = q('mgrLocal');
    fillLocalSelect(sel, AMZ.localId);
    const list = q('mgrManchas');
    if (!list) return;
    const keys = Object.keys(AMZ.manchas).filter(function (k) { return mancha(k).local_id === AMZ.localId; });
    if (!keys.length) {
      list.innerHTML = '<div class="amz-empty">Nenhuma mancha. Use “Nova mancha”.</div>';
      return;
    }
    list.innerHTML = keys.sort(function (a, b) { return mancha(a).tag.localeCompare(mancha(b).tag); }).map(function (k) {
      const m = mancha(k);
      const sp = speciesForMancha(k).length;
      return '<div class="amz-mancha-card">'
        + '<div class="amz-mancha-card-head"><b>' + esc(m.tag) + '</b>'
        + '<span class="amz-chip ' + (m.fabrica ? 'ok' : '') + '">' + (m.fabrica ? 'fábrica' : 'sua') + '</span>'
        + '<span class="amz-chip">' + fmtArea(m.area_km2) + '</span></div>'
        + '<small>' + m.lat.toFixed(4) + ', ' + m.lon.toFixed(4) + ' · raio ' + num(m.raio_km, 0) + ' km · ' + sp + ' espécies</small>'
        + '<div class="amz-mancha-actions">'
        + '<button class="sec" type="button" onclick="amzMgrAcao(\'prever\',\'' + esc(k) + '\')">Prever</button>'
        + '<button class="sec" type="button" onclick="amzMgrAcao(\'origem\',\'' + esc(k) + '\')">Origem</button>'
        + '<button class="sec" type="button" onclick="amzMgrAcao(\'destino\',\'' + esc(k) + '\')">Destino</button>'
        + '<button class="danger" type="button" onclick="amzMgrAcao(\'excluir\',\'' + esc(k) + '\')">Excluir</button>'
        + '</div></div>';
    }).join('');
  }

  window.amzMgrAcao = function (acao, key) {
    if (!mancha(key)) return;
    if (acao === 'prever') { selectForecast(key); closeManage(); }
    else if (acao === 'origem') { setOrigin(key); closeManage(); }
    else if (acao === 'destino') { setDestination(key); closeManage(); }
    else if (acao === 'excluir') {
      const m = mancha(key);
      if (!confirm('Excluir a mancha ' + m.tag + ' de ' + (AMZ.locais[m.local_id] || {}).nome + '?')) return;
      delete AMZ.manchas[key];
      delete AMZ.colocacoes[key];
      AMZ.removedManchas[key] = true;
      saveRemoved();
      if (AMZ.origem === key) { AMZ.origem = AMZ.localId + '|C1'; if (!mancha(AMZ.origem)) { const k = Object.keys(AMZ.manchas)[0]; if (k) AMZ.origem = k; } }
      if (AMZ.destino === key) AMZ.destino = pickOtherMancha(AMZ.origem) || AMZ.origem;
      if (AMZ.forecastKey === key) AMZ.forecastKey = AMZ.origem;
      if (AMZ.server) api('apagar_mancha', { local_id: m.local_id, tag: m.tag }).catch(function () {});
      computeFireRefs();
      syncControls(); drawMap(false); renderAll(); renderManchaManager(); scheduleSimulation();
    }
  };

  function selectedIaLocais() {
    const sel = q('mgrIaLocais');
    if (!sel) return [];
    return Array.prototype.slice.call(sel.selectedOptions || [])
      .map(function (o) { return o.value; })
      .filter(function (lid) { return !!AMZ.locais[lid]; });
  }

  function fillIaLocais() {
    const sel = q('mgrIaLocais');
    if (!sel) return;
    const keep = {};
    Array.prototype.forEach.call(sel.selectedOptions || [], function (o) { keep[o.value] = true; });
    const opts = Object.keys(AMZ.locais).sort(function (a, b) {
      return (AMZ.locais[a].nome || '').localeCompare(AMZ.locais[b].nome || '', 'pt-BR');
    }).map(function (lid) {
      const l = AMZ.locais[lid];
      return '<option value="' + esc(lid) + '"' + (keep[lid] ? ' selected' : '') + '>'
        + esc(l.nome) + ' — ' + esc(l.uf) + '</option>';
    }).join('');
    sel.innerHTML = opts;
  }

  function refreshIaTargets() {
    const sel = q('mgrIaTarget');
    if (sel) {
      sel.innerHTML = manchaOptionsHtml();
      sel.value = AMZ.mgrManchaKey;
    }
    fillIaLocais();
    if (AMZ.iaParsed) renderIaComparison();
  }

  function refreshSpeciesLists() {
    const sel = q('mgrManchaSel');
    if (sel) {
      if (!sel.options.length) sel.innerHTML = manchaOptionsHtml();
      if (mancha(AMZ.mgrManchaKey)) sel.value = AMZ.mgrManchaKey;
    }
    const key = AMZ.mgrManchaKey;
    const m = mancha(key);
    const info = q('mgrEspecieInfo');
    if (!m) {
      if (info) info.textContent = 'Escolha uma mancha.';
      return;
    }
    const loc = AMZ.locais[m.local_id] || {};
    const placed = speciesForMancha(key);
    const search = normName((q('mgrBusca') || {}).value || '');
    if (info) {
      info.innerHTML = '<b>' + esc(loc.nome) + ' · ' + esc(m.tag) + '</b> · ' + placed.length + ' espécies na mancha · '
        + (m.fabrica ? 'fábrica' : 'criada por você') + ' · ' + fmtArea(m.area_km2);
    }
    const cat = (AMZ.especiesLocais[m.local_id] || []).filter(function (s) {
      if (!search) return true;
      return normName(s.nome).indexOf(search) >= 0 || normName(s.classe || s.grupo || '').indexOf(search) >= 0;
    });
    const catEl = q('mgrCatalogo');
    if (catEl) {
      if (!cat.length) catEl.innerHTML = '<div class="amz-empty">Nenhuma espécie encontrada.</div>';
      else {
        catEl.innerHTML = cat.slice(0, 240).map(function (s) {
          const exists = placed.some(function (p) { return binomial(p.nome) === binomial(s.nome); });
          return '<div class="amz-list-row">'
            + '<span class="amz-list-name" title="' + esc(s.nome) + '">' + esc(s.nome) + '</span>'
            + '<span class="amz-chip">' + esc(s.classe || s.grupo || '?') + '</span>'
            + '<button class="sec" type="button" ' + (exists ? 'disabled' : '') + ' onclick="amzMgrAddEspecie(this.dataset.nome)" data-nome="' + esc(s.nome) + '">'
            + (exists ? 'na mancha' : '+') + '</button></div>';
        }).join('') + (cat.length > 240 ? '<div class="amz-note">Mostrando 240 de ' + cat.length + '.</div>' : '');
      }
    }
    const colEl = q('mgrColocadas');
    if (colEl) {
      if (!placed.length) colEl.innerHTML = '<div class="amz-empty">Nenhuma espécie nesta mancha.</div>';
      else {
        colEl.innerHTML = placed.slice().sort(function (a, b) { return String(a.nome).localeCompare(String(b.nome)); }).map(function (s) {
          return '<div class="amz-list-row">'
            + '<span class="amz-list-name" title="' + esc(s.nome) + '">' + esc(s.nome) + '</span>'
            + '<span class="amz-chip">' + esc(s.classe || s.grupo || s.tipo || '?') + '</span>'
            + '<button class="danger" type="button" onclick="amzMgrRemoveEspecie(this.dataset.nome)" data-nome="' + esc(s.nome) + '">x</button></div>';
        }).join('');
      }
    }
  }

  window.amzMgrAddEspecie = function (nome) {
    const m = mancha(AMZ.mgrManchaKey);
    if (!m) return;
    const sp = (AMZ.especiesLocais[m.local_id] || []).find(function (x) { return x.nome === nome; });
    if (!sp) { toast('Espécie não encontrada no catálogo local', 'err'); return; }
    if (!addSpeciesToMancha(AMZ.mgrManchaKey, sp, 'catálogo local')) {
      toast('Essa espécie já está na mancha', 'warn');
      return;
    }
    refreshSpeciesLists();
    persistSpecies(AMZ.mgrManchaKey);
    renderForecast();
    scheduleSimulation();
    toast('Espécie adicionada', 'ok');
  };

  window.amzMgrRemoveEspecie = function (nome) {
    const m = mancha(AMZ.mgrManchaKey);
    if (!m) return;
    if (!removeSpeciesFromMancha(AMZ.mgrManchaKey, nome)) return;
    if (AMZ.server) {
      api('apagar_especie', { local_id: m.local_id, mancha_tag: m.tag, nome: nome })
        .then(function () { setStatus('Espécie removida do servidor.'); })
        .catch(function (e) { setStatus('Removida só localmente: ' + e.message, true); });
    }
    refreshSpeciesLists();
    renderForecast();
    scheduleSimulation();
    toast('Espécie removida', 'ok');
  };

  window.amzManualAdd = function () {
    const m = mancha(AMZ.mgrManchaKey);
    if (!m) { toast('Escolha uma mancha', 'err'); return; }
    const nome = (q('mgrManualNome') || {}).value || '';
    if (!nome.trim()) { toast('Informe o nome científico', 'err'); return; }
    const tipo = (q('mgrManualTipo') || {}).value === 'planta' ? 'planta' : 'animal';
    const sp = {
      nome: nome.trim(), tipo: tipo,
      grupo: tipo === 'planta' ? 'Plantae' : 'Animalia',
      classe: tipo === 'planta' ? 'Plantae' : 'Animalia',
      MEC: tipo === 'planta' ? null : ((q('mgrManualMec') || {}).value || 'CURSORIAL'),
      Mkg: tipo === 'planta' ? null : (+((q('mgrManualMkg') || {}).value) || 0.05),
      guild: +((q('mgrManualGuild') || {}).value) || 2,
      ordem: ((q('mgrManualOrdem') || {}).value || '').trim() || null,
      hab: 'terrestre', fonte: 'manual'
    };
    if (!addSpeciesToMancha(AMZ.mgrManchaKey, sp, 'manual')) { toast('Essa espécie já está na mancha', 'warn'); return; }
    (q('mgrManualNome') || {}).value = '';
    refreshSpeciesLists();
    persistSpecies(AMZ.mgrManchaKey);
    renderForecast();
    scheduleSimulation();
    toast('Espécie manual adicionada', 'ok');
  };

  /* ------------------------------------------------------------------- IA */
  function parseIAList(raw) {
    let txt = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    if (!txt) throw new Error('Cole o JSON da IA.');
    let data;
    try { data = JSON.parse(txt); }
    catch (e) {
      const a = txt.indexOf('{'), b = txt.lastIndexOf('}');
      if (a >= 0 && b > a) data = JSON.parse(txt.slice(a, b + 1));
      else throw e;
    }
    let list = [];
    if (Array.isArray(data)) list = data;
    else if (Array.isArray(data.especies)) list = data.especies;
    else if (Array.isArray(data.areas)) {
      data.areas.forEach(function (area) {
        (area.especies || []).forEach(function (s) {
          list.push(Object.assign({ area: area.id || '', fonte: area.fonte || s.fonte || null }, s));
        });
      });
    } else if (Array.isArray(data.animais) || Array.isArray(data.plantas)) {
      list = (data.animais || []).concat(data.plantas || []);
    }
    if (!list.length) throw new Error('Nenhuma espécie encontrada no JSON.');
    return list.filter(function (s) { return s && s.nome; });
  }

  function matchSpecies(nome) {
    const target = normName(nome);
    const bin = binomial(nome);
    // 1) catálogo da primeira localidade selecionada (ou da mancha de destino)
    let lid = selectedIaLocais()[0];
    if (!lid) {
      const m = mancha(AMZ.mgrManchaKey);
      lid = m ? m.local_id : null;
    }
    const local = lid ? (AMZ.especiesLocais[lid] || []) : [];
    let found = local.find(function (s) { return normName(s.nome) === target; })
      || local.find(function (s) { return binomial(s.nome) === bin; });
    if (found) return { sp: found, origem: 'catálogo local' };
    // 2) catálogo amazônico global
    found = AMZ.espByName[target] || AMZ.espByName[bin];
    if (found) return { sp: found, origem: 'catálogo amazônico' };
    // 3) gênero + epíteto aproximado
    const p = target.split(' ');
    if (p[0] && p[1]) {
      const all = Object.keys(AMZ.espByName).map(function (k) { return AMZ.espByName[k]; });
      found = all.find(function (s) {
        const q = normName(s.nome).split(' ');
        return q[0] === p[0] && q[1] && q[1][0] === p[1][0] && Math.abs(q[1].length - p[1].length) <= 2;
      });
      if (found) return { sp: found, origem: 'nome aproximado' };
    }
    return { sp: null, origem: 'novo' };
  }

  function compareIA() {
    const el = q('mgrIaResult');
    try {
      const list = parseIAList((q('mgrIaJson') || {}).value || '');
      const rows = list.map(function (o) {
        const match = matchSpecies(o.nome);
        return { bruto: o, match: match.sp, origem: match.origem };
      });
      AMZ.iaParsed = rows;
      renderIaComparison();
      const novos = rows.filter(function (r) { return !r.match; }).length;
      toast(rows.length + ' espécies: ' + (rows.length - novos) + ' já temos, ' + novos + ' novas', 'ok');
    } catch (e) {
      if (el) el.innerHTML = '<div class="amz-empty">JSON inválido: ' + esc(e.message) + '</div>';
      toast('JSON inválido: ' + e.message, 'err');
    }
  }

  function renderIaComparison() {
    const el = q('mgrIaResult');
    if (!el || !AMZ.iaParsed) return;
    const rows = AMZ.iaParsed;
    const novos = rows.filter(function (r) { return !r.match; }).length;
    let html = '<div class="amz-dest-resumo"><span class="amz-chip ok">' + (rows.length - novos) + ' no catálogo</span>'
      + '<span class="amz-chip sev">' + novos + ' novas</span></div>'
      + '<table class="amz-table"><thead><tr><th>Nome da IA</th><th>Status</th><th>Correspondência</th><th>Tipo</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      const tipo = (r.match ? r.match.tipo : (r.bruto.tipo || 'animal')) === 'planta' ? '🌿 planta' : '🐾 animal';
      html += '<tr><td>' + esc(r.bruto.nome) + '</td>'
        + '<td><span class="amz-badge ' + (r.match ? 'ficou' : 'chegou') + '">' + (r.match ? 'já temos' : 'nova') + '</span></td>'
        + '<td>' + esc(r.match ? r.match.nome : r.origem) + '</td>'
        + '<td>' + tipo + '</td></tr>';
    });
    html += '</tbody></table><div class="amz-note">A importação usa os traços do catálogo quando a espécie já existe; caso contrário, cria a espécie com os dados da IA.</div>';
    el.innerHTML = html;
  }

  function iaTargetKeys() {
    const locais = selectedIaLocais();
    const incluirC2 = !!(q('mgrIaC2') || {}).checked;
    const keys = [];
    if (locais.length) {
      locais.forEach(function (lid) {
        const todas = Object.keys(AMZ.manchas).filter(function (k) { return mancha(k).local_id === lid; });
        const fabrica = todas.filter(function (k) { return mancha(k).fabrica; });
        const base = fabrica.length ? fabrica : todas;
        base.forEach(function (k) {
          const m = mancha(k);
          if (m && (incluirC2 || m.tag === 'C1')) keys.push(k);
        });
      });
    } else {
      const key = (q('mgrIaTarget') || {}).value || AMZ.mgrManchaKey;
      if (mancha(key)) keys.push(key);
    }
    return keys.filter(function (k, i) { return keys.indexOf(k) === i; });
  }

  async function importIA() {
    if (!AMZ.iaParsed) { compareIA(); if (!AMZ.iaParsed) return; }
    const keys = iaTargetKeys();
    if (!keys.length) { toast('Escolha ao menos uma localidade ou uma mancha', 'err'); return; }
    const locais = keys.map(function (k) { return mancha(k).local_id; })
      .filter(function (lid, i, arr) { return arr.indexOf(lid) === i; });
    setMgrStatus('Carregando ' + locais.length + ' localidade(s)...');
    await Promise.all(locais.map(ensureLocalLoaded));

    const preparadas = AMZ.iaParsed.map(function (r) {
      const base = r.match ? Object.assign({}, r.match) : {
        nome: r.bruto.nome, tipo: r.bruto.tipo || 'animal',
        grupo: r.bruto.grupo || (r.bruto.tipo === 'planta' ? 'Plantae' : 'Animalia'),
        classe: r.bruto.classe || r.bruto.grupo || null,
        MEC: r.bruto.MEC || (r.bruto.tipo === 'planta' ? null : 'CURSORIAL'),
        Mkg: r.bruto.Mkg != null ? +r.bruto.Mkg : (r.bruto.tipo === 'planta' ? null : 0.05),
        guild: r.bruto.guild != null ? +r.bruto.guild : 2,
        ordem: r.bruto.ordem || null,
        hab: r.bruto.hab || 'terrestre',
        porte: r.bruto.porte || (r.bruto.tipo === 'planta' ? 'arvore' : null),
        densidade_ind_ha: r.bruto.densidade_ind_ha != null ? +r.bruto.densidade_ind_ha : null,
        fonte: 'IA'
      };
      base.fonte = r.match ? (r.origem || 'catálogo') : 'IA';
      return base;
    });

    let add = 0, skip = 0, salvos = 0;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      ensurePlacementList(key);
      preparadas.forEach(function (sp) {
        if (addSpeciesToMancha(key, sp, sp.fonte)) add++;
        else skip++;
      });
      const ok = await persistSpecies(key);
      if (ok) salvos++;
      setMgrStatus('Importando... ' + (i + 1) + '/' + keys.length + ' manchas');
    }
    AMZ.mgrManchaKey = keys[0];
    refreshSpeciesLists();
    renderForecast();
    scheduleSimulation();
    toast('Importação: ' + add + ' inserções em ' + keys.length + ' manchas · ' + locais.length + ' localidade(s)',
      'ok');
    setMgrStatus('Importação concluída em ' + keys.length + ' manchas (' + locais.length + ' localidades): '
      + add + ' inserções, ' + skip + ' já existentes, ' + salvos + ' manchas salvas no servidor.');
  }

  function copyPrompt() {
    const m = mancha(AMZ.mgrManchaKey) || mancha(AMZ.forecastKey);
    if (!m) return;
    const selLocais = selectedIaLocais();
    const locais = (selLocais.length ? selLocais : [m.local_id]).map(function (lid) { return AMZ.locais[lid]; }).filter(Boolean);
    const loc = AMZ.locais[m.local_id] || {};
    const atual = speciesForMancha(AMZ.mgrManchaKey).slice(0, 40).map(function (s) { return '- ' + s.nome; }).join('\n');
    let t = 'Você é um pesquisador ecológico. Pesquise em GBIF, iNaturalist, SpeciesLink, Flora do Brasil 2020, ICMBio e artigos revisados quais espécies (fauna e flora) ocorrem nas áreas abaixo. Devolva SOMENTE JSON válido.\n\n';
    t += 'Localidades de destino: ' + locais.map(function (l) { return l.nome + ' (' + l.uf + ', ' + l.bioma + ', ' + l.tipo + ')'; }).join('; ') + '\n';
    t += 'Mancha de referência: ' + m.tag + ' · centro ' + (+m.lat).toFixed(4) + ',' + (+m.lon).toFixed(4) + ' · raio ' + num(m.raio_km, 0) + ' km\n';
    t += 'A mesma lista será importada para todas as localidades marcadas (C1 e, se escolhido, C2).\n';
    t += 'Mês de referência: ' + AMZ.mes + '/' + AMZ.ano + '\n\n';
    t += 'Espécies que já temos nesta mancha (não precisa repetir):\n' + (atual || '(nenhuma)') + '\n\n';
    t += 'FORMATO:\n{"areas":[{"id":"' + m.tag + '","fonte":{"nome":"GBIF 2024","url":"https://www.gbif.org/"},"especies":[';
    t += '{"nome":"Panthera onca","tipo":"animal","MEC":"CURSORIAL","Mkg":83.94,"guild":3,"ordem":"Carnivora","hab":"terrestre"},';
    t += '{"nome":"Bertholletia excelsa","tipo":"planta","porte":"arvore","densidade_ind_ha":3.1}]}]}\n\n';
    t += 'REGRAS:\n- Sempre inclua fonte com URL verificável.\n- MEC ∈ {VOO, CURSORIAL, ARBORICOLA, FOSSORIAL, ABRIGO, LENTO, REFUGIO, AQUATICO}.\n';
    t += '- guild: 1 herbívoro, 2 onívoro/insetívoro, 3 carnívoro.\n- Use nomes binomiais completos.\n';
    navigator.clipboard.writeText(t).then(function () { toast('Prompt copiado', 'ok'); }, function () { toast('Falha ao copiar', 'err'); });
  }

  function renderSources() {
    const e = q('mgrFontes');
    if (!e) return;
    const md = AMZ.modelos || {};
    const cv = AMZ.chuva || {};
    const f = function (v) { return v == null || !Number.isFinite(+v) ? '—' : (+v).toFixed(4).replace('.', ','); };
    const eqs = function (prefix, metric) {
      return Object.keys(cv).filter(function (k) { return k.indexOf(prefix) === 0; })
        .map(function (k) { return +cv[k][metric]; }).filter(Number.isFinite);
    };
    const mean = function (a) { return a.length ? a.reduce(function (s, v) { return s + v; }, 0) / a.length : NaN; };
    const mm = eqs('sqrtmm', 'r2_test'), mmTr = eqs('sqrtmm', 'r2_train');
    const horas = eqs('sqrthor', 'r2_test'), horasTr = eqs('sqrthor', 'r2_train');
    const auc = eqs('chove|', 'auc_test');
    const rows = [
      ['Área queimada', 'log1p(área km²)', md.fogo_area && md.fogo_area.modelo.r2_treino, md.fogo_area && md.fogo_area.modelo.r2_cv, md.fogo_area && md.fogo_area.modelo.n, 'previsão'],
      ['Severidade', 'severo (p75)', md.fogo_severo && md.fogo_severo.modelo.r2_treino, md.fogo_severo && md.fogo_severo.modelo.r2_cv, md.fogo_severo && md.fogo_severo.modelo.n, 'previsão'],
      ['Espalhamento', 'ln(ROS m/min)', md.espalhamento && md.espalhamento.modelo.r2_treino, md.espalhamento && md.espalhamento.modelo.r2_cv, md.espalhamento && md.espalhamento.modelo.n, 'rota'],
      ['Fuga de aves (FID v2)', 'ln(FID m) — Bulla + AVONET', md.fuga_aves_v2 && md.fuga_aves_v2.metricas.r2_treino, md.fuga_aves_v2 && md.fuga_aves_v2.metricas.r2_cv, md.fuga_aves_v2 && md.fuga_aves_v2.metricas.n, 'fogo'],
      ['Respiração (BMR)', 'ln(BMR kJ/dia)', md.respiracao && md.respiracao.modelo.r2_treino, md.respiracao && md.respiracao.modelo.r2_cv, md.respiracao && md.respiracao.modelo.n, 'traço'],
      ['Ninhada', 'ln(ninhada)', md.ninhada && md.ninhada.modelo.r2_treino, md.ninhada && md.ninhada.modelo.r2_cv, md.ninhada && md.ninhada.modelo.n, 'traço'],
      ['Densidade', 'ln(ind/km²)', md.densidade && md.densidade.modelo.r2_treino, md.densidade && md.densidade.modelo.r2_cv, md.densidade && md.densidade.modelo.n, 'traço'],
      ['Idade de dispersão (mamíferos)', 'ln(dias) — PanTHERIA', md.dispersao_mamiferos && md.dispersao_mamiferos.metricas.r2_treino, md.dispersao_mamiferos && md.dispersao_mamiferos.metricas.r2_cv, md.dispersao_mamiferos && md.dispersao_mamiferos.metricas.n, 'traço'],
      ['Dispersão máxima (mamíferos)', 'km — Santini (2013)', md.dispersao_max && md.dispersao_max.equacoes.max_corpo_home.r2, null, md.dispersao_max && md.dispersao_max.equacoes.max_corpo_home.n, 'dispersão'],
      ['IPM — longevidade', 'ln(meses) — PanTHERIA', md.ipm && md.ipm.ln_longevidade.metricas.r2_treino, md.ipm && md.ipm.ln_longevidade.metricas.r2_cv, md.ipm && md.ipm.ln_longevidade.metricas.n, 'IPM'],
      ['IPM — maturidade', 'ln(dias) — PanTHERIA', md.ipm && md.ipm.ln_maturidade.metricas.r2_treino, md.ipm && md.ipm.ln_maturidade.metricas.r2_cv, md.ipm && md.ipm.ln_maturidade.metricas.n, 'IPM'],
      ['IPM — IBI', 'ln(dias) — PanTHERIA', md.ipm && md.ipm.ln_ibi.metricas.r2_treino, md.ipm && md.ipm.ln_ibi.metricas.r2_cv, md.ipm && md.ipm.ln_ibi.metricas.n, 'IPM'],
      ['Fogo hierárquico UF', 'log1p(área UF km²)', md.fogo_uf_hier && md.fogo_uf_hier.metricas.r2_treino, md.fogo_uf_hier && md.fogo_uf_hier.metricas.r2_uf_cv, md.fogo_uf_hier && md.fogo_uf_hier.metricas.n, 'previsão UF'],
      ['Chuva v5 — mm', 'mm = max(0,coef·expr)²', mean(mmTr), mean(mm), 15, 'D+1…D+15'],
      ['Chuva v5 — horas', 'horas = max(0,coef·expr)²', mean(horasTr), mean(horas), 15, 'D+1…D+15'],
      ['Chuva v5 — P', 'P(chuva) — AUC', null, mean(auc), 15, 'D+1…D+15'],
      ['Competição', 'C_intra + C_inter + C_food', null, null, null, 'índice comunitário'],
      ['K efetivo', 'K0 · alimento · clima_base / (1 + C_inter_excess); C_food só no indicador', null, null, null, 'capacidade'],
      ['Estresse climático', '1 − tempSuit_anom · vpdSuit_anom · droughtSuit', null, null, null, 'contexto']
    ];
    let tab = '<table class="amz-table amz-table-metricas"><thead><tr><th>Equação</th><th>Alvo</th><th>R² treino</th><th>R² CV/teste</th><th>n</th><th>Uso</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      const testLabel = r[0].indexOf('Chuva v5 — P') === 0 ? 'AUC' : 'R²';
      tab += '<tr><td><b>' + esc(r[0]) + '</b></td><td>' + esc(r[1]) + '</td><td>' + f(r[2]) + '</td><td>'
        + testLabel + ' ' + f(r[3]) + '</td><td>' + (r[4] || '—') + '</td><td>' + esc(r[5]) + '</td></tr>';
    });
    const pf = md.planta_fogo || {};
    tab += '<tr><td><b>Planta — fogo (FTM)</b></td><td>P(morte) — DBH + CVS</td><td>—</td><td>McFadden '
      + f(pf.r2_mcfadden_holdout) + ' · Brier ' + f(pf.brier_holdout) + '</td><td>'
      + (pf.n || '—') + '</td><td>mortalidade</td></tr>';
    tab += '<tr><td><b>Sucessão pós-fogo</b></td><td>logística + Markov de recuperação</td><td>—</td><td>—</td><td>5 parâmetros + Markov</td><td>projeção 10 anos</td></tr>';
    tab += '<tr><td><b>IPM</b></td><td>matriz 5 classes de tamanho</td><td>—</td><td>—</td><td>5 classes</td><td>animais</td></tr>';
    tab += '<tr><td><b>Predador-presa</b></td><td>Holling II + seletividade + balanço trófico</td><td>—</td><td>—</td><td>K empírico</td><td>carnívoros/presas</td></tr>';
    tab += '<tr><td><b>Recorrência observada</b></td><td>intervalos entre grandes anos de fogo</td><td>—</td><td>—</td><td>9 UFs</td><td>contexto, não projeção</td></tr>';
    tab += '<tr><td><b>Limiares operacionais</b></td><td>área severa, vento, umidade, FID, ROS</td><td>—</td><td>—</td><td>5</td><td>clipping</td></tr>';
    tab += '</tbody></table>';

    // A tabela acima e a tabela v2, mantida sem substituicoes. As metricas v4
    // ficam numa tabela separada para nao misturar AUC de triagem com R2.
    const iv = (md.invasao_v4 || {}).modelos || {};
    const lf = iv.link_forte_v4 || {};
    const ng = iv.neg_v4 || {};
    const lfM = lf.metricas || {};
    const ngM = ng.metricas || {};
    const v4Tab = (lf.n || ng.n) ? '<h3 class="amz-source-title">Triagem v4 (não substitui a tabela v2)</h3>'
      + '<table class="amz-table amz-table-metricas"><thead><tr><th>Modelo</th><th>Alvo</th><th>AUC holdout</th><th>LOSO</th><th>n</th><th>Uso</th></tr></thead><tbody>'
      + '<tr><td><b>Elo forte v4</b></td><td>P(elo trófico forte)</td><td>'
      + f((lfM.holdout_fixo || {}).auc_media) + '</td><td>' + f((lfM.loso || {}).auc)
      + '</td><td>' + (lf.n || '—') + '</td><td>triagem; não altera K_eff/IPM</td></tr>'
      + '<tr><td><b>Declínio v4</b></td><td>P(resposta negativa)</td><td>'
      + f((ngM.holdout_fixo || {}).auc_media) + '</td><td>' + f((ngM.loso || {}).auc)
      + '</td><td>' + (ng.n || '—') + '</td><td>triagem; não altera K_eff/IPM</td></tr>'
      + '</tbody></table>' : '';
    e.innerHTML = '<div class="amz-source"><b>Clima:</b> o modelo do dashboard é a fonte única para chuva e features climáticas. '
      + 'A série diária local cobre 51 localidades da Amazônia Legal (2010–2024); estações do dashboard completam a vizinhança. '
      + 'A pressão é fixada em 1010 hPa quando ausente, aproximação documentada.</div>'
      + '<div class="amz-source"><b>Chuva:</b> equações v5 do dashboard (P(chuva), mm e horas) para D+1 a D+15, com climatologia e anomalias da estação mais próxima.</div>'
      + '<div class="amz-source"><b>Fogo:</b> INPE AQ1KM — área queimada mensal do bioma; severidade pelo modelo DataForge; área por UF pelo modelo hierárquico com intercepto aleatório por UF.</div>'
      + '<div class="amz-source"><b>Espécies:</b> GBIF occurrence search por localidade (Aves, Mammalia, Reptilia, Amphibia, Plantae).</div>'
      + '<div class="amz-source"><b>Animais:</b> Bulla et al. (FID de aves), AVONET (traços de aves), PanTHERIA v2 (BMR, ninhada, densidade, longevidade, maturidade e IBI) e modelos alométricos quando o traço não existe.</div>'
      + '<div class="amz-source"><b>Plantas:</b> sobrevivência ao fogo ajustada à base FTM (USDA Forest Service) com DBH e severidade da copa (CVS); a FTM é majoritariamente temperada e a transferência para a Amazônia é um prior cross-taxon documentado. Casca, madeira, rebrota e banco de sementes são descritivos/priors, não multiplicadores da mortalidade.</div>'
      + '<div class="amz-source"><b>Fuga e dispersão:</b> FID v2 = ridge com AVONET + taxonomia; p_FID = sigmoid((ln FID − ln(FID_ref·(1+ganho·sevP)))/σ_FID); escape = 1 − (1 − p_FID·p_vel)·(1 − p_refúgio); '
      + 'P(sobrevive) = escape·(1 − M_fumaça). P(sai) = P(sobrevive)·[1−(1−mig·alinhamento)·(1−estresse)], com estresse = união de fome e clima; '
      + 'P(chega) = P(sobrevive)·mig·exp(−distância/escala)·(0,5+0,5·alinhamento)·(0,5+0,5·risco) (só a propensão basal de dispersão entra no destino). '
      + 'A distância máxima em mamíferos vem das equações de Santini et al. (2013); a mediana usa Med-HR (com home range) ou Med-BS como escala do kernel. '
      + 'A idade de dispersão é o ln_disp do PanTHERIA, mantida separada da distância. Em não-mamíferos, a equação corpo-massa de Santini é um prior cross-taxon explícito; '
      + 'não há telemetria/genética, então o kernel é uma aproximação documentada.</div>'
      + '<div class="amz-source"><b>Sucessão pós-fogo:</b> logística com r dependente de clima, BMR, ninhada e densidade, e cadeia de Markov de recuperação '
      + '(solo exposto → regeneração → maduro). O fogo inicial define o estado; <b>não há fogo futuro imposto</b>. '
      + 'A recorrência observada de grandes anos de fogo por UF é mostrada como contexto, não como agenda.</div>'
      + '<div class="amz-source"><b>IPM:</b> matriz determinística de 5 classes de tamanho para mamíferos, com sobrevivência, crescimento e fecundidade derivados de longevidade, maturidade, IBI e ninhada. '
      + 'A competição entra por Beverton-Holt em K_eff/K0, de modo que N se aproxima de K em vez de crescer sem limite. '
      + 'A sobrevivência ao fogo por classe usa o FID previsto para a massa da classe.</div>'
      + '<div class="amz-source"><b>Predador-presa:</b> resposta funcional de Holling tipo II, f = N_presas/(N_presas+K). '
      + 'O risco combina BMR do predador, densidade, seletividade log-normal por massa, sobreposição de nicho e balanço trófico de Lindeman; a seletividade é normalizada por max(1, soma), não pela soma, para não dar 100% de pressão a uma única presa fora do ótimo. '
      + 'Só guilda 3 com nicho trófico ativo gera risco, mas guilda 3 não entra como presa: urubus (AVONET Scavenger) e cetáceos não predam a comunidade terrestre e cetáceos não são predados por outros cetáceos. '
      + 'O risco explícito só é aplicado a projeções de origem e migrantes; residentes usam K0, que já inclui predação de fundo. N_presas e K usam densidades PanTHERIA/GBIF como proxy; não é consumo observado.</div>'
      + '<div class="amz-source"><b>Competição, K e estresse:</b> C = C_intra + C_inter + C_food; C_intra = N_i/K_i no IPM e densidade relativa no índice comunitário, C_inter é a sobreposição média ponderada pela densidade relativa e C_food = 1 − alimento. '
      + 'K_eff = K0 · alimento · clima_base / (1 + C_inter_excess), com K0 da densidade PanTHERIA/GBIF, clima_base = 1 e C_food apenas no indicador. '
      + 'O estresse é 1 − tempSuit_anom · vpdSuit_anom · droughtSuit; o termo térmico usa a anomalia do ano em relação à climatologia local (referência p90 e escala p90−p50), não o Topt absoluto. '
      + 'Seca prolongada aumenta o deslocamento e entra no indicador de estresse; são proxies mecanísticos, não censos.</div>'
      + '<div class="amz-source"><b>Espalhamento do fogo:</b> Rothermel (1972) / Andrews (2018) ajustado por DataForge, com vento e densidade da floresta.</div>'
      + '<div class="amz-source"><b>Auditoria das equações:</b> 12/12 modelos de regressão chamados; 45/45 equações de chuva avaliadas; parâmetros de sucessão, Markov, IPM, Holling, 5/5 limiares e BMR/densidade usados na projeção. '
      + 'O teste <code>tools/test_amazonia_js.js</code> falha se algum termo/variável faltar.</div>'
      + '<h3 class="amz-source-title">R² das equações</h3>' + tab + v4Tab
      + '<div class="amz-note">R² de treino e CV (validação cruzada 5-fold) para os modelos DataForge; para chuva, R² médio de teste em 15 horizontes. '
      + 'P(chuva) e P(morte) de plantas são classificações, então reportamos AUC/McFadden/Brier, não R². FID v2 usa AVONET e supera a referência Bulla (0,3647) no CV aleatório; o CV por espécie é mais conservador e também é reportado no relatório. '
      + 'Dispersão máxima e idade de dispersão têm métricas próprias; o R² de Santini é o do ajuste publicado, não um CV refeito aqui. '
      + 'Sucessão, IPM, Holling, competição, K, estresse e recorrência são modelos mecanísticos/empíricos sem R² de regressão. A área por UF é hierárquica; a área por mancha é alocação, não medição local.</div>'
      + '<div class="amz-metrics"><span>Área R² 0,930 / CV 0,894</span><span>FID v2 CV 0,435</span><span>Ninhada CV 0,546</span><span>Densidade CV 0,803</span><span>Fogo UF CV-UF 0,692</span><span>Planta FTM AUC 0,842</span></div>';
  }

  /* --------------------------------------------------------------- boot */
  // Hook de teste/automação: executa a simulação completa sem depender do botão.
  window.amzSimular = function () { return runSimulation(); };
  AMZ.debug = {
    buildContext: buildContext, rainForecast: rainForecast, makeXRain: makeXRain,
    dailyFeatures: dailyFeatures, nearestStation: nearestStation, predictFire: predictFire,
    predictSpread: predictSpread, animalMetrics: animalMetrics, forecastFor: forecastFor,
    speciesForMancha: speciesForMancha, runSimulation: runSimulation,
    projectSpecies: projectSpecies, openSpeciesDetail: openSpeciesDetail,
    statusLabel: statusLabel, hollingFor: hollingFor, binomial: binomial,
    modelUsage: function () { return AMZ.modelUsage; },
    rainUsage: function () { return AMZ.rainUsage; },
    successionUsage: function () { return AMZ.successionUsage; },
    limitUsage: function () { return AMZ.limitUsage; },
    traitUsage: function () { return AMZ.traitUsage; },
    locSummary: function () { ensureLocSummary(); return AMZ.locSummary; }
  };
  document.addEventListener('DOMContentLoaded', boot);
  if (document.readyState === 'interactive' || document.readyState === 'complete') {
    setTimeout(boot, 0);
  }
})();

/* ============================================================================
   invasion_v4.js - camada empirica v4 para pares migrante-residente.

   Os coeficientes vem de data/amazonia_modelos.json#invasao_v4, que por sua
   vez sao copiados de data/estudos/modelos_v4_teoria.json. O modulo NAO
   altera K_eff, IPM, status mecanico ou a projecao de 10 anos. Ele calcula
   P(elo trofico forte) e P(resposta negativa/declinio) para triagem.

   A base de treino tem 120 registros de 18 estudos de invasao. A aplicacao
   pos-fogo na Amazonia e uma transferencia nao validada; o resultado deve ser
   lido como risco relativo, nao como previsao de invasao.
   ============================================================================ */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.InvasionV4 = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  var state = { models: null };

  function num(v, d) {
    var x = +v;
    return Number.isFinite(x) ? x : d;
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, num(v, lo)));
  }

  function sigmoid(z) {
    if (z >= 0) {
      var e = Math.exp(-z);
      return 1 / (1 + e);
    }
    var e2 = Math.exp(z);
    return e2 / (1 + e2);
  }

  function init(config) {
    if (!config) return false;
    var models = config.modelos || config;
    if (!models || !models.link_forte_v4 || !models.neg_v4) return false;
    state.models = models;
    return true;
  }

  function ready() {
    return !!(state.models && state.models.link_forte_v4 && state.models.neg_v4);
  }

  function spOf(x) {
    return x && x.sp ? x.sp : x;
  }

  function isPlant(sp) {
    if (!sp) return false;
    var g = String(sp.grupo || sp.classe || '');
    return sp.tipo === 'planta'
      || (!sp.MEC && !sp.Mkg)
      || /plantae|magnolio|lili|polypodi|bryo|junger|lycopo/i.test(g);
  }

  function isAquatic(sp) {
    if (!sp) return false;
    return String(sp.MEC || '').toUpperCase() === 'AQUATICO'
      || String(sp.hab || '').toLowerCase() === 'aquatico';
  }

  function groupOf(sp) {
    var g = String((sp && (sp.grupo || sp.classe || sp.taxon)) || '').toLowerCase();
    if (/plantae|magnolio|lili|polypodi|bryo|junger|lycopo/.test(g)) return 'plantas';
    if (/aves|bird/.test(g)) return 'aves';
    if (/inset|insect/.test(g)) return 'insetos';
    if (/rept|squamata/.test(g)) return 'repteis';
    if (/peixe|fish|actinopter|chondrich/.test(g)) return 'peixes';
    if (/zooplanct/.test(g)) return 'zooplancton';
    return 'outros';
  }

  function oneHotTaxon(sp) {
    var t = groupOf(sp);
    return {
      t7_aves: t === 'aves' ? 1 : 0,
      t7_insetos: t === 'insetos' ? 1 : 0,
      t7_outros: t === 'outros' ? 1 : 0,
      t7_peixes: t === 'peixes' ? 1 : 0,
      t7_plantas: t === 'plantas' ? 1 : 0,
      t7_repteis: t === 'repteis' ? 1 : 0,
      t7_zooplancton: t === 'zooplancton' ? 1 : 0
    };
  }

  function trophicOf(res) {
    if (isPlant(res)) return 2.5;
    var g = +res.guild;
    if (g === 3) return 3;
    if (g === 1) return 2;
    return 2.5;
  }

  function isArboreal(sp) {
    if (!sp) return 0;
    if (sp.arboreal != null) return +!!sp.arboreal;
    if (String(sp.MEC || '').toUpperCase() === 'ARBORICOLA') return 1;
    var life = String(((sp.avonet || {}).lifestyle) || '').toLowerCase();
    return /arboreal/.test(life) ? 1 : 0;
  }

  function isOpen(sp, ctx) {
    if (!sp) return 0;
    if (sp.open_habitat != null) return +!!sp.open_habitat;
    if (isAquatic(sp)) return 0;
    if (String(sp.MEC || '').toUpperCase() === 'CURSORIAL') return 1;
    var tipo = String(((ctx || {}).loc || {}).tipo || '').toLowerCase();
    if (/savana|transicao|pastagem|agricultura/.test(tipo)
      && String(sp.MEC || '').toUpperCase() !== 'ARBORICOLA') return 1;
    return 0;
  }

  function isEndemic(sp) {
    if (!sp) return 0;
    if (sp.endemico != null) return +!!sp.endemico;
    if (sp.endemic != null) return +!!sp.endemic;
    return 0;
  }

  function isFast(sp) {
    if (!sp) return 0;
    if (sp.fast != null) return +!!sp.fast;
    return Math.max(0.001, +sp.Mkg || 1) < 1 ? 1 : 0;
  }

  function isFilter(sp) {
    if (!sp) return 0;
    if (sp.filter_feeder != null) return +!!sp.filter_feeder;
    if (sp.filtrador != null) return +!!sp.filtrador;
    var diet = String(sp.dieta || sp.diet || '').toLowerCase();
    return /filtrador|filter/.test(diet) ? 1 : 0;
  }

  function isDefended(sp) {
    if (!sp) return 0;
    var keys = ['defense', 'defesa', 'venenoso', 'toxic', 'armored', 'armadura', 'spines', 'espinhos'];
    for (var i = 0; i < keys.length; i++) {
      if (sp[keys[i]] != null && +sp[keys[i]]) return 1;
    }
    return 0;
  }

  function dietOverlap(exo, res) {
    if (!exo || !res) return 0;
    var sameGuild = +exo.guild > 0 && +exo.guild === +res.guild;
    var sameHab = !!(exo.hab && res.hab && exo.hab === res.hab);
    var sameOrder = !!(exo.ordem && res.ordem && exo.ordem === res.ordem);
    if (sameGuild && sameHab) return 1;
    if (sameGuild) return 0.5;
    if (sameOrder) return 0.333333;
    if (sameHab) return 0.25;
    return 0;
  }

  function fireSeverity(fire) {
    return clamp((fire || {}).sevP, 0, 1);
  }

  function envChange(fire, override) {
    if (override != null) return clamp(override, 0, 4);
    return Math.round(4 * fireSeverity(fire));
  }

  function envChain(fire, override) {
    if (override != null) return +!!override;
    var f = fire || {};
    return (f.severe || fireSeverity(f) >= 0.5) ? 1 : 0;
  }

  function featuresForPair(exo, res, opts) {
    opts = opts || {};
    var t7 = oneHotTaxon(exo);
    var g = +res.guild;
    var massExo = +exo.Mkg;
    var massRes = +res.Mkg;
    var missingMass = (!(massExo > 0) || (!isPlant(res) && !(massRes > 0))) ? 1 : 0;
    var nDef = opts.nDefense != null ? opts.nDefense : (isDefended(exo) ? 1 : 0);
    var pressure = opts.exoPressure != null
      ? opts.exoPressure
      : (opts.nArrivals != null ? opts.nArrivals : 1);
    var filter = opts.exoFilter != null ? opts.exoFilter : isFilter(exo);
    return {
      t7_aves: t7.t7_aves,
      t7_insetos: t7.t7_insetos,
      t7_outros: t7.t7_outros,
      t7_peixes: t7.t7_peixes,
      t7_plantas: t7.t7_plantas,
      t7_repteis: t7.t7_repteis,
      t7_zooplancton: t7.t7_zooplancton,
      env_change: envChange(opts.fire, opts.envChange),
      endemico: isEndemic(res),
      pred_fast: (+exo.guild === 3 && isFast(exo)) ? 1 : 0,
      exo_filter: +!!filter,
      n_exo_defense: clamp(nDef, 0, 2),
      exo_pressure: clamp(pressure, 1, 6),
      res_arboreal: isArboreal(res),
      trof_res: trophicOf(res),
      insular: opts.insular != null ? +!!opts.insular : 0,
      max_diet_overlap: dietOverlap(exo, res),
      res_open: isOpen(res, opts.ctx),
      env_chain: envChain(opts.fire, opts.envChain),
      res_endemic: isEndemic(res),
      trof_diff_missing: (res.guild == null || !Number.isFinite(g)) ? 1 : 0,
      exo_herbivore: +exo.guild === 1 ? 1 : 0,
      mass_ratio_missing: missingMass,
      top_herb_abundant: isPlant(res) ? 1 : 0,
      res_aquatic: isAquatic(res) ? 1 : 0
    };
  }

  function predict(modelName, feats) {
    if (!ready()) return null;
    var m = state.models[modelName];
    if (!m) return null;
    var logit = num(m.intercepto, 0);
    var coefs = m.coeficientes || {};
    var medians = m.medianas_imputacao || {};
    Object.keys(coefs).forEach(function (k) {
      var v = feats[k];
      if (v == null || !Number.isFinite(+v)) v = medians[k];
      logit += num(coefs[k], 0) * num(v, 0);
    });
    return { p: sigmoid(logit), logit: logit, modelo: modelName };
  }

  function pairRisk(exo, res, opts) {
    if (!ready()) return null;
    var feats = featuresForPair(exo, res, opts);
    var link = predict('link_forte_v4', feats);
    var neg = predict('neg_v4', feats);
    var comp = predict('comp_baixa_v4', feats);
    return {
      link_forte: link ? link.p : null,
      neg: neg ? neg.p : null,
      comp_baixa: comp ? comp.p : null,
      logit_link: link ? link.logit : null,
      logit_neg: neg ? neg.logit : null,
      features: feats
    };
  }

  function communityRisk(arrivals, residents, opts) {
    if (!ready()) return null;
    arrivals = arrivals || [];
    residents = residents || [];
    opts = opts || {};
    if (!arrivals.length || !residents.length) {
      return {
        byArrival: {},
        byResident: {},
        summary: {
          nPares: 0, maxLink: 0, maxNeg: 0, meanLink: 0, meanNeg: 0,
          nLinkAlto: 0, nNegAlto: 0, topLink: null, topNeg: null
        }
      };
    }

    var nDefense = 0;
    var anyFilter = 0;
    arrivals.forEach(function (a) {
      var sp = spOf(a);
      if (isDefended(sp)) nDefense++;
      if (isFilter(sp)) anyFilter = 1;
    });
    var base = Object.assign({}, opts, {
      nArrivals: arrivals.length,
      nDefense: nDefense,
      exoFilter: anyFilter
    });

    var byArrival = {};
    var byResident = {};
    arrivals.forEach(function (a) {
      var sp = spOf(a);
      byArrival[sp.nome] = {
        link_forte: 0, neg: 0, comp_baixa: 0,
        melhorLink: null, melhorNeg: null
      };
    });
    residents.forEach(function (r) {
      var sp = spOf(r);
      byResident[sp.nome] = {
        link_forte: 0, neg: 0, comp_baixa: 0,
        melhorLink: null, melhorNeg: null
      };
    });

    var nPares = 0, sumLink = 0, sumNeg = 0;
    var maxLink = 0, maxNeg = 0;
    var nLinkAlto = 0, nNegAlto = 0;
    var topLink = null, topNeg = null;

    arrivals.forEach(function (a) {
      var asp = spOf(a);
      var ak = asp.nome;
      residents.forEach(function (r) {
        var rsp = spOf(r);
        var rk = rsp.nome;
        var risk = pairRisk(asp, rsp, base);
        if (!risk) return;
        var link = num(risk.link_forte, 0);
        var neg = num(risk.neg, 0);
        var comp = num(risk.comp_baixa, 0);
        nPares++;
        sumLink += link;
        sumNeg += neg;
        if (link >= 0.5) nLinkAlto++;
        if (neg >= 0.5) nNegAlto++;

        if (link > byArrival[ak].link_forte) {
          byArrival[ak].link_forte = link;
          byArrival[ak].melhorLink = { residente: rk, p: link };
        }
        if (neg > byArrival[ak].neg) {
          byArrival[ak].neg = neg;
          byArrival[ak].melhorNeg = { residente: rk, p: neg };
        }
        if (comp > byArrival[ak].comp_baixa) byArrival[ak].comp_baixa = comp;

        if (link > byResident[rk].link_forte) {
          byResident[rk].link_forte = link;
          byResident[rk].melhorLink = { migrante: ak, p: link };
        }
        if (neg > byResident[rk].neg) {
          byResident[rk].neg = neg;
          byResident[rk].melhorNeg = { migrante: ak, p: neg };
        }
        if (comp > byResident[rk].comp_baixa) byResident[rk].comp_baixa = comp;

        if (link > maxLink) {
          maxLink = link;
          topLink = { migrante: ak, residente: rk, p: link };
        }
        if (neg > maxNeg) {
          maxNeg = neg;
          topNeg = { migrante: ak, residente: rk, p: neg };
        }
      });
    });

    return {
      byArrival: byArrival,
      byResident: byResident,
      summary: {
        nPares: nPares,
        maxLink: maxLink,
        maxNeg: maxNeg,
        meanLink: nPares ? sumLink / nPares : 0,
        meanNeg: nPares ? sumNeg / nPares : 0,
        nLinkAlto: nLinkAlto,
        nNegAlto: nNegAlto,
        topLink: topLink,
        topNeg: topNeg
      }
    };
  }

  return {
    init: init,
    ready: ready,
    featuresForPair: featuresForPair,
    pairRisk: pairRisk,
    communityRisk: communityRisk,
    predict: predict,
    _private: {
      groupOf: groupOf,
      isPlant: isPlant,
      isAquatic: isAquatic,
      isArboreal: isArboreal,
      isOpen: isOpen,
      isEndemic: isEndemic,
      isFast: isFast,
      dietOverlap: dietOverlap,
      sigmoid: sigmoid
    }
  };
});

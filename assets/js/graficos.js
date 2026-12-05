/* graficos.js - Sistema Fogo - v9
   Graficos em HTML5 Canvas puro. Cada grafico tem explicacao em portugues simples. */
(function(){
  'use strict';
  window.FOGO_GRAFICOS_VERSAO = 'v9';
  try { console.log('[Fogo] graficos.js', window.FOGO_GRAFICOS_VERSAO); } catch(e){}
})();

function cv2(id){
  var c = document.getElementById(id);
  if (!c) return [null, 0, 0];
  var dpr = window.devicePixelRatio || 1;
  /* clientWidth é 0 quando o canvas está dentro de um modal fechado ou
     container display:none. Nesse caso usamos um fallback e depois quem
     chamou pode redesenhar (nós forçamos isso via rAF nos modais). */
  var W = c.clientWidth || (c.parentElement && c.parentElement.clientWidth) || 600;
  var H = Math.max(200, (c.dataset && c.dataset.h) ? +c.dataset.h : 220);
  c.width  = Math.max(280, W) * dpr;
  c.height = H * dpr;
  c.style.width = '100%';
  c.style.height = H + 'px';
  var x = c.getContext('2d');
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.scale(dpr, dpr);
  x.clearRect(0, 0, Math.max(280, W), H);
  return [x, Math.max(280, W), H];
}

function eixo(x, W, H, ymax){
  x.strokeStyle = '#26365a'; x.lineWidth = 1;
  x.beginPath();
  x.moveTo(40, 8); x.lineTo(40, H - 24); x.lineTo(W - 8, H - 24);
  x.stroke();
  x.fillStyle = '#93a0bf'; x.font = '11px Inter,sans-serif';
  for (var i = 0; i <= 4; i++){
    var v = ymax * i / 4;
    var y = 8 + (H - 32) - (H - 32) * i / 4;
    x.fillText((+v.toFixed(2)) + '', 4, y + 4);
    x.beginPath(); x.moveTo(36, y); x.lineTo(40, y); x.stroke();
  }
}

function barras(id, labels, series, ymax, legenda){
  var r = cv2(id); var x = r[0], W = r[1], H = r[2];
  if (!x) return;
  var n = labels.length; if (!n) return;
  var bw = (W - 52) / n;
  var todos = [];
  series.forEach(function(s){ s.v.forEach(function(v){ todos.push(v); }); });
  var ym = ymax || Math.max(0.001, Math.max.apply(null, todos));
  eixo(x, W, H, ym);
  var barW = Math.max(3, bw / series.length - 2);
  var showNums = barW >= 14;
  series.forEach(function(s, si){
    x.fillStyle = s.c || ['#4ea8ff','#ff9f1c','#3fb950'][si % 3];
    s.v.forEach(function(v, i){
      var h = (H - 32) * Math.min(v, ym) / ym;
      var bx = 40 + i * bw + si * (bw / series.length) + 1;
      var by = H - 24 - h;
      x.fillRect(bx, by, barW, h);
      /* Valor numérico acima da barra para profissionais */
      if (showNums){
        x.save();
        x.fillStyle = '#cfd7ea';
        x.font = '9px Inter,sans-serif';
        x.textAlign = 'center';
        var txt = (typeof v === 'number') ? (Math.abs(v) >= 100 ? v.toFixed(0) : (Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2))) : String(v);
        if (by > 8) x.fillText(txt, bx + barW / 2, by - 2);
        x.restore();
      }
    });
  });
  x.fillStyle = '#93a0bf';
  labels.forEach(function(l, i){
    if (i % Math.max(1, Math.ceil(n / 12)) === 0) x.fillText(String(l), 40 + i * bw, H - 8);
  });
  if (legenda){
    x.font = '11px Inter,sans-serif';
    var lx = W - 8;
    series.forEach(function(s){
      var t = s.n || '';
      var w = t.length * 7 + 14;
      lx -= w;
      x.fillStyle = s.c || '#fff';
      x.fillText(t, lx, 14);
    });
  }
}

function linha(id, xs, series, ymax, legenda){
  var r = cv2(id); var x = r[0], W = r[1], H = r[2];
  if (!x) return;
  var todos = [];
  series.forEach(function(s){ s.v.forEach(function(v){ todos.push(v); }); });
  var ym = ymax || Math.max(0.001, Math.max.apply(null, todos));
  x.fillStyle = '#0a1020'; x.fillRect(0, 0, W, H);
  eixo(x, W, H, ym);

  series.forEach(function(s){
    x.strokeStyle = s.c || '#4ea8ff';
    x.lineWidth = 2.2;
    x.beginPath();
    var N = s.v.length;
    s.v.forEach(function(v, i){
      var px = 40 + (W - 48) * i / Math.max(1, N - 1);
      var py = 8 + (H - 32) * (1 - Math.min(v, ym) / ym);
      if (i) x.lineTo(px, py); else x.moveTo(px, py);
    });
    x.stroke();
  });

  /* eixo X: 6 marcas distribuidas */
  if (xs && xs.length){
    var nTicks = Math.min(6, xs.length);
    x.fillStyle = '#6c7a9a';
    x.font = '10px Inter,sans-serif';
    for (var k = 0; k < nTicks; k++){
      var px = 40 + (W - 48) * k / Math.max(1, nTicks - 1);
      var idx = Math.round(k * (xs.length - 1) / Math.max(1, nTicks - 1));
      var v = xs[idx];
      var str = String(v);
      x.fillText(str, px - str.length * 3, H - 8);
    }
  }
  if (legenda){
    x.font = '11px Inter,sans-serif';
    var lx = W - 8;
    series.slice().reverse().forEach(function(s){
      var t = s.n || '';
      var w = t.length * 7 + 14;
      lx -= w;
      if (lx < 40) return;
      x.fillStyle = s.c || '#fff';
      x.fillText(t, lx, 14);
    });
  }
}

function descEl(id, txt){
  var el = document.getElementById(id);
  if (el) el.innerHTML = txt;
}

function curvaEvento(s, S, durDias){
  if (!s || s.tipo === 'planta'){
    var arr = [];
    for (var i = 0; i <= durDias; i++) arr.push(Math.max(0.1, 1 - i / durDias * 0.7));
    return arr;
  }
  var d = (typeof destino === 'function') ? destino(s, S) : { S: null };
  /* Momento em que a curva COMECA a cair depende da velocidade de reacao do animal:
     VOO cai cedo (fumaca desorienta rapido), FOSSORIAL cai tarde (fica na toca). */
  var frac = { VOO:0.20, CURSORIAL:0.30, ARBORICOLA:0.45, FOSSORIAL:0.68,
               ABRIGO:0.58, LENTO:0.78, REFUGIO:0.62, AQUATICO:0.15 }[s.MEC] || 0.45;
  var pico = durDias * frac;
  /* Largura da transicao: 15% da duracao. Garante curva suave (nao "escada"). */
  var transicao = Math.max(0.8, durDias * 0.15);
  var sobrevFinal = (d.S == null) ? 0.5 : d.S;
  var out = [];
  for (var t = 0; t <= durDias; t++){
    var sig = 1 / (1 + Math.exp(-(t - pico) / transicao));
    out.push(+Math.max(sobrevFinal * 0.9, 1 - (1 - sobrevFinal) * sig).toFixed(4));
  }
  return out;
}

/* Irreversivel: uma vez extinta (N=0), fica 0 para sempre */
function curvaConflito(s, ULT, anos){
  if (!s || s.tipo === 'planta'){
    var outP = [1];
    for (var tp = 1; tp <= anos; tp++) outP.push(+(0.35 + 0.65 * Math.exp(-tp / 8)).toFixed(4));
    return outP;
  }
  var r = (s.Mkg && s.Mkg > 0) ? 1.5 * Math.pow(s.Mkg, -0.25) : 0.6;
  var press = 0;
  (ULT || []).forEach(function(i){
    if (!i || i.nome === s.nome || i.tipo === 'planta') return;
    var ratio = s.Mkg ? i.Mkg / s.Mkg : 0;
    if (i.guild === 3 && ratio >= 0.005 && ratio <= 1.2) press += 0.18;
    if (i.guild === s.guild && s.hab === i.hab) press += 0.03;
  });
  var LIMIAR = 0.01;
  var N = 1;
  var extinto = false;
  var out = [1];
  for (var t = 1; t <= anos; t++){
    if (extinto){ out.push(0); continue; }
    N = N + (r * N * (1 - N) - press * N);
    if (N < LIMIAR){ N = 0; extinto = true; }
    out.push(+N.toFixed(4));
  }
  return out;
}

function anoExtincao(arr){
  for (var i = 0; i < arr.length; i++) if (arr[i] === 0) return i;
  return null;
}

function carregaGraf(){
  /* Mantido por compatibilidade. A página principal não tem mais canvases
     globais — os gráficos vivem apenas nos modais. */
  var sel = document.getElementById('gEsp');
  if (!sel) return;
  var ss = [];
  (window.SIM || []).forEach(function(s){ if (ss.indexOf(s.nome) < 0) ss.push(s.nome); });
  sel.innerHTML = ss.map(function(n){ return '<option>' + n + '</option>'; }).join('') ||
                  '<option value="">(rode a simulação)</option>';
}
window.carregaGraf = carregaGraf;

/* Desenha os dois gráficos do modal de análise de mancha.
   - Residentes: evoluem sozinhos + pressão dos migrantes (fogo não afeta).
   - Migrantes: começam na probabilidade de chegada e sofrem pressão dos residentes. */
window.desenhaGraficosManchaModal = function(residentes, migrantes, anos){
  anos = Math.max(5, Math.min(120, anos || 30));
  var eixo = [];
  for (var i = 0; i <= anos; i++) eixo.push(i);
  var coresR = ['#3fb950','#56d364','#7ee787','#a5f3a5','#6bc46d','#41ab5d','#2ea043','#238636'];
  var coresM = ['#ff9f1c','#f0883e','#ffb84d','#e3b341','#d29922','#bf8700','#f5d76e','#f4a460'];

  /* Pressão que os migrantes exercem sobre um residente */
  function pressaoDe(alvo, conjunto){
    var press = 0;
    (conjunto || []).forEach(function(i){
      if (!i || i.nome === alvo.nome) return;
      var ratio = alvo.Mkg ? i.Mkg / alvo.Mkg : 0;
      if (i.guild === 3 && ratio >= 0.005 && ratio <= 1.2) press += 0.18;
      if (i.guild === alvo.guild && i.hab === alvo.hab) press += 0.03;
    });
    return press;
  }
  function curvaUm(s, press, fatorInicial){
    var r = (s.Mkg && s.Mkg > 0) ? 1.5 * Math.pow(s.Mkg, -0.25) : 0.6;
    var N = 1, extinto = false, out = [fatorInicial];
    for (var t = 1; t <= anos; t++){
      if (extinto){ out.push(0); continue; }
      N = N + (r * N * (1 - N) - press * N);
      if (N < 0.01){ N = 0; extinto = true; }
      out.push(+(N * fatorInicial).toFixed(4));
    }
    return out;
  }
  function anoExt(arr){ for (var i = 0; i < arr.length; i++) if (arr[i] === 0) return i; return null; }

  /* Residentes */
  var seriesR = (residentes || []).slice(0, 8).map(function(s, i){
    var press = pressaoDe(s, migrantes);
    var v = curvaUm(s, press, 1);
    var ext = anoExt(v);
    var nome = String(s.nome).split(' ')[0] + (ext != null ? ' (ext. '+ext+'a)' : '');
    return { n:nome, v:v, c:coresR[i % coresR.length] };
  });
  var elR = document.getElementById('mmGrafRes');
  if (elR){
    if (!seriesR.length){
      var ctx = elR.getContext('2d');
      var w = elR.clientWidth || elR.parentElement.clientWidth || 400;
      elR.width = w; elR.height = 230;
      ctx.fillStyle = '#0a1020'; ctx.fillRect(0,0,w,230);
      ctx.fillStyle = '#93a0bf'; ctx.font = '14px Inter,sans-serif';
      ctx.fillText('Nenhum residente atribuído a esta mancha.', 16, 120);
    } else {
      var maxR = 1.1;
      seriesR.forEach(function(s){ s.v.forEach(function(v){ if (v > maxR) maxR = v; }); });
      linha('mmGrafRes', eixo, seriesR, maxR, true);
    }
  }

  /* Migrantes */
  var seriesM = (migrantes || []).slice(0, 8).map(function(m, i){
    var pseudo = { nome:m.nome, MEC:m.MEC, Mkg:m.Mkg, guild:m.guild, hab:m.hab, tipo:'animal' };
    var press = pressaoDe(pseudo, residentes);
    var P = +m.Pchega || 0.05;
    var v = curvaUm(pseudo, press, P);
    var ext = anoExt(v);
    var nome = String(m.nome).split(' ')[0] + (ext != null ? ' (ext. '+ext+'a)' : '');
    return { n:nome, v:v, c:coresM[i % coresM.length] };
  });
  var elM = document.getElementById('mmGrafMig');
  if (elM){
    if (!seriesM.length){
      var ctx2 = elM.getContext('2d');
      var w2 = elM.clientWidth || elM.parentElement.clientWidth || 400;
      elM.width = w2; elM.height = 230;
      ctx2.fillStyle = '#0a1020'; ctx2.fillRect(0,0,w2,230);
      ctx2.fillStyle = '#93a0bf'; ctx2.font = '14px Inter,sans-serif';
      ctx2.fillText('Nenhum migrante chegou a esta mancha.', 16, 120);
    } else {
      var maxM = 0.1;
      seriesM.forEach(function(s){ s.v.forEach(function(v){ if (v > maxM) maxM = v; }); });
      linha('mmGrafMig', eixo, seriesM, maxM, true);
    }
  }
};

function grafEsp(){
  var sel = document.getElementById('gEsp');
  if (!sel) return;
  var nome = sel.value;
  var lista = window.ULT || SIM;
  var s = null;
  lista.forEach(function(x){ if (!s && x.nome === nome) s = x; });
  if (!s && SIM[0]) s = SIM[0];
  if (!s) return;

  var xs = [], pv = [], pm = [];
  var MIG = { VOO:0.9, CURSORIAL:0.6, ARBORICOLA:0.3, FOSSORIAL:0.05,
              ABRIGO:0.1, LENTO:0.2, REFUGIO:0.05, AQUATICO:0 };
  for (var S = 0; S <= 1.001; S += 0.1){
    xs.push(+S.toFixed(1));
    var d = (typeof destino === 'function') ? destino(s, +S.toFixed(2)) : { S: null };
    pv.push(d.S == null ? 0 : d.S);
    pm.push(d.S == null ? 0 : +(d.S * (MIG[s.MEC] || 0)).toFixed(3));
  }
  linha('gCurva', xs, [
    { n:'Sobrevive', v:pv, c:'#4ea8ff' },
    { n:'Migra',     v:pm, c:'#ff9f1c' }
  ], 1, true);

  var tabC = '<table style="font-size:12px;margin-top:10px"><tr><th>S</th>';
  xs.forEach(function(v){ tabC += '<th>'+v.toFixed(1)+'</th>'; });
  tabC += '</tr><tr><th>P vive</th>';
  pv.forEach(function(v){ tabC += '<td>'+v.toFixed(3)+'</td>'; });
  tabC += '</tr><tr><th>P migra</th>';
  pm.forEach(function(v){ tabC += '<td>'+v.toFixed(3)+'</td>'; });
  tabC += '</tr></table>';

  descEl('gCurvaD',
    '<b>O que este grafico responde (espécie: <i>'+s.nome+'</i>):</b> "se o incendio for mais fraco ou mais forte, qual a chance desse animal sobreviver?"<br>' +
    '&#8226; <b>Linha azul (Sobrevive)</b>: chance em cada nivel de fogo. Eixo de baixo vai de <b>0 (fogo fraco)</b> a <b>1 (incendio extremo)</b>.<br>' +
    '&#8226; <b>Linha laranja (Migra)</b>: mesmo sobrevivendo, qual a chance de realmente sair da area.<br>' +
    '<b>Valores exatos:</b>' + tabC);

  /* Chances de se firmar — sensível à espécie selecionada */
  var destUF = ['PA','TO','RO','MS','GO','AM'];
  var massRef = Math.max(0.001, +(s.Mkg != null ? s.Mkg : 1));
  var habRef = s.hab || 'terrestre';
  var guildRef = s.guild || 2;
  var acc = destUF.map(function(u){
    var st = null;
    (DB.suit || []).forEach(function(r){ if (r.UF === u) st = r; });
    var sv = st ? (st.habitat_suitability != null ? st.habitat_suitability : 0.5) : 0.5;
    var riscoPred = 0;
    var comp = 0;
    var compDet = [];
    var predDet = [];
    (window.ULT || []).forEach(function(i){
      if (!i || i.nome === s.nome || i.tipo === 'planta') return;
      var ratio = (i.Mkg != null ? i.Mkg : 1) / massRef;  /* i / s */
      /* predador potencial: guild carnívoro, i entre 0,5x e 100x a massa de s */
      if (i.guild === 3 && ratio >= 0.5 && ratio <= 100) {
        var peso = 1.0 / Math.log(ratio + 1);
        riscoPred += peso;
        predDet.push({ nome: i.nome, peso: +peso.toFixed(3) });
      }
      /* competidor direto: mesma guild, mesmo habitat */
      if (i.guild === guildRef && i.hab === habRef) {
        comp += 0.25;
        compDet.push(i.nome);
      }
    });
    var est = sv * (1 / (1 + riscoPred)) * (1 / (1 + comp));
    return { uf: u, val: +est.toFixed(3), sv:+sv.toFixed(3), riscoPred:+riscoPred.toFixed(3), comp:+comp.toFixed(3), preds:predDet, comps:compDet };
  });
  barras('gAceit', destUF, [{ n:'Chance de se firmar', v:acc.map(function(a){ return a.val; }), c:'#3fb950' }], 1, true);

  var tab = '<table style="font-size:12px;margin-top:10px"><tr><th>UF</th><th>habitat</th><th>risco pred.</th><th>competição</th><th>P firma</th></tr>';
  acc.forEach(function(a){
    tab += '<tr><td>'+a.uf+'</td><td>'+a.sv+'</td><td>'+a.riscoPred+'</td><td>'+a.comp+'</td><td><b>'+a.val+'</b></td></tr>';
  });
  tab += '</table>';

  descEl('gAceitD',
    '<b>A pergunta aqui e:</b> "se <b>'+s.nome+'</b> fugir do fogo e chegar num estado novo, ele consegue viver la?"<br>' +
    '&#8226; <b>Barra alta (perto de 1)</b> = ambiente parecido com o de origem e poucos predadores.<br>' +
    '&#8226; <b>Barra baixa (perto de 0)</b> = clima errado ou muitos predadores esperando.<br>' +
    '&#8226; Estados do eixo sao os que mais recebem fauna empurrada pelo fogo.<br>' +
    '<b>Formula:</b> P = habitat × 1/(1+Σ risco_predador) × 1/(1+Σ competidores).<br>' +
    '<b>Valores exatos:</b>' + tab);

  var info = document.getElementById('gEspInfo');
  if (info){
    var gx = ((DB.MOD || {}).gbif_excesso || {})[s.MEC];
    var gxTxt = (gx != null) ? (gx * 100).toFixed(0) + '%' : '-';
    info.innerHTML = '<b>' + s.nome + '</b> &#183; ' + (s.MEC || '-') + ' &#183; ' +
      (s.Mkg != null ? s.Mkg : '-') + ' kg &#183; origem: ' + (s.fonte || '-') + '<br>' +
      '<small>Referencia GBIF: em areas com fogo, o registro deste tipo de animal cai em media <b>' + gxTxt + '</b>.</small>' +
      '<br><button class="sec" style="width:auto;padding:6px 12px;margin-top:6px" onclick="abrirDetalhe(\'' +
      String(s.nome).replace(/'/g, '') + '\')">Abrir detalhe (curvas dia/ano)</button>';
  }

  var al = DB.alpha || {};
  var alfa = document.getElementById('gAlfa');
  if (alfa){
    if (al[s.nome]){
      var tops = Object.keys(al[s.nome])
        .filter(function(k){ return k !== s.nome; })
        .map(function(k){ return [k, al[s.nome][k]]; })
        .sort(function(a, b){ return b[1] - a[1]; })
        .slice(0, 5);
      alfa.innerHTML = '<b>Quem compete com ela (ALPHA):</b> ' +
        tops.map(function(kv){ return kv[0] + ' ' + (+kv[1]).toFixed(2); }).join(', ');
    } else {
      alfa.innerHTML = '<small>Esta especie nao participa da matriz ALPHA.</small>';
    }
  }
}

function grafReais(){
  if (!Array.isArray(DB.coloc)) DB.coloc = null;
  if (!Array.isArray(DB.saz))   DB.saz = null;

  if (DB.coloc){
    var l = DB.coloc.map(function(r){ return r.especie.split(' ')[0]; });
    barras('gColoc', l, [
      { n:'Com fogo', v:DB.coloc.map(function(r){ return r.persist_exp; }),  c:'#ff9f1c' },
      { n:'Sem fogo', v:DB.coloc.map(function(r){ return r.persist_ctrl; }), c:'#4ea8ff' }
    ], 1, true);
    descEl('gColocD',
      '<b>Dados reais (GBIF):</b> areas que <i>queimaram</i> vs areas parecidas que <i>nao queimaram</i>.<br>' +
      '&#8226; <b>Azul (sem fogo)</b>: em quanto das areas intactas a especie continuou aparecendo.<br>' +
      '&#8226; <b>Laranja (com fogo)</b>: em quanto das areas queimadas ela continuou aparecendo.<br>' +
      '&#8226; Laranja bem menor que azul = fogo expulsa a especie dali.<br>' +
      '<b>Cuidado:</b> isto e "deixou de ser visto", nao "morreu". Parte e fuga.');
  }

  var ufEl = document.getElementById('uf');
  var uf = ufEl ? ufEl.value : 'MT';

  if (DB.saz){
    var v = [];
    for (var i = 1; i <= 12; i++){
      var r = null;
      DB.saz.forEach(function(x){ if (x.uf === uf && +x.mes === i) r = x; });
      v.push(r ? r.focos : 0);
    }
    var labels = [];
    for (var j = 1; j <= 12; j++) labels.push('m' + j);
    barras('gSaz', labels, [{ n:'Focos em ' + uf, v:v, c:'#ff9f1c' }], Math.max(0.001, Math.max.apply(null, v)), true);
    descEl('gSazD',
      '<b>Em quais meses o ' + uf + ' costuma pegar fogo?</b><br>' +
      '&#8226; Cada barra e a media historica de focos de calor naquele mes (INPE).<br>' +
      '&#8226; Pico em agosto-setembro = fim da seca, mato seco, vento.<br>' +
      '&#8226; Mes com barra baixa = incendio mais raro, reduza o S.<br>' +
      '<b>Limite:</b> e uma media - um ano especifico pode variar muito.');
  }

  var M = [['FOGO', 0.51], ['CHL', 0.96], ['TRAIT', 0.92], ['Chuva', 0.13]];
  barras('gMet', M.map(function(m){ return m[0]; }),
    [{ n:'Confianca (0 a 1)', v:M.map(function(m){ return m[1]; }), c:'#4ea8ff' }], 1, true);
  descEl('gMetD',
    '<b>Boletim de confianca das etapas do simulador.</b><br>' +
    'Termometro de 0 (nao acerta nada) a 1 (acerta tudo):<br>' +
    '&#8226; <b>FOGO (0,51)</b> - prever focos no mes seguinte e dificil.<br>' +
    '&#8226; <b>CHL (0,96)</b> - satelite medindo vegetacao funciona muito bem.<br>' +
    '&#8226; <b>TRAIT (0,92)</b> - estimar peso pela ordem do animal acerta bem.<br>' +
    '&#8226; <b>Chuva (0,13)</b> - prever chuva pontual e ruim, usada so como pano de fundo.');

  if (DB.vento){
    var mesEl = document.getElementById('mes');
    var mes = String(mesEl ? mesEl.value : 9);
    if (mes.length < 2) mes = '0' + mes;
    var ventoArr = [];
    for (var h = 0; h < 24; h++){
      var hh = String(h); if (hh.length < 2) hh = '0' + hh;
      var e = (DB.vento[uf] || {})[mes + '-' + hh];
      ventoArr.push(e ? (e[1] || 0) : 0);
    }
    var horas = [];
    for (var h2 = 0; h2 < 24; h2++) horas.push(h2);
    linha('gVen', horas, [{ n:'Velocidade', v:ventoArr, c:'#4ea8ff' }],
      Math.max(1, Math.max.apply(null, ventoArr)), true);
    descEl('gVenD',
      '<b>Forca do vento ao longo do dia em ' + uf + ', mes ' + (+mes) + '.</b><br>' +
      'Calculado com ~4,6M medicoes do INMET.<br>' +
      '&#8226; <b>Eixo de baixo e a hora</b> (0 = meia-noite, 12 = meio-dia).<br>' +
      '&#8226; <b>Vento forte a tarde</b> faz o fogo correr - menos tempo para o animal reagir.<br>' +
      '&#8226; <b>Vento fraco de madrugada</b> queima devagar, mas pega bichos dormindo.<br>' +
      '<b>Limite:</b> media historica; o dia real pode variar.');
  }
}

function grafDemografia(){
  var ULT = window.ULT || [];
  if (!ULT.length) return;
  var cores = ['#4ea8ff','#ff9f1c','#3fb950','#d2a8ff','#ff7b72','#a9e34b','#ffd43b','#7dd3fc'];

  var diasEl = document.getElementById('dias');
  var dias = (diasEl && +diasEl.value) || 30;
  var sevEl = document.getElementById('sev');
  var Ssev = (sevEl && +sevEl.value) || 0.75;
  var seriesDia = ULT.slice(0, 8).map(function(s, i){
    return { n: s.nome.split(' ')[0], v: curvaEvento(s, Ssev, dias), c: cores[i % cores.length] };
  });
  var eixoDia = [];
  for (var i = 0; i <= dias; i++) eixoDia.push(i);
  linha('gDemDia', eixoDia, seriesDia, 1.05, true);

  descEl('gDemDiaD',
    '<b>Imagine o incendio comecando hoje.</b> Quanto da populacao original continua viva (1,0 = tudo; 0 = nada).<br>' +
    '&#8226; <b>Eixo de baixo = dia</b> (0 a 30, marcado em intervalos).<br>' +
    '&#8226; <b>Queda rapida nos primeiros dias</b> = pouca defesa imediata (fumaca, calor).<br>' +
    '&#8226; <b>Queda lenta que para</b> = refugio segurou.<br>' +
    '&#8226; <b>Reta em cima</b> = pouco afetada (ex.: animal aquatico).<br>' +
    '<b>Confianca:</b> forma de dois estudos reais (Australia, EUA). Erra ~20% em severidade alta.');

  var anosEl = document.getElementById('anos');
  var anos = (anosEl && +anosEl.value) || 30;
  var seriesAno = ULT.slice(0, 8).map(function(s, i){
    var arr = curvaConflito(s, ULT, anos);
    var ext = anoExtincao(arr);
    var nome = s.nome.split(' ')[0] + (ext != null ? ' (ext. ano ' + ext + ')' : '');
    return { n: nome, v: arr, c: cores[i % cores.length] };
  });
  var eixoAno = [];
  for (var k = 0; k <= anos; k++) eixoAno.push(k);
  var maxAno = 1.1;
  seriesAno.forEach(function(s){ s.v.forEach(function(v){ if (v > maxAno) maxAno = v; }); });
  linha('gDemAno', eixoAno, seriesAno, maxAno, true);

  descEl('gDemAnoD',
    '<b>Depois que o fogo passa</b>, este grafico projeta os proximos ' + anos + ' anos.<br>' +
    '&#8226; <b>Eixo de baixo = ano</b> apos o incendio (0, 5, 10, ... 30).<br>' +
    '&#8226; <b>Linha que sobe e para</b> = a especie se recuperou e encontrou equilibrio.<br>' +
    '&#8226; <b>Linha que sobe demais</b> = virou dominante (predador natural desapareceu).<br>' +
    '&#8226; <b>Linha que cai a zero e fica</b> = foi extinta na area. <b>Nao volta</b> - no modelo, extincao e irreversivel.<br>' +
    '&#8226; Ao lado do nome, aparece <b>"ext. ano X"</b> quando a linha cruza zero.<br>' +
    '<b>Limite:</b> 30 anos a frente pode errar. Use como tendencia.');
}

function estimaMassa(){
  var o = document.getElementById('trOrd');
  if (!o) return;
  var m = (DB.ordM || {})[o.value];
  var el = document.getElementById('trInfo');
  if (el) el.textContent = m
    ? 'Mediana ' + o.value + ': ' + m + ' kg (PanTHERIA)'
    : 'Ordem desconhecida - tente "Rodentia", "Carnivora", "Primates" etc.';
}
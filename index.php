<?php
declare(strict_types=1);
require_once __DIR__ . '/includes/db.php';

$api = $_GET['api'] ?? null;
if ($api !== null) {
    $api = preg_replace('/[^a-z_]/', '', (string)$api);
    $file = __DIR__ . '/api/' . $api . '.php';
    if (is_file($file)) { require $file; exit; }
    fogo_json_out(['ok'=>false,'erro'=>'api desconhecida'], 404);
}
$UFS = FOGO_UFS;
?><!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#1f6feb">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Fogo Amazônia">
<meta name="mobile-web-app-capable" content="yes">
<link rel="manifest" href="manifest.json">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ctext y='.9em' font-size='90'%3E%F0%9F%94%A5%3C/text%3E%3C/svg%3E">
<title>Fogo Amazônia — previsão e simulação</title>
<link rel="preconnect" href="https://unpkg.com">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<link rel="stylesheet" href="assets/css/style.css?v=50">
<script>
window.FOGO_UFS = <?= json_encode($UFS, JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES) ?>;
window.FOGO_BASE = <?= json_encode(rtrim(dirname($_SERVER['SCRIPT_NAME'] ?? '/'), '/\\'), JSON_UNESCAPED_SLASHES) ?: '""' ?>;
</script>
</head>
<body>

<header class="app">
  <div class="logo"><span class="dot">&#128293;</span> Fogo Amazônia</div>
  <span class="badge" id="netBadge">online</span>
  <div class="spacer"></div>
  <button class="sec" onclick="amzAbrirGerenciar('manchas')">&#9881;&#65039; Gerenciar</button>
  <button class="ghost" onclick="__instalarApp && __instalarApp()">&#11015;&#65039; Instalar</button>
</header>

<main class="wrap amz-wrap">
  <section id="cardAmazonia" class="amz-shell">

    <div class="amz-hero">
      <div class="amz-hero-copy">
        <h1>Amazônia em tempo real</h1>
        <p>51 localidades reais, clima NASA POWER, fogo INPE, espécies GBIF e modelos DataForge. Escolha uma mancha no mapa, veja a previsão e simule o fogo entre manchas.</p>
        <div id="amzHeroStats" class="amz-hero-stats"></div>
      </div>
      <div class="amz-hero-controls">
        <div>
          <label>Mês</label>
          <select id="amzMes"></select>
        </div>
        <div>
          <label>Ano</label>
          <select id="amzAno"></select>
        </div>
        <button class="sec" id="amzVerTudo" type="button">&#127758; Ver Amazônia</button>
      </div>
    </div>

    <div class="amz-layout">
      <div class="amz-card amz-map-card">
        <div class="amz-card-head">
          <div>
            <h2>Mapa único</h2>
            <span id="amzMapHint">Carregando localidades...</span>
          </div>
          <span id="amzStatus" class="amz-status">Carregando...</span>
        </div>
        <div id="mapAmz"></div>
        <div class="amz-map-actions">
          <button class="sec" id="amzNovaMancha" type="button">&#10133; Nova mancha</button>
          <button class="sec" onclick="amzAbrirGerenciar('manchas')" type="button">&#9881;&#65039; Manchas e espécies</button>
        </div>
        <div class="amz-note">Cada localidade de fábrica tem <b>C1</b> (comunidade completa) e <b>C2</b> (subconjunto de espécies, centro cerca de 18 km a nordeste). São duas manchas vizinhas para simular fogo entre elas, não duas cidades.</div>
        <div class="amz-legend">
          <span><i class="amz-dot seca-baixa"></i> Localidade · seca 90d baixa</span>
          <span><i class="amz-dot seca-media"></i> seca moderada</span>
          <span><i class="amz-dot seca-alta"></i> seca alta</span>
          <span><i class="amz-dot origem"></i> Mancha que queima</span>
          <span><i class="amz-dot destino"></i> Mancha de chegada</span>
        </div>
        <details class="amz-details amz-data-details" id="amzDadosDetails" open>
          <summary>Pontos com dados · seca anterior e últimos dados <span id="amzDadosResumo" class="amz-note"></span></summary>
          <div id="amzLocaisTabela" class="amz-table-wrap amz-table-locais"></div>
        </details>
      </div>

      <aside class="amz-card amz-forecast-card">
        <div class="amz-card-head">
          <div>
            <h2>Previsão da mancha</h2>
            <span>Clima, seca, chuva e chance de fogo</span>
          </div>
        </div>
        <div class="amz-field">
          <label>Mancha ativa</label>
          <select id="amzManchaSel"></select>
        </div>
        <div id="amzForecastTitle" class="amz-forecast-title"></div>
        <div id="amzResumo" class="amz-kpis amz-kpis-forecast"></div>
        <div id="amzRainSummary" class="amz-forecast-text"></div>
        <canvas id="amzChuva" height="190" data-h="190"></canvas>
        <div id="amzChuvaTxt" class="amz-note"></div>
        <details class="amz-details">
          <summary>Condições do modelo</summary>
          <div class="amz-conditions-grid">
            <div>
              <label>Vento (km/h)</label>
              <input id="amzVento" type="number" min="0" max="80" step="0.5" value="8">
            </div>
            <div>
              <label>Direção (°)</label>
              <input id="amzDir" type="number" min="0" max="359" step="1" value="120">
            </div>
            <div class="amz-span2">
              <label>Densidade da floresta <span id="amzDensOut" class="kpi">0.95</span></label>
              <input id="amzDens" type="range" min="0.15" max="1" step="0.01" value="0.95">
            </div>
          </div>
          <div id="amzModelInputs" class="amz-note"></div>
        </details>
        <div id="amzPrevisaoNota" class="amz-note"></div>
      </aside>
    </div>

    <section class="amz-card amz-sim-card">
      <div class="amz-card-head">
        <div>
          <h2>Simulador de fogo</h2>
          <span>Quem morre, quem fica, quem sai, quem chega e quem se perde no caminho</span>
        </div>
        <div class="amz-mode" id="amzMode">
          <button type="button" data-amz-mode="mancha" class="on">Por mancha</button>
          <button type="button" data-amz-mode="global">Global</button>
        </div>
      </div>

      <div class="amz-sim-controls">
        <div id="amzManchaControls">
          <div class="amz-field">
            <label>Mancha que queima (origem)</label>
            <select id="amzOrigemSel"></select>
          </div>
          <div class="amz-field">
            <label>Mancha que recebe (destino)</label>
            <select id="amzDestinoSel"></select>
          </div>
        </div>
        <div id="amzGlobalControls" class="hidden">
          <div class="amz-field">
            <label>Mancha que queima (origem)</label>
            <select id="amzGlobalOrigemSel"></select>
          </div>
          <div class="amz-field">
            <label>Alcance global</label>
            <select id="amzGlobalEscopo">
              <option value="outro">Mais distante em outro estado</option>
              <option value="qualquer">Mais distante da Amazônia</option>
            </select>
          </div>
          <div id="amzGlobalDestinoInfo" class="amz-route-box"></div>
        </div>
        <div class="amz-sim-actions">
          <button class="btn-run" id="amzSimular" type="button">&#128293; Simular</button>
          <button class="ghost" id="amzCadeiaBtn" type="button" title="Abrir a página interativa da cadeia trófica com os residentes e migrantes desta simulação">&#128376; Cadeia trófica</button>
          <span id="amzSimStatus" class="amz-note"></span>
        </div>
      </div>

      <div class="amz-scenario-row">
        <label class="amz-check" for="amzCenarioFogo">
          <input id="amzCenarioFogo" type="checkbox">
          Cenário: fogo futuro a cada <b id="amzCenarioIntervalo">5</b> anos
        </label>
        <span id="amzCenarioNota" class="amz-note">Desligado por padrão. Usa a mediana observada de recorrência da UF; é cenário, não previsão.</span>
      </div>

      <div class="amz-threshold-row">
        <label for="amzLimiarChegada">Só considerar chegadas com <b>P(chegar) ≥ <span id="amzLimiarChegadaOut">1%</span></b></label>
        <input id="amzLimiarChegada" type="range" min="0" max="1" step="0.01" value="0.01" aria-label="Limiar mínimo de probabilidade de chegada">
        <span class="amz-note">Filtra a contagem de chegadas, o estabelecimento, o K_eff e a cadeia trófica. A probabilidade individual de cada espécie continua visível na tabela de origem; abaixo do limiar, ela recebe a marca <b>fora</b>.</span>
      </div>

      <div class="amz-threshold-row amz-threshold-row-view">
        <div class="amz-threshold-lead">
          <label for="amzExibirChegantes">Mostrar só os chegantes com <b id="amzExibirChegantesNome">P(chegar)</b> ≥ <span id="amzExibirChegantesOut">0%</span></label>
          <select id="amzExibirChegantesModo" aria-label="Qual probabilidade o filtro de exibição usa">
            <option value="reach" selected>P(chegar) incondicional</option>
            <option value="cond">P(chegar | saiu)</option>
          </select>
        </div>
        <input id="amzExibirChegantes" type="range" min="0" max="1" step="0.01" value="0" aria-label="Limiar apenas visual de probabilidade de chegada">
        <span class="amz-note">Filtro <b>só de tela</b>: nada é recalculado nem apagado. Os chegantes abaixo do valor somem das tabelas, das abas e dos gráficos e <b>voltam imediatamente</b> se você baixar o slider. O <b>P(chegar)</b> incondicional inclui a chance de sair e costuma ficar baixo; use <b>P(chegar | saiu)</b> para limiares de 50%, 60%. <button class="amz-linklike" type="button" id="amzExibirChegantesReset">mostrar todos</button></span>
      </div>

      <div id="amzSimResumo" class="amz-kpis amz-sim-kpis"></div>
      <div id="amzSimRota" class="amz-route-box"></div>

      <div class="amz-results-grid">
        <div class="amz-panel">
          <div class="amz-panel-head">
            <h3>Comunidade da mancha queimada</h3>
            <span id="amzOrigemInfo" class="amz-note"></span>
          </div>
          <div id="amzSimTabs" class="amz-tabs"></div>
          <div id="amzSimNota" class="amz-note"></div>
          <div class="amz-search-row">
            <input id="amzSimBusca" placeholder="Filtrar por nome, grupo ou MEC... Clique numa linha para ver 10 anos.">
          </div>
          <div id="amzSimTabela" class="amz-table-wrap amz-table-full"></div>
        </div>
        <div class="amz-panel">
          <div class="amz-panel-head">
            <h3>Chegada na mancha destino</h3>
            <span id="amzDestinoInfo" class="amz-note"></span>
          </div>
          <div id="amzDestinoTabela" class="amz-table-wrap amz-table-full"></div>
        </div>
      </div>

      <div class="amz-charts">
        <div class="amz-panel">
          <h3>Destino da comunidade</h3>
          <canvas id="amzGrafOrigem" height="210" data-h="210"></canvas>
        </div>
        <div class="amz-panel">
          <h3>Chegada por grupo</h3>
          <canvas id="amzGrafGrupos" height="210" data-h="210"></canvas>
        </div>
        <div class="amz-panel">
          <h3>Composição do destino</h3>
          <canvas id="amzGrafDestino" height="210" data-h="210"></canvas>
        </div>
      </div>
    </section>

  </section>
</main>

<!-- Menu escondido: manchas, espécies, importação IA, fontes -->
<div class="amz-modal" id="amzModal" aria-hidden="true">
  <div class="amz-modal-box" role="dialog" aria-modal="true" aria-labelledby="amzModalTitle">
    <div class="amz-modal-head">
      <div>
        <h2 id="amzModalTitle">Gerenciar Amazônia</h2>
        <small id="amzModalSub">Manchas de fábrica, suas manchas, espécies e importação por IA.</small>
      </div>
      <button class="amz-x" type="button" onclick="amzFecharGerenciar()" aria-label="Fechar">&#10005;</button>
    </div>

    <div class="amz-modal-tabs" id="amzModalTabs">
      <button type="button" data-amz-tab="manchas" class="on">Manchas</button>
      <button type="button" data-amz-tab="especies">Espécies</button>
      <button type="button" data-amz-tab="ia">Importar IA</button>
      <button type="button" data-amz-tab="fontes">Fontes</button>
    </div>

    <div class="amz-modal-body">
      <div class="amz-modal-panel on" data-panel="manchas">
        <div class="amz-field-row">
          <div class="amz-field">
            <label>Localidade</label>
            <select id="mgrLocal"></select>
          </div>
          <div class="amz-field">
            <label>&nbsp;</label>
            <button class="sec" type="button" id="mgrNovaMancha">&#10133; Nova mancha neste local</button>
          </div>
        </div>
        <div id="mgrManchas" class="amz-mancha-list"></div>
      </div>

      <div class="amz-modal-panel" data-panel="especies">
        <div class="amz-field-row">
          <div class="amz-field">
            <label>Mancha para editar</label>
            <select id="mgrManchaSel"></select>
          </div>
          <div class="amz-field">
            <label>&nbsp;</label>
            <button class="sec" type="button" onclick="amzAbrirGerenciar('ia')">Importar lista IA</button>
          </div>
        </div>
        <div id="mgrEspecieInfo" class="amz-note"></div>
        <div class="amz-search-row">
          <input id="mgrBusca" placeholder="Buscar espécie no catálogo local...">
        </div>
        <div class="amz-two-col">
          <div>
            <h3>Catálogo local</h3>
            <div id="mgrCatalogo" class="amz-list"></div>
          </div>
          <div>
            <h3>Espécies nesta mancha</h3>
            <div id="mgrColocadas" class="amz-list"></div>
          </div>
        </div>
        <details class="amz-details">
          <summary>Adicionar espécie manualmente</summary>
          <div class="amz-form-grid">
            <input id="mgrManualNome" placeholder="Nome científico">
            <select id="mgrManualTipo">
              <option value="animal">Animal</option>
              <option value="planta">Planta</option>
            </select>
            <select id="mgrManualMec">
              <option value="VOO">VOO</option>
              <option value="CURSORIAL" selected>CURSORIAL</option>
              <option value="ARBORICOLA">ARBORICOLA</option>
              <option value="FOSSORIAL">FOSSORIAL</option>
              <option value="ABRIGO">ABRIGO</option>
              <option value="LENTO">LENTO</option>
              <option value="REFUGIO">REFUGIO</option>
              <option value="AQUATICO">AQUATICO</option>
            </select>
            <input id="mgrManualMkg" type="number" min="0.0001" step="0.0001" placeholder="Massa (kg)">
            <select id="mgrManualGuild">
              <option value="1">Herbívoro</option>
              <option value="2" selected>Onívoro / insetívoro</option>
              <option value="3">Carnívoro</option>
            </select>
            <input id="mgrManualOrdem" placeholder="Ordem (ex.: Primates)">
            <button class="sec" type="button" onclick="amzManualAdd()">Adicionar à mancha</button>
          </div>
        </details>
      </div>

      <div class="amz-modal-panel" data-panel="ia">
        <div class="amz-ia-grid">
          <div class="amz-field">
            <label>Importar para a mancha (modo unitário)</label>
            <select id="mgrIaTarget"></select>
            <small class="amz-note">Usada quando nenhuma localidade estiver marcada abaixo.</small>
          </div>
          <div class="amz-field">
            <label>Localidades de destino (Ctrl/Cmd para várias)</label>
            <select id="mgrIaLocais" multiple size="7"></select>
            <small class="amz-note">A importação vale para <b>todas as localidades marcadas</b>.</small>
          </div>
        </div>
        <div class="amz-actions-row amz-ia-actions">
          <label class="amz-check"><input type="checkbox" id="mgrIaC2" checked> incluir C2 (além da C1)</label>
          <button class="sec" type="button" id="mgrIaPrompt">&#128203; Copiar prompt IA</button>
          <button class="sec" type="button" id="mgrIaLimpar">Limpar seleção</button>
        </div>
        <label>JSON da IA (com fonte)</label>
        <textarea id="mgrIaJson" rows="7" placeholder='{"areas":[{"id":"C1","fonte":{"nome":"GBIF 2024","url":"https://..."},"especies":[{"nome":"Panthera onca","tipo":"animal","MEC":"CURSORIAL","Mkg":83.94,"guild":3,"ordem":"Carnivora","hab":"terrestre"}]}]}'></textarea>
        <div class="amz-actions-row">
          <button class="sec" type="button" id="mgrIaComparar">&#128269; Comparar com o que temos</button>
          <button type="button" id="mgrIaImportar">&#128229; Importar para selecionadas</button>
        </div>
        <div id="mgrIaResult" class="amz-table-wrap"></div>
      </div>

      <div class="amz-modal-panel" data-panel="fontes">
        <h3>Dados e modelos usados</h3>
        <div id="mgrFontes" class="amz-sources"></div>
      </div>
    </div>

    <div class="amz-modal-foot">
      <span id="mgrStatus" class="amz-note"></span>
      <button class="sec" type="button" onclick="amzFecharGerenciar()">Fechar</button>
      <button type="button" id="mgrSalvar">Salvar agora</button>
    </div>
  </div>
</div>

<div class="amz-modal" id="amzEspModal" aria-hidden="true">
  <div class="amz-modal-box amz-esp-box" role="dialog" aria-modal="true" aria-labelledby="amzEspTitle">
    <div class="amz-modal-head">
      <div>
        <h2 id="amzEspTitle">Espécie</h2>
        <small id="amzEspSub">Projeção de 10 anos</small>
      </div>
      <button class="amz-x" type="button" onclick="amzFecharEspecie()" aria-label="Fechar">&#10005;</button>
    </div>
    <div class="amz-modal-body">
      <div id="amzEspKpis" class="amz-kpis amz-esp-kpis"></div>
      <div class="amz-esp-chart">
        <h3>Trajetória projetada em 10 anos</h3>
        <canvas id="amzEspTraj" height="250" data-h="250"></canvas>
        <div id="amzEspNota" class="amz-note"></div>
      </div>
      <div class="amz-esp-grid">
        <div class="amz-panel">
          <h3>Destinos possíveis</h3>
          <canvas id="amzEspBars" height="210" data-h="210"></canvas>
        </div>
        <div class="amz-panel">
          <h3>Pressões sobre a espécie</h3>
          <canvas id="amzEspPress" height="210" data-h="210"></canvas>
        </div>
      </div>
      <div id="amzEspTabela" class="amz-table-wrap"></div>
    </div>
  </div>
</div>

<button id="installFab" onclick="__instalarApp && __instalarApp()">&#11015;&#65039; Instalar app</button>
<div id="toast"></div>

<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script src="assets/js/graficos.js?v=44"></script>
<script src="assets/js/invasion_v4.js?v=1"></script>
<script src="assets/js/amazonia.js?v=53"></script>
<script src="assets/js/pwa.js?v=44"></script>
<script>
(function(){
  var b = document.getElementById('netBadge');
  function upd(){ if (b) b.textContent = navigator.onLine ? 'online' : 'offline'; }
  window.addEventListener('online', upd);
  window.addEventListener('offline', upd);
  upd();
})();
</script>
</body>
</html>

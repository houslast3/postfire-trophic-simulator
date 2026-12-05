# Fogo Amazônia — simulador aberto de deslocamento de espécies por fogo

Sistema web que encadeia **dados públicos**, **tabelas de parâmetros por espécie**,
**regressão simbólica + regressão de crista** e **propagação demográfica** para
responder a uma pergunta prática: *se esta mancha queimar com este vento, quais
espécies saem, para onde vão e o que acontece com quem já estava lá?*

Roda em PHP + SQLite em qualquer hospedagem compartilhada, sem licença, sem
compilação e sem instalação no cliente. O cálculo pesado é feito em JavaScript puro
no navegador, de modo que o código que gerou cada número pode ser lido.

Este repositório contém também o **artigo** (LaTeX e PDF) no formato da revista
*Academic Journal on Computing, Engineering and Applied Mathematics* (AJCEAM/UFT),
com todas as equações, tabelas de métricas e auditoria de indicadores.

---

## Sumário

- [Prints do sistema](#prints-do-sistema)
- [O que o sistema faz](#o-que-o-sistema-faz)
- [Como rodar](#como-rodar)
- [Estrutura do repositório](#estrutura-do-repositório)
- [A linha de processamento de dados](#a-linha-de-processamento-de-dados)
- [Acesso aos dados: links oficiais](#acesso-aos-dados-links-oficiais)
- [As equações do motor](#as-equações-do-motor)
- [Protocolo contra ajuste excessivo](#protocolo-contra-ajuste-excessivo)
- [Testes e resultados](#testes-e-resultados)
- [Auditoria dos 23 indicadores](#auditoria-dos-23-indicadores)
- [O artigo em LaTeX](#o-artigo-em-latex)
- [Limitações conhecidas](#limitações-conhecidas)
- [Como citar](#como-citar)

---

## Prints do sistema

### 1. Mapa único e previsão da mancha

51 localidades reais, clima NASA POWER e fogo INPE. O tamanho do marcador é a área
queimada; a cor é a seca acumulada de 90 dias. À direita, os cartões que alimentam o
motor: seca, próxima chuva, chuva de 15 dias, risco de fogo, área prevista no bioma e
área alocada à mancha — cada um é a saída de uma equação (4), (5), (7) ou (27).

![Mapa único e previsão da mancha](docs/prints/01-mapa-previsao.png)

### 2. Simulador de fogo entre manchas

Origem, destino, vento, direção e densidade de combustível. Os cartões agregam a
comunidade: sobrevivência ao fogo, morte imediata, saída da mancha, chegadas
contabilizadas, espécies fora de alcance, persistência em 10 anos, `K_eff` médio,
predação, competição e estresse climático.

![Simulador de fogo](docs/prints/02-simulador.png)

### 3. Janela da espécie — de onde vem cada número

Clicar numa espécie abre a projeção de 10 anos com os treze valores usados e a
**procedência de cada um**: dispersão máxima vem do prior corpo-massa, `K_eff` de
(20), predação de (19), competição de (21), clima já embutido em `K_0`.

![Janela da espécie](docs/prints/03-janela-especie.png)

### 4. Cadeia trófica do destino

Pirâmide montada a partir do destino de uma simulação real (69 espécies, 140
relações no exemplo), com filtros de predação, herbivoria, competição e elo de
invasão v4. As arestas são índices mecanísticos inferidos de massa, guilda, hábitat e
sobreposição de nicho — nunca dieta observada.

![Cadeia trófica do destino](docs/prints/04-cadeia-trofica.png)

### 5. Slides de indicadores, modelos e fontes

`indicadores.html` é um deck de 27 telas: cada indicador traz a equação, a métrica de
confiança, os limiares, o arquivo local para download **e o link da fonte original**.

![Capa do deck de indicadores](docs/prints/05-indicadores-capa.png)

Exemplo de ficha de indicador (aqui, respiração/BMR com `R² CV 0.921`):

![Ficha do indicador BMR](docs/prints/06-indicador-bmr.png)

### 6. Índice completo das fontes de dados

A tela 26 do deck reúne **todas** as bases: download no nosso servidor (verde) e link
da fonte original (azul).

![Fontes de dados](docs/prints/07-fontes-de-dados.png)

---

## O que o sistema faz

| Módulo | Arquivo | O que entrega |
|---|---|---|
| Mapa e previsão | `sistema/index.php` | 51 localidades, manchas C1/C2, seca, chuva, risco, área prevista |
| Simulador | `sistema/assets/js/amazonia.js` | mortalidade, fuga, dispersão, chegada, `K_eff`, trajetória de 10 anos |
| Cadeia trófica | `sistema/cadeia_trofica.html` + `trophic_web.js` | pirâmide de predação do destino, filtros por relação |
| Indicadores e fontes | `sistema/indicadores.html` | 27 telas com equação, métrica, limiares, download e fonte |
| Gerenciar | modal no `index.php` | manchas, espécies, importação por IA (com fonte) e aba **Fontes** |
| PWA | `sistema/sw.js`, `manifest.json` | instalável, funciona offline para a comunidade já carregada |

Casos de uso: triagem de um incêndio (quais grupos saem, quais destinos recebem a
pressão), priorização de monitoramento, ensino de campo e verificação por revisores.

---

## Como rodar

### Servidor embutido do PHP (mais rápido)

```bash
cd sistema
php -S 127.0.0.1:8000
# abra http://127.0.0.1:8000
```

### XAMPP / WAMP / hospedagem compartilhada

1. copie a pasta `sistema/` para `htdocs/` (ou para `public_html/`);
2. garanta PHP 8.0+ com `pdo_sqlite` e `json` habilitados;
3. a pasta `sistema/data/` precisa ser gravável (o banco `data/fogo.db` guarda
   manchas e espécies criadas no navegador);
4. abra `http://localhost/fogo/` (ou o domínio correspondente).

No Windows, `sistema/INICIAR.bat` sobe o servidor embutido já na pasta certa.

**Requisitos:** PHP 8.0+ (`pdo_sqlite`), navegador moderno. Não há banco externo,
Node, Python ou compilação em tempo de execução. As páginas usam Leaflet via CDN;
sem internet o mapa não carrega os ladrilhos, mas os dados locais e o simulador
continuam funcionando (PWA).

---

## Estrutura do repositório

```
.
├── README.md
├── sistema/                    # o sistema completo (PHP + SQLite + JS puro)
│   ├── index.php               # mapa, painel de previsão, simulador, gerenciar
│   ├── cadeia_trofica.html     # pirâmide trófica interativa
│   ├── indicadores.html        # 27 slides: equação, métrica, limiares, fontes
│   ├── api/                    # endpoints JSON (amazonia, salvar, carregar, listar...)
│   ├── assets/js/              # amazonia.js, trophic_web.js, graficos.js, invasion_v4.js
│   ├── includes/               # db.php (SQLite, WAL), especies.php
│   ├── data/                   # JSONs processados, CSVs de treino, fogo.db
│   │   ├── treino/             # bases de treino (área, clima, traços, fogo UF...)
│   │   ├── raw/                # PanTHERIA e Bulla (brutos)
│   │   └── dashboard/          # clima, anomalias, estações
│   ├── tools/                  # ETL em Python (01..10) e testes em Node
│   └── GUIA_REGRESSAO_SIMBOLICA_DATAFORGE.md
├── paper/                      # o artigo no formato AJCEAM
│   ├── ajceam-paper.tex        # fonte LaTeX reconstruída (27 equações, 3 tabelas, 9 figuras)
│   ├── ajceam-paper.pdf        # PDF compilado
│   ├── ajceam-paper-revisores.pdf  # PDF original que existia antes (versão para revisores)
│   ├── References.bib          # 93 referências
│   ├── ajceam-class.cls, IEEETran.bst, ajceam_logo.pdf
│   ├── figuras/                # figuras 1–9 extraídas em vetor/PNG
│   └── modelo/                 # modelo oficial da revista, como recebido
└── docs/prints/                # prints usados neste README
```

---

## A linha de processamento de dados

Cinco camadas e um laço de auditoria (Fig. 1 do artigo). Cada seta contínua é uma
transformação de dados; as tracejadas são o laço de auditoria, que devolve correção
de unidade, sinal ou limite à camada de entrada ou ao banco de modelos.

1. **Fontes públicas** — GBIF (ocorrências), INPE (fogo e área queimada), NASA POWER
   (clima diário), PanTHERIA / AVONET / FTM / Santini (traços e mortalidade).
2. **Camada ETL** — 10 scripts em `sistema/tools/`, de bruto a catálogo: unidade,
   fuso horário e **nulo explícito** (nunca média silenciosa).
3. **Bases por espécie** — uma linha por espécie com massa, território, dieta,
   guilda de locomoção, ordem, longevidade, maturidade, ninhada, distância de fuga
   e a coluna de procedência de cada valor.
4. **Banco de modelos** — DataForge: regressão simbólica + linear de crista; cada
   candidato guarda métricas por semente.
5. **Motor PHP + SQLite** — cálculo por mancha e por espécie; interface com mapa,
   painel, simulador, cadeia trófica e catálogo de bases.

Cobertura construída: **51 localidades** em 9 UFs, clima 2010–2024, área queimada
2002–2026, até **104 espécies por localidade**, **5 171 ocorrências**, **1 608
espécies únicas** e **886 enriquecidas** com traços de história de vida.

---

## Acesso aos dados: links oficiais

Cada indicador do sistema declara de onde vem o número. Os mesmos links aparecem na
aba **Fontes** (botão *Gerenciar*) e nos slides `indicadores.html`, telas 3–26.

| Base | Para que entra no motor | Arquivo local | Fonte oficial |
|---|---|---|---|
| **GBIF** | ocorrências por caixa de ±0,75° e chave taxonômica | `data/amazonia_especies.json`, `data/amazonia_locais.json` | [api.gbif.org/v1/occurrence/search](https://api.gbif.org/v1/occurrence/search) · [gbif.org](https://www.gbif.org/) |
| **INPE Queimadas / AQ1KM** | focos e área queimada mensal por bioma e UF | `data/amazonia_modelos.json`, `data/treino/fogo_uf_amazonia_treino.csv` | [data.inpe.br/queimadas](https://data.inpe.br/queimadas/situacao_atual/) · [terrabrasilis AQ1KM](https://terrabrasilis.dpi.inpe.br/queimadas/aq1km/) |
| **NASA POWER** | clima diário: chuva, T, UR, VPD, vento, ETo | `data/amazonia_clima.json`, `data/chuva_v5.json` | [power.larc.nasa.gov](https://power.larc.nasa.gov/data-access-viewer/) · [API diária](https://power.larc.nasa.gov/api/temporal/daily/point) |
| **PanTHERIA 1.0** | BMR, densidade, longevidade, maturidade, IBI, ninhada | `data/amazonia_modelos.json`, `data/raw/pantheria.txt` | [PanTHERIA (ESAPubs)](https://esapubs.org/archive/ecol/E090/184/PanTHERIA_1-0_WR05_Aug2008.txt) · [figshare](https://ndownloader.figshare.com/files/5604752) |
| **AVONET 2022** | traços de aves: asa, cauda, tarso, bico, HWI, habitat | `data/amazonia_modelos.json` | [figshare AVONET](https://ndownloader.figshare.com/files/34480856) · [DOI 10.1111/ele.13898](https://doi.org/10.1111/ele.13898) |
| **Bulla et al. 2016 (FID)** | distância de fuga de aves (base do FID v2) | `data/raw/bulla_fid.txt` | [dataset](https://raw.githubusercontent.com/MartinBulla/avian_FID_covid/main/Data/data.txt) · [DOI 10.1038/nature20563](https://doi.org/10.1038/nature20563) |
| **USDA FTM** | mortalidade individual de árvores por fogo | `data/amazonia_tracos_plantas.json` | [DOI 10.2737/RDS-2020-0001](https://doi.org/10.2737/RDS-2020-0001) |
| **Santini et al. 2013** | distância máxima de dispersão em mamíferos | `data/amazonia_modelos.json` | [DOI 10.4404/hystrix-24.2-8746](https://doi.org/10.4404/hystrix-24.2-8746) |
| **Global Wood Density DB** | densidade da madeira por espécie | `data/treino/yasuni_wood_density.csv` | [CSV global](https://raw.githubusercontent.com/morellybutton/Kakum.datacleaning/master/GlobalWoodDensityDatabase.csv) |
| **Yasuní** | casca e densidade de árvores amazônicas | `data/treino/yasuni_bark.csv` | [figshare 25639560](https://figshare.com/articles/dataset/25639560) |

Âncoras mecanísticas (todas com fonte primária citada na interface):

| Equação-âncora | Fonte |
|---|---|
| Metabolismo (Kleiber) | [DOI 10.3733/hilg.v06n11p315](https://doi.org/10.3733/hilg.v06n11p315) |
| Densidade–massa (Damuth) | [DOI 10.1038/290699a0](https://doi.org/10.1038/290699a0) |
| Propagação de fogo (Rothermel) | [DOI 10.2737/INT-RP-115](https://doi.org/10.2737/INT-RP-115) |
| Resposta funcional (Holling) | [DOI 10.4039/Ent91385-7](https://doi.org/10.4039/Ent91385-7) |
| Projeção por estádios (Lefkovitch) | [DOI 10.2307/2528348](https://doi.org/10.2307/2528348) |
| Matrizes de população (Caswell) | [DOI 10.1007/978-94-011-2106-4](https://doi.org/10.1007/978-94-011-2106-4) |
| Pirâmide de produção (Lindeman) | [DOI 10.2307/1930126](https://doi.org/10.2307/1930126) |
| Mortalidade animal por fogo (Jolly et al.) | [DOI 10.1111/gcb.16044](https://doi.org/10.1111/gcb.16044) |
| Distância de fuga (Stankowich & Blumstein) | [DOI 10.1098/rspb.2005.3251](https://doi.org/10.1098/rspb.2005.3251) |
| Longevidade (Speakman) | [DOI 10.1242/jeb.01556](https://doi.org/10.1242/jeb.01556) |
| Maturidade e IBI (Read & Harvey) | [DOI 10.1111/j.1469-7998.1989.tb02584.x](https://doi.org/10.1111/j.1469-7998.1989.tb02584.x) |
| Ninhada (Millar; Blueweiss) | [10.2307/2407759](https://doi.org/10.2307/2407759) · [10.1007/BF00344996](https://doi.org/10.1007/BF00344996) |
| Efeito aleatório por UF (Gelman & Hill) | [DOI 10.1017/CBO9780511790942](https://doi.org/10.1017/CBO9780511790942) |

Relatório interno de modelagem: `sistema/data/amazonia_relatorio.md`.

---

## As equações do motor

Notação: `A` área queimada (km²), `M` massa corporal (kg), `D` densidade
(ind/km²), `N` abundância, `K` capacidade de suporte, `F` distância de fuga (m),
`v_ROS` velocidade da frente de fogo, `sev` severidade.

### 1. Regressão simbólica — forma com um único coeficiente global

A busca genética compõe soma, subtração, produto, divisão, mínimo, máximo, `ln`,
raiz, quadrado, seno e `tanh` sobre as variáveis e sobre um conjunto fixo de
constantes (π, e, 2π, 1/2, 1/3). O resultado é sempre uma **forma**:

$$
y = c \, f(x_1, \dots, x_p), \qquad c \in \mathbb{R}
$$

A cada geração o coeficiente é encaixado no valor mais próximo de
$\{0, \pm1, \pm0{,}5, \pm2, \pi, e\}$; a expressão só sobrevive se o encaixe não
destruir o ajuste.

### 2. Sementes reprodutíveis

$$
s_{t,c} = 137\,t + 1009\,c, \qquad t = 1,\dots,30, \quad c = 1,2,3
$$

Cada tentativa (`t`) e cada ciclo (`c`) exploram trajetórias diferentes e
reprodutíveis — 90 sementes por escada de configuração.

### 3. Regressão linear de crista (ridge)

$$
\hat{\beta} = \arg\min_{\beta} \lVert y - \Phi\beta \rVert_2^2 + \lambda \lVert \beta \rVert_2^2
\quad\Longleftrightarrow\quad
(\Phi^{\top}\Phi + \lambda I)\,\hat{\beta} = \Phi^{\top} y,
\qquad \lambda = 10^{-8}
$$

É este modo que produz as equações publicáveis: coeficientes interpretáveis, erro
padrão por reamostragem e custo baixo o bastante para centenas de sementes.

### 4. Área queimada, severidade e efeito por UF

$$
\log(1+A) = \alpha_0 + \sum_j \beta_j \varphi_j(x)
$$

$$
sev = \operatorname{clip}\Big(\alpha + \sum_j \beta_j \varphi_j(x),\, 0,\, 1\Big)
$$

$$
\xi_{uf} \sim \mathcal{N}(0, \sigma^2)
$$

sendo $A = \operatorname{expm1}(y)$ na escala original e $\xi_{uf}$ o intercepto
aleatório por unidade federativa. As covariáveis $\varphi_j$ incluem pressão de vapor
máxima diária, temperaturas máxima, mínima e média, comprimento e contagem de
períodos secos, precipitação acumulada em 3 e 30 dias e seno/cosseno do mês.
Termos de maior magnitude: **pressão de vapor −6,36**, **T máxima −1,22**,
**T média +2,01** — compatível com o déficit hídrico como controlador de ignição.

### 5. Velocidade de propagação (substituto aprendido de Rothermel)

$$
\log v_{ROS} = \alpha_0 + \beta_1 \log W + \beta_2 \eta + \beta_3 \log \epsilon
+ \beta_4 \log S + \beta_5 \tan^2\theta + \beta_6\, W\eta
$$

$$
v\,[\text{km/dia}] = 1{,}44 \; v\,[\text{m/min}]
$$

`W` carga de combustível, `η` umidade da partícula fina, `ε` profundidade da camada,
`S` relação superfície–volume, `θ` declive. Os termos de segunda ordem (`η²`, `Wη`,
`ηε`, `tan²θ`) reproduzem o mínimo de propagação por umidade e a aceleração em
declive sem resolver a física do leito.

### 6. Mortalidade direta de árvores (logística)

$$
\operatorname{logit} P(\text{morte}) = b_s - 0{,}68666 \log(\text{DBH})
+ 2{,}8844\, V_{fol} + 3{,}4057\, E_{casca} - 0{,}039094\, H
$$

`DBH` diâmetro à altura do peito, `V_fol` covariável de tamanho de folha, `E_casca`
classe de espessura de casca, `H` altura. Versão pré-fogo (só DBH e altura):
AUC 0,746; forma completa: **AUC 0,842**. Para animais, o teto de mortalidade direta
em fogo severo é **7 %** (Jolly et al. 2022) — sem o teto o modelo produzia
mortandade fisicamente inconsistente.

### 7. Fuga: três canais independentes

$$
p_{FID} = \operatorname{sig}\!\left(
\frac{\log F - \log F_{ref} - \log(1 + g\, sev)}{\sigma_F}\right)
$$

$$
p_v = \operatorname{sig}\!\left(\frac{\log v_{esp} - \log v_{ROS}}{\sigma_v}\right),
\qquad
p_{ref} = \rho\,(1 - 0{,}5\, sev)
$$

$$
p_{esc} = 1 - (1 - p_{FID}\,p_v)(1 - p_{ref})
$$

$\operatorname{sig}(x)=1/(1+e^{-x})$, $F_{ref}=2{,}0$ m (campo aberto), `g` ganho de
severidade e `ρ` coeficiente mecânico de refúgio por guilda: **voadeira e arborícola
0,10; cursorial e lenta 0,15; abrigo 0,10; fossorial/refúgio 0,05; aquática 0,01**.
Sem medida, $F = 20\,M^{0{,}20}$ truncada em [3, 500] m.

### 8. Mortalidade por fumaça (dose acumulada)

$$
M_{fum} = 1 - \exp\!\left[-\lambda_0\, D
\left(\frac{M}{100}\right)^{-0{,}25} (1-\rho)(1+\alpha_a)\right],
\qquad
D = \int \frac{PM_{2.5}(t)}{100}\,dt
$$

$\lambda_0$ **não foi calibrada** — não há dado público que a identifique. O sistema
a expõe como parâmetro com distribuição prévia sugerida e declara a incerteza na
interface. É a prioridade nº 1 da lista de melhorias.

### 9. Dispersão e chegada

$$
D_{max} = e^{\hat{y}_{disp}}, \qquad
P(\text{chegar}\mid d) = e^{-d/\alpha}, \qquad
\alpha = \frac{D_{max}}{2}
$$

Para aves soma-se o produto da velocidade de deslocamento pelo tempo de exposição
(o animal voador atravessa a barreira em vez de contorná-la). Limiar de chegada
padrão: $P(\text{chegar}) \ge 1\%$.

### 10. Cadeia trófica: metabolismo → abate → resposta funcional → risco

$$
\log B_j = \alpha_0 + \alpha_1 \log M_j
\qquad (\alpha_1 = 0{,}702)
$$

$$
k_{ij} = \frac{B_j}{7\,000\,M_i}
\qquad
f_j = \frac{N_j}{N_j + K_j}
$$

$$
s_{ij} = \exp\!\left(-\frac{\Delta_{ij}^2}{2{,}88}\right),
\qquad
\tilde{s}_{ij} = \frac{s_{ij}}{\max(1, \sum_j s_{ij})}
$$

$$
\text{risco}_i = 1 - \exp(-\Phi_i),
\qquad
\Phi_i = \frac{365 \sum_j k_{ij} D_j f_j b_j o_{ij} \tilde{s}_{ij}}{\max(D_i,\, 0{,}01)}
$$

$\Delta_{ij} = \log(M_i/M_j) - \log 0{,}1$: seletividade gaussiana na razão de massas,
pico em 0,1 e largura 1,2. O divisor 7 000 converte exigência energética em massa de
presa por dia. Sobreposição de nicho $o_{ij}$ = 0,45 (mesma guilda de locomoção) +
0,15 (mesmo habitat) + 0,30 (massa < dobro) + 0,15 (dobro a quíntuplo) + 0,10 (mesma
ordem); predadores de topo não entram como presa.

### 11. Capacidade de suporte e dinâmica populacional

$$
K_{eff} = \frac{K_0\, a\, c}{1 + C_{inter} + P_{mig}}
$$

$$
C_i = \frac{N_i}{K_i} + \frac{\sum_j o_{ij} D_j}{\sum D} + (1 - a_i)
$$

$$
R_0 = \ell\, f_{nid}\, e^{-T_{mat}/T_{vid}}
\qquad
r = \frac{365 \log R_0}{T_{mat} + T_{nid}/2}
$$

$$
N(t+1) = N(t)\,\frac{1 + r - \text{risco}}{1 + r\,N(t)/K_{eff}}
\qquad
N(t) = \frac{K}{1 + \left(\frac{K-N_0}{N_0}\right)e^{-rt}}
$$

$$
N_0 = N_{pre}\,(1 - M_{fogo})(1 - M_{fum})
$$

`a` alimento disponível, `c` fator climático, `P_mig` pressão dos migrantes, `ℓ`
tamanho de ninhada. Sobrevivência anual: $\exp[-1/(T_{vid}(0{,}4+0{,}6z))]$
multiplicada pelo fator de risco; perda de ninho por locomoção de 0,10 (voadeira) a
0,30.

### 12. Sucessão pós-fogo e estresse climático

Cadeia de Markov de três estados — solo exposto, regeneração, maduro — com matriz
estimada por fitofisionomia, recuperação de 3 a 18 anos e alimento associado ao
estado (0,15; 0,55; 1,0). Para plantas, estrutura de tamanho em cinco classes
relativas (Lefkovitch).

$$
c_{ano} = s_T\, s_{VPD}\, s_{def},
\qquad \varepsilon = 1 - c_{ano},
\qquad \delta = 1 - \min(s_{VPD}, s_{def})
$$

$s_T$ centrado em 26 °C (escala 5 °C), $s_{VPD}$ em 0,3746 kPa (escala 0,4012 kPa),
$s_{def}$ em 98,668 mm; anomalia térmica de referência 1,4288 °C, escala 1,5760.
Grupos aquáticos ignoram o termo de pressão de vapor. O deslocamento `δ` é o que
aciona o reencaminhamento da comunidade.

### Ordem de cálculo de uma simulação

1. entrada: mancha de origem e destino, vento, direção, umidade, cenário de fogo futuro;
2. propagação (5) → km/dia, com limites físicos;
3. mortalidade direta (6) e fumaça (8), teto de 7 % sob fogo severo;
4. fuga (7) → `N_0`;
5. dispersão (9): distância máxima e núcleo de chegada por destino;
6. destino (11): `K_eff` com alimento, clima e pressão de migrantes;
7. cadeia trófica (10): abate, Holling, risco de predação;
8. dez anos (11): trajetória, composição do destino e indicadores.

---

## Protocolo contra ajuste excessivo

Três regras valem para **todos** os ajustes:

1. **validação cruzada em 5 dobras com embaralhamento prévio** — a reserva de 20 %
   como teste externo é a cauda do conjunto na ordem original; sem embaralhar, vira
   viés;
2. **dobras agrupadas** — em dados de fogo por evento, em dados de invasão por
   estudo, para que duas manchas do mesmo incêndio nunca caiam uma no treino e outra
   no teste;
3. **decisão pela média ± desvio padrão entre sementes**, nunca pelo máximo.

Limites amostrais são critério de rejeição: `n < 2k` não define CV em `k` dobras;
`n < 15` é instável; `n < 30` é exploratório. Para leis de potência conhecidas há
**sonda de potência** (ajuste $\log y = \beta_0 + \beta_1\log x$), classificando o
expoente como dentro da faixa teórica, próximo (20 %) ou fora.

O efeito prático: na ninhada, o ajuste aparenta 0,546 e cai para **−0,001** com
dobras agrupadas por taxon; na dispersão natal, de 0,334 para **−0,510**.

---

## Testes e resultados

Os testes rodam **sem navegador**, sobre o mesmo `amazonia.js` que o app carrega.

```bash
cd sistema
node tools/test_amazonia_js.js          # fumaça + R² de todas as equações
node tools/validate_amazonia.js         # validação externa contra 16 estudos
node tools/diagnostico_amazonia.js      # raio-X de realismo (OK / AVISO / CRÍTICO)
node tools/validacao_completa_amazonia.js  # catálogo inteiro, saídas em diagnosticos/
```

### Resultado do teste de fumaça (`node tools/test_amazonia_js.js`)

Estruturas verificadas: `chuva OK (45/45)`, `sucessao OK (5/5)`,
`limiares OK (5/5)`, `tracos OK (BMR/densidade/plantas/velocidade/fumaça)`.

| Modelo | Alvo | Treino | CV / teste | n |
|---|---|---|---|---|
| Área queimada | `log1p(área km²)` | 0,9303 | **0,8939** | 180 |
| Severidade | severo (p75) | 0,7160 | **0,6346** | 180 |
| Espalhamento (ROS) | `ln(m/min)` | 0,8842 | **0,8477** | 6 000 |
| Fuga de aves (FID v2) | `ln(FID m)` | 0,4537 | **0,4349** | 6 369 |
| Respiração (BMR) | `ln(kJ/dia)` | 0,9228 | **0,9209** | 573 |
| Ninhada | `ln(ninhada)` | 0,5639 | **0,5458** | 1 359 |
| Densidade | `ln(ind/km²)` | 0,8284 | **0,8030** | 415 |
| Dispersão (mamíferos) | `ln(dispersão m)` | 0,4354 | **0,3339** | 131 |
| Longevidade | `ln(meses)` | 0,6785 | **0,6457** | 698 |
| Maturidade | `ln(dias)` | 0,7442 | **0,7129** | 684 |
| IBI | `ln(dias)` | 0,7855 | **0,7236** | 444 |
| Fogo hierárquico por UF | `log1p(área UF km²)` | 0,7457 | **0,6922** | 1 620 |
| Velocidade de mamíferos | `ln(m/s)` | 0,4780 | **0,4321** | 107 |
| Chuva v5 — mm | `mm` | 0,3543 | **0,3632** | 15 |
| Chuva v5 — horas | `horas` | 0,4786 | **0,5138** | 15 |
| Chuva v5 — P(chuva) | AUC de teste | — | **0,8957** | — |
| Planta — fogo (FTM) | McFadden / Brier | 0,2656 / 0,1436 | holdout | 144 574 |

### Validação externa (`node tools/validate_amazonia.js`)

Dezesseis cenários de literatura com direção e ordem de grandeza documentadas. O
script imprime, para cada cenário, o previsto contra o observado e **onde o modelo
diverge** — inclusive quando superestima. Exemplos do último run:

- `jolly_leve`: mortalidade prevista 0,09 contra 0,02 observada (superestima);
- `jolly_severo`: 0,2519 contra 0,07 (superestima — o teto de 7 % é aplicado no app,
  não neste cenário de teste);
- `griffiths_kapalga`: sobrevivência 4/4 compatível, mas não reproduz o declínio
  específico do bandicoot; recrutamento superestima o *Melomys*;
- `desertos_great_basin_mojave`: acerta o Great Basin e não reproduz a ausência de
  efeito no Mojave;
- `amazonia_barlow_peres`: sobrevivência direta alta, e o modelo não tem preferência
  de habitat pós-fogo (não separa frugívoros de insetívoros).

Resumo estruturado em `sistema/data/amazonia_validacao.json`. Publicar as
divergências é parte do método: sete dos 23 indicadores estão declarados **sem
validação** por falta de dado público, não por falta de teste.

### Resultados agregados do artigo

- área queimada `R²` validada **0,894**; propagação **0,848**; metabolismo **0,921**;
- modelos de risco entre **0,772** e **0,879** de concordância (AUC);
- concordância de 77 % a 88 % nos modelos de risco; auditoria explícita de **23
  indicadores**;
- teste em 16 eventos de fogo e 18 casos de invasão: aves e mamíferos com
  concordância fora da amostra 0,882 (Brier 0,145); plantas 0,167 (pior que o acaso);
  árvores apenas exploratório (Spearman 0,554; p = 0,143).

---

## Auditoria dos 23 indicadores

| ID | Indicador | Evidência | Confiança |
|---|---|---|---|
| A1 | Precipitação diária | concordância de teste 0,894–0,910 | alta |
| A2 | Chuva acumulada | variância explicada 0,363 | baixa |
| A3 | Horas de chuva | variância explicada 0,514 | alta |
| A4 | Temperatura | termos de (4) e (5) | média |
| A5 | Pressão de vapor | coeficiente −6,36 em (4) | média |
| A6 | Seca de 90 dias | correlata de área queimada | média |
| A7 | Déficit hídrico | entra apenas em (27) | baixa |
| A8 | Sazonalidade | termos −0,454 e −0,851 | média |
| F1 | Ocorrência de fogo | 1 620 eventos hierárquicos | alta |
| F2 | Área queimada | 0,894 ± 0,018 | média |
| F3 | Velocidade de propagação | 0,848 ± 0,006; limite 21 m/min | média |
| F4 | Severidade | 0,842 e 0,871 de concordância | alta |
| M1 | Metabolismo | 0,921 ± 0,043; expoente 0,702 | alta |
| M2 | Densidade | 0,803; agrupada 0,751 | média |
| M3 | Distância de fuga | 0,365 ± 0,015 (6 369 registros) | média |
| M4 | Velocidade de deslocamento | 0,581; candidata 0,683 | sem validação |
| M5 | Dispersão natal | 0,334; agrupada −0,510 | sem validação |
| M6 | Dispersão máxima | `R²` do estudo 0,53–0,73 | média |
| M7 | Longevidade e maturidade | 0,646 e 0,713 | média |
| M8 | Ninhada | agrupada −0,001: reprovada por grupo | baixa |
| M9 | Risco de predação | sem dado de predação sob fogo | sem validação |
| M10 | Competição | pesos de sobreposição arbitrados | sem validação |
| M11 | Sucessão | tempos de recuperação publicados | sem validação |

A auditoria já corrigiu o erro mais sério do histórico: a âncora antiga de
mortalidade superestimava a perda por fogo em quatro a cinco vezes (MAPE 415,9 %;
leve: 0,02 observado contra 0,1183 previsto; severo: 0,07 contra 0,3082).

---

## O artigo em LaTeX

O fonte foi **reconstruído a partir do PDF** que existia na pasta (o `.tex` original
havia sido perdido). Tem as 27 equações numeradas, as 3 tabelas, as 9 figuras, os
abstracts em português e inglês e as 93 referências.

```bash
cd paper
latexmk -pdf ajceam-paper.tex       # ou: pdflatex + bibtex + pdflatex (2x)
```

Requer uma distribuição TeX com **babel-portuguese** (TeX Live completo ou
`tlmgr install babel-portuges`) e os pacotes da classe (`pslatex`, `cancel`,
`lettrine`, `tabto`, `hyperref`). TinyTeX instala o que faltar sob demanda; se
aparecer `Unknown option 'portuguese'`, use o `pdflatex` da TinyTeX e não o do MSYS2.

Notas sobre a reconstrução:

- a lista de referências sai em ordem alfabética porque a classe força o estilo
  `IEEETran`; por isso a **numeração difere** da do PDF antigo, que estava em ordem
  de citação (a resolução dos `\cite` é automática e consistente);
- as figuras 1–4 (diagramas) foram recortadas do PDF em **vetor**; as figuras 5–9
  (telas do sistema) foram extraídas em PNG na resolução original;
- o PDF de revisores original está em `paper/ajceam-paper-revisores.pdf` para
  comparação lado a lado;
- autoria e afiliação estão como marcadores de posição e a classe usa a opção
  `blind` (versão para revisores). Para a versão final, preencha `\author`,
  `\affil` e `\email` e remova `blind`.

---

## Limitações conhecidas

1. **Mortalidade animal por fogo não é medida sistematicamente** em lugar nenhum —
   M9–M11 ficam sem contraprova;
2. a caixa de **±0,75°** é grosseira para heterogeneidade dentro de uma unidade de
   conservação: a comunidade atribuída é a da caixa, não a da mancha;
3. a comparação com FARSITE, FlamMap, InVEST, MAXENT, RAMAS e WET usa **apenas o que
   a documentação pública declara**, sem teste empírico lado a lado;
4. `λ_0` (fumaça) é parâmetro sem valor estimado;
5. `MAPE` é inadequada para o alvo em logaritmo (chegou a 6 403 % com `R²` de 0,848);
   o sistema passou a reportar erro absoluto em log.

As oito prioridades de melhoria derivadas da auditoria estão declaradas no próprio
sistema, na aba de indicadores.

---

## Como citar

```bibtex
@article{fogoamazonia2026,
  title   = {Uma linha de processamento aberta de dados e um motor de regressão
             simbólica para simular o deslocamento de espécies causado por
             incêndios e a desestabilização trófica na Amazônia},
  journal = {Academic Journal on Computing, Engineering and Applied Mathematics},
  year    = {2026},
  note    = {Versão para revisores}
}
```

Verificação em linha: <https://pintar.gamer.gd/ia2/server/projects/fogo/>.
Catálogo de bases: <https://pintar.gamer.gd/ia2/server/projects/fogo/web.html>.

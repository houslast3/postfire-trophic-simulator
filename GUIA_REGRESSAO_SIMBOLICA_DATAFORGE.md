# Guia Universal — Regressão Simbólica com DataForge

**Propósito:** qualquer IA (ou humano) ler este arquivo e conseguir executar
regressão simbólica de verdade, em qualquer projeto, sem depender de contexto
anterior.

**Última verificação:** comportamento confirmado lendo `src/cli.rs`,
`src/sr/engine.rs`, `src/sr/tree.rs` e `src/data.rs` do DataForge, e rodando
o binário.

---

## 0. Regra de ouro (a que quase todo mundo erra)

**SEMPRE passe o subcomando `sr`.** Sem ele, o executável abre a GUI e trava
o terminal para sempre.

```powershell
# ERRADO — abre a GUI e não retorna
dataforge.exe
dataforge.exe --help

# CERTO — roda headless e imprime no console
dataforge.exe sr --csv dados.csv --list
dataforge.exe sr --csv dados.csv --y y --x x0 --cv
```

O subcomando é detectado se o primeiro argumento for `sr`, `cli` ou
`--headless`. Use sempre `sr`.

---

## 1. O que é regressão simbólica (e o que NÃO é)

Regressão simbólica = **descobrir a forma da equação** a partir dos dados.
Não é ajustar coeficientes de uma forma fixa.

O DataForge tem DOIS modos distintos:

| Modo | Flag | O que faz | Quando usar |
|---|---|---|---|
| **Genético** (default) | (nenhuma) | Descobre `y = c·f(x)` sozinho. Aprende operadores, constantes e estrutura. Ajusta **1 coeficiente global** `c`. | Para DESCOBRIR equações |
| **Linear multi-coef** | `--linear` | Ajusta coeficientes de `y = b0 + Σ bⱼ·fⱼ(x)`. A forma é FIXA (você fornece `fⱼ`). | Quando a lei já é conhecida e linear nos parâmetros |

**Confusão comum 1:** usar `--linear` quando se quer descoberta. `--linear`
NÃO descobre forma; só encaixa coeficientes de uma combinação linear dada.

**Confusão comum 2:** usar o modo genético esperando um intercepto. O motor
genético só ajusta UM coeficiente global, sem intercepto. Para `y = a + b·x`,
adicione uma coluna de 1s no CSV e use `--x ones,x`, ou use `--linear` com
`--x ones,x`.

---

## 2. Encontrar o dataforge.exe (sem erro de acento)

O binário costuma estar em:

```
C:\Users\<usuario>\OneDrive\Área de Trabalho\teste\target\release\dataforge.exe
```

O `Á` de "Área" quebra arquivos `.bat` quando salvos em UTF-8 com certos
editores — o `cmd.exe` corta o `Á` e produz `'cho.' não é reconhecido...` ou
`DataForge nao encontrado em "C:\...\Area de Trabalho\..."`.

**Regra:** para usar o DataForge em automação, **chame-o de dentro do Node.js**
ou defina a variável `DATAFORGE_EXE` **antes** de qualquer `.bat`.

### 2.1 Estratégia robusta (3 tentativas)

```js
function encontrarDataforge() {
  const c = [];
  if (process.env.DATAFORGE_EXE) c.push(process.env.DATAFORGE_EXE);
  const up = process.env.USERPROFILE || process.env.HOME || '';
  if (up) {
    // 1) caminho literal (Node lê UTF-8 sem problema, ao contrário do cmd.exe)
    c.push(path.join(up, 'OneDrive', 'Área de Trabalho', 'teste', 'target', 'release', 'dataforge.exe'));
    c.push(path.join(up, 'OneDrive', 'Area de Trabalho', 'teste', 'target', 'release', 'dataforge.exe'));
    // 2) varre cada subpasta de OneDrive (pega qualquer nome, com ou sem acento)
    const od = path.join(up, 'OneDrive');
    if (fs.existsSync(od)) {
      fs.readdirSync(od).forEach(d => {
        c.push(path.join(od, d, 'teste', 'target', 'release', 'dataforge.exe'));
        c.push(path.join(od, d, 'target', 'release', 'dataforge.exe'));
      });
    }
    // 3) Desktop/Documents/Downloads fora do OneDrive
    ['Desktop', 'Documentos', 'Documents', 'Downloads'].forEach(sub => {
      const base = path.join(up, sub);
      if (!fs.existsSync(base)) return;
      fs.readdirSync(base).forEach(d => {
        c.push(path.join(base, d, 'target', 'release', 'dataforge.exe'));
        c.push(path.join(base, d, 'teste', 'target', 'release', 'dataforge.exe'));
      });
    });
  }
  for (const p of c) if (existe(p)) return p;
  // 4) varredura limitada por profundidade (seção 10 tem o código completo)
  return null;
}
```

### 2.2 Se já tiver o caminho

```powershell
# PowerShell
$env:DATAFORGE_EXE = "C:\caminho\dataforge.exe"
node meu_script.js
```

```cmd
:: cmd.exe
set DATAFORGE_EXE=C:\caminho\dataforge.exe
node meu_script.js
```

### 2.3 Se só puder usar .bat

Um `.bat` com acento no caminho precisa usar `for /d %%D in ("%USERPROFILE%\OneDrive\*")`
para iterar sobre as pastas do OneDrive **sem digitar o nome** (o `*` casa com
"Área de Trabalho" sem precisar do acento). Ou delegar ao Node.js:

```bat
@echo off
cd /d "%~dp0"
node runner.js
pause
```

**Nunca** tenha um `.bat` com mais de 10 linhas com caminhos acentuados —
qualquer encoding quebrado derruba o parser inteiro.

---

## 3. Formato dos CSVs

### 3.1 Aceitos

A extensão decide o leitor:
- `.csv` — vírgula, **ponto decimal** (`0.5`, NÃO `0,5`)
- `.tsv` / `.txt` — TAB
- `.json`, `.ndjson`, `.parquet`, `.xml`

### 3.2 Regras do CSV

- Primeira linha = cabeçalho.
- Cada linha com o mesmo número de campos (linha "ragged" = erro).
- Ponto decimal (`0.5`), não vírgula decimal (`0,5`).
- BOM UTF-8 tolerado; acentos em nomes de coluna também.

### 3.3 ⚠️ Embaralhe as linhas

O holdout de 20% (`r2_teste`) são as **últimas 20% das linhas**, não uma
amostra aleatória. Se os dados estão ordenados (ex.: `x` crescente), o
"teste" vira **extrapolação** e dá R² baixo mesmo quando a forma está correta.

**Soluções:**
1. Embaralhe as linhas antes de rodar.
2. Confie no `--cv` (5-fold **com shuffle**), que é robusto.

Para o workflow iterativo deste guia, embaralhe **e** use `--cv`.

### 3.4 Ver colunas

```powershell
dataforge.exe sr --csv dados.csv --list
```

---

## 4. Workflow universal: regressão simbólica iterativa

O motor genético é estocástico — pode achar a forma certa em 100 gens ou
falhar em 1000. A estratégia é rodar várias tentativas com configurações
progressivamente mais agressivas até atingir `R² CV >= alvo`.

### 4.1 Configurações agressivas em ciclo

```js
const CFGS = [
  { gens:  300, rounds:  5, depth: 3, nodes: 18, no_consts: true,  patience: 25 },
  { gens:  600, rounds:  5, depth: 3, nodes: 18, no_consts: true,  patience: 30 },
  { gens: 1000, rounds:  8, depth: 4, nodes: 22, no_consts: true,  patience: 40 },
  { gens: 1500, rounds:  8, depth: 4, nodes: 25, no_consts: false, patience: 50 },
  { gens: 2000, rounds: 10, depth: 4, nodes: 28, no_consts: false, patience: 60 },
  { gens: 3000, rounds: 10, depth: 5, nodes: 32, no_consts: false, patience: 80 }
];
```

- `gens` — gerações por rodada.
- `rounds` — buscas independentes dentro da chamada (pega a melhor).
- `depth` — profundidade máxima da árvore (expressão mais complexa).
- `nodes` — nós máximos por fórmula.
- `patience` — gens sem melhora antes de reiniciar a busca.
- `no_consts` — proíbe constantes arbitrárias (só π, e, 2π, 0.5, 1/3);
  desligue nas últimas para liberar o motor a achar constantes empíricas.

### 4.2 Algoritmo do ciclo

```
best <- nada
para tentativa = 1..MAX_TENTATIVAS:
  se tempo_do_grupo > TIMEOUT_GRUPO: break
  cfg <- CFGS[(tentativa - 1) % len(CFGS)]
  cfg.seed <- (tentativa * 137) + (ciclo * 1009)    # seed nova a cada tentativa
  res <- rodar(DataForge, cfg)
  se res.r2_cv melhor que best.r2_cv: best <- res
  se best.r2_cv >= ALVO: break
```

**Mude a `seed` a cada tentativa** — senão você repete a mesma exploração e
não sai de mínimo local. Um padrão bom é `seed = tentativa * primo1 + ciclo * primo2`
com `primo1`, `primo2` grandes e diferentes.

### 4.3 Timeouts (para "infinito" não travar a máquina)

- `TIMEOUT_CHAMADA_s = 180` → mata uma chamada que travou.
- `TIMEOUT_GRUPO_s = 600` → para o loop do grupo mesmo sem atingir o alvo.
- `MAX_TENTATIVAS = 30` → limite duro por grupo.

Se quiser **infinito de verdade**, suba `MAX_TENTATIVAS` para `999999` e
`TIMEOUT_GRUPO_s` para `3600`. O loop só para ao atingir o alvo ou o timeout.

### 4.4 Sonda de potência (antes do loop)

Para leis de potência `y = a·x^b` (as mais comuns em biologia/física), uma
sonda barata revela o **expoente efetivo** logo de cara:

```js
function sondaPotencia(df, csvPath, outFile) {
  const r = spawnSync(df, [
    'sr', '--csv', csvPath,
    '--y', 'ln_y', '--x', 'ln_x',
    '--gens', '50', '--rounds', '1',
    '--max-depth', '1', '--max-nodes', '3',
    '--no-consts', '--seed-blocks', '--seed', '7',
    '--out', outFile
  ], { stdio: 'ignore', timeout: 30000 });
  if (r.error || r.status !== 0) return null;
  const txt = fs.readFileSync(outFile, 'utf8');
  return (txt.match(/^y\s*=\s*(.+)$/m) || [])[1] || null;
}
```

Isso força o motor a achar `ln_y = c·ln_x`, ou seja, `y = x^c`. O expoente `c`
sai em ~1 segundo e é o valor que você compara com a literatura. **Mesmo que
o fit completo (R² CV ≥ 0.80) não convirja, você já tem uma "assinatura" do
dado.**

**Uso típico:** se a teoria diz "expoente deve ser 0.75" e a sonda dá 0.74, a
relação biológica/física está certa mesmo que o R² CV do fit completo seja
0.5 (amostra pequena, ruído). Se a sonda dá 1.5, a relação é diferente e o
modelo atual precisa revisão.

---

## 5. Modo --linear (quando usar)

Só quando a lei for **linear nos parâmetros** e a forma já conhecida.

```powershell
dataforge.exe sr --csv dados.csv --y alvo --x f1,f2,f3 --linear --cv --cv-k 5 --seed 1
```

Ajusta `y = b0 + b1·f1(x) + b2·f2(x) + b3·f3(x) + ...`. Todos os `bⱼ` são
ajustados por mínimos quadrados (ridge com `--lambda`, default 1e-8).
`--no-intercept` remove `b0`.

**Exemplos de leis lineares nos parâmetros:**

| lei | `--y` | `--x` | flags |
|---|---|---|---|
| Hall-Petch | `sigma` | `d_inv_sqrt,d_inv` | `--linear` |
| Arrhenius | `ln_rate` | `inv_T` | `--linear` |
| Cp (Debye) | `Cp_menos_deb` | `T,T2` | `--linear --no-intercept` |
| Langmuir | `Ce_over_qe` | `Ce` | `--linear` |

**Para descobrir a forma, NÃO use --linear.** Use o motor genético (padrão).

---

## 6. Flags completas (modo `sr`)

Ordem das flags não importa; `--kcalor` = `--key valor`.
`x0, x1, ...` seguem a **ordem em `--x`**.

| Flag | Efeito | Padrão |
|---|---|---|
| `--csv <arq>` | tabela de entrada | **obrigatório** |
| `--list` | só lista colunas e sai | — |
| `--y <col>` | variável alvo | obrigatório (exceto `--list`) |
| `--x a,b,c` | features, na ordem → x0,x1,... | obrigatório |
| `--gens N` | gerações por rodada | 300 |
| `--rounds N` | rodadas independentes | 1 |
| `--max-depth N` | profundidade máxima da árvore | 3 |
| `--max-nodes N` | nós máximos por fórmula | 18 |
| `--patience N` | gens sem melhora antes de reiniciar | 25 |
| `--pool-bias F` | prob. de partir de bloco semeado | 0.7 |
| `--target-r2 F` | para ao atingir esse R² | 0.999 |
| `--no-consts` | proíbe constantes (só π, e, 2π, 0.5, 1/3) | desligado |
| `--pure` | só blocos do pool | desligado |
| `--seed-blocks` | injeta biblioteca de blocos plausíveis | desligado |
| `--seed-consts` | injeta constantes científicas | desligado |
| `--keys i,j,k` | índices "foco" para moldes | vazio |
| `--ops add,sub,mul,…` | operadores permitidos | `useful()` |
| `--seed N` | semente do RNG (0 = tempo) | 0 |
| `--cv` | validação cruzada k-fold | desligado |
| `--cv-k N` | nº de folds | 5 |
| `--persist` | salva/carrega o pool aprendido | desligado |
| `--out <arq>` | grava o relatório num arquivo | — |
| `--quiet` | imprime só o essencial | desligado |
| `--linear` | ajuste multi-coeficiente `y=b0+Σbⱼ·fⱼ(x)` | desligado |
| `--no-intercept` | (com `--linear`) remove `b0` | desligado |
| `--lambda F` | (com `--linear`) regularização ridge | 1e-8 |
| `--lib` | (com `--linear`) expande features + STLSQ | desligado |
| `--lin-threshold F` | (com `--lib`) limiar do STLSQ | 0.01 |
| `--find` | busca em feixe (NÃO é validação, só exploração) | desligado |
| `--width N` | (só `--find`) largura do feixe | 120 |
| `--depth N` | (só `--find`) níveis de expansão | 3 |
| `--template` | injeta molde FIXO de "horas de chuva" (inútil fora dele) | desligado |
| `--no-structured` | desliga geração estruturada | — |
| `--allow-unary-chain` | permite aninhar funções unárias | — |
| `--sim-weight F` | peso da similaridade ao alvo | 4.0 |

`useful()` = `Add, Sub, Mul, Div, Min, Max, Ln, Sqrt, Sq, Sin, Tanh`.
Operadores completos via `--ops`: `add(+), sub(-), mul(*), div(/), min, max,
sin, cos, tanh, exp, ln(log), sqrt, sq, abs, neg`.

---

## 7. Preparação de dados

### 7.1 Leis de potência `y = a·x^b`

A forma mais fácil de descobrir com regressão simbólica. Gere um CSV com
`ln_y` e `ln_x`:

```js
const rows = dados.map(d => ({
  ln_y: Math.log(d.y),
  ln_x: Math.log(d.x),
  raw_y: d.y,
  raw_x: d.x
}));
```

E rode com `--y ln_y --x ln_x`. O motor acha `ln_y = c·ln_x`, ou seja,
`y = x^c`. **O `c` encontrado é o expoente `b` da lei de potência.**

Se quiser permitir curvatura, adicione `ln_x_sq = ln_x * ln_x` como segunda
feature e use `--x ln_x,ln_x_sq` — mas aí o motor genético ainda ajusta só
**UM coeficiente global** `c`, então ele acha `ln_y = c·(ln_x + k·ln_x²)` para
algum `k` que ele inventa. Para dois coeficientes independentes, use `--linear`.

### 7.2 Agrupamento

Rode uma vez **por grupo** de dados (ex.: por classe, sexo, região). Cada grupo
vira um CSV próprio. Motivos:

- Relações diferentes em grupos diferentes ficam misturadas num CSV único.
- R² CV cai quando há heterogeneidade escondida.
- Você quer **comparar** o expoente entre grupos (é o resultado científico).

### 7.3 N mínimo

`--cv` exige `n >= 2·k` (k=5 → `n >= 10`). Com `n < 15`, o CV é instável
mesmo passando. **Ideal: `n >= 30` por grupo.** Se um grupo tem `n=15`, o
R² CV tem intervalo de confiança enorme e pode dar 0.2 ou 0.9 dependendo
do fold. Não confie.

### 7.4 Amostragem e outliers

O motor genético é sensível a outliers. Antes de rodar:

- Remova `y <= 0` e `x <= 0` (não pode tirar `ln`).
- Remova `y` ou `x` absurdos (ex.: 1e9 quando o resto está em 1..100).
- Se um ponto é claramente erro de digitação, remova. Se é real, mantenha —
  é justamente o sinal que você quer capturar.

### 7.5 Sobre `--seed-blocks`

Injeta uma biblioteca de blocos plausíveis (`sqrt(x)`, `x+1`, razões...).
Acelera a convergência em leis físicas. Para relações biológicas com
expoentes fracionários, ajuda. Deixe ligado no workflow iterativo.

### 7.6 Sobre `--no-consts`

Proíbe números arbitrários (só π, e, 2π, 0.5, 1/3). Isso força o motor a
achar formas interpretáveis. **Use nas primeiras tentativas** e desligue
nas últimas para liberar o motor a encontrar constantes empíricas.

---

## 8. Validação contra literatura

O R² CV sozinho não diz se a equação está biologicamente/fisicamente correta.
Você precisa comparar o **expoente** (ou forma) com a teoria.

### 8.1 Fluxo

1. Rode a sonda de potência (seção 4.4) para obter o expoente puro.
2. Compare com a referência (ex.: teoria diz 0.75).
3. Se o expoente está na faixa → a relação está correta, independente do R².
4. Se o expoente está fora → a relação é diferente; revise o modelo.

### 8.2 Tabela de status

| Status | Significado |
|---|---|
| `IN_RANGE` | expoente dentro da faixa teórica → equação validada |
| `NEAR_RANGE` | dentro de ±20% da faixa → quase validada, checar amostra |
| `OUT_OF_RANGE` | fora → revisar a equação no código |

### 8.3 Mesmo com R² CV baixo, o expoente conta

Se `R² CV = 0.3` mas `expoente = 0.74` e a teoria diz 0.75, a **relação**
está certa; o R² baixo significa que a amostra é ruidosa (poucos pontos,
outliers, ou a relação não é potência pura). Você **mantém** a equação.

Se `R² CV = 0.3` e `expoente = 1.5` e a teoria diz 0.75, aí sim há
inconsistência — investigue.

---

## 9. Pegadinhas (leia antes de rodar)

### 9.1 O holdout de 20% são as ÚLTIMAS linhas
Não é amostra aleatória. Se os dados estão ordenados por `x`, o "teste" vira
extrapolação. **Embaralhe as linhas antes de rodar.**

### 9.2 CV só aparece com linhas suficientes
`k_fold` exige `n >= 2·k` (k=5 → `n >= 10`). Com menos, imprime `CV: sem CV`.

### 9.3 `--no-consts` NÃO tem o número 1
As constantes permitidas são só `{π, e, 2π, 0.5, 1/3}`. Se a lei precisa de
um termo constante, adicione uma coluna de 1s no CSV e use-a como feature
(`--x ones,x`).

### 9.4 `--template` é hardcoded
Sempre injeta o mesmo molde de "horas de chuva". Não use fora desse caso.

### 9.5 Coeficiente por rodada pode estar defasado
A coluna `coef=` de uma rodada às vezes fica presa num valor antigo.
**Confie no bloco `MELHOR MODELO`** (`coef ajustado` bate com a fórmula
impressa).

### 9.6 Coeficiente "snap"
Coeficientes a menos de 0.25 de `{0, ±1, ±0.5, ±2, π, e}` viram esse valor
exato. Por isso `y = 5*x0` e não `y = 4.999813*x0`.

### 9.7 `--find` NÃO é validação
`--find` faz busca em feixe e só reporta R² de treino. Não faz holdout nem CV.
Use para exploração inicial, NUNCA para reportar resultado.

### 9.8 `--find` + `--linear` = erro
Escolha um ou outro.

### 9.9 Acentos em paths quebram .bat
Já explicado na seção 2. Use Node ou `DATAFORGE_EXE`.

---

## 10. Template universal de orquestrador (Node.js)

Copia-cola, ajuste o `CONFIG` no topo e rode com `node runner.js`.

```javascript
#!/usr/bin/env node
'use strict';
/* Runner universal: regressão simbólica iterativa com DataForge.
   - Localiza dataforge.exe (tolerante a acento no caminho)
   - Roda sonda de potência
   - Roda loop de configs agressivas com seeds variadas
   - Salva melhor + histórico em JSON
*/

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// ============================ CONFIGURAÇÃO ============================
const CONFIG = {
  csv: 'dados.csv',           // CSV de entrada
  target: 'ln_y',             // coluna alvo
  features: ['ln_x'],         // features (o motor as chama de x0, x1, ... na fórmula)
  targetCv: 0.80,             // alvo de R² CV
  maxAttempts: 30,            // limite duro de tentativas
  timeoutCall_s: 180,         // aborta uma chamada que travar
  timeoutGroup_s: 600,        // aborta o loop do grupo
  outDir: 'resultados',
};

// Configs agressivas em ciclo (da mais simples à mais cara)
const CFGS = [
  { gens:  300, rounds:  5, depth: 3, nodes: 18, no_consts: true,  patience: 25 },
  { gens:  600, rounds:  5, depth: 3, nodes: 18, no_consts: true,  patience: 30 },
  { gens: 1000, rounds:  8, depth: 4, nodes: 22, no_consts: true,  patience: 40 },
  { gens: 1500, rounds:  8, depth: 4, nodes: 25, no_consts: false, patience: 50 },
  { gens: 2000, rounds: 10, depth: 4, nodes: 28, no_consts: false, patience: 60 },
  { gens: 3000, rounds: 10, depth: 5, nodes: 32, no_consts: false, patience: 80 },
];

// ============================ LOCALIZAR EXE ============================
function existe(p) { try { return fs.existsSync(p) && fs.statSync(p).isFile(); } catch (e) { return false; } }

function encontrarDataforge() {
  const c = [];
  if (process.env.DATAFORGE_EXE) c.push(process.env.DATAFORGE_EXE);
  const up = process.env.USERPROFILE || process.env.HOME || '';
  if (up) {
    c.push(path.join(up, 'OneDrive', 'Área de Trabalho', 'teste', 'target', 'release', 'dataforge.exe'));
    c.push(path.join(up, 'OneDrive', 'Area de Trabalho', 'teste', 'target', 'release', 'dataforge.exe'));
    const od = path.join(up, 'OneDrive');
    if (fs.existsSync(od)) {
      fs.readdirSync(od).forEach(d => {
        c.push(path.join(od, d, 'teste', 'target', 'release', 'dataforge.exe'));
        c.push(path.join(od, d, 'target', 'release', 'dataforge.exe'));
      });
    }
    ['Desktop', 'Documentos', 'Documents', 'Downloads'].forEach(sub => {
      const base = path.join(up, sub);
      if (!fs.existsSync(base)) return;
      try { fs.readdirSync(base).forEach(d => {
        c.push(path.join(base, d, 'target', 'release', 'dataforge.exe'));
        c.push(path.join(base, d, 'teste', 'target', 'release', 'dataforge.exe'));
      }); } catch (e) {}
    });
  }
  for (const p of c) if (existe(p)) return p;
  if (!up) return null;
  // varredura por profundidade limitada
  const stack = [{ dir: up, depth: 0 }];
  while (stack.length) {
    const cur = stack.pop();
    if (cur.depth > 4) continue;
    let ents;
    try { ents = fs.readdirSync(cur.dir, { withFileTypes: true }); } catch (e) { continue; }
    for (const e of ents) {
      const full = path.join(cur.dir, e.name);
      if (e.isFile() && e.name.toLowerCase() === 'dataforge.exe' && full.toLowerCase().includes('release')) return full;
      if (e.isDirectory() && e.name !== 'node_modules' && e.name !== '.git') stack.push({ dir: full, depth: cur.depth + 1 });
    }
  }
  return null;
}

// ============================ CHAMADA ============================
function rodarConfig(df, csvPath, cfg, outFile) {
  const args = [
    'sr', '--csv', csvPath,
    '--y', CONFIG.target,
    '--x', CONFIG.features.join(','),
    '--gens', String(cfg.gens),
    '--rounds', String(cfg.rounds),
    '--max-depth', String(cfg.depth),
    '--max-nodes', String(cfg.nodes),
    '--patience', String(cfg.patience),
    '--cv', '--cv-k', '5',
    '--seed', String(cfg.seed),
    '--seed-blocks',
    '--out', outFile,
  ];
  if (cfg.no_consts) args.push('--no-consts');

  const t0 = Date.now();
  const r = spawnSync(df, args, { stdio: 'ignore', windowsHide: true, timeout: CONFIG.timeoutCall_s * 1000 });
  const dur = ((Date.now() - t0) / 1000).toFixed(1);

  if (r.error) return { ok: false, motivo: 'spawn: ' + r.error.message, dur_s: dur };
  if (r.signal) return { ok: false, motivo: 'timeout', dur_s: dur };
  if (r.status !== 0) return { ok: false, motivo: 'exit ' + r.status, dur_s: dur };
  if (!fs.existsSync(outFile)) return { ok: false, motivo: 'sem_saida', dur_s: dur };

  const txt = fs.readFileSync(outFile, 'utf8');
  const eq = (txt.match(/^y\s*=\s*(.+)$/m) || [])[1] || null;
  const r2tr = parseFloat((txt.match(/R[²2]?\s*\(\s*treino\s*\)\s*=\s*([-\d.]+)/) || [])[1]);
  const r2cv = parseFloat((txt.match(/CV:\s*R[²2]?\s*CV\s*=\s*([-\d.]+)/) || [])[1]);
  const rmse = parseFloat((txt.match(/RMSE\s*=\s*([-\d.]+)/) || [])[1]);

  return {
    ok: true,
    equation: eq,
    r2_train: Number.isFinite(r2tr) ? r2tr : null,
    r2_cv: Number.isFinite(r2cv) ? r2cv : null,
    rmse: Number.isFinite(rmse) ? rmse : null,
    dur_s: dur,
  };
}

// ============================ SONDA DE POTÊNCIA ============================
function sondaPotencia(df, csvPath, outFile) {
  const args = [
    'sr', '--csv', csvPath,
    '--y', CONFIG.target, '--x', CONFIG.features[0],
    '--gens', '50', '--rounds', '1',
    '--max-depth', '1', '--max-nodes', '3',
    '--no-consts', '--seed-blocks', '--seed', '7',
    '--out', outFile,
  ];
  const r = spawnSync(df, args, { stdio: 'ignore', windowsHide: true, timeout: 30000 });
  if (r.error || r.status !== 0 || !fs.existsSync(outFile)) return null;
  const txt = fs.readFileSync(outFile, 'utf8');
  return (txt.match(/^y\s*=\s*(.+)$/m) || [])[1] || null;
}

// ============================ PRINCIPAL ============================
function main() {
  const df = encontrarDataforge();
  if (!df) { console.error('DataForge não encontrado. Defina DATAFORGE_EXE.'); process.exit(1); }
  console.log('DataForge:', df);

  const csvPath = path.resolve(CONFIG.csv);
  if (!fs.existsSync(csvPath)) { console.error('CSV não encontrado:', csvPath); process.exit(1); }

  if (!fs.existsSync(CONFIG.outDir)) fs.mkdirSync(CONFIG.outDir, { recursive: true });

  const probeEq = sondaPotencia(df, csvPath, path.join(CONFIG.outDir, 'probe.txt'));
  if (probeEq) console.log('Sonda (potência pura):', probeEq);

  const t0 = Date.now();
  let best = null;
  let attempt = 0;
  let cycle = 0;
  const history = [];

  while (attempt < CONFIG.maxAttempts) {
    if ((Date.now() - t0) / 1000 > CONFIG.timeoutGroup_s) {
      console.log('Timeout de grupo. Parando.');
      break;
    }
    const base = CFGS[attempt % CFGS.length];
    if (attempt > 0 && attempt % CFGS.length === 0) cycle++;
    const cfg = Object.assign({}, base, { seed: (attempt + 1) * 137 + cycle * 1009 });
    attempt++;

    const outFile = path.join(CONFIG.outDir, 'tent_' + String(attempt).padStart(2, '0') + '.txt');
    process.stdout.write('t' + String(attempt).padStart(2, '0')
      + ' (g=' + String(cfg.gens).padStart(4) + ' r=' + String(cfg.rounds).padStart(2)
      + ' d=' + cfg.depth + ' n=' + String(cfg.nodes).padStart(2)
      + (cfg.no_consts ? ' noC' : '    ') + ' s=' + String(cfg.seed).padStart(5) + ') ... ');

    const res = rodarConfig(df, csvPath, cfg, outFile);
    if (!res.ok) { console.log('FALHA (' + res.motivo + ')'); history.push({ attempt, cfg, error: res.motivo }); continue; }

    console.log('CV=' + (res.r2_cv != null ? res.r2_cv.toFixed(3) : '-')
      + ' R2tr=' + (res.r2_train != null ? res.r2_train.toFixed(3) : '-')
      + ' (' + res.dur_s + 's)');

    history.push({ attempt, cfg, equation: res.equation, r2_train: res.r2_train, r2_cv: res.r2_cv, dur_s: res.dur_s });

    if (res.r2_cv != null && (best == null || res.r2_cv > (best.r2_cv == null ? -Infinity : best.r2_cv))) {
      best = { attempt, cfg, equation: res.equation, r2_train: res.r2_train, r2_cv: res.r2_cv, rmse: res.rmse };
    }

    if (best && best.r2_cv != null && best.r2_cv >= CONFIG.targetCv) {
      console.log('APROVADA em t' + attempt + ' (CV=' + best.r2_cv.toFixed(3) + ')');
      break;
    }
  }

  const result = {
    csv: CONFIG.csv, target: CONFIG.target, features: CONFIG.features,
    targetCv: CONFIG.targetCv, attempts: attempt,
    elapsed_s: ((Date.now() - t0) / 1000).toFixed(0),
    probe: probeEq, best, history,
  };
  fs.writeFileSync(path.join(CONFIG.outDir, 'resultado.json'), JSON.stringify(result, null, 2));

  if (!best) {
    console.log('Nenhum fit válido.');
  } else if (best.r2_cv < CONFIG.targetCv) {
    console.log('Alvo não atingido. Melhor: CV=' + best.r2_cv.toFixed(3) + ' (' + best.equation + ')');
  } else {
    console.log('Resultado salvo: ' + best.equation);
  }
}

main();
```

---

## 11. Troubleshooting

| Sintoma | Causa | Solução |
|---|---|---|
| `'cho.' não é reconhecido` | `.bat` corrompido por acento/encoding | Mova a lógica para Node; `.bat` só chama `node runner.js` |
| `DataForge nao encontrado` mesmo estando no disco | caminho com acento no `.bat` | Use `DATAFORGE_EXE` ou Node (seção 2) |
| `CV: sem CV` | menos de 10 linhas | Junte mais dados ou reduza `--cv-k` |
| `R²_teste` muito menor que treino | holdout = últimas linhas | Embaralhe o CSV, use `--cv` |
| R² CV alto mas equação absurda | overfit / `--find` | Use o modo padrão, não `--find` |
| R² CV baixo sempre | amostra pequena ou relação não-potência | Aceite o expoente da sonda como sanity-check; colete mais dados |
| DataForge trava sem retornar | chamou sem `sr` | Sempre `sr` |
| `--linear` sem intercepto não ajusta | `--no-intercept` esquecido | Adicione `--no-intercept` ou retire |

---

## 12. Cheat sheet

```powershell
$exe = "C:\caminho\dataforge.exe"

# 1) listar colunas
& $exe sr --csv dados.csv --list

# 2) UMA tentativa (para teste rápido)
& $exe sr --csv dados.csv --y y --x x0,x1 --gens 300 --rounds 5 --cv --seed 1 --out out.txt

# 3) LOOP de regressão simbólica (recomendado)
node runner.js     # usa o template da seção 10

# 4) uma chamada --linear para lei já conhecida, linear nos parâmetros
& $exe sr --csv dados.csv --y alvo --x f1,f2 --linear --cv --cv-k 5 --seed 1

# 5) explorar forma (NÃO é validação; só descobrir o formato)
& $exe sr --csv dados.csv --y alvo --x f1,f2 --find --width 300 --depth 4 --max-nodes 22
```

**Checklist antes de reportar um resultado:**

1. [ ] Usei o **modo padrão (genético)** ou `--linear`? (não os dois)
2. [ ] Embaralhei as linhas do CSV antes?
3. [ ] Usei `--cv` e `n >= 15`?
4. [ ] Fixei `--seed` em cada chamada para reprodutibilidade?
5. [ ] Reportei R² treino **e** R² CV (não só treino)?
6. [ ] Comparei o expoente com a literatura (sonda)?
7. [ ] Se `--find`, deixei claro que é exploração (não validação)?

---

## 13. Notas finais para IAs

**Se você é uma IA lendo isto:**

- O DataForge é **estocástico**. Duas chamadas com seeds diferentes dão
  resultados diferentes. Um resultado sozinho não prova nada — precisa de
  loop + R² CV.
- O modo **genético (padrão)** é o único que descobre forma. `--linear` só
  ajusta coeficientes de features dadas.
- O `--cv` (5-fold com shuffle) é a métrica de generalização. `R² treino`
  sozinho é enganoso.
- O **expoente da sonda de potência** é mais confiável que o R² quando a
  amostra é pequena (< 50) ou a relação é ruidosa. Compare-o com a teoria
  do seu domínio.
- `--find` é exploração, nunca validação.
- Use Node para orquestração. Nunca escreva `.bat` com caminho acentuado.
- Se o alvo é `R² CV >= 0.80` e os grupos individuais dão 0.3-0.5, isso é
  **normal** — significa que a relação é genuinamente ruidosa. Não force.
  Registre o expoente e siga.

**Fluxo típico para um projeto novo:**

1. Prepare CSVs por grupo (seção 7).
2. Embaralhe as linhas.
3. Rode o `runner.js` (seção 10) em paralelo (um por grupo).
4. Consolide os `resultado.json` num relatório.
5. Classifique: APROVADA / PARCIAL / REPROVADA.
6. Compare expoentes com literatura.
7. Para `--linear` puro (leis conhecidas), use direto sem loop.

---

*Fonte de verdade do comportamento:* `src/cli.rs` (parsing/flags),
`src/sr/engine.rs` (ajuste, holdout, CV), `src/sr/tree.rs` (constantes,
operadores), `src/data.rs` (formatos de entrada). Se o código mudar,
reconfira este guia.
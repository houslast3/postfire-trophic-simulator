#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Modelos ecológicos calibrados com PanTHERIA v2 + DataForge.

Saídas:
  - data/amazonia_modelos.json atualizado (ninhada, densidade, IPM, dispersão,
    predação, competição, capacidade de suporte e estresse);
  - data/amazonia_especies.json enriquecido com os traços PanTHERIA usados
    pelos modelos.

O ajuste é feito pelo DataForge em modo linear (mínimos quadrados), com
features padronizadas e validação cruzada 5-fold determinística. O R² de grupo
(por ordem) é calculado em separado para mostrar o quanto o modelo generaliza
para ordens não vistas.
"""
from __future__ import annotations

import glob
import json
import math
import os
import re
import subprocess
import tempfile
from datetime import datetime
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.linear_model import LinearRegression
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
TREINO = DATA / "treino"
MODELOS = DATA / "amazonia_modelos.json"
ESPECIES = DATA / "amazonia_especies.json"

DATAFORGE = glob.glob(os.path.join(os.environ.get("USERPROFILE", ""), "OneDrive", "*", "teste",
                                   "target", "release", "dataforge.exe"))
DATAFORGE = DATAFORGE[0] if DATAFORGE else None

BASE = [
    "ln_mass", "trof", "hab_breadth", "terrestriality", "diet_breadth",
    "ln_home", "ln_group_size", "precip_mm", "temp_c", "aet_mm", "pet_mm", "ln_gr_area",
]
EXTRA = [
    "ln_mass_sq", "ln_home_sq", "precip_mm_sq", "temp_c_sq",
    "mass_home", "mass_temp", "mass_precip",
]
LIFE = [
    "ln_litter", "ln_long_m", "ln_mat", "ln_ibi", "ln_neo", "ln_wean",
    "ln_gestation", "ln_litters_year", "ln_dens_n",
]


def binom(s):
    s = re.sub(r"\(.*?\)", " ", str(s or "").lower())
    s = re.sub(r"[^a-z\s\-]", " ", s)
    p = [x for x in re.sub(r"\s+", " ", s).strip().split(" ") if x]
    return " ".join(p[:2])


def feature_frame(df):
    df = df.copy()
    for c in ["ln_mass", "ln_home", "precip_mm", "temp_c"]:
        df[c + "_sq"] = pd.to_numeric(df[c], errors="coerce") ** 2
    df["mass_home"] = df["ln_mass"] * df["ln_home"]
    df["mass_temp"] = df["ln_mass"] * df["temp_c"]
    df["mass_precip"] = df["ln_mass"] * df["precip_mm"]
    return df


def fit_dataforge(df, target, features, tag):
    """Ajusta y ~ features com DataForge linear e devolve modelo padronizado."""
    if DATAFORGE is None:
        raise RuntimeError("dataforge.exe não encontrado")
    d = df.dropna(subset=[target]).copy()
    # Núcleo obrigatório: massa, guilda, amplitude de habitat e terrestriality.
    d = d.dropna(subset=["ln_mass", "trof", "hab_breadth", "terrestriality"])
    X = d[features].copy()
    medians = {}
    for c in features:
        v = pd.to_numeric(X[c], errors="coerce")
        med = float(v.median()) if v.notna().any() else 0.0
        medians[c] = med
        X[c] = v.fillna(med)
    means = {c: float(X[c].mean()) for c in features}
    stds = {c: float(X[c].std(ddof=0)) or 1.0 for c in features}
    Z = pd.DataFrame({c: (X[c] - means[c]) / stds[c] for c in features})
    Z[target] = d[target].values
    tmp = Path(tempfile.gettempdir()) / f"df_{tag}.csv"
    Z.to_csv(tmp, index=False)
    cmd = [DATAFORGE, "sr", "--csv", str(tmp), "--y", target, "--x", ",".join(features),
           "--linear", "--cv", "--cv-k", "5", "--seed", "42"]
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    txt = proc.stdout or ""
    if proc.returncode != 0 or "MODELO LINEAR" not in txt:
        raise RuntimeError(f"DataForge falhou em {tag}: {txt[-1200:]}")
    m_r2 = re.search(r"R² \(treino\)\s*=\s*([0-9.]+)", txt)
    m_cv = re.search(r"R² CV\s*=\s*([0-9.]+)", txt)
    m_dp = re.search(r"R² CV\s*=\s*[0-9.]+\s*±\s*([0-9.]+)", txt)
    m_rmse = re.search(r"RMSE\s*=\s*([0-9.]+)", txt)
    m_mae = re.search(r"MAE\s*=\s*([0-9.]+)", txt)
    m_eq = re.search(r"y\s*=\s*(.+)", txt)
    if not m_eq:
        raise RuntimeError(f"equação não encontrada em {tag}")
    eq = m_eq.group(1).strip()
    # O termo constante do DataForge vem como "b0*1"; o padrão antigo exigia
    # um nome começando por letra e descartava o "*1", deixando intercepto=0 em
    # todos os modelos. Isso deslocava todas as previsões do app.
    terms = re.findall(r"([+-]?\s*[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?)\s*\*\s*([A-Za-z_][A-Za-z0-9_]*|1)", eq)
    intercept = 0.0
    coefs = {}
    for coef, var in terms:
        c = float(coef.replace(" ", ""))
        if var == "1":
            intercept += c
        else:
            coefs[var] = coefs.get(var, 0.0) + c
    numericas = []
    for c in features:
        numericas.append({
            "var": c,
            "media": round(means[c], 8),
            "escala": round(stds[c], 8),
            "imputacao": round(medians[c], 8),
            "coef": round(coefs.get(c, 0.0), 10),
        })
    # CV por grupo (ordem), usando o mesmo pré-processamento e OLS.
    groups = d["order"].fillna("Unknown").astype(str).values
    pred = np.zeros(len(d))
    try:
        gkf = GroupKFold(n_splits=5)
        for tr, te in gkf.split(Z[features], d[target].values, groups):
            pipe = Pipeline([("sc", StandardScaler()), ("m", LinearRegression())])
            pipe.fit(X.iloc[tr], d[target].values[tr])
            pred[te] = pipe.predict(X.iloc[te])
        r2_group = float(r2_score(d[target].values, pred))
    except Exception:
        r2_group = None
    return {
        "tipo": "DataForge linear (mínimos quadrados) com padronização",
        "intercepto": round(intercept, 10),
        "numericas": numericas,
        "r2_treino": round(float(m_r2.group(1)) if m_r2 else float("nan"), 6),
        "r2_cv": round(float(m_cv.group(1)) if m_cv else float("nan"), 6),
        "r2_cv_dp": round(float(m_dp.group(1)) if m_dp else 0.0, 6),
        "r2_cv_grupo": round(r2_group, 6) if r2_group is not None else None,
        "rmse": round(float(m_rmse.group(1)) if m_rmse else 0.0, 6),
        "mae": round(float(m_mae.group(1)) if m_mae else 0.0, 6),
        "n": int(len(d)),
        "features": features,
        "dataforge": {
            "comando": " ".join(cmd),
            "cv_k": 5,
            "seed": 42,
            "modo": "linear",
        },
    }


def metricas(modelo):
    return {
        "r2_treino": modelo["r2_treino"],
        "r2_cv": modelo["r2_cv"],
        "r2_cv_dp": modelo["r2_cv_dp"],
        "r2_cv_grupo": modelo.get("r2_cv_grupo"),
        "rmse": modelo["rmse"],
        "mae": modelo["mae"],
        "n": modelo["n"],
    }


def main():
    df = pd.read_csv(TREINO / "traits_mamiferos_v2.csv")
    df = feature_frame(df)
    df["order"] = df["order"].fillna("Unknown").astype(str)

    modelos = json.load(open(MODELOS, encoding="utf-8"))

    # Ninhada: usa traços reprodutivos disponíveis, mas nunca o próprio alvo.
    # Sem as interações quadráticas: o CV de grupo fica próximo de zero e o
    # modelo não depende de relações não lineares frágeis.
    feats_litter = [c for c in BASE + LIFE if c != "ln_litter"]
    m_litter = fit_dataforge(df, "ln_litter", feats_litter, "ln_litter")
    modelos["ninhada"] = {
        "alvo": "ln(ninhada) - PanTHERIA v2",
        "modelo": m_litter,
        "metricas": metricas(m_litter),
        "inverso": "ninhada = exp(y)",
        "fonte": "PanTHERIA v2; DataForge linear 5-fold; imputação pela mediana",
    }

    # Densidade potencial (K0 por km²).
    feats_dens = BASE + EXTRA
    d_dens = df.dropna(subset=["ln_dens_n", "ln_mass", "ln_home", "trof", "hab_breadth", "terrestriality"])
    m_dens = fit_dataforge(d_dens, "ln_dens_n", feats_dens, "ln_dens_n")
    modelos["densidade"] = {
        "alvo": "ln(indivíduos/km²) - PanTHERIA v2 (densidade potencial K0)",
        "modelo": m_dens,
        "metricas": metricas(m_dens),
        "inverso": "densidade = exp(y)",
        "fonte": "PanTHERIA v2; DataForge linear 5-fold; imputação pela mediana",
    }

    # IPM: longevidade, maturidade e IBI.
    ipm = modelos.get("ipm", {})
    ipm["descricao"] = ("IPM determinístico de 5 classes; taxas vitais PanTHERIA v2 "
                        "ajustadas por DataForge; competição e K efetivo entram por Beverton-Holt.")
    for key, target in [("ln_longevidade", "ln_long_m"), ("ln_maturidade", "ln_mat"), ("ln_ibi", "ln_ibi")]:
        feats = [c for c in BASE + EXTRA + LIFE if c != target]
        mod = fit_dataforge(df, target, feats, target)
        ipm[key] = {
            "alvo": target,
            "modelo": mod,
            "metricas": metricas(mod),
            "inverso": "meses" if key == "ln_longevidade" else "dias",
            "fonte": "PanTHERIA v2; DataForge linear 5-fold; imputação pela mediana",
        }
    # Priors por ordem: o modelo linear pode extrapolar para ordens com poucos
    # registros (Chiroptera, Cetacea). Guardamos a faixa observada e a mediana
    # da própria ordem; o app só usa o prior quando o traço da espécie está
    # ausente e a previsão cai fora de [p05, p95].
    priors = {}
    for order, g in df.groupby("order"):
        rec = {}
        for target in ["ln_long_m", "ln_mat", "ln_ibi"]:
            vals = pd.to_numeric(g[target], errors="coerce").dropna().to_numpy()
            if len(vals) >= 5:
                rec[target] = {
                    "p05": round(float(np.percentile(vals, 5)), 6),
                    "p50": round(float(np.percentile(vals, 50)), 6),
                    "p95": round(float(np.percentile(vals, 95)), 6),
                    "n": int(len(vals)),
                }
        if rec:
            priors[str(order)] = rec
    ipm["priors_ordem"] = priors
    ipm["priors_descricao"] = (
        "Medianas e percentis observados por ordem em PanTHERIA v2; usados "
        "somente quando o traço da espécie está ausente e a previsão do "
        "modelo cai fora de [p05, p95] da ordem."
    )
    ipm["formula"] = {
        "sobrevivencia": "s_i = exp(-1/(longevidade*(0.4+0.6*z_i))) * (1-risco_predacao) * clima * 1/(1+C)",
        "crescimento": "g_i = 1/max(1,maturidade/4) para i<4",
        "fecundidade": "f_adulto = (ninhada*sobrevivencia_da_ninhada)/max(1,IBI) * alimento * 1/(1+C)",
        "densidade": "N_(t+1) = A N_t / (1 + max(0,lambda-1)*N_t/K), K=1 em abundância relativa",
        "fogo": "s_i_fogo = escape_i · (1 - fumaça_i), com FID, velocidade e refúgio",
    }
    modelos["ipm"] = ipm

    # Idade de dispersão (corrigida: não é distância). A amostra é pequena e
    # ordens não vistas derrubam o CV de grupo; por isso usamos um conjunto
    # enxuto e interpretável, com idade observada tendo prioridade no app.
    feats_disp = ["ln_mass", "ln_home", "ln_long_m", "ln_mat", "ln_ibi",
                  "trof", "hab_breadth", "terrestriality"]
    m_disp = fit_dataforge(df, "ln_disp_age", feats_disp, "ln_disp_age")
    modelos["dispersao_mamiferos"] = {
        "alvo": "ln(idade de dispersão, dias) - PanTHERIA (ln_disp_age)",
        "modelo": m_disp,
        "metricas": metricas(m_disp),
        "inverso": "idade_dispersao_dias = exp(y)",
        "fonte": "PanTHERIA v2; DataForge linear 5-fold; imputação pela mediana",
        "aviso": ("ln_disp do PanTHERIA é idade de dispersão, não distância. "
                  "A distância máxima usa Santini et al. (2013) em dispersao_max."),
    }

    # Distância máxima e mediana de dispersão: Santini et al. (2013).
    modelos["dispersao_max"] = {
        "alvo": "distância máxima de dispersão (km) e distância mediana (km)",
        "fonte": "Santini, Boitani & Rondinini (2013) Hystrix 24(2):181-186, Tabela 2 e Tabela S4",
        "unidades": "BS em kg; HR em km²; resultado em km",
        "equacoes": {
            "max_corpo_home": {
                "forma": "CF * 13.11 * BS^0.34 * HR^0.27",
                "cf": 1.13, "r2": 0.73, "n": 107,
                "nota": "modelo máximo com corpo + home range",
            },
            "max_carnivoro": {
                "forma": "CF * 34.81 * BS^0.63",
                "cf": 1.22, "r2": 0.53, "n": 35,
                "nota": "modelo máximo para carnívoros (guilda 3)",
            },
            "max_corpo": {
                "forma": "CF * 5.97 * BS^0.60",
                "cf": 1.14, "r2": 0.69, "n": 108,
                "nota": "fallback quando não há home range",
            },
            "mediana_corpo": {
                "forma": "10^0.22 * BS^0.64",
                "cf": 1.0, "r2": None, "n": None,
                "nota": "Tabela S4 (Med-BS); usado como escala do kernel, não como máximo",
            },
            "mediana_home": {
                "forma": "10^0.69 * HR^0.50",
                "cf": 1.0, "r2": None, "n": None,
                "nota": "Tabela S4 (Med-HR); fallback quando não há corpo",
            },
        },
        "uso": ("max = equação de máximo; escala = mediana. O kernel exp(-d/escala) "
                "é uma aproximação de movimento; não é telemetria."),
    }

    # Índices mecanísticos de predação, competição, K e estresse.
    # O estresse é uma ANOMALIA em relação à climatologia local do mês, não o
    # valor absoluto: a seca sazonal normal da Amazônia não é perturbação.
    # Ref = p90 das anomalias; escala = p90 - p50. Calculado sobre a série
    # anual do dashboard (2010-2024, 51 localidades).
    vpd_anom_ref = 0.406
    vpd_anom_scale = 0.426
    def_anom_ref = 98.7
    def_anom_scale = 98.7
    temp_anom_ref = 1.429
    temp_anom_scale = 1.576
    try:
        import calendar
        locais = json.load(open(DATA / "amazonia_locais.json", encoding="utf-8"))["locais"]
        vpd_anoms, def_anoms, temp_anoms = [], [], []
        for loc in locais.values():
            cl = loc.get("clima") or {}
            serie = loc.get("serie_anual") or {}
            for ano, meses in serie.items():
                for m in range(1, 13):
                    atual = meses.get(str(m))
                    normal = cl.get(str(m))
                    if not atual or not normal:
                        continue
                    # VPD atual a partir de T/UR; normal já vem do dashboard.
                    t = float(atual.get("tmed") or 0)
                    ur = float(atual.get("ur") or 0)
                    vpd_atual = (0.6108 * math.exp((17.27 * t) / (t + 237.3))
                                 * (1 - ur / 100))
                    vpd_normal = float(normal.get("vpd") or 0)
                    vpd_anoms.append(vpd_atual - vpd_normal)
                    # Anomalia térmica do mês em relação à climatologia local.
                    temp_anoms.append(t - float(normal.get("tmed") or t))
                    # Déficit hídrico de 3 meses (m, m-1, m-2), em mm.
                    d_atual = 0.0
                    d_normal = 0.0
                    for k in range(3):
                        mm = m - k
                        while mm < 1:
                            mm += 12
                        sa = meses.get(str(mm))
                        nc = cl.get(str(mm)) or {}
                        if not sa:
                            d_atual = None
                            break
                        dias = calendar.monthrange(int(ano), mm)[1]
                        d_atual += max(0.0, float(sa.get("et0") or 0) * dias
                                       - float(sa.get("chuva_mm") or 0) * dias)
                        d_normal += max(0.0, float(nc.get("et0_mes") or 0)
                                        - float(nc.get("chuva_mm_mes") or 0))
                    if d_atual is not None:
                        def_anoms.append(d_atual - d_normal)
        vpd_anoms = [x for x in vpd_anoms if math.isfinite(x)]
        def_anoms = [x for x in def_anoms if math.isfinite(x)]
        temp_anoms = [x for x in temp_anoms if math.isfinite(x)]
        if vpd_anoms:
            vpd_anom_ref = float(np.percentile(vpd_anoms, 90))
            vpd_anom_scale = max(0.05, vpd_anom_ref - float(np.percentile(vpd_anoms, 50)))
        if def_anoms:
            def_anom_ref = float(np.percentile(def_anoms, 90))
            def_anom_scale = max(1.0, def_anom_ref - float(np.percentile(def_anoms, 50)))
        if temp_anoms:
            temp_anom_ref = float(np.percentile(temp_anoms, 90))
            temp_anom_scale = max(0.1, temp_anom_ref - float(np.percentile(temp_anoms, 50)))
    except Exception:
        pass

    modelos["predacao"] = {
        "alvo": "risco anual de predação por espécie (0-1)",
        "formula": (
            "risco_i = 1 - exp(-365 * sum_j(kill_ij * D_j * f_j * balanco_j * "
            "overlap_ij * sel_norm_ij) / max(D_i, 0.01)); i precisa ter guilda < 3"
        ),
        "kill_ij": "BMR_j / (7 kJ/g * 1000 * massa_i_kg)",
        "sel_ij": "exp(-0.5*((ln(massa_i/massa_j)-ln(0.1))/sigma)^2)",
        "parametros": {
            "energia_presa_kj_g": 7.0,
            "massa_presa_otima_frac": 0.1,
            "sigma_ln_massa": 0.8,
            "limiar_risco": 0.99,
            "eficiencia_trofica": 0.10,
        },
        "seletividade": ("sel_ij = exp(-0.5*((ln(massa_i/massa_j)-ln(0.1))/sigma)^2); "
                         "sel_norm_ij = sel_ij / max(1, sum_k sel_ik). Normalizar pela "
                         "soma dava 100% de pressão à única presa mesmo fora do ótimo "
                         "(Inia > Sotalia); max(1, soma) preserva a seletividade absoluta "
                         "quando há poucas presas."),
        "balanco_trofico": ("escala = clamp(eficiencia_trofica * biomassa_presas / "
                            "biomassa_predadores, 0.01, 1); evita densidades de predadores "
                            "previstas por traços gerarem pressão impossível."),
        "fonte": ("BMR do modelo PanTHERIA; densidades PanTHERIA/GBIF; seletividade de massa "
                  "com pico em presa ~10% da massa do predador (Barnes et al. 2010; Brose et al. 2019); "
                  "seletividade normalizada por max(1, soma); balanço trófico de 10% (Lindeman); "
                  "apenas guilda 3 com nicho trófico ativo; guilda 3 também não entra como "
                  "presa (urubus e cetáceos não geram risco terrestre e cetáceos não são "
                  "predados por outros cetáceos). É um índice mecanístico, não consumo observado."),
    }

    modelos["competicao"] = {
        "formula": "C_i = C_intra + C_inter + C_food; fator = 1/(1+C_i)",
        "intraespecifica": "C_intra = N_i/K_i (N/K no IPM; 1 no índice comunitário)",
        "interespecifica": ("C_inter = sum_j overlap_ij * (D_j/sum(D)); em K_eff entra "
                            "C_inter_excess = max(0, C_inter - mediana(C_inter))"),
        "alimento": "C_food = 1 - alimento_i (Markov/Holling); indicador, não entra duas vezes em K_eff",
        "overlap": ("0.45 mesma guilda + 0.15 mesmo habitat + 0.30 massa <2x + "
                    "0.15 massa 2-5x + 0.10 mesma ordem"),
        "fonte": ("índice explícito com traços PanTHERIA, guildas e disponibilidade de "
                  "alimento; K0 é a densidade observada e já embute a competição média, "
                  "por isso K_eff usa o excesso sobre a mediana da comunidade. A pressão "
                  "de migrantes é competição adicional aplicada depois, em 1/(1+pressão). "
                  "C_food fica no índice, mas não é descontado de novo em K_eff porque o "
                  "alimento já está no numerador."),
    }

    modelos["capacidade_suporte"] = {
        "formula": ("K_eff = K0 * alimento * clima_base / (1 + C_inter_excess); "
                    "residentes: K_eff /= (1 + pressão dos migrantes); clima_base = 1"),
        "K0": "densidade observada/potencial do modelo de densidade (ind/km²); K0abs = K0 * área da mancha (km²)",
        "clima": "K0 já incorpora o clima local; clima_base=1; anomalias do ano alimentam o estresse/deslocamento, não um K permanente",
        "estresse": "1 - clima do ano (anomalias de temperatura, VPD e déficit hídrico)",
        "intraespecifica": "entra na equação logística/Beverton-Holt como N/K",
        "fonte": "PanTHERIA v2 (densidade), climatologia local, anomalias anuais do dashboard e competição explícita",
    }

    modelos["estresse"] = {
        "formula": "clima_ano = tempSuit_anom * vpdSuit_anom * droughtSuit_anom (terrestre); clima_base = 1; estresse = 1 - clima_ano",
        "tempSuit": "exp(-max(0,Tanom - temp_anom_ref)/temp_anom_scale); Tanom = T do ano - climatologia local do mesmo mês; ref=p90 e escala=p90-p50",
        "vpdSuit": "exp(-max(0,VPDanom - vpd_anom_ref)/vpd_anom_scale)",
        "droughtSuit": "1/(1+max(0,deficit90_anom-deficit_anom_ref)/deficit_anom_scale)",
        "anomalia": "atual (série anual do dashboard) - climatologia local do mesmo mês/janela de 3 meses",
        "deslocamento": "1 - min(vpdSuit, droughtSuit) (seca/VPD anômalos forçam saída)",
        "parametros": {
            "sigma_temp_c": 5.0,
            "temp_anom_ref_c": round(temp_anom_ref, 6),
            "temp_anom_scale_c": round(temp_anom_scale, 6),
            "vpd_anom_ref_kpa": round(vpd_anom_ref, 6),
            "vpd_anom_scale_kpa": round(vpd_anom_scale, 6),
            "deficit_anom_ref_mm": round(def_anom_ref, 3),
            "deficit_anom_scale_mm": round(def_anom_scale, 3),
            "temp_otima_c": 26.0,
        },
        "fonte": ("K0 é a densidade observada e já incorpora o clima local; "
                  "clima_base=1 não desconta o clima duas vezes. O estresse usa "
                  "9.180 localidade-ano-mês (2010-2024, 51 localidades) da série "
                  "anual do dashboard; ref=p90 e escala=p90-p50 das anomalias de "
                  "temperatura, VPD e déficit hídrico de 3 meses. A sazonalidade "
                  "normal não entra como estresse; só o desvio em relação à "
                  "climatologia local. Espécies aquáticas ignoram VPD e anomalia "
                  "térmica do ar; a seca ainda entra pelo déficit hídrico."),
    }

    # Medianas globais para fallback de features ausentes.
    medianas = {}
    for c in BASE + EXTRA + LIFE + ["ln_disp_age"]:
        if c in df.columns:
            v = pd.to_numeric(df[c], errors="coerce")
            if v.notna().any():
                medianas[c] = round(float(v.median()), 8)
    modelos["medianas_globais"] = medianas
    modelos.setdefault("meta", {})
    modelos["meta"]["gerado"] = datetime.now().strftime("%Y-%m-%d %H:%M")
    modelos["meta"]["fontes"] = sorted(set(modelos["meta"].get("fontes", []) + [
        "PanTHERIA v2 (5.416 espécies, 39 traços)",
        "DataForge linear 5-fold (seed 42)",
        "Santini et al. (2013) distância de dispersão",
        "Dashboard climático (makeXRain, 40 features)",
        "NASA POWER diário 2010-2024 (51 localidades)",
    ]))
    with open(MODELOS, "w", encoding="utf-8") as f:
        json.dump(modelos, f, ensure_ascii=False, indent=1)
    print("modelos atualizados", MODELOS)

    # Enriquecer catálogo de espécies com PanTHERIA v2.
    esp = json.load(open(ESPECIES, encoding="utf-8"))
    by_name = {}
    for _, row in df.iterrows():
        by_name[binom(row["species"])] = row
    campos = [
        "mass_g", "diet_breadth", "disp_age_d", "gestation_d", "hab_breadth", "home_km2",
        "ibi_d", "litter", "litters_year", "long_m", "neo_g", "dens_n_km2", "mat_d",
        "terrestriality", "trof", "wean_d", "group_size", "gr_area_km2", "precip_mm",
        "temp_c", "aet_mm", "pet_mm", "ln_mass", "ln_disp_age", "ln_gestation", "ln_home",
        "ln_ibi", "ln_litter", "ln_litters_year", "ln_long_m", "ln_neo", "ln_dens_n",
        "ln_mat", "ln_wean", "ln_group_size", "ln_gr_area",
    ]
    atualizados = 0
    for loc in (esp.get("locais") or {}).values():
        for sp in loc.get("especies") or []:
            classe = str(sp.get("classe") or sp.get("grupo") or "")
            if "Mammalia" not in classe:
                continue
            row = by_name.get(binom(sp.get("nome")))
            if row is None:
                continue
            p = {}
            for c in campos:
                v = row.get(c)
                if v is not None and not (isinstance(v, float) and math.isnan(v)):
                    p[c] = float(v) if isinstance(v, (int, float, np.floating)) else v
            # Compatibilidade com o código antigo.
            if "ln_long_m" in p:
                p["ln_long"] = p["ln_long_m"]
            if "ln_disp_age" in p:
                p["ln_disp"] = p["ln_disp_age"]
            sp["pantheria"] = p
            atualizados += 1
    with open(ESPECIES, "w", encoding="utf-8") as f:
        json.dump(esp, f, ensure_ascii=False, indent=1)
    print("espécies enriquecidas", atualizados, ESPECIES)

    # Resumo no console.
    for k in ["ninhada", "densidade", "dispersao_mamiferos"]:
        m = modelos[k]["modelo"]
        print(f"{k:22s} R² treino {m['r2_treino']:.4f}  CV {m['r2_cv']:.4f}  "
              f"grupo {m.get('r2_cv_grupo')}  n={m['n']}")
    for k in ["ln_longevidade", "ln_maturidade", "ln_ibi"]:
        m = modelos["ipm"][k]["modelo"]
        print(f"{k:22s} R² treino {m['r2_treino']:.4f}  CV {m['r2_cv']:.4f}  "
              f"grupo {m.get('r2_cv_grupo')}  n={m['n']}")


if __name__ == "__main__":
    main()

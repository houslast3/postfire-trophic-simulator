#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Ajusta a sobrevivência de plantas ao fogo com a base FTM.

A base Fire and Tree Mortality (FTM) tem status vivo/morto por árvore após o
fogo. O DataForge não tem classificação logística, então ajustamos uma regressão
linear de DataForge sobre o logit de mortalidade agregado em células de tamanho
e severidade (crown scorch). O resultado é uma equação logística aditiva:

    P(morte) = 1 / (1 + exp(-(b0 + b1*ln(DBH) + b2*CVS)))

Os coeficientes são estimados por mínimos quadrados ponderados (cada célula é
replicada pelo seu n) e a avaliação individual é feita por AUC, Brier e
McFadden R². A base FTM não tem espessura de casca; por isso casca, madeira,
rebrota e banco de sementes permanecem traços descritivos, não multiplicadores
arbitrários da sobrevivência.

Saída:
  - data/amazonia_modelos.json -> chave "planta_fogo"
  - data/amazonia_tracos_plantas.json -> dbh_cm por espécie (Yasuni), quando há
    correspondência; mediana global como prior para as demais.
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
from sklearn.metrics import brier_score_loss, roc_auc_score

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
TREINO = DATA / "treino"
MODELOS = DATA / "amazonia_modelos.json"
TRACOS = DATA / "amazonia_tracos_plantas.json"
FTM = TREINO / "FTM_trees.csv"
YASUNI_BARK = TREINO / "yasuni_bark.csv"

DATAFORGE = glob.glob(os.path.join(os.environ.get("USERPROFILE", ""), "OneDrive", "*", "teste",
                                   "target", "release", "dataforge.exe"))
DATAFORGE = DATAFORGE[0] if DATAFORGE else None

FEATURES = ["ln_dbh", "cvs"]


def binom(s: str) -> str:
    s = re.sub(r"\(.*?\)", " ", str(s or "").lower())
    s = re.sub(r"[^a-z\s\-]", " ", s)
    p = [x for x in re.sub(r"\s+", " ", s).strip().split(" ") if x]
    return " ".join(p[:2])


def fit_dataforge_binned(df: pd.DataFrame, tag: str) -> dict:
    """Ajusta logit(morte) ~ ln_dbh + cvs no DataForge, ponderado por n."""
    if DATAFORGE is None:
        raise RuntimeError("dataforge.exe não encontrado")
    d = df.dropna(subset=["logit", "ln_dbh", "cvs", "n"]).copy()
    d = d[(d["n"] > 0) & np.isfinite(d["logit"])].copy()
    if len(d) < 5:
        raise RuntimeError(f"poucas células para {tag}")
    # Repetição por n = mínimos quadrados ponderados; o DataForge linear não
    # tem argumento de peso. O total é o mesmo número de árvores da base.
    # A padronização TEM de ser calculada depois da repetição: se usarmos a
    # média não ponderada das células, a conversão dos coeficientes
    # padronizados para a escala bruta desloca o intercepto.
    w = np.maximum(1, np.round(d["n"].values).astype(int))
    rep = d.loc[d.index.repeat(w)].reset_index(drop=True)
    X = rep[FEATURES].astype(float)
    means = {c: float(X[c].mean()) for c in FEATURES}
    stds = {c: float(X[c].std(ddof=0)) or 1.0 for c in FEATURES}
    Z = pd.DataFrame({c: (X[c] - means[c]) / stds[c] for c in FEATURES})
    Z["logit"] = rep["logit"].values
    tmp = Path(tempfile.gettempdir()) / f"df_{tag}.csv"
    Z.to_csv(tmp, index=False)
    cmd = [DATAFORGE, "sr", "--csv", str(tmp), "--y", "logit", "--x", ",".join(FEATURES),
           "--linear", "--cv", "--cv-k", "5", "--seed", "42"]
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    txt = proc.stdout or ""
    if proc.returncode != 0 or "MODELO LINEAR" not in txt:
        raise RuntimeError(f"DataForge falhou em {tag}: {txt[-1500:]}")
    m_r2 = re.search(r"R.\s*\(treino\)\s*=\s*([0-9.]+)", txt)
    m_cv = re.search(r"R.\s*CV\s*=\s*([0-9.]+)", txt)
    m_eq = re.search(r"y\s*=\s*(.+)", txt)
    if not m_eq:
        raise RuntimeError(f"equação não encontrada em {tag}")
    eq = m_eq.group(1).strip()
    terms = re.findall(r"([+-]?\s*[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?)\s*\*\s*([A-Za-z_][A-Za-z0-9_]*|1)", eq)
    intercept_std = 0.0
    coefs_std = {}
    for coef, var in terms:
        c = float(coef.replace(" ", ""))
        if var == "1":
            intercept_std += c
        else:
            coefs_std[var] = coefs_std.get(var, 0.0) + c
    raw = {c: coefs_std.get(c, 0.0) / stds[c] for c in FEATURES}
    intercept = intercept_std - sum(coefs_std.get(c, 0.0) * means[c] / stds[c] for c in FEATURES)
    return {
        "intercepto": float(intercept),
        "coeficientes": {c: float(raw[c]) for c in FEATURES},
        "medias": means,
        "escalas": stds,
        "r2_logit_treino": float(m_r2.group(1)) if m_r2 else float("nan"),
        "r2_logit_cv": float(m_cv.group(1)) if m_cv else float("nan"),
        "n_celulas": int(len(d)),
        "n_arvores": int(np.sum(w)),
        "equacao_dataforge": eq,
        "dataforge_comando": " ".join(cmd),
    }


def logit(p: np.ndarray) -> np.ndarray:
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p))


def predict(model: dict, dbh: np.ndarray, cvs: np.ndarray) -> np.ndarray:
    eta = (model["intercepto"] + model["coeficientes"]["ln_dbh"] * np.log(np.clip(dbh, 0.1, None))
           + model["coeficientes"]["cvs"] * np.clip(cvs, 0, 1))
    return 1.0 / (1.0 + np.exp(-np.clip(eta, -30, 30)))


def metrics(y: np.ndarray, p: np.ndarray) -> dict:
    y = y.astype(float)
    p = np.clip(p, 1e-6, 1 - 1e-6)
    ll = float(np.sum(y * np.log(p) + (1 - y) * np.log(1 - p)))
    base = float(np.clip(y.mean(), 1e-6, 1 - 1e-6))
    ll0 = float(np.sum(y * np.log(base) + (1 - y) * np.log(1 - base)))
    return {
        "auc": float(roc_auc_score(y, p)),
        "brier": float(brier_score_loss(y, p)),
        "r2_mcfadden": float(1 - ll / ll0) if ll0 else None,
        "morte_media_observada": float(y.mean()),
        "morte_media_prevista": float(p.mean()),
    }


def load_ftm() -> pd.DataFrame:
    cols = ["DBH_cm", "CVS_percent", "BCH_percent", "Times_burned", "yr1status", "yr3status"]
    d = pd.read_csv(FTM, usecols=cols)
    d = d.dropna(subset=["yr1status", "DBH_cm"]).copy()
    d = d[(d["DBH_cm"] > 0) & (d["yr1status"].isin([0.0, 1.0]))].copy()
    med_cvs = float(d["CVS_percent"].median())
    d["CVS_percent"] = d["CVS_percent"].fillna(med_cvs)
    d["CVS_percent"] = d["CVS_percent"].clip(0, 100)
    d["ln_dbh"] = np.log(d["DBH_cm"].clip(lower=0.1))
    d["cvs"] = d["CVS_percent"] / 100.0
    d["morte"] = d["yr1status"].astype(int)
    return d, med_cvs


def binned(d: pd.DataFrame) -> pd.DataFrame:
    x = d.copy()
    x["dbh_bin"] = pd.qcut(x["DBH_cm"], q=8, duplicates="drop")
    x["cvs_bin"] = pd.qcut(x["CVS_percent"], q=8, duplicates="drop")
    g = (x.groupby(["dbh_bin", "cvs_bin"], observed=True)
         .agg(n=("morte", "size"), mortos=("morte", "sum"),
              ln_dbh=("ln_dbh", "mean"), cvs=("cvs", "mean"))
         .reset_index())
    g["logit"] = np.log((g["mortos"] + 0.5) / (g["n"] - g["mortos"] + 0.5))
    g = g[g["n"] >= 20].copy()
    return g


def enrich_yasuni_dbh() -> dict:
    """Adiciona DBH mediano do Yasuni às espécies correspondentes."""
    payload = json.loads(TRACOS.read_text(encoding="utf-8"))
    if not YASUNI_BARK.exists():
        return {"n_com_dbh": 0, "mediana_cm": 23.65}
    b = pd.read_csv(YASUNI_BARK)
    b["key"] = (b["genus"].astype(str).str.lower().str.strip() + " " +
                b["species"].astype(str).str.lower().str.strip())
    b = b[(b["dbh"] > 0)]
    agg = b.groupby("key")["dbh"].median()
    global_med = float(b["dbh"].median())
    n = 0
    for key, sp in payload.get("especies", {}).items():
        v = agg.get(key)
        if v is not None and np.isfinite(v):
            sp["dbh_cm"] = round(float(v), 3)
            sp["fonte_dbh"] = "Yasuni 50-ha (mediana da espécie)"
            n += 1
        else:
            sp["dbh_cm"] = round(global_med, 3)
            sp["fonte_dbh"] = "mediana Yasuni (sem correspondência específica)"
    payload.setdefault("meta", {})["medianas"] = payload.get("meta", {}).get("medianas", {})
    payload["meta"]["medianas"]["dbh_cm"] = round(global_med, 3)
    payload["meta"]["fontes"]["dbh"] = "Yasuni 50-ha (Wright et al., figshare 25639560)"
    payload["meta"]["n_com_dbh"] = n
    payload["meta"]["gerado"] = datetime.now().strftime("%Y-%m-%d")
    payload["meta"]["aviso"] = (
        "Casca, madeira e DBH são medidas; rebrota e banco de sementes são priors "
        "por família. A sobrevivência ao fogo é ajustada à base FTM (10_planta_fogo.py), "
        "não a pesos arbitrários por traço; a FTM não tem espessura de casca."
    )
    TRACOS.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    return {"n_com_dbh": n, "mediana_cm": global_med}


def main() -> None:
    if not FTM.exists():
        raise SystemExit(f"base FTM não encontrada: {FTM}")
    d, med_cvs = load_ftm()
    g = binned(d)
    print(f"FTM: {len(d)} árvores | {len(g)} células | CVS mediana={med_cvs:.1f}%")

    # Holdout 20% para métricas honestas.
    rng = np.random.default_rng(42)
    idx = rng.permutation(len(d))
    cut = int(0.8 * len(d))
    tr, te = d.iloc[idx[:cut]], d.iloc[idx[cut:]]
    m_tr = fit_dataforge_binned(binned(tr), "planta_ftm_treino")
    p_te = predict(m_tr, te["DBH_cm"].values, te["cvs"].values)
    met = metrics(te["morte"].values, p_te)
    print("Holdout:", json.dumps(met, ensure_ascii=False))

    # Modelo final em todas as árvores (coeficientes publicados no app).
    m = fit_dataforge_binned(g, "planta_ftm_final")
    p_all = predict(m, d["DBH_cm"].values, d["cvs"].values)
    met_all = metrics(d["morte"].values, p_all)
    print("Final:", json.dumps(met_all, ensure_ascii=False))
    print("Coef:", m["intercepto"], m["coeficientes"])

    # Tabela de sanidade: mortalidade por severidade em DBH mediano.
    dbh_med = float(d["DBH_cm"].median())
    tab = []
    for sev in [0.0, 0.25, 0.5, 0.75, 1.0]:
        p = float(predict(m, np.array([dbh_med]), np.array([sev]))[0])
        tab.append({"severidade": sev, "morte": round(p, 4), "sobrevive": round(1 - p, 4)})
    print("DBH mediano", round(dbh_med, 2), json.dumps(tab, ensure_ascii=False))

    yas = enrich_yasuni_dbh()
    print("Yasuni DBH:", yas)

    modelos = json.loads(MODELOS.read_text(encoding="utf-8"))
    modelos["planta_fogo"] = {
        "tipo": "logística aditiva ajustada à base FTM (DataForge linear sobre logit agregado)",
        "equacao": ("P(morte) = 1/(1+exp(-(b0 + b1*ln(DBH_cm) + b2*CVS))); "
                    "CVS = copa queimada (0-1), usado como proxy de sevP"),
        "intercepto": round(m["intercepto"], 8),
        "coeficientes": {k: round(v, 8) for k, v in m["coeficientes"].items()},
        "features": FEATURES,
        "imputacao": {"CVS_percent": round(med_cvs, 6)},
        "dbh_mediana_cm": round(dbh_med, 4),
        "n": int(len(d)),
        "n_celulas": m["n_celulas"],
        "n_arvores_fit": m["n_arvores"],
        "auc_holdout": round(met["auc"], 6),
        "brier_holdout": round(met["brier"], 6),
        "r2_mcfadden_holdout": round(met["r2_mcfadden"], 6) if met["r2_mcfadden"] is not None else None,
        "r2_logit_treino": round(m["r2_logit_treino"], 6),
        "r2_logit_cv": round(m["r2_logit_cv"], 6),
        "morte_media_observada": round(met_all["morte_media_observada"], 6),
        "morte_media_prevista": round(met_all["morte_media_prevista"], 6),
        "tabela_severidade_dbh_mediano": tab,
        "fonte": ("Fire and Tree Mortality Database (FTM; USDA Forest Service), "
                  "yr1status (0=vivo, 1=morto), DBH_cm e CVS_percent; "
                  "n=171.177 árvores na planilha original."),
        "limitacao": ("A FTM é majoritariamente temperada/conífera e não tem espessura "
                      "de casca. O modelo usa DBH (prior Yasuni para espécies amazônicas) "
                      "e severidade da copa; casca, madeira, rebrota e banco de sementes "
                      "não entram como multiplicadores não ajustados."),
        "dataforge": {
            "comando": m["dataforge_comando"],
            "modo": "linear sobre logit agregado, ponderado por n",
            "cv_k": 5,
            "seed": 42,
        },
    }
    modelos.setdefault("meta", {})
    fontes = modelos["meta"].setdefault("fontes", [])
    fonte_ftm = "Fire and Tree Mortality Database (FTM, USDA Forest Service)"
    if fonte_ftm not in fontes:
        fontes.append(fonte_ftm)
    modelos["meta"]["gerado"] = datetime.now().strftime("%Y-%m-%d %H:%M")
    MODELOS.write_text(json.dumps(modelos, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("Salvo:", MODELOS)


if __name__ == "__main__":
    main()

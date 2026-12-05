# -*- coding: utf-8 -*-
"""
DataForge / modelos avançados da Amazônia.

Este script ajusta, com dados reais já baixados pelo projeto, os submodelos que
antes eram apenas heurísticas:

  1. FID de aves com AVONET + Bulla (regressão ridge determinística).
  2. Dispersão de mamíferos com PanTHERIA (ln_disp).
  3. IPM: longevidade, maturidade e intervalo entre ninhadas (PanTHERIA).
  4. Fogo por UF com modelo hierárquico (intercepto aleatório por UF).
  5. Recorrência observada de meses severos por UF (INPE/DataForge).
  6. Matrizes de transição de vegetação (Markov) por fitofisionomia.

Não usa números aleatórios em nenhum submodelo. As validações usam folds
determinísticos (KFold shuffle com seed fixa e GroupKFold por espécie/UF).
"""
from __future__ import annotations

import json
import math
import os
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
import requests
import statsmodels.formula.api as smf
from sklearn.compose import ColumnTransformer
from sklearn.linear_model import LinearRegression, RidgeCV
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.model_selection import GroupKFold, KFold, cross_val_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

warnings.filterwarnings("ignore")

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
TREINO = DATA / "treino"
CACHE = TREINO / "_cache"
CACHE.mkdir(parents=True, exist_ok=True)

MODELOS = DATA / "amazonia_modelos.json"
ESPECIES = DATA / "amazonia_especies.json"
RELATORIO = TREINO / "relatorio_modelos_avancados.txt"

AVONET_URL = "https://ndownloader.figshare.com/files/34480856"
AVONET_XLSX = CACHE / "AVONET.xlsx"

RNG_SEED = 42


def norm_name(s) -> str:
    return str(s or "").replace("_", " ").strip()


def binomial(s) -> str:
    p = norm_name(s).split()
    return " ".join(p[:2]) if len(p) >= 2 else (p[0] if p else "")


def baixar_avonet() -> None:
    if AVONET_XLSX.exists() and AVONET_XLSX.stat().st_size > 1_000_000:
        return
    print("Baixando AVONET (figshare 16586228)...")
    r = requests.get(AVONET_URL, timeout=180)
    r.raise_for_status()
    AVONET_XLSX.write_bytes(r.content)
    print("AVONET:", AVONET_XLSX.stat().st_size, "bytes")


def carregar_fid() -> pd.DataFrame:
    fid = pd.read_csv(CACHE / "fid_data.txt", sep="\t")
    tax = pd.read_csv(CACHE / "Data_taxonomy.txt", sep="\t")
    fid["Species"] = fid["Species"].map(norm_name)
    tax["Species"] = tax["Species"].map(norm_name)
    fid = fid.merge(tax, on="Species", how="left")
    return fid


def carregar_avonet() -> pd.DataFrame:
    av = pd.read_excel(AVONET_XLSX, sheet_name="AVONET1_BirdLife")
    av = av.rename(columns={
        "Species1": "Species", "Family1": "Family_av", "Order1": "Order_av",
        "Hand-Wing.Index": "HWI", "Habitat.Density": "HabDens",
        "Trophic.Level": "TrofLev", "Trophic.Niche": "TrofNiche",
        "Primary.Lifestyle": "Lifestyle", "Range.Size": "RangeSize",
        "Centroid.Latitude": "CentLat", "Wing.Length": "WingLen",
        "Tail.Length": "TailLen", "Tarsus.Length": "TarsusLen",
        "Beak.Length_Culmen": "BeakLen", "Beak.Width": "BeakWid",
        "Beak.Depth": "BeakDep",
    })
    av["Species"] = av["Species"].map(norm_name)
    return av


def preparar_fid(fid: pd.DataFrame, av: pd.DataFrame):
    df = fid.merge(av, on="Species", how="left", suffixes=("", "_av"))
    df["ln_fid"] = np.log(df["FID"].clip(lower=0.1))
    df["ln_mass"] = np.log(df["BodyMass"].clip(lower=0.01))
    df["ln_sd"] = np.log(df["SD"].clip(lower=0.1))
    df["ln_flock"] = np.log(df["FlockSize"].clip(lower=0.1))
    df["ln_human"] = np.log1p(df["Human"].fillna(0).clip(lower=0))
    df["altura"] = df["Height"].fillna(0)
    df["mass_x_flock"] = df["ln_mass"] * df["ln_flock"]
    df["sd_x_mass"] = df["ln_sd"] * df["ln_mass"]
    df["temp_sq"] = df["Temp"] ** 2

    for c in ["Mass", "WingLen", "Kipps.Distance", "Secondary1", "HWI", "TailLen",
              "TarsusLen", "BeakLen", "BeakWid", "BeakDep", "HabDens",
              "RangeSize", "CentLat"]:
        df["av_" + c] = pd.to_numeric(df[c], errors="coerce")
    df["av_ln_mass"] = np.log(df["Mass"].clip(lower=0.1))
    df["av_ln_range"] = np.log1p(df["RangeSize"].clip(lower=0))
    df["av_ln_wing"] = np.log(df["WingLen"].clip(lower=1))
    df["av_ln_tail"] = np.log(df["TailLen"].clip(lower=1))
    df["av_ln_tarsus"] = np.log(df["TarsusLen"].clip(lower=1))
    df["av_ln_beak"] = np.log(df["BeakLen"].clip(lower=1))

    for c in ["Habitat", "Migration", "TrofLev", "TrofNiche", "Lifestyle",
              "Order_av", "Family_av"]:
        df[c] = df[c].fillna("Unknown").astype(str)

    num = [
        "ln_mass", "ln_sd", "ln_flock", "Temp", "ln_human", "altura",
        "mass_x_flock", "sd_x_mass", "temp_sq",
        "av_ln_mass", "av_ln_range", "av_ln_wing", "av_ln_tail",
        "av_ln_tarsus", "av_ln_beak", "av_HWI", "av_HabDens", "av_CentLat",
    ]
    cats = ["Habitat", "Migration", "TrofLev", "TrofNiche", "Lifestyle",
            "Order_av", "Family_av"]
    for c in num:
        df[c] = pd.to_numeric(df[c], errors="coerce")
        df[c] = df[c].fillna(df[c].median())
    return df, num, cats


def extrair_ridge(pipe: Pipeline, num: list[str], cats: list[str]):
    pre = pipe.named_steps["pre"]
    est = pipe.named_steps["m"]
    scaler = pre.named_transformers_["num"]
    enc = pre.named_transformers_["cat"]
    coefs = est.coef_
    idx = 0
    numericas = []
    for name, media, escala, coef in zip(num, scaler.mean_, scaler.scale_, coefs[:len(num)]):
        numericas.append({
            "var": name, "media": float(media), "escala": float(escala),
            "coef": float(coef),
        })
    idx = len(num)
    categoricas = {}
    for cat, cats_list in zip(cats, enc.categories_):
        vals = {}
        for level in cats_list:
            vals[str(level)] = float(coefs[idx])
            idx += 1
        categoricas[cat] = vals
    return {
        "tipo": "ridge com padronizacao + one-hot (AVONET + Bulla)",
        "intercepto": float(est.intercept_),
        "numericas": numericas,
        "categoricas": categoricas,
    }


def ajustar_fid(fid: pd.DataFrame, av: pd.DataFrame):
    df, num, cats = preparar_fid(fid, av)
    y = df["ln_fid"].values
    pre = ColumnTransformer([
        ("num", StandardScaler(), num),
        ("cat", OneHotEncoder(handle_unknown="ignore", min_frequency=1), cats),
    ])
    pipe = Pipeline([("pre", pre), ("m", RidgeCV(alphas=np.logspace(-2, 6, 70)))])
    pipe.fit(df, y)
    pred = pipe.predict(df)
    kf = KFold(n_splits=5, shuffle=True, random_state=RNG_SEED)
    cv_scores = cross_val_score(pipe, df, y, cv=kf, scoring="r2")
    gkf = GroupKFold(n_splits=5)
    gpred = np.zeros(len(df))
    for tr, te in gkf.split(df, y, df["Species"]):
        p = Pipeline([("pre", ColumnTransformer([
            ("num", StandardScaler(), num),
            ("cat", OneHotEncoder(handle_unknown="ignore", min_frequency=1), cats),
        ])), ("m", RidgeCV(alphas=np.logspace(-2, 6, 70)))])
        p.fit(df.iloc[tr], y[tr])
        gpred[te] = p.predict(df.iloc[te])
    modelo = extrair_ridge(pipe, num, cats)
    resid = y - pred
    defaults = {
        "sd_m": float(df["SD"].median()),
        "flock": float(df["FlockSize"].median()),
        "human": float(df["Human"].median()) if df["Human"].notna().any() else 0.0,
        "altura": float(df["Height"].median()) if df["Height"].notna().any() else 0.0,
        "temp": float(df["Temp"].median()),
    }
    # medianas das características AVONET para espécies sem correspondência
    av_defaults = {}
    for c in num:
        if c.startswith("av_"):
            av_defaults[c] = float(df[c].median())
    for c in cats:
        av_defaults[c] = str(df[c].mode().iloc[0]) if not df[c].mode().empty else "Unknown"
    return {
        "alvo": "ln(FID_m) - Bulla et al. + AVONET",
        "modelo": modelo,
        "metricas": {
            "r2_treino": float(r2_score(y, pred)),
            "r2_cv": float(cv_scores.mean()),
            "r2_cv_dp": float(cv_scores.std()),
            "r2_cv_especies": float(r2_score(y, gpred)),
            "rmse": float(mean_squared_error(y, pred) ** 0.5),
            "mae": float(mean_absolute_error(y, pred)),
            "n": int(len(df)),
            "n_especies": int(df["Species"].nunique()),
            "n_avonet": int(df["Mass"].notna().sum()),
        },
        "defaults": defaults,
        "avonet_defaults": av_defaults,
        "fid_ref_m": float(np.exp(np.median(y))),
        "fid_escape_ref_m": 0.5,
        "fid_escape_sev_gain": 2.0,
        "fid_scale_ln": float(np.std(resid, ddof=1)),
        "formula_escape": ("escape = 1 - (1 - pFID·pVelocidade)·(1 - pRefúgio); "
                           "pFID = sigmoid((ln(FID)-ln(fid_escape_ref_m·(1+fid_escape_sev_gain·sevP)))/fid_scale_ln)"),
        "formula_sobrevive": ("P(sobrevive ao fogo) = escape · (1 - M_fumaça); "
                              "M_fumaça = 1 - exp(-sens·dose·(1-escape))"),
        "calibracao": {
            "fonte": "Jolly et al. (2021), síntese global de mortalidade direta em incêndios",
            "alvo": "~3% de mortalidade direta em fogo leve; ~7% em fogo severo",
            "comunidade": "84 animais de Manaus (Aves, Mammalia, Squamata, Amphibia)",
            "nota": ("fid_escape_ref_m e fid_escape_sev_gain são parâmetros de ligação "
                     "FID→escape, não a mediana do FID. A mediana do FID permanece em fid_ref_m."),
        },
        "fonte": [
            "Bulla et al. (2013) FID de aves (6.369 observações, 147 espécies)",
            "AVONET (Tobias et al. 2022) traços de 11.009 espécies de aves",
            "Jolly et al. (2021) síntese de mortalidade direta",
            "Hale et al. (2022) sobrevivência in situ",
        ],
    }


def ajustar_dispersao():
    df = pd.read_csv(TREINO / "traits_mamiferos.csv")
    alvo = "ln_disp"
    d = df.dropna(subset=[alvo, "ln_mass"]).copy()
    feats = ["ln_mass", "trof", "hab_breadth", "terrestriality", "ln_home", "ln_ibi"]
    for c in feats:
        d[c] = d[c].fillna(d[c].median())
    X = d[feats]
    y = d[alvo].values
    pipe = Pipeline([
        ("sc", StandardScaler()),
        ("m", RidgeCV(alphas=np.logspace(-3, 5, 40))),
    ])
    pipe.fit(X, y)
    pred = pipe.predict(X)
    cv = cross_val_score(pipe, X, y, cv=KFold(5, shuffle=True, random_state=RNG_SEED), scoring="r2")
    sc = pipe.named_steps["sc"]
    est = pipe.named_steps["m"]
    modelo = {
        "tipo": "ridge com padronizacao (PanTHERIA ln_disp)",
        "intercepto": float(est.intercept_),
        "numericas": [
            {"var": c, "media": float(m), "escala": float(s), "coef": float(b)}
            for c, m, s, b in zip(feats, sc.mean_, sc.scale_, est.coef_)
        ],
    }
    return {
        "alvo": "ln(distancia de dispersao, m) - PanTHERIA",
        "modelo": modelo,
        "metricas": {
            "r2_treino": float(r2_score(y, pred)),
            "r2_cv": float(cv.mean()),
            "r2_cv_dp": float(cv.std()),
            "rmse": float(mean_squared_error(y, pred) ** 0.5),
            "n": int(len(d)),
        },
        "inverso": "dispersao_km = exp(y)/1000",
        "fonte": "PanTHERIA (n=142 espécies com distância de dispersão)",
    }


def ajustar_vital(target: str, feats: list[str]):
    df = pd.read_csv(TREINO / "traits_mamiferos.csv")
    d = df.dropna(subset=[target, "ln_mass"]).copy()
    for c in feats:
        if c not in d.columns:
            d[c] = 0.0
        d[c] = d[c].fillna(d[c].median())
    X = d[feats]
    y = d[target].values
    pipe = Pipeline([("sc", StandardScaler()), ("m", RidgeCV(alphas=np.logspace(-3, 5, 40)))])
    pipe.fit(X, y)
    pred = pipe.predict(X)
    cv = cross_val_score(pipe, X, y, cv=KFold(5, shuffle=True, random_state=RNG_SEED), scoring="r2")
    sc = pipe.named_steps["sc"]
    est = pipe.named_steps["m"]
    return {
        "alvo": target,
        "modelo": {
            "tipo": "ridge com padronizacao (PanTHERIA)",
            "intercepto": float(est.intercept_),
            "numericas": [
                {"var": c, "media": float(m), "escala": float(s), "coef": float(b)}
                for c, m, s, b in zip(feats, sc.mean_, sc.scale_, est.coef_)
            ],
        },
        "metricas": {
            "r2_treino": float(r2_score(y, pred)),
            "r2_cv": float(cv.mean()),
            "r2_cv_dp": float(cv.std()),
            "rmse": float(mean_squared_error(y, pred) ** 0.5),
            "n": int(len(d)),
        },
    }


def ajustar_fogo_hier():
    df = pd.read_csv(TREINO / "dataset_fogo_uf.csv")
    feats = [
        "chuva_ant_10", "chuva_ant_30", "chuva_ant_60", "chuva_ant_90",
        "api_fim", "api_30", "dias_secos", "spell_seco_max",
        "chuva_fwd_10", "chuva_fwd_20", "chuva_fwd_30",
        "tmax", "tmin", "tmed", "ur", "vento_kmh", "et0",
        "dias_secos_30", "vpd", "mes_sin", "mes_cos", "log_area_lag1",
    ]
    formula = "log_area ~ " + " + ".join(feats)
    m = smf.mixedlm(formula, df, groups=df["uf"]).fit(reml=True)
    pred = m.predict(df)
    # validação deixando uma UF inteira de fora
    gpred = np.zeros(len(df))
    for uf in df["uf"].unique():
        tr = df["uf"] != uf
        te = df["uf"] == uf
        mm = smf.mixedlm(formula, df[tr], groups=df.loc[tr, "uf"]).fit(reml=True)
        gpred[te] = mm.predict(df[te])
    random_effects = {str(k): float(v) for k, v in m.random_effects.items()}
    return {
        "alvo": "log_area = log1p(area_uf_km2) por UF/mes",
        "modelo": {
            "tipo": "hierarquico empirico-bayesiano: intercepto aleatorio por UF",
            "intercepto": float(m.fe_params["Intercept"]),
            "termos": [
                {"var": c, "coef": float(m.fe_params[c])}
                for c in feats
            ],
            "formula": formula,
        },
        "efeitos_uf": random_effects,
        "sigma_u": float(math.sqrt(max(0.0, m.cov_re.iloc[0, 0]))),
        "sigma_e": float(math.sqrt(max(0.0, m.scale))),
        "metricas": {
            "r2_treino": float(r2_score(df["log_area"], pred)),
            "r2_uf_cv": float(r2_score(df["log_area"], gpred)),
            "n": int(len(df)),
            "n_uf": int(df["uf"].nunique()),
        },
        "inverso": "area_uf_km2 = expm1(y); incerteza ~ sqrt(sigma_u^2+sigma_e^2)",
        "fonte": "INPE AQ1KM + NASA POWER; 9 UFs x 180 meses",
    }


def recorrencia_observada():
    """Recorrência de grandes anos de fogo por UF.

    A área mensal por UF é uma repartição da área do bioma; por isso os anos de
    pico são os mesmos em todas as UFs. O valor é descritivo e NÃO é usado para
    agendar fogo futuro na projeção.
    """
    df = pd.read_csv(TREINO / "dataset_fogo_uf.csv")
    out = {}
    for uf, d in df.groupby("uf"):
        anual = d.groupby("ano")["area_uf_km2"].sum().sort_index()
        limiar = float(anual.quantile(0.75))
        eventos = anual[anual >= limiar].index.astype(int).tolist()
        intervals = np.diff(eventos).astype(float) if len(eventos) >= 2 else np.array([])
        med = float(np.median(intervals)) if len(intervals) else None
        out[uf] = {
            "n": int(len(intervals)),
            "limiar_anual_km2": limiar,
            "anos_grandes": eventos,
            "intervalos_anos": [float(x) for x in intervals],
            "mediana_anos": med,
            "p25_anos": float(np.percentile(intervals, 25)) if len(intervals) else None,
            "p75_anos": float(np.percentile(intervals, 75)) if len(intervals) else None,
            "risco10": float(1 - math.exp(-10 / med)) if med and med > 0 else None,
        }
    return {
        "metodo": "intervalos entre anos cuja area anual da UF atinge o p75 da propria serie (2010-2024); descritivo, nao imposto na projecao",
        "por_uf": out,
    }


def markov(sucessao: dict):
    rec = sucessao.get("parametros", {}).get("recuperacao_vegetal_anos", {})
    trans = {}
    for tipo, anos in rec.items():
        anos = max(1.0, float(anos))
        p = min(1.0, 1.0 / anos)
        trans[tipo] = {
            "estados": ["solo_exposto", "regeneracao", "maduro"],
            "P": [
                [1 - p, p, 0.0],
                [0.0, 1 - p, p],
                [0.0, 0.0, 1.0],
            ],
            "alimento": [0.15, 0.55, 1.0],
            "recuperacao_anos": anos,
        }
    return {
        "descricao": "Cadeia de Markov de recuperacao da vegetacao; fogo inicial define o estado, mas nao ha fogo futuro imposto.",
        "transicoes": trans,
        "fogo_inicial": {
            "severo": "maduro -> solo_exposto",
            "simples": "maduro -> regeneracao",
        },
    }


def atualizar_especies(av: pd.DataFrame, traits: pd.DataFrame):
    with ESPECIES.open("r", encoding="utf-8") as f:
        data = json.load(f)
    av_idx = {norm_name(r["Species"]): r for _, r in av.iterrows()}
    tr_idx = {norm_name(r["MSW05_Binomial"]): r for _, r in traits.iterrows()}
    n_av = n_tr = 0
    for loc in data.get("locais", {}).values():
        for s in loc.get("especies", []):
            b = binomial(s.get("nome"))
            key = norm_name(s.get("nome"))
            a = av_idx.get(b)
            if a is None:
                a = av_idx.get(key)
            if a is not None and not pd.isna(a.get("Mass")):
                s["avonet"] = {
                    "mass_g": float(a["Mass"]),
                    "wing_mm": float(a["WingLen"]) if not pd.isna(a["WingLen"]) else None,
                    "tail_mm": float(a["TailLen"]) if not pd.isna(a["TailLen"]) else None,
                    "tarsus_mm": float(a["TarsusLen"]) if not pd.isna(a["TarsusLen"]) else None,
                    "beak_mm": float(a["BeakLen"]) if not pd.isna(a["BeakLen"]) else None,
                    "hwi": float(a["HWI"]) if not pd.isna(a["HWI"]) else None,
                    "habitat_density": float(a["HabDens"]) if not pd.isna(a["HabDens"]) else None,
                    "range_km2": float(a["RangeSize"]) if not pd.isna(a["RangeSize"]) else None,
                    "cent_lat": float(a["CentLat"]) if not pd.isna(a["CentLat"]) else None,
                    "habitat": str(a["Habitat"]) if not pd.isna(a["Habitat"]) else "Unknown",
                    "migration": str(a["Migration"]) if not pd.isna(a["Migration"]) else "Unknown",
                    "trophic_level": str(a["TrofLev"]) if not pd.isna(a["TrofLev"]) else "Unknown",
                    "trophic_niche": str(a["TrofNiche"]) if not pd.isna(a["TrofNiche"]) else "Unknown",
                    "lifestyle": str(a["Lifestyle"]) if not pd.isna(a["Lifestyle"]) else "Unknown",
                    "order": str(a["Order_av"]) if not pd.isna(a["Order_av"]) else None,
                    "family": str(a["Family_av"]) if not pd.isna(a["Family_av"]) else None,
                }
                n_av += 1
            t = tr_idx.get(b)
            if t is None:
                t = tr_idx.get(key)
            if t is not None:
                s["pantheria"] = {
                    k: (float(t[k]) if not pd.isna(t[k]) else None)
                    for k in ["ln_mass", "ln_litter", "ln_ibi", "ln_mat", "ln_long",
                              "ln_neo", "ln_dens", "ln_home", "ln_disp",
                              "trof", "hab_breadth", "terrestriality"]
                }
                n_tr += 1
    with ESPECIES.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    return n_av, n_tr


def main():
    baixar_avonet()
    fid = carregar_fid()
    av = carregar_avonet()

    print("Ajustando FID v2...")
    fid_v2 = ajustar_fid(fid, av)
    print("  R2 CV:", round(fid_v2["metricas"]["r2_cv"], 4),
          "| grupo espécie:", round(fid_v2["metricas"]["r2_cv_especies"], 4))

    print("Ajustando dispersão PanTHERIA...")
    disp = ajustar_dispersao()
    print("  R2 CV:", round(disp["metricas"]["r2_cv"], 4), "n=", disp["metricas"]["n"])

    print("Ajustando IPM (longevidade, maturidade, IBI)...")
    vital_feats = ["ln_mass", "trof", "hab_breadth", "terrestriality"]
    ipm = {
        "classes": 5,
        "tamanhos_rel": [0.10, 0.30, 0.60, 0.90, 1.00],
        "descricao": "IPM determinístico de 5 classes de tamanho; sobrevivência, crescimento e fecundidade derivados de PanTHERIA; fogo inicial por classe.",
        "ln_longevidade": ajustar_vital("ln_long", vital_feats),
        "ln_maturidade": ajustar_vital("ln_mat", vital_feats),
        "ln_ibi": ajustar_vital("ln_ibi", vital_feats),
        "formula": {
            "sobrevivencia": "s_i = exp(-1/(longevidade*(0.4+0.6*z_i)))",
            "crescimento": "g_i = 1/max(1,maturidade/4) para i<4",
            "fecundidade": "f_adulto = (ninhada*sobrevivencia_da_ninhada)/max(1,IBI)",
            "fogo": "s_i_fogo = escape_i^(1+sevP), com FID previsto para a massa da classe",
        },
    }
    for k in ["ln_longevidade", "ln_maturidade", "ln_ibi"]:
        print("  ", k, "R2 CV:", round(ipm[k]["metricas"]["r2_cv"], 4),
              "n=", ipm[k]["metricas"]["n"])

    print("Ajustando fogo hierárquico por UF...")
    hier = ajustar_fogo_hier()
    print("  R2 treino:", round(hier["metricas"]["r2_treino"], 4),
          "| deixando UF fora:", round(hier["metricas"]["r2_uf_cv"], 4))

    print("Calculando recorrência observada...")
    rec = recorrencia_observada()

    with MODELOS.open("r", encoding="utf-8") as f:
        md = json.load(f)
    md["fuga_aves_v2"] = fid_v2
    md["dispersao_mamiferos"] = disp
    md["ipm"] = ipm
    md["fogo_uf_hier"] = hier
    md["recorrencia_observada"] = rec
    md["markov"] = markov(md.get("sucessao", {}))
    md["predador_presa"] = {
        "forma": "Holling tipo II: f = N_presas/(N_presas+K)",
        "K": "mediana da densidade das presas da comunidade (PanTHERIA/GBIF)",
        "descricao": "Sem censo de presas, N_presas e K usam densidades alométricas PanTHERIA e registros GBIF como proxy relativo. Não é um ajuste a consumo observado.",
        "fonte": ["PanTHERIA (densidade)", "GBIF (registros relativos)"],
    }
    md["meta"]["gerado"] = pd.Timestamp.now().strftime("%Y-%m-%d %H:%M")
    md["meta"]["fontes"] = list(dict.fromkeys(md["meta"].get("fontes", []) + [
        "AVONET (Tobias et al. 2022) para traços de aves",
        "PanTHERIA (ln_disp, longevidade, maturidade, IBI)",
        "Modelo hierárquico por UF (INPE + NASA POWER)",
    ]))
    su = md.setdefault("sucessao", {}).setdefault("parametros", {})
    su["fogo_recorrencia_anos"] = None
    su["fogo_recorrencia_obs"] = "não imposta na projeção; recorrência observada por UF em recorrencia_observada"
    su["fogo_projecao"] = "fogo inicial único; sem recorrência futura imposta"
    with MODELOS.open("w", encoding="utf-8") as f:
        json.dump(md, f, ensure_ascii=False, indent=1)

    print("Atualizando traços em amazonia_especies.json...")
    traits = pd.read_csv(TREINO / "traits_mamiferos.csv")
    n_av, n_tr = atualizar_especies(av, traits)
    print("  espécies com AVONET:", n_av, "| com PanTHERIA:", n_tr)

    lines = []
    lines.append("DataForge — modelos avançados da Amazônia")
    lines.append("Gerado em " + md["meta"]["gerado"])
    lines.append("")
    lines.append("FID v2 (Bulla + AVONET)")
    lines.append("  R2 treino: %.4f" % fid_v2["metricas"]["r2_treino"])
    lines.append("  R2 CV: %.4f ± %.4f" % (fid_v2["metricas"]["r2_cv"], fid_v2["metricas"]["r2_cv_dp"]))
    lines.append("  R2 CV por espécie: %.4f" % fid_v2["metricas"]["r2_cv_especies"])
    lines.append("  n=%d, espécies=%d, com AVONET=%d" % (
        fid_v2["metricas"]["n"], fid_v2["metricas"]["n_especies"], fid_v2["metricas"]["n_avonet"]))
    lines.append("  Referência Bulla: R2 CV 0.3647; ganho: %+.4f" % (
        fid_v2["metricas"]["r2_cv"] - 0.3647))
    lines.append("")
    lines.append("Dispersão de mamíferos (PanTHERIA)")
    lines.append("  R2 treino: %.4f | R2 CV: %.4f | n=%d" % (
        disp["metricas"]["r2_treino"], disp["metricas"]["r2_cv"], disp["metricas"]["n"]))
    lines.append("")
    lines.append("IPM — taxas vitais (PanTHERIA)")
    for k in ["ln_longevidade", "ln_maturidade", "ln_ibi"]:
        v = ipm[k]
        lines.append("  %-16s R2 treino %.4f | R2 CV %.4f | n=%d" % (
            k, v["metricas"]["r2_treino"], v["metricas"]["r2_cv"], v["metricas"]["n"]))
    lines.append("")
    lines.append("Fogo hierárquico por UF")
    lines.append("  R2 treino: %.4f | R2 deixando UF fora: %.4f | n=%d | UFs=%d" % (
        hier["metricas"]["r2_treino"], hier["metricas"]["r2_uf_cv"],
        hier["metricas"]["n"], hier["metricas"]["n_uf"]))
    lines.append("  sigma_u=%.4f | sigma_e=%.4f" % (hier["sigma_u"], hier["sigma_e"]))
    lines.append("")
    lines.append("Recorrência observada (meses severos por UF)")
    for uf, v in rec["por_uf"].items():
        lines.append("  %s: n=%s mediana=%s anos p25=%s p75=%s risco10=%s" % (
            uf, v["n"], v["mediana_anos"], v["p25_anos"], v["p75_anos"], v["risco10"]))
    lines.append("")
    lines.append("Nenhum submodelo usa Math.random/np.random; folds com seed fixa.")
    RELATORIO.write_text("\n".join(lines), encoding="utf-8")
    print("Relatório:", RELATORIO)
    print("OK")


if __name__ == "__main__":
    main()

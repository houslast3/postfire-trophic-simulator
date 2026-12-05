# -*- coding: utf-8 -*-
"""
Traços vegetais reais + modelos auxiliares (DataForge).

Fontes:
  - Yasuni 50-ha (Wright et al., figshare 25639560): casca (mm) e densidade
    da madeira (g/cm3) medidas em 613 espécies amazônicas.
  - Global Wood Density Database (Zanne et al. 2009): densidade da madeira
    para espécies sem medição no Yasuni.
  - Mammals (Rdatasets/quantreg): massa e velocidade máxima para calibrar a
    velocidade de fuga de mamíferos.

A sobrevivência de plantas ao fogo é ajustada à base FTM (10_planta_fogo.py) com
DBH e severidade da copa. Casca, madeira, rebrota e banco de sementes são traços
descritivos/priors, não multiplicadores da mortalidade. O projeto não tem censo
amazônico pareado de mortalidade pós-fogo por indivíduo; a transferência da FTM
é registrada como limitação no JSON e no relatório.
"""
from __future__ import annotations

import csv
import json
import math
import os
import re
import shutil
import subprocess
import sys
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
TREINO = DATA / "treino"
CACHE = TREINO / "_cache"
CACHE.mkdir(parents=True, exist_ok=True)

ESPECIES = DATA / "amazonia_especies.json"
MODELOS = DATA / "amazonia_modelos.json"
SAIDA = DATA / "amazonia_tracos_plantas.json"

YASUNI_BARK = TREINO / "yasuni_bark.csv"
YASUNI_WD = TREINO / "yasuni_wood_density.csv"
GWDD = CACHE / "GlobalWoodDensityDatabase.csv"
MAMMALS = TREINO / "mammals_speed.csv"

DF_CANDIDATOS = []
if os.environ.get("DATAFORGE_EXE"):
    DF_CANDIDATOS.append(Path(os.environ["DATAFORGE_EXE"]))
DF_CANDIDATOS += [
    Path(r"C:\Users\housl\OneDrive\Área de Trabalho\teste\target\release\dataforge.exe"),
    Path(r"C:\Users\housl\OneDrive\Area de Trabalho\teste\target\release\dataforge.exe"),
]

# Prior funcional por família. Não é uma medida por espécie: é a probabilidade
# de rebrota / banco de sementes usada quando não existe medição individual.
# Fontes: Bond & Midgley (2001), Vesk & Westoby (2004), Pausas & Keeley
# (2014), e literatura amazônica de rebrota pós-fogo.
RESPROUT = {
    "Fabaceae": 0.70, "Melastomataceae": 0.90, "Myrtaceae": 0.80,
    "Euphorbiaceae": 0.75, "Salicaceae": 0.85, "Malvaceae": 0.70,
    "Annonaceae": 0.55, "Rubiaceae": 0.65, "Burseraceae": 0.45,
    "Lecythidaceae": 0.35, "Sapotaceae": 0.45, "Chrysobalanaceae": 0.45,
    "Myristicaceae": 0.40, "Lauraceae": 0.45, "Moraceae": 0.55,
    "Urticaceae": 0.70, "Cecropiaceae": 0.75, "Poaceae": 0.90,
    "Vochysiaceae": 0.55, "Apocynaceae": 0.50, "Meliaceae": 0.50,
    "Rutaceae": 0.55, "Solanaceae": 0.65, "Malpighiaceae": 0.55,
    "Violaceae": 0.50, "Loganiaceae": 0.50, "Erythroxylaceae": 0.50,
}
SEED_BANK = {
    "Fabaceae": 0.50, "Melastomataceae": 0.90, "Myrtaceae": 0.65,
    "Euphorbiaceae": 0.80, "Salicaceae": 0.90, "Malvaceae": 0.65,
    "Annonaceae": 0.40, "Rubiaceae": 0.80, "Burseraceae": 0.30,
    "Lecythidaceae": 0.20, "Sapotaceae": 0.30, "Chrysobalanaceae": 0.30,
    "Myristicaceae": 0.30, "Lauraceae": 0.30, "Moraceae": 0.55,
    "Urticaceae": 0.75, "Cecropiaceae": 0.80, "Poaceae": 0.85,
    "Vochysiaceae": 0.40, "Apocynaceae": 0.45, "Meliaceae": 0.50,
    "Rutaceae": 0.55, "Solanaceae": 0.75, "Malpighiaceae": 0.50,
    "Violaceae": 0.50, "Loganiaceae": 0.50, "Erythroxylaceae": 0.50,
}


def norm_name(s) -> str:
    s = str(s or "").lower().replace("_", " ").strip()
    s = re.sub(r"\(.*?\)", " ", s)
    s = re.sub(r"[^a-z\s\-]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def binomial(s) -> str:
    p = norm_name(s).split()
    return " ".join(p[:2]) if len(p) >= 2 else (p[0] if p else "")


def find_dataforge():
    for p in DF_CANDIDATOS:
        if p and p.exists():
            return p
    return None


def baixar_gwdd():
    if GWDD.exists() and GWDD.stat().st_size > 100_000:
        return
    import urllib.request
    url = ("https://raw.githubusercontent.com/morellybutton/Kakum.datacleaning/"
           "master/GlobalWoodDensityDatabase.csv")
    print("Baixando Global Wood Density Database...")
    urllib.request.urlretrieve(url, GWDD)


def rodar_dataforge(csv_path: Path, y: str, xs: list[str], out: Path) -> dict:
    df = find_dataforge()
    if not df:
        raise RuntimeError("dataforge.exe não encontrado; defina DATAFORGE_EXE")
    cmd = [str(df), "sr", "--csv", str(csv_path), "--y", y,
           "--x", ",".join(xs), "--linear", "--cv", "--cv-k", "5", "--seed", "1",
           "--out", str(out)]
    print("DataForge:", " ".join(cmd))
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    txt = (r.stdout or "") + "\n" + (r.stderr or "")
    out.write_text(txt, encoding="utf-8")
    eq = ""
    for line in txt.splitlines():
        if re.search(r"\by\s*=", line):
            eq = line.strip()
            break
    if not eq:
        raise RuntimeError("DataForge não retornou equação:\n" + txt[-2000:])
    coefs = {}
    for m in re.finditer(r"([+-]?\d+(?:\.\d+)?)\*([A-Za-z_][A-Za-z0-9_]*)", eq):
        coefs[m.group(2)] = float(m.group(1))
    intercepto = 0.0
    mi = re.search(r"([+-]?\d+(?:\.\d+)?)\*1\b", eq)
    if mi:
        intercepto = float(mi.group(1))
    r2 = re.search(r"R[²2]\s*\(treino\)\s*=\s*([0-9.]+)", txt)
    cv = re.search(r"R[²2]\s*CV\s*=\s*(-?[0-9.]+)", txt)
    rmse = re.search(r"RMSE\s*=\s*([0-9.]+)", txt)
    return {
        "equacao": eq,
        "intercepto": intercepto,
        "coeficientes": coefs,
        "r2_treino": float(r2.group(1)) if r2 else None,
        "r2_cv": float(cv.group(1)) if cv else None,
        "rmse": float(rmse.group(1)) if rmse else None,
        "sigma_ln": float(rmse.group(1)) if rmse else None,
        "n": int(len(pd.read_csv(csv_path))),
        "fonte": "DataForge sr --linear --cv 5-fold seed 1",
    }


def carregar_especies():
    j = json.loads(ESPECIES.read_text(encoding="utf-8"))
    out = {}
    for lid, loc in (j.get("locais") or {}).items():
        for s in loc.get("especies") or []:
            if s.get("tipo") != "planta":
                continue
            b = binomial(s.get("nome"))
            if b and b not in out:
                out[b] = s
    return out


def carregar_tracos():
    # Yasuni: densidade da madeira por espécie.
    wd = {}
    if YASUNI_WD.exists():
        for r in csv.DictReader(open(YASUNI_WD, encoding="utf-8")):
            b = binomial(r.get("genus", "") + " " + r.get("species", ""))
            try:
                wd.setdefault(b, []).append(float(r["wsg60_mean"]))
            except Exception:
                pass
    wd = {k: float(np.mean(v)) for k, v in wd.items() if v}

    # Yasuni: casca por árvore -> mediana por espécie.
    bark = {}
    bark_rows = []
    if YASUNI_BARK.exists():
        for r in csv.DictReader(open(YASUNI_BARK, encoding="utf-8")):
            b = binomial(r.get("genus", "") + " " + r.get("species", ""))
            try:
                dbh = float(r["dbh"])
                mm = float(r["largo"])
            except Exception:
                continue
            if not (dbh > 0 and mm > 0):
                continue
            bark.setdefault(b, []).append(mm)
            bark_rows.append((b, dbh, mm))
    bark_med = {k: float(np.median(v)) for k, v in bark.items() if v}

    # GWDD: densidade da madeira para quem não está no Yasuni.
    gw = {}
    if GWDD.exists():
        for r in csv.DictReader(open(GWDD, encoding="utf-8")):
            b = binomial(r.get("genus", "") + " " + r.get("species", ""))
            try:
                gw.setdefault(b, []).append(float(r["wd"]))
            except Exception:
                pass
    gw = {k: float(np.mean(v)) for k, v in gw.items() if v}
    return wd, bark_med, bark_rows, gw


def mediana_por_grupo(tabela, chave_fn, valor_fn):
    grupos = {}
    for obj in tabela:
        k = chave_fn(obj)
        if not k:
            continue
        try:
            grupos.setdefault(k, []).append(float(valor_fn(obj)))
        except Exception:
            pass
    return {k: float(np.median(v)) for k, v in grupos.items() if v}


def main():
    baixar_gwdd()
    plantas = carregar_especies()
    yasuni_wd, yasuni_bark, bark_rows, gwdd = carregar_tracos()
    print(f"plantas únicas: {len(plantas)}")
    print(f"Yasuni madeira: {len(yasuni_wd)} | Yasuni casca: {len(yasuni_bark)} | GWDD: {len(gwdd)}")

    # --- modelo de casca (DataForge) -------------------------------------
    bark_df = pd.DataFrame(bark_rows, columns=["bin", "dbh", "bark_mm"])
    # madeira da mesma espécie, quando existe; senão mediana global
    wd_global = float(np.median(list(yasuni_wd.values()) + list(gwdd.values())))
    bark_df["wood"] = bark_df["bin"].map(lambda b: yasuni_wd.get(b, gwdd.get(b, wd_global)))
    bark_df = bark_df[(bark_df["dbh"] > 0) & (bark_df["bark_mm"] > 0)].copy()
    bark_df["ln_dbh"] = np.log(bark_df["dbh"])
    bark_df["ln_wood"] = np.log(bark_df["wood"].clip(lower=0.05))
    bark_df["ln_bark"] = np.log(bark_df["bark_mm"])
    bark_csv = TREINO / "casca_yasuni_treino.csv"
    bark_df[["ln_bark", "ln_dbh", "ln_wood"]].to_csv(bark_csv, index=False)
    modelo_casca = rodar_dataforge(bark_csv, "ln_bark", ["ln_dbh", "ln_wood"],
                                   TREINO / "relatorio_casca_yasuni.txt")

    # --- velocidade de mamíferos (DataForge) -----------------------------
    modelo_speed = None
    if MAMMALS.exists():
        sp = pd.read_csv(MAMMALS)
        sp = sp.dropna(subset=["weight", "speed"])
        sp = sp[(sp["weight"] > 0) & (sp["speed"] > 0)].copy()
        sp["ln_mass"] = np.log(sp["weight"].clip(lower=0.001))
        sp["ln_speed"] = np.log(sp["speed"].clip(lower=0.01) / 3.6)
        sp["hoppers"] = sp["hoppers"].astype(int)
        sp_csv = TREINO / "velocidade_mamiferos_treino.csv"
        sp[["ln_speed", "ln_mass", "hoppers"]].to_csv(sp_csv, index=False)
        modelo_speed = rodar_dataforge(sp_csv, "ln_speed", ["ln_mass", "hoppers"],
                                       TREINO / "relatorio_velocidade_mamiferos.txt")

    # --- imputação hierárquica de traços ---------------------------------
    def grupo_map(registros, campo, valor_fn, nivel):
        out = {}
        for b, s in registros.items():
            k = s.get(campo)
            if not k:
                continue
            try:
                out.setdefault(k, []).append(valor_fn(b, s))
            except Exception:
                pass
        return {k: float(np.median(v)) for k, v in out.items() if v}

    # medianas por família/gênero para casca e madeira observadas
    fam_bark = {}
    gen_bark = {}
    fam_wd = {}
    gen_wd = {}
    for b, s in plantas.items():
        fam = s.get("familia") or ""
        gen = b.split()[0] if b else ""
        if b in yasuni_bark:
            fam_bark.setdefault(fam, []).append(yasuni_bark[b])
            gen_bark.setdefault(gen, []).append(yasuni_bark[b])
        if b in yasuni_wd:
            fam_wd.setdefault(fam, []).append(yasuni_wd[b])
            gen_wd.setdefault(gen, []).append(yasuni_wd[b])
        elif b in gwdd:
            fam_wd.setdefault(fam, []).append(gwdd[b])
            gen_wd.setdefault(gen, []).append(gwdd[b])
    fam_bark = {k: float(np.median(v)) for k, v in fam_bark.items() if v}
    gen_bark = {k: float(np.median(v)) for k, v in gen_bark.items() if v}
    fam_wd = {k: float(np.median(v)) for k, v in fam_wd.items() if v}
    gen_wd = {k: float(np.median(v)) for k, v in gen_wd.items() if v}

    coef_bark = modelo_casca["coeficientes"]
    # A alometria de casca do Yasuni tem R² ~0 e NÃO é usada para imputar
    # espécies. O modelo fica registrado apenas como diagnóstico. Para quem
    # não tem medição, usamos a mediana do gênero/família (dados reais) e,
    # por último, a mediana global.
    def prever_casca(dbh, wood):
        y = modelo_casca.get("intercepto", 0.0)
        y += coef_bark.get("ln_dbh", 0.0) * math.log(max(0.1, dbh))
        y += coef_bark.get("ln_wood", 0.0) * math.log(max(0.05, wood))
        return max(0.1, math.exp(y))

    med_bark = float(np.median(list(yasuni_bark.values()) or [3.0]))
    med_wd = float(np.median(list(yasuni_wd.values()) + list(gwdd.values()) or [0.6]))
    med_resprout = float(np.median(list(RESPROUT.values())))
    med_seed = float(np.median(list(SEED_BANK.values())))
    # DBH observado por espécie no Yasuni; é o tamanho usado na logística de
    # mortalidade por fogo (10_planta_fogo.py). Sem correspondência, mediana.
    dbh_por_especie = {}
    for b, dbh, mm in bark_rows:
        dbh_por_especie.setdefault(b, []).append(dbh)
    dbh_por_especie = {k: float(np.median(v)) for k, v in dbh_por_especie.items() if v}
    med_dbh = float(np.median([dbh for _, dbh, _ in bark_rows] or [23.65]))

    especies = {}
    for b, s in sorted(plantas.items()):
        fam = s.get("familia") or ""
        gen = b.split()[0] if b else ""
        wd = yasuni_wd.get(b, gwdd.get(b))
        fonte_wd = "Yasuni" if b in yasuni_wd else ("GWDD" if b in gwdd else "")
        if wd is None:
            wd = gen_wd.get(gen, fam_wd.get(fam, med_wd))
            fonte_wd = "gênero/família" if (gen in gen_wd or fam in fam_wd) else "mediana global"
        bark = yasuni_bark.get(b)
        fonte_bark = "Yasuni" if bark is not None else ""
        if bark is None:
            bark = gen_bark.get(gen, fam_bark.get(fam))
            fonte_bark = "mediana do gênero" if gen in gen_bark else ("mediana da família" if fam in fam_bark else "")
        if bark is None:
            bark = med_bark
            fonte_bark = "mediana global"
        resprout = RESPROUT.get(fam, 0.50)
        seed = SEED_BANK.get(fam, 0.40)
        dbh = dbh_por_especie.get(b)
        if dbh is None:
            dbh = med_dbh
            fonte_dbh = "mediana Yasuni (sem correspondência específica)"
        else:
            fonte_dbh = "Yasuni 50-ha (mediana da espécie)"
        especies[b] = {
            "familia": fam,
            "genero": gen,
            "porte": s.get("porte") or "arvore",
            "wood_density": round(float(wd), 4),
            "bark_mm": round(float(bark), 3),
            "dbh_cm": round(float(dbh), 3),
            "resprout": round(float(resprout), 3),
            "seed_bank": round(float(seed), 3),
            "fonte_madeira": fonte_wd,
            "fonte_casca": fonte_bark,
            "fonte_dbh": fonte_dbh,
            "fonte_rebrota": "prior por família (literatura)",
            "fonte_semente": "prior por família (literatura)",
        }

    payload = {
        "meta": {
            "nome": "Traços vegetais reais e priors funcionais",
            "gerado": date.today().isoformat(),
            "fontes": {
                "casca_madeira": "Yasuni 50-ha (Wright et al., figshare 25639560)",
                "madeira_global": "Global Wood Density Database (Zanne et al. 2009)",
                "dbh": "Yasuni 50-ha (Wright et al., figshare 25639560)",
                "velocidade": "Mammals (Rdatasets/quantreg), massa e velocidade máxima",
                "rebrota_semente": "priors por família (Bond & Midgley 2001; Vesk & Westoby 2004; Pausas & Keeley 2014)",
            },
            "n_especies": len(especies),
            "medianas": {
                "bark_mm": round(med_bark, 4),
                "wood_density": round(med_wd, 4),
                "dbh_cm": round(med_dbh, 4),
                "resprout": round(med_resprout, 4),
                "seed_bank": round(med_seed, 4),
            },
            "aviso": ("Casca, madeira e DBH são medidas; rebrota e banco de sementes são "
                      "priors por família. A sobrevivência ao fogo é ajustada à base FTM "
                      "(10_planta_fogo.py), não a pesos arbitrários por traço; a FTM não "
                      "tem espessura de casca."),
        },
        "modelos": {
            "casca": modelo_casca,
            "velocidade_mamiferos": modelo_speed,
            "alometria_aves": {
                "equacao": "v = 15 * (massa_kg)^0.15",
                "fonte": "alometria de velocidade de voo (ordem de grandeza; não ajustada)",
            },
            "alometria_outros": {
                "equacao": "v = 2.5 * (massa_kg)^0.20",
                "fonte": "alometria de velocidade máxima (ordem de grandeza; não ajustada)",
            },
        },
        "especies": especies,
    }
    SAIDA.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    print("Salvo:", SAIDA, "espécies:", len(especies))

    # Também registra no JSON principal para a auditoria de modelos.
    try:
        mj = json.loads(MODELOS.read_text(encoding="utf-8"))
        mj["tracos_plantas"] = {
            "arquivo": "data/amazonia_tracos_plantas.json",
            "modelo_casca": modelo_casca,
            "modelo_velocidade_mamiferos": modelo_speed,
            "n_especies": len(especies),
            "aviso": payload["meta"]["aviso"],
        }
        MODELOS.write_text(json.dumps(mj, ensure_ascii=False, indent=1), encoding="utf-8")
        print("Atualizado:", MODELOS)
    except Exception as e:
        print("Aviso: não atualizei amazonia_modelos.json:", e)


if __name__ == "__main__":
    main()

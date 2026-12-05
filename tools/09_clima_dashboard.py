#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Integra o modelo climático do dashboard ao projeto.

O dashboard usa 40 features de chuva (x0..x39). As equações de chuva já são
idênticas ao chuva_v5.json; o que faltava era reproduzir makeXRain() e usar a
climatologia/anomalias da estação mais próxima.

Além das 10 estações do dashboard, criamos uma estação para cada uma das 51
localidades amazônicas. A climatologia local vem do NASA POWER já usado no
projeto; as features diárias vêm da média histórica dos 8 dias anteriores ao
início do mês (2010-2024). Assim o modelo é o mesmo do dashboard, mas alimentado
com clima local em vez de uma estação do Nordeste distante.
"""
from __future__ import annotations

import json
import math
import os
import shutil
from datetime import date, timedelta
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
DASH = None
for p in (Path(os.environ.get("USERPROFILE", "")) / "OneDrive").glob("*"):
    cand = p / "ESTUDOS 4" / "aaa" / "dashboard" / "data"
    if cand.is_dir():
        DASH = cand
        break
if DASH is None:
    raise SystemExit("dashboard/data não encontrado")

RAW = DATA / "dashboard"
RAW.mkdir(parents=True, exist_ok=True)
for name in ["clima.json", "anomalias.json", "estacoes.json", "perfis.json", "meta.json"]:
    shutil.copy2(DASH / name, RAW / name)


def load(name):
    with open(DASH / name, encoding="utf-8") as f:
        return json.load(f)


def dewpoint(t, rh):
    """Ponto de orvalho (Magnus). t em °C, rh em %."""
    t = float(t)
    rh = max(1.0, min(100.0, float(rh)))
    a, b = 17.62, 243.12
    g = math.log(rh / 100.0) + (a * t) / (b + t)
    return (b * g) / (a - g)


def vpd(t, rh):
    """VPD em kPa (Magnus/Tetens)."""
    t = float(t)
    rh = max(1.0, min(100.0, float(rh)))
    es = 0.6108 * math.exp((17.27 * t) / (t + 237.3))
    return max(0.0, es * (1.0 - rh / 100.0))


def prev_month(m):
    return 12 if int(m) == 1 else int(m) - 1


def safe(x, default=0.0):
    try:
        v = float(x)
        return v if math.isfinite(v) else default
    except Exception:
        return default


def daily_window(df, target_month):
    """Médias por lag (0..7) dos 8 dias anteriores ao mês alvo.

    lag 0 = último dia do mês anterior; lag 7 = oito dias antes.
    """
    years = sorted(df["data"].dt.year.unique())
    acc = [dict() for _ in range(8)]
    for y in years:
        first = date(int(y), int(target_month), 1)
        days = [first - timedelta(days=k + 1) for k in range(8)]
        for lag, d in enumerate(days):
            row = df[df["data"].dt.date == d]
            if row.empty:
                continue
            r = row.iloc[0]
            acc[lag].setdefault("n", 0)
            acc[lag]["n"] += 1
            for k in ["chuva_mm", "tmax", "tmin", "tmed", "ur", "vento_kmh", "vento_dir", "et0"]:
                acc[lag][k] = acc[lag].get(k, 0.0) + safe(r.get(k))
    out = []
    for lag in range(8):
        a = acc[lag]
        n = max(1, int(a.get("n", 1)))
        vals = {k: a.get(k, 0.0) / n for k in ["chuva_mm", "tmax", "tmin", "tmed", "ur", "vento_kmh", "vento_dir", "et0"]}
        out.append(vals)
    return out


def main():
    locais_doc = json.load(open(DATA / "amazonia_locais.json", encoding="utf-8"))
    locais = locais_doc["locais"]
    dash_clima = load("clima.json")
    dash_anom = load("anomalias.json")
    dash_est = load("estacoes.json")
    dash_meta = load("meta.json")
    perfis = load("perfis.json")

    diario_df = pd.read_csv(DATA / "treino" / "clima_localidade_diario.csv", parse_dates=["data"])
    diario_df["local_id"] = diario_df["local_id"].astype(str)

    estacoes = [dict(e) for e in dash_est]
    clima = dict(dash_clima)
    anomalias = dict(dash_anom)
    diario = {}

    # Esta estação local é a chave usada por makeXRain().
    for idx, (lid, loc) in enumerate(sorted(locais.items())):
        nome = str(lid)
        estacoes.append({
            "id": 1000 + idx,
            "nome": nome,
            "lat": safe(loc.get("lat")),
            "lon": safe(loc.get("lon")),
            "fonte": "NASA POWER 2010-2024 + climatologia local",
        })
        cl = loc.get("clima") or {}
        c_local = {}
        a_local = {}
        for m in range(1, 13):
            c = cl.get(str(m)) or {}
            p = safe(c.get("p_chuva"), 0.1)
            mm = safe(c.get("chuva_mm"), 0.1)
            c_local[str(m)] = {
                "p": p,
                "mm": mm,
                "mm_chuva": safe(c.get("mm_chuva"), max(0.1, mm)),
                "h_chuva": safe(c.get("horas_chuva"), 2.0),
            }
            a_local[f"{nome}|{m:02d}|orvalho_medio_c"] = safe(c.get("orvalho"))
            a_local[f"{nome}|{m:02d}|pressao_msl_media_hpa"] = 1010.0
            a_local[f"{nome}|{m:02d}|umidade_media_pct"] = safe(c.get("ur"))
        clima[nome] = c_local
        anomalias.update(a_local)

        df = diario_df[diario_df["local_id"] == lid].copy()
        if df.empty:
            continue
        df = df.sort_values("data")
        diario[nome] = {}
        for m in range(1, 13):
            pm = prev_month(m)
            cp = cl.get(str(pm)) or {}
            p_chuva = safe(cp.get("p_chuva"), 0.1)
            mm_chuva = max(0.1, safe(cp.get("mm_chuva"), 1.0))
            horas_chuva = max(0.0, safe(cp.get("horas_chuva"), 2.0))
            ur_min = safe(cp.get("ur_min"), 60.0)
            ur_max = safe(cp.get("ur_max"), 100.0)
            rows = []
            for day in daily_window(df, m):
                tmed = safe(day.get("tmed"), 26.0)
                ur = safe(day.get("ur"), 80.0)
                tmax = safe(day.get("tmax"), tmed + 2.0)
                tmin = safe(day.get("tmin"), tmed - 2.0)
                chuva = max(0.0, safe(day.get("chuva_mm")))
                orv = dewpoint(tmed, ur)
                rad = max(0.0, safe(day.get("et0"), 3.0) * 2.45)
                dirv = safe(day.get("vento_dir"))
                h_chuva = 0.0
                if chuva >= 0.1:
                    h_chuva = min(24.0, horas_chuva * chuva / mm_chuva)
                rows.append({
                    "umidade_media_pct": ur,
                    "umidade_min_pct": max(0.0, ur - (ur_max - ur_min) / 2.0),
                    "umidade_max_pct": min(100.0, ur + (ur_max - ur_min) / 2.0),
                    "orvalho_medio_c": orv,
                    "depressao_orvalho": max(0.0, tmed - orv),
                    "nuvem_media_pct": max(0.0, min(100.0, 100.0 - 5.0 * (tmax - tmin))),
                    "et0_mm": max(0.0, safe(day.get("et0"))),
                    "chuva_mm_dia": chuva,
                    "chuva_horas_dia": h_chuva,
                    "pressao_msl_media_hpa": 1010.0,
                    "vento_media_kmh": max(0.0, safe(day.get("vento_kmh"))),
                    "radiacao_mj_m2": rad,
                    "temp_amplitude_c": max(0.0, tmax - tmin),
                    "soil_moisture": max(0.05, min(0.60, 0.12 + 0.42 * p_chuva)),
                    "blh_max": 800.0 + 25.0 * (tmax - 25.0),
                    "vpd_mean": vpd(tmed, ur),
                    "rad_direta_mj_m2": 0.55 * rad,
                    "rad_difusa_mj_m2": 0.45 * rad,
                    "vento_dir_sin": math.sin(math.radians(dirv)),
                    "vento_dir_cos": math.cos(math.radians(dirv)),
                    "rajada_max_kmh": 1.4 * max(0.0, safe(day.get("vento_kmh"))),
                })
            diario[nome][str(m)] = rows

    out = {
        "meta": {
            "nome": "Clima do dashboard + climatologia local amazônica",
            "modelo": "makeXRain() do dashboard (40 features, equações chuva v5)",
            "estacoes_dashboard": len(dash_est),
            "estacoes_locais": len(locais),
            "fonte_dashboard": str(DASH),
            "fonte_local": "NASA POWER diário 2010-2024 (51 localidades)",
            "aviso": "A pressão média foi fixada em 1010 hPa porque a base local diária não traz pressão; o dashboard usa pressão observada. As demais features vêm de dados locais.",
            "meta_dashboard": dash_meta,
        },
        "estacoes": estacoes,
        "clima": clima,
        "anomalias": anomalias,
        "diario": diario,
        "perfis": perfis,
    }
    with open(DATA / "amazonia_clima.json", "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print("ok", DATA / "amazonia_clima.json", len(estacoes), "estacoes", len(diario), "diario")


if __name__ == "__main__":
    main()

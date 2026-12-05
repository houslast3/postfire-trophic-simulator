# -*- coding: utf-8 -*-
"""ETo de Hargreaves-Samani com radiação extraterrestre (FAO-56).

A versão anterior multiplicava apenas por 0,408, sem o termo de radiação
extraterrestre, o que subestimava a ETo em cerca de 30x. A fórmula abaixo
devolve mm/dia e usa a latitude e o dia do ano de cada observação.
"""
from __future__ import annotations

import numpy as np

GSC = 0.0820  # MJ m-2 min-1


def hargreaves_et0(dates, lat_deg, tmax, tmin, tmed):
    """Calcula ETo (mm/dia) para vetores/Series de mesma dimensão."""
    import pandas as pd

    # Aceita Series datetime64 e strings ISO; a latitude pode ser um escalar
    # (uma localidade) ou um vetor alinhado às datas.
    dts = pd.to_datetime(dates)
    j = (dts.dt.dayofyear if hasattr(dts, 'dt') else dts.dayofyear).to_numpy(dtype=float)
    d = np.asarray(tmax, dtype=float) - np.asarray(tmin, dtype=float)
    phi = np.deg2rad(np.asarray(lat_deg, dtype=float))

    dr = 1.0 + 0.033 * np.cos(2.0 * np.pi * j / 365.0)
    delta = 0.409 * np.sin(2.0 * np.pi * j / 365.0 - 1.39)
    ws = np.arccos(np.clip(-np.tan(phi) * np.tan(delta), -1.0, 1.0))
    ra = ((24.0 * 60.0 / np.pi) * GSC * dr *
          (ws * np.sin(phi) * np.sin(delta) +
           np.cos(phi) * np.cos(delta) * np.sin(ws)))
    ra_mm = np.maximum(ra, 0.0) * 0.408

    et0 = 0.0023 * (np.asarray(tmed, dtype=float) + 17.8) * np.sqrt(np.maximum(d, 0.0)) * ra_mm
    return np.maximum(et0, 0.0)

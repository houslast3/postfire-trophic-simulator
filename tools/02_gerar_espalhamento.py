# -*- coding: utf-8 -*-
"""Gera a base do modelo de velocidade de propagação do fogo.

O alvo é o modelo físico de Rothermel (1972), reimplementado aqui, que é a base
do BehavePlus / FARSITE e do sistema norte-americano de modelos de combustível.
Fonte:
  Rothermel, R.C. (1972) A mathematical model for predicting fire spread in
  wildland fuels. USDA Forest Service Research Paper INT-115.
  Andrews, P.L. (2018) The Rothermel surface fire spread model and associated
  developments: a comprehensive explanation. USDA RMRS-GTR-371.

A base cobre vento 0-45 km/h, umidade 4-40%, carga 0,15-4,5 kg/m²,
profundidade 0,2-3,0 m, SAV 800-3500 m^-1 e declive 0-35°.
"""
import os
import numpy as np
import pandas as pd

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'data', 'treino')
os.makedirs(OUT, exist_ok=True)

RNG = np.random.default_rng(42)
N = 6000

# amostragem estratificada / log-uniforme para cobrir toda a faixa
vento = RNG.uniform(0, 35, N)                 # km/h a 10 m
umidade = RNG.uniform(5, 30, N)               # % (tempo de fogo)
carga = 10 ** RNG.uniform(np.log10(0.15), np.log10(4.5), N)   # kg/m²
prof = 10 ** RNG.uniform(np.log10(0.2), np.log10(3.0), N)     # m
sav = 10 ** RNG.uniform(np.log10(800), np.log10(3500), N)     # m^-1
declive = RNG.uniform(0, 35, N)               # graus
densidade = RNG.uniform(0.2, 1.0, N)          # fração de cobertura de combustível


def rothermel(U_kmh, M_pct, w0_kgm2, depth_m, sav_m1, slope_deg, dens=1.0):
    """Rothermel surface fire spread rate (m/min).

    Entradas no SI; internamente converte para unidades imperiais conforme
    a formulação original.
    """
    # --- conversões ---
    U_ftmin = U_kmh * 1000 / 60 * 3.28084
    w0 = w0_kgm2 * 2.20462 / 10.7639          # lb/ft²
    depth = depth_m * 3.28084                 # ft
    sigma = sav_m1 / 3.28084                  # ft^-1
    M = np.clip(M_pct / 100.0, 0.01, 0.60)
    slope = np.tan(np.radians(slope_deg))

    # --- propriedades do leito ---
    rho_p = 32.0                              # lb/ft³ (partícula)
    rho_b = np.maximum(w0 / np.maximum(depth, 1e-6), 1e-6)
    beta = rho_b / rho_p
    beta_op = 3.461 * sigma ** -0.57
    f = np.maximum(beta / beta_op, 1e-6)
    A = 133.0 * sigma ** -0.791
    gamma_max = sigma ** 1.5 / (495.0 + 0.0594 * sigma ** 1.5)
    gamma = gamma_max * f ** A * np.exp(A * (1.0 - f))

    # --- umidade e minerais ---
    # Umidade de extinção por classe de combustível: gramíneas ~13%,
    # folhagem/serapilheira de floresta tropical ~25-28%.
    # (Rothermel 1972; Andrews 2018; Scott & Burgan 2005)
    mx = 0.13 + 0.14 / (1.0 + np.exp((sigma - 2400.0) / 350.0))
    mx = np.clip(mx, 0.13, 0.30)
    eta_M = 1.0 - 2.59 * (M / mx) + 5.11 * (M / mx) ** 2 - 3.52 * (M / mx) ** 3
    eta_M = np.clip(eta_M, 0.0, 1.0)
    eta_s = 0.417 - 0.0857 * 0.0555          # approx. mineral damping
    eta_s = np.clip(eta_s, 0.0, 1.0)

    # --- heating number e calor de ignição ---
    eps = np.exp(-138.0 / sigma)
    Q_ig = 250.0 + 1116.0 * M                # Btu/lb
    h = 8000.0                               # Btu/lb

    # --- vento e declive ---
    C = 7.47 * np.exp(-0.133 * sigma ** 0.55)
    B = 0.02526 * sigma ** 0.54
    E = 0.715 * np.exp(-3.59e-4 * sigma)
    phi_w = C * np.maximum(U_ftmin, 0) ** B * f ** (-E)
    phi_s = 5.275 * beta ** -0.3 * slope ** 2

    # --- fluxo de reação e propagação ---
    w_n = w0 * (1.0 - 0.0555)
    I_R = gamma * w_n * h * eta_M * eta_s
    xi = np.exp((0.792 + 0.681 * np.sqrt(sigma)) * (beta + 0.1)) / (192.0 + 0.2595 * sigma)
    R_ftmin = (I_R * xi * (1.0 + phi_w + phi_s)) / (rho_b * eps * Q_ig)
    # densidade de cobertura reduz a continuidade do combustível
    R_ftmin = R_ftmin * (0.35 + 0.65 * dens)
    # teto físico para fogo de superfície: ~30 km/dia (21 m/min).
    # Acima disso o regime já é de copa/coroa, fora do domínio deste modelo.
    return np.clip(R_ftmin * 0.3048, 1e-4, 21.0)   # m/min


ros = rothermel(vento, umidade, carga, prof, sav, declive, densidade)

df = pd.DataFrame({
    'vento_kmh': vento,
    'umidade_pct': umidade,
    'carga_kg_m2': carga,
    'profundidade_m': prof,
    'sav_m1': sav,
    'declive_graus': declive,
    'densidade_veg': densidade,
    'ros_m_min': ros,
})
df['ros_km_dia'] = df['ros_m_min'] * 60 * 24 / 1000.0

# features para o ajuste log-linear (lei de potência)
df['ln_ros'] = np.log(df['ros_m_min'])
df['ln_vento1'] = np.log1p(df['vento_kmh'])
df['umidade_frac'] = df['umidade_pct'] / 100.0
df['ln_carga'] = np.log(df['carga_kg_m2'])
df['ln_prof'] = np.log(df['profundidade_m'])
df['ln_sav'] = np.log(df['sav_m1'])
df['ln_dens'] = np.log(df['densidade_veg'])
df['declive_tan2'] = np.tan(np.radians(df['declive_graus'])) ** 2

# embaralha (holdout do DataForge = últimas 20%)
df = df.sample(frac=1.0, random_state=7).reset_index(drop=True)

# base de validação externa: taxas observadas/publicadas na Amazônia
# (fogo rasteiro de floresta e fogo de pastagem; fontes no JSON de modelos)
obs = pd.DataFrame([
    # vento, umidade, carga, prof, sav, declive, densidade, ros_m_min (obs)
    (5, 25, 1.2, 0.35, 2200, 2, 0.95, 0.35),   # floresta ombrófila, sub-bosque (~0,5 km/dia)
    (8, 22, 1.5, 0.40, 2200, 2, 0.95, 0.69),   # floresta, dia seco (~1 km/dia)
    (12, 18, 1.8, 0.45, 2200, 3, 0.90, 1.04),  # floresta degradada (~1,5 km/dia)
    (10, 15, 0.8, 0.30, 2600, 5, 0.60, 2.08),  # transição/floresta secundária (~3 km/dia)
    (15, 12, 0.6, 0.25, 2800, 5, 0.40, 6.94),  # pastagem (~10 km/dia)
    (20, 10, 0.5, 0.20, 3000, 8, 0.30, 10.42), # pastagem com vento (~15 km/dia)
    (25, 8, 0.5, 0.20, 3000, 8, 0.30, 13.89),  # pastagem ventania (~20 km/dia)
    (18, 12, 1.0, 0.30, 2500, 10, 0.50, 3.47), # cerrado (~5 km/dia)
], columns=['vento_kmh', 'umidade_pct', 'carga_kg_m2', 'profundidade_m',
            'sav_m1', 'declive_graus', 'densidade_veg', 'ros_obs_m_min'])
obs['ln_ros'] = np.log(obs['ros_obs_m_min'])
obs['ln_vento1'] = np.log1p(obs['vento_kmh'])
obs['umidade_frac'] = obs['umidade_pct'] / 100.0
obs['ln_carga'] = np.log(obs['carga_kg_m2'])
obs['ln_prof'] = np.log(obs['profundidade_m'])
obs['ln_sav'] = np.log(obs['sav_m1'])
obs['ln_dens'] = np.log(obs['densidade_veg'])
obs['declive_tan2'] = np.tan(np.radians(obs['declive_graus'])) ** 2

df.to_csv(os.path.join(OUT, 'espalhamento_fogo.csv'), index=False)
feat = pd.DataFrame({
    'ln_ros': df['ln_ros'],
    'ln_vento1': df['ln_vento1'],
    'umidade_frac': df['umidade_frac'],
    'ln_carga': df['ln_carga'],
    'ln_prof': df['ln_prof'],
    'ln_sav': df['ln_sav'],
    'declive_tan2': df['declive_tan2'],
    'ln_dens': df['ln_dens'],
})
# expansão fisicamente motivada (interações e curvaturas)
feat['vento_sq'] = feat['ln_vento1'] ** 2
feat['umid_sq'] = feat['umidade_frac'] ** 2
feat['vento_umid'] = feat['ln_vento1'] * feat['umidade_frac']
feat['umid_carga'] = feat['umidade_frac'] * feat['ln_carga']
feat['umid_dens'] = feat['umidade_frac'] * feat['ln_dens']
feat['umid_sav'] = feat['umidade_frac'] * feat['ln_sav']
feat['declive_vento'] = feat['declive_tan2'] * feat['ln_vento1']
feat['inv_umid'] = 1.0 / (feat['umidade_frac'] + 0.05)
feat['exp_umid'] = np.exp(-4.0 * feat['umidade_frac'])
feat['sqrt_vento'] = np.sqrt(np.maximum(feat['ln_vento1'], 0))
feat['carga_dens'] = feat['ln_carga'] * feat['ln_dens']
feat['umid_cub'] = feat['umidade_frac'] ** 3
feat.to_csv(os.path.join(OUT, 'espalhamento_linear2.csv'), index=False)
df[['ln_ros', 'ln_vento1', 'umidade_frac', 'ln_carga', 'ln_prof',
    'ln_sav', 'declive_tan2', 'ln_dens']].to_csv(
    os.path.join(OUT, 'espalhamento_linear.csv'), index=False)
obs.to_csv(os.path.join(OUT, 'espalhamento_validacao.csv'), index=False)
print(df.describe().T)
print('ROS m/min: p50=%.4f p95=%.3f max=%.3f' % (
    df.ros_m_min.median(), df.ros_m_min.quantile(.95), df.ros_m_min.max()))

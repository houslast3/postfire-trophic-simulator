# -*- coding: utf-8 -*-
"""Monta as bases de treino amazônicas a partir de dados REAIS.

Entradas (todas já baixadas em data/treino):
  * area_queimada_bioma_mes.csv  - INPE AQ1KM, área queimada mensal por bioma
                                  (o arquivo veio pelo proxy r.jina.ai e tem um
                                  cabeçalho de texto antes da tabela).
  * clima_localidade_mes.csv    - NASA POWER / ERA5, mensal por localidade.
  * clima_localidade_diario.csv - NASA POWER / ERA5, diário por localidade.
  * data/fogo_sazonal.json      - focos médios por UF x mês (INPE).
  * data/pfogo_mensal.csv       - P(fogo severo) por UF x mês (INPE).

Saídas:
  data/treino/area_queimada_bioma_mes.csv  (limpo, UTF-8)
  data/treino/dataset_area_bioma.csv       (bioma x mês, alvo log_area)
  data/treino/dataset_fogo_uf.csv          (UF x mês, alvos área/focos/severidade)
  data/treino/dataset_chuva_v5.csv         (dia x local, features x2..x39)
"""
from __future__ import annotations

import json
import os
import re
import sys

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.dirname(__file__))
from amazonia_locais import LOCAIS
from et0_utils import hargreaves_et0

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'data', 'treino')

# Participação aproximada de cada UF na área do bioma Amazônia (PRODES/INPE).
# Usada apenas para abrir a série do bioma em séries estaduais; não é um dado
# observado de área queimada por UF.
SHARE_AMZ = {
    'PA': 0.41, 'AM': 0.25, 'MT': 0.12, 'MA': 0.07, 'RO': 0.05,
    'AC': 0.03, 'RR': 0.04, 'AP': 0.02, 'TO': 0.01,
}


def limpa_area() -> pd.DataFrame:
    """Lê o CSV do AQ1KM removendo o cabeçalho Markdown do r.jina.ai."""
    arq = os.path.join(OUT, 'area_queimada_bioma_mes.csv')
    with open(arq, 'r', encoding='utf-8', errors='replace') as f:
        linhas = f.readlines()
    ini = next((i for i, l in enumerate(linhas) if l.lstrip().lower().startswith('ano,')), None)
    if ini is None:
        raise RuntimeError('não achei a linha "Ano," no CSV do AQ1KM')
    txt = ''.join(linhas[ini:])
    # corrige mojibake comum do proxy (Mês, Amazônia, etc.)
    txt = txt.replace('MÃªs', 'Mes').replace('Mês', 'Mes').replace('MǦs', 'Mes')
    txt = txt.replace('AmazÃ´nia', 'Amazonia').replace('Amazônia', 'Amazonia').replace('Amaz��nia', 'Amazonia')
    txt = txt.replace('Mata AtlÃ¢ntica', 'MataAtlantica').replace('Mata Atlântica', 'MataAtlantica')
    txt = txt.replace('Mata Atlǽntica', 'MataAtlantica')
    txt = txt.replace('Amaz��nia', 'Amazonia')
    txt = re.sub(r'[^\x00-\x7F]', '', txt)  # remove acentos restantes
    from io import StringIO
    df = pd.read_csv(StringIO(txt))
    df.columns = [c.strip() for c in df.columns]
    ren = {}
    for c in df.columns:
        cl = c.lower().strip()
        if cl.startswith('ano'):
            ren[c] = 'ano'
        elif cl.startswith('mes') or cl.startswith('mês'):
            ren[c] = 'mes'
        elif 'amaz' in cl:
            ren[c] = 'Amazonia'
        elif 'caating' in cl:
            ren[c] = 'Caatinga'
        elif 'cerrado' in cl:
            ren[c] = 'Cerrado'
        elif 'mata' in cl:
            ren[c] = 'MataAtlantica'
        elif 'pampa' in cl:
            ren[c] = 'Pampa'
        elif 'pantanal' in cl:
            ren[c] = 'Pantanal'
        elif 'total' in cl:
            ren[c] = 'Total'
    df = df.rename(columns=ren)
    df = df[pd.to_numeric(df['ano'], errors='coerce').notna()].copy()
    df['ano'] = df['ano'].astype(int)
    df['mes'] = df['mes'].astype(int)
    for b in ['Amazonia', 'Caatinga', 'Cerrado', 'MataAtlantica', 'Pampa', 'Pantanal', 'Total']:
        if b not in df.columns:
            df[b] = 0.0
        df[b] = pd.to_numeric(df[b], errors='coerce').fillna(0.0)
    df = df.sort_values(['ano', 'mes']).reset_index(drop=True)
    df.to_csv(arq, index=False, encoding='utf-8')
    return df


def features_clima(diario: pd.DataFrame) -> pd.DataFrame:
    """Features diárias -> mensais, incluindo antecedentes e futuro 10/20/30d.

    Para cada local e mês, o "dia de referência" é o primeiro dia do mês.
    Antecedentes olham para trás; futuro olha D+1..D+30 a partir dele.
    """
    d = diario.copy()
    d['data'] = pd.to_datetime(d['data'])
    d = d.sort_values(['local_id', 'data']).reset_index(drop=True)
    d['chuva_mm'] = pd.to_numeric(d['chuva_mm'], errors='coerce').fillna(0.0)
    d['seco'] = (d['chuva_mm'] < 1.0).astype(int)

    # spell seco
    spell = []
    for _, g in d.groupby('local_id', sort=False):
        s = 0
        vals = []
        for v in g['seco']:
            s = s + 1 if v else 0
            vals.append(s)
        spell.extend(vals)
    d['spell_seco'] = spell

    # índice de precipitação antecedente (API) com k=0.9, atualizado dia a dia
    api = []
    for _, g in d.groupby('local_id', sort=False):
        a = 0.0
        vals = []
        for v in g['chuva_mm']:
            a = 0.9 * a + float(v)
            vals.append(a)
        api.extend(vals)
    d['api'] = api

    # agrega mês
    d['ano'] = d['data'].dt.year
    d['mes'] = d['data'].dt.month
    g = d.groupby(['local_id', 'ano', 'mes'], as_index=False).agg(
        chuva_mm=('chuva_mm', 'sum'),
        chuva_dias=('chuva_mm', lambda s: float((s >= 1).sum())),
        tmax=('tmax', 'mean'), tmin=('tmin', 'mean'), tmed=('tmed', 'mean'),
        ur=('ur', 'mean'), vento_kmh=('vento_kmh', 'mean'),
        vento_dir=('vento_dir', 'mean'), et0=('et0', 'sum'),
        dias_secos=('seco', 'sum'), spell_seco_max=('spell_seco', 'max'),
        spell_seco_fim=('spell_seco', 'last'), api_fim=('api', 'last'),
    )

    # antecedentes e futuro no dia 1 do mês
    recs = []
    for lid, gd in d.groupby('local_id', sort=False):
        gd = gd.set_index('data').sort_index()
        for (ano, mes), _ in g[g['local_id'] == lid].groupby(['ano', 'mes']):
            ref = pd.Timestamp(year=int(ano), month=int(mes), day=1)
            antes = gd.loc[:ref - pd.Timedelta(days=1)]
            depois = gd.loc[ref:]
            def soma(k):
                return float(antes['chuva_mm'].tail(k).sum()) if len(antes) else 0.0
            def fut(k):
                return float(depois['chuva_mm'].head(k).sum()) if len(depois) else 0.0
            recs.append(dict(
                local_id=lid, ano=int(ano), mes=int(mes),
                chuva_ant_10=soma(10), chuva_ant_30=soma(30),
                chuva_ant_60=soma(60), chuva_ant_90=soma(90),
                chuva_ant_180=soma(180), chuva_ant_365=soma(365),
                chuva_fwd_10=fut(10), chuva_fwd_20=fut(20), chuva_fwd_30=fut(30),
                api_30=float(antes['api'].tail(1).iloc[0]) if len(antes) else 0.0,
                dias_secos_30=int(antes['seco'].tail(30).sum()) if len(antes) else 0,
            ))
    f = pd.DataFrame(recs)
    g = g.merge(f, on=['local_id', 'ano', 'mes'], how='left')

    # VPD aproximado (kPa)
    es = 0.6108 * np.exp(17.27 * g['tmed'] / (g['tmed'] + 237.3))
    g['vpd'] = es * (1 - g['ur'] / 100.0)
    g['mes_sin'] = np.sin(2 * np.pi * g['mes'] / 12.0)
    g['mes_cos'] = np.cos(2 * np.pi * g['mes'] / 12.0)
    return g


def agrega_bioma(clima: pd.DataFrame, area: pd.DataFrame) -> pd.DataFrame:
    """Média do clima das localidades de cada bioma + área queimada do bioma."""
    loc = pd.DataFrame(LOCAIS)[['id', 'bioma', 'tipo']].rename(columns={'id': 'local_id'})
    c = clima.merge(loc, on='local_id', how='left')
    # transição amazônica conta como Amazônia; savana de Roraima também.
    c['bioma_treino'] = c.apply(
        lambda r: 'Amazonia' if (r['bioma'] == 'Amazônia') else 'Cerrado', axis=1)
    num = ['chuva_mm', 'chuva_dias', 'tmax', 'tmin', 'tmed', 'ur', 'vento_kmh',
           'et0', 'dias_secos', 'spell_seco_max', 'api_fim', 'api_30',
           'chuva_ant_10', 'chuva_ant_30', 'chuva_ant_60', 'chuva_ant_90',
           'chuva_ant_180', 'chuva_ant_365', 'chuva_fwd_10', 'chuva_fwd_20',
           'chuva_fwd_30', 'dias_secos_30', 'vpd']
    agg = c.groupby(['bioma_treino', 'ano', 'mes'], as_index=False)[num].mean()
    agg = agg.merge(area[['ano', 'mes', 'Amazonia', 'Cerrado', 'Total']],
                    on=['ano', 'mes'], how='left')
    agg['area_bioma_km2'] = np.where(agg['bioma_treino'] == 'Amazonia',
                                     agg['Amazonia'], agg['Cerrado'])
    agg['log_area'] = np.log1p(agg['area_bioma_km2'])
    agg['log_area_lag1'] = agg.groupby('bioma_treino')['log_area'].shift(1)
    agg['log_area_lag1'] = agg['log_area_lag1'].fillna(agg['log_area'].mean())
    # severo = mês entre os 25% maiores de área queimada do próprio bioma
    lim = agg.groupby('bioma_treino')['area_bioma_km2'].transform(lambda s: s.quantile(0.75))
    agg['severo'] = (agg['area_bioma_km2'] >= lim).astype(int)
    agg['log_area_por_foco_proxy'] = np.log1p(agg['area_bioma_km2'] / 1000.0)
    agg['mes_sin'] = np.sin(2 * np.pi * agg['mes'] / 12.0)
    agg['mes_cos'] = np.cos(2 * np.pi * agg['mes'] / 12.0)
    agg['bioma_cod'] = (agg['bioma_treino'] == 'Amazonia').astype(int)
    return agg


def agrega_uf(clima: pd.DataFrame, area: pd.DataFrame) -> pd.DataFrame:
    loc = pd.DataFrame(LOCAIS)[['id', 'uf', 'bioma', 'tipo']].rename(columns={'id': 'local_id'})
    c = clima.merge(loc, on='local_id', how='left')
    num = ['chuva_mm', 'chuva_dias', 'tmax', 'tmin', 'tmed', 'ur', 'vento_kmh',
           'et0', 'dias_secos', 'spell_seco_max', 'api_fim', 'api_30',
           'chuva_ant_10', 'chuva_ant_30', 'chuva_ant_60', 'chuva_ant_90',
           'chuva_ant_180', 'chuva_ant_365', 'chuva_fwd_10', 'chuva_fwd_20',
           'chuva_fwd_30', 'dias_secos_30', 'vpd']
    agg = c.groupby(['uf', 'ano', 'mes'], as_index=False)[num].mean()
    agg = agg.merge(area[['ano', 'mes', 'Amazonia']], on=['ano', 'mes'], how='left')
    agg['share_amz'] = agg['uf'].map(SHARE_AMZ).fillna(0.0)
    agg['area_uf_km2'] = agg['Amazonia'] * agg['share_amz']
    agg['log_area'] = np.log1p(agg['area_uf_km2'])

    # focos climatológicos UF x mês (INPE). Repetidos por ano de propósito:
    # a série anual de focos por UF não estava disponível; a área AQ1KM cobre
    # a variação interanual e os focos entram como sazonalidade observada.
    with open(os.path.join(ROOT, 'data', 'fogo_sazonal.json'), encoding='utf-8') as fh:
        saz = pd.DataFrame(json.load(fh))
    saz = saz.rename(columns={'focos': 'focos_clim'})
    agg = agg.merge(saz, on=['uf', 'mes'], how='left')
    agg['focos_clim'] = agg['focos_clim'].fillna(0.0)
    agg['log_focos'] = np.log1p(agg['focos_clim'])
    agg['area_por_foco'] = agg['area_uf_km2'] / agg['focos_clim'].clip(lower=1.0)
    agg['log_area_por_foco'] = np.log1p(agg['area_por_foco'])

    lim = agg.groupby('uf')['log_area_por_foco'].transform(lambda s: s.quantile(0.75))
    agg['severo'] = (agg['log_area_por_foco'] >= lim).astype(int)
    agg['mes_sin'] = np.sin(2 * np.pi * agg['mes'] / 12.0)
    agg['mes_cos'] = np.cos(2 * np.pi * agg['mes'] / 12.0)
    agg['log_area_lag1'] = agg.groupby('uf')['log_area'].shift(1)
    agg['log_area_lag1'] = agg['log_area_lag1'].fillna(agg['log_area'].mean())
    return agg


def dataset_chuva(diario: pd.DataFrame, amostra: int = 60000) -> pd.DataFrame:
    """Features x2..x39 para o modelo de chuva v5.

    O usuário definiu 12 variáveis preditoras (x2,x6,x7,x8,x11,x13,x17,x20,
    x26,x27,x37,x39) e as saídas P(chuva), mm, horas e D+1..D+15. Como os
    coeficientes originais não estavam no repositório, mapeamos essas 12
    posições para variáveis meteorológicas reais e deixamos os coeficientes
    em data/amazonia_modelos.json (podem ser substituídos sem mexer no JS).
    """
    d = diario.copy()
    d['data'] = pd.to_datetime(d['data'])
    d = d.sort_values(['local_id', 'data']).reset_index(drop=True)
    d['chuva_mm'] = pd.to_numeric(d['chuva_mm'], errors='coerce').fillna(0.0)
    for c in ['tmed', 'ur', 'vento_kmh', 'et0']:
        d[c] = pd.to_numeric(d[c], errors='coerce').fillna(d[c].median())
    g = d.groupby('local_id', sort=False)
    d['x2'] = d['data'].dt.dayofyear / 365.25
    d['x6'] = np.sin(2 * np.pi * d['data'].dt.dayofyear / 365.25)
    d['x7'] = g['chuva_mm'].shift(1).fillna(0.0)
    d['x8'] = g['chuva_mm'].shift(2).fillna(0.0)
    d['x11'] = g['chuva_mm'].transform(lambda s: s.rolling(3, min_periods=1).sum())
    d['x13'] = g['chuva_mm'].transform(lambda s: s.rolling(7, min_periods=1).sum())
    d['x17'] = g['chuva_mm'].transform(lambda s: s.rolling(30, min_periods=1).sum())
    d['x20'] = d['tmed']
    d['x26'] = d['ur']
    d['x27'] = d['tmed'] - (d['tmed'] - (100 - d['ur']) / 5.0)  # proxy de déficit de pressão
    d['x37'] = d['et0']
    d['x39'] = d['vento_kmh']
    d['p_chuva'] = (d['chuva_mm'] >= 1.0).astype(int)
    d['log_mm'] = np.log1p(d['chuva_mm'])
    # horas de chuva: relação empírica duração x volume (1,5 h + 0,6*sqrt(mm))
    d['horas'] = np.clip(1.5 + 0.6 * np.sqrt(d['chuva_mm']), 0.0, 24.0)
    d['horas'] = np.where(d['chuva_mm'] < 1.0, 0.0, d['horas'])
    d['mes'] = d['data'].dt.month
    d['ano'] = d['data'].dt.year
    cols = ['local_id', 'data', 'ano', 'mes', 'chuva_mm', 'p_chuva', 'log_mm', 'horas',
            'x2', 'x6', 'x7', 'x8', 'x11', 'x13', 'x17', 'x20', 'x26', 'x27', 'x37', 'x39']
    d = d[cols].dropna()
    # amostra reprodutível (todas as linhas são ~280k; 60k já estabiliza o OLS)
    if len(d) > amostra:
        d = d.sample(n=amostra, random_state=42).sort_values(['local_id', 'data'])
    return d.reset_index(drop=True)


def main():
    os.makedirs(OUT, exist_ok=True)
    area = limpa_area()
    print('area queimada:', area.shape, area['ano'].min(), area['ano'].max())

    diario = pd.read_csv(os.path.join(OUT, 'clima_localidade_diario.csv'))
    # Recalcula a ETo de forma idempotente: a versão antiga do download
    # omitia a radiação extraterrestre e subestimava a ETo em ~30x.
    lat_por_local = {l['id']: l['lat'] for l in LOCAIS}
    diario['et0'] = hargreaves_et0(
        diario['data'], diario['local_id'].map(lat_por_local),
        diario['tmax'], diario['tmin'], diario['tmed'])
    diario.to_csv(os.path.join(OUT, 'clima_localidade_diario.csv'), index=False)
    clima = features_clima(diario)
    clima.to_csv(os.path.join(OUT, 'clima_localidade_mes_features.csv'), index=False)
    print('clima mensal com features:', clima.shape)

    bio = agrega_bioma(clima, area)
    bio.to_csv(os.path.join(OUT, 'dataset_area_bioma.csv'), index=False)
    print('dataset_area_bioma:', bio.shape, 'Amazonia', (bio.bioma_treino == 'Amazonia').sum())

    uf = agrega_uf(clima, area)
    uf.to_csv(os.path.join(OUT, 'dataset_fogo_uf.csv'), index=False)
    print('dataset_fogo_uf:', uf.shape)

    chuva = dataset_chuva(diario)
    chuva.to_csv(os.path.join(OUT, 'dataset_chuva_v5.csv'), index=False)
    print('dataset_chuva_v5:', chuva.shape)

    meta = {
        'area_fonte': 'INPE AQ1KM aq1km_biomas_v1.csv (via r.jina.ai)',
        'clima_fonte': 'NASA POWER daily point API (PRECTOTCORR, T2M, RH2M, WS10M, WD10M, T2MDEW)',
        'focos_fonte': 'INPE BDQueimadas, médias mensais por UF (data/fogo_sazonal.json)',
        'periodo_area': [int(area.ano.min()), int(area.ano.max())],
        'periodo_clima': [int(clima.ano.min()), int(clima.ano.max())],
        'n_locais': len(LOCAIS),
        'share_amazonia_por_uf': SHARE_AMZ,
        'aviso_share': ('A divisão da área do bioma por UF é aproximada (PRODES); '
                        'serve para criar a série estadual, não é observação de área queimada por UF.'),
    }
    with open(os.path.join(OUT, 'dataset_amazonia_meta.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)
    print('OK')


if __name__ == '__main__':
    main()

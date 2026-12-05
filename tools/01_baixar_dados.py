# -*- coding: utf-8 -*-
"""Baixa dados REAIS e monta as bases de treino do Sistema Fogo.

Fontes:
  * Focos de calor: INPE / Programa Queimadas (BDQueimadas), arquivos anuais
    por estado, satélite de referência (AQUA_M-T), 2010-2024.
    https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/anual/EstadosBr_sat_ref/
  * Área queimada: INPE AQ1KM, área queimada mensal por bioma.
    https://dataserver-coids.inpe.br/queimadas/queimadas/area_queimada/AQ1km/csv/aq1km_biomas_v1.csv
  * Clima: NASA POWER (ERA5/GEOS), diário -> mensal.
    https://power.larc.nasa.gov/api/temporal/daily/point
  * Coordenadas dos locais: IBGE, malha municipal 2022 (sedes aproximadas).

Saídas:
  data/treino/clima_localidade_mes.csv
  data/treino/focos_municipio_mes.csv
  data/treino/focos_localidade_mes.csv
  data/treino/area_queimada_bioma_mes.csv
  data/treino/dataset_fogo.csv          <- usado no DataForge
"""
import io
import json
import os
import sys
import time
import zipfile
from datetime import date

import numpy as np
import pandas as pd
import requests

sys.path.insert(0, os.path.dirname(__file__))
from amazonia_locais import LOCAIS
from et0_utils import hargreaves_et0

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'data', 'treino')
os.makedirs(OUT, exist_ok=True)
CACHE = os.path.join(OUT, '_cache')
os.makedirs(CACHE, exist_ok=True)

UFS = ['AC', 'AM', 'AP', 'MA', 'MT', 'PA', 'RO', 'RR', 'TO']
ANOS = list(range(2010, 2025))
BASE_FOCOS = ('https://dataserver-coids.inpe.br/queimadas/queimadas/focos/'
              'csv/anual/EstadosBr_sat_ref/{uf}/focos_br_{uf}_ref_{ano}.zip')
BASE_AREA = ('https://dataserver-coids.inpe.br/queimadas/queimadas/'
             'area_queimada/AQ1km/csv/aq1km_biomas_v1.csv')

SESSION = requests.Session()
SESSION.headers.update({'User-Agent': 'SistemaFogo/2.0 (pesquisa academica)'})


def baixar(url, destino, tentativas=4):
    if os.path.exists(destino) and os.path.getsize(destino) > 1000:
        return destino
    for t in range(tentativas):
        try:
            r = SESSION.get(url, timeout=120)
            if r.status_code == 200 and len(r.content) > 1000:
                with open(destino, 'wb') as f:
                    f.write(r.content)
                return destino
            print('  HTTP', r.status_code, url)
        except Exception as e:
            print('  erro', e)
        time.sleep(1.5 * (t + 1))
    return None


def baixar_clima():
    """Clima diário real via NASA POWER (ERA5/GEOS), sem chave e sem cota.

    Open-Meteo passou a devolver HTTP 429 (limite por IP) durante a coleta,
    então usamos a API pública POWER/NASA, que entrega a mesma grade
    meteorológica diária para qualquer coordenada da Amazônia.
    """
    arq = os.path.join(OUT, 'clima_localidade_diario.csv')
    if os.path.exists(arq) and os.path.getsize(arq) > 10000:
        print('clima diário já existe', flush=True)
        return pd.read_csv(arq)
    linhas = []
    base = ('https://power.larc.nasa.gov/api/temporal/daily/point'
            '?parameters=PRECTOTCORR,T2M,T2M_MAX,T2M_MIN,RH2M,WS10M,WD10M,'
            'T2MDEW&community=AG&longitude={lon}&latitude={lat}'
            '&start=20100101&end=20241231&format=JSON')
    for i, loc in enumerate(LOCAIS):
        url = base.format(lon=loc['lon'], lat=loc['lat'])
        js = None
        for t in range(4):
            try:
                r = SESSION.get(url, timeout=120)
                if r.status_code == 200:
                    js = r.json()
                    break
                print('  clima HTTP', r.status_code, loc['id'], flush=True)
            except Exception as e:
                print('  clima erro', loc['id'], e, flush=True)
            time.sleep(2 * (t + 1))
        if not js or 'properties' not in js or 'parameter' not in js['properties']:
            print('  SEM CLIMA', loc['id'], flush=True)
            continue
        p = js['properties']['parameter']
        datas = sorted(p.get('T2M', {}).keys())
        def col(nome):
            return [p.get(nome, {}).get(d, np.nan) for d in datas]
        df = pd.DataFrame({
            'data': pd.to_datetime(datas, format='%Y%m%d'),
            'chuva_mm': col('PRECTOTCORR'),
            'tmax': col('T2M_MAX'),
            'tmin': col('T2M_MIN'),
            'tmed': col('T2M'),
            'ur': col('RH2M'),
            'vento_kmh': col('WS10M'),
            'vento_dir': col('WD10M'),
            'et0': np.nan,
        })
        # NASA POWER usa -999 para dado ausente
        for c in ['chuva_mm', 'tmax', 'tmin', 'tmed', 'ur', 'vento_kmh', 'vento_dir']:
            df[c] = pd.to_numeric(df[c], errors='coerce').replace(-999, np.nan)
        # vento em m/s -> km/h
        df['vento_kmh'] = df['vento_kmh'] * 3.6
        # ETo aproximada por Hargreaves quando não há ET0 observado
        # ETo Hargreaves-Samani com radiacao extraterrestre (mm/dia)
        df['et0'] = hargreaves_et0(
            df['data'], loc['lat'], df['tmax'], df['tmin'], df['tmed'])
        df['local_id'] = loc['id']
        linhas.append(df)
        print(f'clima {i+1}/{len(LOCAIS)} {loc["id"]}: {len(df)} dias', flush=True)
        time.sleep(0.25)
    if not linhas:
        raise SystemExit('nenhum clima baixado')
    out = pd.concat(linhas, ignore_index=True)
    out.to_csv(arq, index=False)
    return out


def baixar_focos():
    frames = []
    for uf in UFS:
        for ano in ANOS:
            nome = f'focos_br_{uf.lower()}_ref_{ano}.zip'
            destino = os.path.join(CACHE, nome)
            url = BASE_FOCOS.format(uf=uf, ano=ano)
            p = baixar(url, destino)
            if not p:
                continue
            try:
                with zipfile.ZipFile(p) as z:
                    for entry in z.namelist():
                        if not entry.lower().endswith('.csv'):
                            continue
                        raw = z.read(entry)
                        # arquivos INPE: UTF-8 (versões antigas podem ser latin-1)
                        try:
                            txt = raw.decode('utf-8-sig')
                        except UnicodeDecodeError:
                            txt = raw.decode('latin-1')
                        df = pd.read_csv(io.StringIO(txt), sep=',', on_bad_lines='skip')
                        df.columns = [c.strip().lower() for c in df.columns]
                        if 'data_pas' not in df.columns:
                            continue
                        df['uf'] = uf
                        df['ano'] = ano
                        frames.append(df[['uf', 'ano', 'data_pas', 'municipio',
                                          'bioma', 'lat', 'lon']])
            except Exception as e:
                print('  zip erro', nome, e)
            print(f'focos {uf} {ano}: ok')
    if not frames:
        raise SystemExit('nenhum foco baixado')
    f = pd.concat(frames, ignore_index=True)
    f['data_pas'] = pd.to_datetime(f['data_pas'], errors='coerce')
    f = f.dropna(subset=['data_pas'])
    f['mes'] = f['data_pas'].dt.month
    f['municipio'] = (f['municipio'].astype(str).str.strip().str.upper()
                      .str.replace(r'\s+', ' ', regex=True))
    f['bioma'] = f['bioma'].astype(str).str.strip()
    f.to_csv(os.path.join(OUT, 'focos_brutos_amazonia.csv'), index=False)

    mun = (f.groupby(['uf', 'municipio', 'ano', 'mes'], as_index=False)
             .agg(focos=('lat', 'size'), lat=('lat', 'mean'), lon=('lon', 'mean'),
                  bioma=('bioma', lambda s: s.mode().iat[0] if len(s.mode()) else '')))
    mun.to_csv(os.path.join(OUT, 'focos_municipio_mes.csv'), index=False)
    return f


def baixar_area():
    destino = os.path.join(CACHE, 'aq1km_biomas_v1.csv')
    p = baixar(BASE_AREA, destino)
    try:
        txt = open(p, 'rb').read().decode('utf-8-sig')
    except UnicodeDecodeError:
        txt = open(p, 'rb').read().decode('latin-1')
    df = pd.read_csv(io.StringIO(txt))
    df.columns = [c.strip() for c in df.columns]
    # normaliza nomes com acento
    mapa = {}
    for c in df.columns:
        cl = c.lower().strip()
        if cl.startswith('ano'): mapa[c] = 'ano'
        elif 'mata' in cl: mapa[c] = 'MataAtlantica'
        elif cl.startswith('m'): mapa[c] = 'mes'
        elif 'amaz' in cl: mapa[c] = 'Amazonia'
        elif 'caating' in cl: mapa[c] = 'Caatinga'
        elif 'cerrado' in cl: mapa[c] = 'Cerrado'
        elif 'pampa' in cl: mapa[c] = 'Pampa'
        elif 'pantanal' in cl: mapa[c] = 'Pantanal'
        elif 'total' in cl: mapa[c] = 'Total'
    df = df.rename(columns=mapa)
    df = df[pd.to_numeric(df['ano'], errors='coerce').notna()].copy()
    df['ano'] = df['ano'].astype(int)
    df['mes'] = df['mes'].astype(int)
    for b in ['Amazonia', 'Caatinga', 'Cerrado', 'MataAtlantica', 'Pampa', 'Pantanal', 'Total']:
        if b in df.columns:
            df[b] = pd.to_numeric(df[b], errors='coerce').fillna(0)
    df.to_csv(os.path.join(OUT, 'area_queimada_bioma_mes.csv'), index=False)
    return df


def agrega_clima(diario):
    diario['data'] = pd.to_datetime(diario['data'])
    diario = diario.sort_values(['local_id', 'data'])
    # dias secos: chuva < 1 mm
    diario['seco'] = (diario['chuva_mm'].fillna(0) < 1.0).astype(int)
    # spell seco corrente
    spells = []
    for _, g in diario.groupby('local_id', sort=False):
        s = 0
        vals = []
        for v in g['seco']:
            s = s + 1 if v else 0
            vals.append(s)
        spells.extend(vals)
    diario['spell_seco'] = spells
    diario['ano'] = diario['data'].dt.year
    diario['mes'] = diario['data'].dt.month
    g = diario.groupby(['local_id', 'ano', 'mes'], as_index=False).agg(
        chuva_mm=('chuva_mm', 'sum'),
        chuva_dias=('chuva_mm', lambda s: float((s >= 1).sum())),
        tmax=('tmax', 'mean'), tmin=('tmin', 'mean'), tmed=('tmed', 'mean'),
        ur=('ur', 'mean'), vento_kmh=('vento_kmh', 'mean'),
        vento_dir=('vento_dir', 'mean'), et0=('et0', 'sum'),
        dias_secos=('seco', 'sum'), spell_seco_max=('spell_seco', 'max'),
        spell_seco_fim=('spell_seco', 'last'))
    return g


def monta_dataset():
    clima = pd.read_csv(os.path.join(OUT, 'clima_localidade_mes.csv'))
    focos_l = pd.read_csv(os.path.join(OUT, 'focos_localidade_mes.csv'))
    area = pd.read_csv(os.path.join(OUT, 'area_queimada_bioma_mes.csv'))
    loc = pd.DataFrame(LOCAIS)[['id', 'nome', 'uf', 'lat', 'lon', 'bioma', 'tipo']]
    loc = loc.rename(columns={'id': 'local_id'})

    df = clima.merge(loc, on='local_id', how='left')
    df = df.merge(focos_l[['local_id', 'ano', 'mes', 'focos']],
                  on=['local_id', 'ano', 'mes'], how='left')
    df['focos'] = df['focos'].fillna(0)

    # área queimada Amazônia e área por foco (severidade observada)
    am = area[['ano', 'mes', 'Amazonia', 'Total']].rename(
        columns={'Amazonia': 'area_amazonia_km2', 'Total': 'area_brasil_km2'})
    df = df.merge(am, on=['ano', 'mes'], how='left')

    df = df.sort_values(['local_id', 'ano', 'mes']).reset_index(drop=True)
    df['data'] = pd.to_datetime(dict(year=df['ano'], month=df['mes'], day=15))

    # antecedentes (por local): chuva acumulada em 1,3,6,12 meses
    for k in (1, 3, 6, 12):
        df[f'chuva_{k}m'] = (df.groupby('local_id')['chuva_mm']
                             .transform(lambda s: s.rolling(k, min_periods=1).sum()))
    df['chuva_ant_3m'] = (df.groupby('local_id')['chuva_mm']
                          .transform(lambda s: s.shift(1).rolling(3, min_periods=1).sum()))
    df['chuva_ant_6m'] = (df.groupby('local_id')['chuva_mm']
                          .transform(lambda s: s.shift(1).rolling(6, min_periods=1).sum()))

    # climatologia do mês (por local) e anomalias
    clim_mes = (df.groupby(['local_id', 'mes'])[['chuva_mm', 'ur', 'tmax', 'tmed', 'vento_kmh', 'et0']]
                .transform('mean'))
    for c in ['chuva_mm', 'ur', 'tmax', 'tmed', 'vento_kmh', 'et0']:
        df[f'{c}_clim'] = clim_mes[c]
        df[f'{c}_anom'] = df[c] - clim_mes[c]
    df['chuva_3m_clim'] = df.groupby(['local_id', 'mes'])['chuva_3m'].transform('mean')
    df['chuva_ant_6m_clim'] = df.groupby(['local_id', 'mes'])['chuva_ant_6m'].transform('mean')

    # VPD aproximado (kPa) a partir de T e UR
    es = 0.6108 * np.exp(17.27 * df['tmed'] / (df['tmed'] + 237.3))
    df['vpd'] = es * (1 - df['ur'] / 100.0)

    # alvo e lags
    df['log_focos'] = np.log1p(df['focos'])
    df['focos_lag1'] = df.groupby('local_id')['focos'].shift(1).fillna(0)
    df['log_focos_lag1'] = np.log1p(df['focos_lag1'])
    df['mes_sin'] = np.sin(2 * np.pi * df['mes'] / 12)
    df['mes_cos'] = np.cos(2 * np.pi * df['mes'] / 12)
    df['area_por_foco'] = df['area_amazonia_km2'] / df.groupby(['ano', 'mes'])['focos'].transform('sum').clip(lower=1)
    df['log_area_por_foco'] = np.log1p(df['area_por_foco'])

    # densidade de combustível estimada por tipo de vegetação (0-1) e
    # biomassa aérea média (t/ha) — valores de literatura (ver fontes no JSON)
    dens = {'floresta_ombrófila': 0.95, 'transicao': 0.65, 'cerrado': 0.45,
            'savana': 0.55, 'campo': 0.30}
    biom = {'floresta_ombrófila': 180.0, 'transicao': 110.0, 'cerrado': 45.0,
            'savana': 60.0, 'campo': 20.0}
    df['densidade_veg'] = df['tipo'].map(dens).fillna(0.5)
    df['biomassa_t_ha'] = df['tipo'].map(biom).fillna(80.0)

    df.to_csv(os.path.join(OUT, 'dataset_fogo.csv'), index=False)
    print('dataset_fogo.csv:', df.shape)
    return df


def main():
    diario = baixar_clima()
    clim = agrega_clima(diario)
    clim.to_csv(os.path.join(OUT, 'clima_localidade_mes.csv'), index=False)
    print('clima localidade-mês:', clim.shape)

    focos = baixar_focos()
    print('focos brutos:', focos.shape)

    # associa cada município ao local mais próximo (mesma UF quando possível)
    mun = pd.read_csv(os.path.join(OUT, 'focos_municipio_mes.csv'))
    centros = mun.groupby(['uf', 'municipio'], as_index=False).agg(
        lat=('lat', 'mean'), lon=('lon', 'mean'))
    loc = pd.DataFrame(LOCAIS)
    linhas = []
    for _, m in centros.iterrows():
        cands = loc[loc['uf'] == m['uf']]
        if cands.empty:
            cands = loc
        d = ((cands['lat'] - m['lat']) * 111.0) ** 2 + \
            ((cands['lon'] - m['lon']) * 111.0 * np.cos(np.radians(m['lat']))) ** 2
        j = d.idxmin()
        linhas.append(dict(uf=m['uf'], municipio=m['municipio'],
                           local_id=loc.loc[j, 'id'], dist_km=float(np.sqrt(d.loc[j]))))
    mapa = pd.DataFrame(linhas)
    mun = mun.merge(mapa, on=['uf', 'municipio'], how='left')
    mun.to_csv(os.path.join(OUT, 'focos_municipio_mes.csv'), index=False)
    fl = (mun.groupby(['local_id', 'ano', 'mes'], as_index=False)['focos'].sum())
    fl.to_csv(os.path.join(OUT, 'focos_localidade_mes.csv'), index=False)
    print('focos localidade-mês:', fl.shape)

    baixar_area()
    monta_dataset()


if __name__ == '__main__':
    main()

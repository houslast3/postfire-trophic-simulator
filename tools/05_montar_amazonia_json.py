# -*- coding: utf-8 -*-
"""Monta os JSONs da Amazonia usados pela pagina (clima, especies, modelos).

Entradas reais:
  data/amazonia_especies.json            (GBIF por localidade)
  data/treino/clima_localidade_diario.csv(NASA POWER diario)
  data/treino/dataset_area_bioma.csv     (INPE AQ1KM mensal)
  data/treino/relatorio_*.txt            (DataForge)
  <dashboard>/data/chuva.json            (equacoes v5 do usuario)

Saidas:
  data/amazonia_locais.json
  data/amazonia_modelos.json
  data/chuva_v5.json
"""
from __future__ import annotations
import json, math, os, re
import numpy as np
import pandas as pd

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
DATA = os.path.join(ROOT, 'data')
TREINO = os.path.join(DATA, 'treino')
DASH = r'C:\Users\housl\OneDrive\Área de Trabalho\ESTUDOS 4\aaa\dashboard\data'

def read_json(p):
    with open(p, encoding='utf-8') as f: return json.load(f)

def write_json(p, obj):
    with open(p, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, separators=(',', ':'))

def parse_linear_report(p):
    txt = open(p, encoding='utf-8').read()
    m = re.search(r'^y\s*=\s*(.+)$', txt, re.M)
    if not m: raise RuntimeError('sem equacao em '+p)
    expr = m.group(1).strip()
    terms = []
    intercept = 0.0
    # termos b*variavel; o intercepto vem como b*1
    for mm in re.finditer(r'([+-]?)\s*([0-9]+(?:\.[0-9]+)?(?:[eE][+-]?\d+)?)\s*\*\s*([A-Za-z_][A-Za-z0-9_]*|1)', expr):
        sign, coef, var = mm.group(1), float(mm.group(2)), mm.group(3)
        if sign == '-': coef = -coef
        if var == '1': intercept += coef
        else: terms.append({'coef': coef, 'var': var})
    r2 = re.search(r'R² \(treino\)\s*=\s*([0-9.]+)', txt)
    cv = re.search(r'CV: R² CV\s*=\s*([0-9.]+)\s*±\s*([0-9.]+)', txt)
    rmse = re.search(r'RMSE=([0-9.]+)', txt)
    mae = re.search(r'MAE=([0-9.]+)', txt)
    n = re.search(r'\(n=(\d+)\)', txt)
    return {
        'forma': 'y = ' + expr,
        'intercepto': intercept,
        'termos': terms,
        'r2_treino': float(r2.group(1)) if r2 else None,
        'r2_cv': float(cv.group(1)) if cv else None,
        'r2_cv_dp': float(cv.group(2)) if cv else None,
        'rmse': float(rmse.group(1)) if rmse else None,
        'mae': float(mae.group(1)) if mae else None,
        'n': int(n.group(1)) if n else None,
    }

def dewpoint(t, rh):
    a, b = 17.625, 243.04
    g = math.log(max(rh, 1.0)/100.0) + a*t/(b+t)
    return b*g/(a-g)

def vpd(t, rh):
    es = 0.6108*math.exp(17.27*t/(t+237.3))
    return max(0.0, es*(1-rh/100.0))

def horas_chuva(mm):
    return float(np.clip(1.5 + 0.6*math.sqrt(max(mm,0.0)), 0, 24))

def norm_name(s):
    s = str(s or '').lower().strip()
    s = re.sub(r'\(.*?\)', '', s)
    s = re.sub(r'[^a-z\s\-]', ' ', s)
    return re.sub(r'\s+', ' ', s).strip()

# ---------------- clima ----------------
d = pd.read_csv(os.path.join(TREINO, 'clima_localidade_diario.csv'), parse_dates=['data'])
d['ano'] = d.data.dt.year; d['mes'] = d.data.dt.month
d['p_chuva'] = (d.chuva_mm >= 0.1).astype(float)
d['choveu_1mm'] = (d.chuva_mm >= 1.0).astype(float)
d['horas'] = d.chuva_mm.apply(horas_chuva)
d['orvalho'] = [dewpoint(t, rh) for t, rh in zip(d.tmed, d.ur)]
d['vpd_d'] = [vpd(t, rh) for t, rh in zip(d.tmed, d.ur)]
d['mes_sin'] = np.sin(2*np.pi*d.mes/12); d['mes_cos'] = np.cos(2*np.pi*d.mes/12)

# spell seco max por local/ano/mes
spell = {}
for (lid, ano, mes), g in d.sort_values('data').groupby(['local_id','ano','mes']):
    run = mx = 0
    for mm in g.chuva_mm.values:
        if mm < 1.0: run += 1; mx = max(mx, run)
        else: run = 0
    spell[(lid,ano,mes)] = mx
d['spell'] = [spell[(r.local_id, r.ano, r.mes)] for r in d.itertuples()]

def circ_mean_deg(v):
    v = np.radians(np.asarray(v, dtype=float))
    return (math.degrees(math.atan2(np.sin(v).mean(), np.cos(v).mean())) + 360) % 360

norm = {}
for (lid, mes), g in d.groupby(['local_id','mes']):
    norm[(lid,mes)] = {
        'chuva_mm': float(g.chuva_mm.mean()),
        'chuva_dias': float((g.chuva_mm >= 1.0).mean()*len(g)/max(1,g.ano.nunique())) if False else float(g.choveu_1mm.mean()*g.groupby('ano').size().mean()),
        'p_chuva': float(g.p_chuva.mean()),
        'mm_chuva': float(g.loc[g.chuva_mm >= 0.1, 'chuva_mm'].mean()) if (g.chuva_mm>=0.1).any() else 0.0,
        'horas_chuva': float(g.loc[g.chuva_mm >= 0.1, 'horas'].mean()) if (g.chuva_mm>=0.1).any() else 0.0,
        'horas_media': float(g.horas.mean()),
        'tmax': float(g.tmax.mean()), 'tmin': float(g.tmin.mean()), 'tmed': float(g.tmed.mean()),
        'ur': float(g.ur.mean()), 'ur_min': float(max(5, g.ur.mean()-12)), 'ur_max': float(min(100, g.ur.mean()+8)),
        'vento_kmh': float(g.vento_kmh.mean()), 'vento_dir': float(circ_mean_deg(g.vento_dir)),
        'et0': float(g.et0.mean()), 'vpd': float(g.vpd_d.mean()),
        'orvalho': float(g.orvalho.mean()),
        'dias_secos': float((g.chuva_mm < 1.0).mean()*g.groupby('ano').size().mean()),
        'spell_seco_max': float(g.spell.mean()),
    }
# corrige dias_secos para media mensal de dias secos
for k, v in norm.items():
    v['dias_secos'] = float(d[(d.local_id==k[0]) & (d.mes==k[1])].groupby('ano').apply(lambda x: (x.chuva_mm<1).sum()).mean())
    v['chuva_dias'] = float(d[(d.local_id==k[0]) & (d.mes==k[1])].groupby('ano').apply(lambda x: (x.chuva_mm>=1).sum()).mean())
    # x27 do chuva.json e a media DIARIA (igual ao dashboard). Para o modelo
    # mensal de area usamos tambem o total mensal.
    import calendar
    v['dias_mes'] = int(calendar.monthrange(2024, k[1])[1])
    v['chuva_mm_mes'] = round(float(v['chuva_mm']) * v['dias_mes'], 2)
    v['et0_mes'] = round(float(v['et0']) * v['dias_mes'], 3)

# serie anual (para anomalia opcional)
serie = {}
for (lid, ano, mes), g in d.groupby(['local_id','ano','mes']):
    serie.setdefault(lid, {}).setdefault(str(ano), {})[str(mes)] = {
        'chuva_mm': round(float(g.chuva_mm.mean()),2),
        'p_chuva': round(float(g.p_chuva.mean()),4),
        'tmed': round(float(g.tmed.mean()),2),
        'ur': round(float(g.ur.mean()),2),
        'vento_kmh': round(float(g.vento_kmh.mean()),2),
        'et0': round(float(g.et0.mean()),3),
        'orvalho': round(float(g.orvalho.mean()),2),
    }

# ---------------- area / limiares ----------------
area = pd.read_csv(os.path.join(TREINO, 'dataset_area_bioma.csv'))
amz = area[area.bioma_treino=='Amazonia'].copy()
area_mes = {}
for mes, g in amz.groupby('mes'):
    area_mes[str(mes)] = {
        'area_media_km2': round(float(g.area_bioma_km2.mean()),1),
        'area_p75_km2': round(float(g.area_bioma_km2.quantile(.75)),1),
        'log_area_media': round(float(g.log_area.mean()),6),
        'n': int(len(g)),
    }
# lag1 climatologico = media do mes anterior
for mes in range(1,13):
    prev = 12 if mes==1 else mes-1
    area_mes[str(mes)]['log_area_lag1'] = area_mes[str(prev)]['log_area_media']
p75 = float(amz.area_bioma_km2.quantile(.75))
share = {'PA':0.41,'AM':0.25,'MT':0.12,'MA':0.07,'RO':0.05,'AC':0.03,'RR':0.04,'AP':0.02,'TO':0.01}
AMZ_TOTAL = 5_500_000.0

# ---------------- localidades ----------------
esp = read_json(os.path.join(DATA, 'amazonia_especies.json'))
locais = {}
for lid, loc in esp['locais'].items():
    base = {k: loc[k] for k in ('id','nome','uf','lat','lon','bioma','tipo','n_especies','fonte') if k in loc}
    base['clima'] = {str(m): norm[(lid,m)] for m in range(1,13)}
    base['serie_anual'] = serie.get(lid, {})
    base['share_uf'] = share.get(loc.get('uf'), 0.0)
    base['focos_clim_uf_mes'] = None
    locais[lid] = base

# focos por UF/mes (real INPE)
saz = read_json(os.path.join(DATA, 'fogo_sazonal.json'))
focos = {}
for r in saz:
    focos.setdefault(r['uf'], {})[str(r['mes'])] = float(r['focos'])
for v in locais.values():
    v['focos_clim_uf_mes'] = focos.get(v['uf'], {})

locais_obj = {
    'meta': {
        'nome': 'Amazonia Legal - localidades reais, clima e areas',
        'fontes': [
            'GBIF occurrence search (especies por localidade)',
            'NASA POWER daily point API (clima 2010-2024)',
            'INPE AQ1KM aq1km_biomas_v1.csv (area queimada mensal)',
            'INPE BDQueimadas (focos mensais por UF em data/fogo_sazonal.json)',
        ],
        'n_localidades': len(locais),
        'area_bioma_amazonia_km2': AMZ_TOTAL,
        'share_amazonia_por_uf': share,
        'limiar_severo_km2': p75,
        'area_por_mes': area_mes,
        'aviso': ('A area queimada e observada no bioma Amazonia (INPE AQ1KM). '
                  'A divisao por UF usa share aproximado de area do bioma; '
                  'o valor por mancha e uma alocacao espacial, nao uma medicao local.'),
    },
    'locais': locais,
}
write_json(os.path.join(DATA, 'amazonia_locais.json'), locais_obj)

# ---------------- chuva v5 ----------------
chuva_src = os.path.join(DASH, 'chuva.json')
if os.path.exists(chuva_src):
    chuva = read_json(chuva_src)
    write_json(os.path.join(DATA, 'chuva_v5.json'), chuva)
else:
    chuva = read_json(os.path.join(DATA, 'chuva_v5.json'))

# ---------------- modelos ----------------
area_m = parse_linear_report(os.path.join(TREINO, 'relatorio_area_amazonia.txt'))
sev_m = parse_linear_report(os.path.join(TREINO, 'relatorio_severo_amazonia.txt'))
fid_m = parse_linear_report(os.path.join(TREINO, 'relatorio_fuga.txt'))
bmr_m = parse_linear_report(os.path.join(TREINO, 'relatorio_respiracao.txt'))
lit_m = parse_linear_report(os.path.join(TREINO, 'relatorio_ninhada.txt'))
den_m = parse_linear_report(os.path.join(TREINO, 'relatorio_densidade.txt'))
spread_m = parse_linear_report(os.path.join(TREINO, 'relatorio_espalhamento2.txt'))

modelos = {
    'meta': {
        'nome': 'Modelos Amazonia - fogo, chuva v5, espalhamento e animais',
        'gerado': pd.Timestamp.now().strftime('%Y-%m-%d %H:%M'),
        'fontes': [
            'DataForge symbolic regression / linear least squares',
            'INPE AQ1KM (area queimada por bioma/mes)',
            'NASA POWER (clima diario por localidade)',
            'GBIF (especies por localidade)',
            'Equacoes de chuva v5 fornecidas pelo usuario (dashboard/data/chuva.json)',
            'Bulla et al. (flee initiation distance, aves)',
            'PanTHERIA (mamiferos: BMR, ninhada, densidade)',
            'Rothermel (1972) / Andrews (2018) (espalhamento)',
        ],
    },
    'fogo_area': {
        'alvo': 'log1p(area_queimada_km2) no bioma Amazonia',
        'modelo': area_m,
        'inverso': 'area_km2 = expm1(y)',
    },
    'fogo_severo': {
        'alvo': 'probabilidade linear de mes severo (top 25% de area)',
        'modelo': sev_m,
        'limiar_area_km2': p75,
        'classificacao': 'severo se area >= limiar_area_km2 ou prob >= 0.5',
    },
    'chuva_v5': {
        'arquivo': 'data/chuva_v5.json',
        'horizonte_dias': 15,
        'features': {
            'x2':'umidade_media_pct', 'x6':'umidade_max_pct', 'x7':'orvalho_c',
            'x8':'orvalho_c_mes_anterior', 'x11':'nuvem_pct', 'x13':'et0_mm_dia',
            'x17':'horas_chuva_ontem', 'x20':'choveu_ontem_0_1mm',
            'x26':'p_chuva_climatologia', 'x27':'mm_climatologia',
            'x37':'anomalia_orvalho_c', 'x39':'horas_chuva_climatologia'
        },
        'formula': {
            'p_chuva':'1/(1+exp(-(cal_a*coef*expr+cal_b)))',
            'mm':'max(0,coef*expr)^2',
            'horas':'max(0,coef*expr)^2'
        },
        'metricas': {'auc_teste': [0.8936,0.9103], 'r2_mm_teste': [0.348,0.449], 'r2_horas_teste': [0.5008,0.5928]},
    },
    'espalhamento': {
        'alvo': 'ln(ros_m_min) - Rothermel',
        'modelo': spread_m,
        'unidade': 'm/min; km/dia = ros_m_min*1.44',
    },
    'fuga_aves': {
        'alvo':'ln(FID_m) - Bulla et al.',
        'modelo': fid_m,
        'inverso':'FID_m = exp(y)',
    },
    'respiracao': {
        'alvo':'ln(BMR_kJ_dia) - PanTHERIA',
        'modelo': bmr_m,
        'inverso':'BMR_kJ_dia = exp(y)',
    },
    'ninhada': {
        'alvo':'ln(ninhada) - PanTHERIA',
        'modelo': lit_m,
        'inverso':'ninhada = exp(y)',
    },
    'densidade': {
        'alvo':'ln(individuos/km2) - PanTHERIA',
        'modelo': den_m,
        'inverso':'densidade = exp(y)',
    },
    'sucessao': {
        'parametros': {
            'crescimento_base': 0.55,
            'predacao_base': 0.16,
            'mortalidade_fogo': 0.55,
            'perda_ninho_fogo': {'VOO':0.30,'ARBORICOLA':0.20,'CURSORIAL':0.20,'FOSSORIAL':0.10,'LENTO':0.15,'AQUATICO':0.10},
            'recuperacao_vegetal_anos': {'floresta_ombrófila':18,'transicao':8,'cerrado':5,'savana':6,'campo':3},
            'temp_otima_c':26.0, 'ur_otima_pct':78.0,
        },
        'descricao': ('N(t+1)=N*(1+r-predacao)/(1+r*N/K) (Beverton-Holt); '
                      'r depende de alimento, temperatura/umidade e reproducao; '
                      'competicao entra em K_eff, nao como mortalidade direta; '
                      'K vem da densidade PanTHERIA + clima de base + pressao.'),
    },
    'limiares': {
        'area_severo_km2': p75,
        'vento_kmh_max': 45,
        'umidade_pct_min': 5,
        'fid_m_max': 500,
        'ros_m_min_max': 21,
    },
}
write_json(os.path.join(DATA, 'amazonia_modelos.json'), modelos)
print('OK')
print('localidades:', len(locais))
print('area R2/CV:', area_m['r2_treino'], area_m['r2_cv'])
print('severo R2/CV:', sev_m['r2_treino'], sev_m['r2_cv'])
print('fid R2/CV:', fid_m['r2_treino'], fid_m['r2_cv'])
print('espalhamento R2/CV:', spread_m['r2_treino'], spread_m['r2_cv'])

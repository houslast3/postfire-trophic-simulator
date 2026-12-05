# -*- coding: utf-8 -*-
"""Monta o catálogo REAL de espécies da Amazônia por localidade usando GBIF.

Para cada localidade de ``amazonia_locais.py`` consultamos as ocorrências
georreferenciadas (caixa de ~1,5 grau) dos grandes grupos:

    Aves (212), Mammalia (359), Reptilia (358), Amphibia (131), Plantae (6)

A API devolve facetas por ``speciesKey`` com a contagem de registros. Depois
resolvemos os nomes científicos pelo endpoint /species/{key}. O resultado é
um catálogo local, com contagem real de ocorrências, pronto para o simulador.

Saída principal: data/amazonia_especies.json
Cache:          data/treino/_cache/gbif/*.json
"""
import json
import os
import sys
import time
from datetime import date

import requests

sys.path.insert(0, os.path.dirname(__file__))
from amazonia_locais import LOCAIS

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'data')
CACHE = os.path.join(ROOT, 'data', 'treino', '_cache', 'gbif')
os.makedirs(CACHE, exist_ok=True)

GROUPS = {
    'Aves': 212,
    'Mammalia': 359,
    # 358 é um sinônimo pro parte no backbone do GBIF e devolve 0 ocorrências.
    # Squamata (11592253) cobre lagartos e serpentes, a maior parte dos répteis.
    'Reptilia': 11592253,
    'Amphibia': 131,
    'Plantae': 6,
}
# Quantas espécies por grupo/local entram no catálogo (as mais registradas).
TOPN = {'Aves': 30, 'Mammalia': 24, 'Reptilia': 16, 'Amphibia': 14, 'Plantae': 20}

SESSION = requests.Session()
SESSION.headers.update({'User-Agent': 'SistemaFogo/2.0 (pesquisa academica; contato local)'})
BASE = 'https://api.gbif.org/v1'


def get_json(url, params=None, tentativas=4):
    for t in range(tentativas):
        try:
            r = SESSION.get(url, params=params, timeout=90)
            if r.status_code == 200:
                return r.json()
            print('  GBIF HTTP', r.status_code, url, flush=True)
        except Exception as e:
            print('  GBIF erro', e, flush=True)
        time.sleep(2 + 2 * t)
    return None


def caixa(lat, lon, meia=0.75):
    s, n = lat - meia, lat + meia
    w, e = lon - meia, lon + meia
    return f'POLYGON(({w} {s},{e} {s},{e} {n},{w} {n},{w} {s}))'


def facetas(loc):
    """Retorna {grupo: [(speciesKey, registros), ...]}."""
    out = {}
    for grupo, taxon in GROUPS.items():
        arq = os.path.join(CACHE, f'{loc["id"]}_{grupo}.json')
        if os.path.exists(arq) and os.path.getsize(arq) > 50:
            with open(arq, encoding='utf-8') as f:
                out[grupo] = json.load(f)
            continue
        params = {
            'geometry': caixa(loc['lat'], loc['lon']),
            'taxonKey': taxon,
            'hasCoordinate': 'true',
            'occurrenceStatus': 'PRESENT',
            'country': 'BR',
            'limit': 0,
            'facet': 'speciesKey',
            'facetLimit': max(40, TOPN[grupo] * 3),
        }
        js = get_json(BASE + '/occurrence/search', params)
        counts = []
        if js:
            for f in js.get('facets', []):
                if f.get('field') == 'SPECIES_KEY':
                    for c in f.get('counts', []):
                        try:
                            counts.append([int(c['name']), int(c['count'])])
                        except Exception:
                            pass
                    break
        counts = counts[:TOPN[grupo] * 3]
        with open(arq, 'w', encoding='utf-8') as f:
            json.dump(counts, f)
        out[grupo] = counts
        print(f'  {loc["id"]:18s} {grupo:9s} {len(counts):3d} espécies', flush=True)
        time.sleep(0.55)
    return out


def resolve(key, cache):
    skey = str(key)
    if skey in cache:
        return cache[skey]
    js = get_json(f'{BASE}/species/{key}')
    if not js:
        cache[skey] = None
        return None
    d = {
        'key': key,
        'nome': js.get('scientificName') or js.get('canonicalName') or js.get('species'),
        'canonico': js.get('canonicalName'),
        'reino': js.get('kingdom'),
        'classe': js.get('class'),
        'ordem': js.get('order'),
        'familia': js.get('family'),
        'genero': js.get('genus'),
        'status': js.get('taxonomicStatus'),
        'rank': js.get('rank'),
    }
    if not d['nome']:
        d = None
    cache[skey] = d
    return d


def main():
    with open(os.path.join(OUT, 'listao_especies.json'), encoding='utf-8') as f:
        listao = json.load(f)
    idx_animais = {a['nome'].lower(): a for a in listao.get('animais', []) if a.get('nome')}
    idx_plantas = {p['nome'].lower(): p for p in listao.get('plantas', []) if p.get('nome')}

    import pandas as pd
    import numpy as np
    pantheria = {}
    ppath = os.path.join(ROOT, 'data', 'treino', 'traits_mamiferos.csv')
    if os.path.exists(ppath):
        df = pd.read_csv(ppath)
        for _, r in df.iterrows():
            pantheria[str(r['MSW05_Binomial']).lower()] = r

    cache_path = os.path.join(CACHE, '_species_cache.json')
    cache = {}
    if os.path.exists(cache_path):
        try:
            with open(cache_path, encoding='utf-8') as f:
                cache = json.load(f)
        except Exception:
            cache = {}

    saida = {
        'meta': {
            'nome': 'Catálogo amazônico por localidade — GBIF occurrence',
            'fonte': 'GBIF.org Occurrence API',
            'url': 'https://api.gbif.org/v1/occurrence/search',
            'grupos': GROUPS,
            'metodo': ('Faceta speciesKey em caixa de 1,5° ao redor da sede municipal; '
                       'contagem = registros georreferenciados PRESENT no GBIF (Brasil).'),
            'consultado': date.today().isoformat(),
            'aviso': ('Contagem de registros NÃO é densidade populacional. '
                      'Serve para ordenar as espécies realmente registradas no local.'),
        },
        'locais': {},
    }

    # 1) facetas de todos os locais
    facetas_por_local = {}
    for i, loc in enumerate(LOCAIS):
        print(f'[{i+1}/{len(LOCAIS)}] {loc["nome"]}', flush=True)
        facetas_por_local[loc['id']] = facetas(loc)
        # salva cache de nomes periodicamente
        if i % 5 == 4:
            with open(cache_path, 'w', encoding='utf-8') as f:
                json.dump(cache, f, ensure_ascii=False)

    # 2) resolve todos os nomes únicos
    chaves = []
    for d in facetas_por_local.values():
        for grupo, arr in d.items():
            for key, _ in arr:
                if key not in chaves:
                    chaves.append(key)
    print(f'Resolvendo {len(chaves)} nomes científicos...', flush=True)
    for i, key in enumerate(chaves):
        resolve(key, cache)
        if i % 25 == 24:
            with open(cache_path, 'w', encoding='utf-8') as f:
                json.dump(cache, f, ensure_ascii=False)
            print(f'  {i+1}/{len(chaves)}', flush=True)
        time.sleep(0.08)
    with open(cache_path, 'w', encoding='utf-8') as f:
        json.dump(cache, f, ensure_ascii=False)

    # 3) monta o catálogo por local
    def traits(nome, grupo, info):
        # O GBIF devolve "Gênero espécie (Autor, ano)"; os índices de traços
        # usam apenas o binômio.
        import re
        low = re.sub(r'\(.*?\)', '', nome).strip().lower()
        low = ' '.join(low.split()[:2])
        if grupo == 'Plantae':
            p = idx_plantas.get(low, {})
            return {
                'tipo': 'planta', 'MEC': None, 'Mkg': None, 'guild': 1,
                'hab': 'terrestre', 'porte': p.get('porte') or 'arvore',
                'densidade_ind_ha': p.get('densidade_ind_ha') or 2.0,
            }
        p = pantheria.get(low)
        extra = {}
        if p is not None:
            import math
            if np.isfinite(p['ln_litter']):
                extra['ninhada'] = round(float(np.exp(float(p['ln_litter']))), 2)
            if np.isfinite(p['ln_dens']):
                extra['densidade_ind_km2'] = round(float(np.exp(float(p['ln_dens']))), 4)
            if np.isfinite(p['ln_home']):
                extra['home_range_km2'] = round(float(np.exp(float(p['ln_home']))), 4)
            if extra:
                extra['fonte_trait'] = 'PanTHERIA'
        a = idx_animais.get(low)
        if a:
            out = {
                'tipo': 'animal', 'MEC': a.get('MEC') or 'CURSORIAL',
                'Mkg': a.get('Mkg'), 'guild': a.get('guild') or 2,
                'hab': a.get('hab') or 'terrestre',
            }
            out.update(extra)
            return out
        # fallback por classe/ordem, usando PanTHERIA quando for mamífero
        if grupo == 'Mammalia':
            if p is not None:
                mass = float(np.exp(float(p['ln_mass']))) if np.isfinite(p['ln_mass']) else 1.0
                trof = int(p['trof']) if np.isfinite(p['trof']) else 2
                out = {
                    'tipo': 'animal', 'MEC': 'CURSORIAL', 'Mkg': round(mass, 4),
                    'guild': trof, 'hab': 'terrestre',
                }
                out.update(extra)
                return out
            return {'tipo': 'animal', 'MEC': 'CURSORIAL', 'Mkg': 1.0, 'guild': 2, 'hab': 'terrestre'}
        if grupo == 'Aves':
            return {'tipo': 'animal', 'MEC': 'VOO', 'Mkg': 0.08, 'guild': 2, 'hab': 'aereo'}
        if grupo == 'Reptilia':
            # Inferência por ordem/família: o GBIF não traz MEC. A antiga
            # classificação uniforme "REFUGIO" subestimava lagartos ágeis
            # e superestimava a vulnerabilidade de jacarés (AQUATICO) e
            # tartarugas (REFUGIO).
            ordem = str((info or {}).get('ordem') or '').lower()
            familia = str((info or {}).get('familia') or '').lower()
            mec = 'REFUGIO'
            if 'crocodylia' in ordem or 'crocodilia' in ordem:
                mec = 'AQUATICO'
            elif 'testudines' in ordem or 'chelonia' in ordem:
                mec = 'REFUGIO'
            elif 'squamata' in ordem:
                if any(k in familia for k in (
                        'teiidae', 'iguanidae', 'tropiduridae', 'dactyloidae',
                        'gekkonidae', 'scincidae', 'gymnophthalmidae',
                        'anguidae', 'amphisbaenidae', 'polychrotidae')):
                    mec = 'CURSORIAL'
                elif any(k in familia for k in (
                        'boidae', 'viperidae', 'elapidae', 'colubridae',
                        'dipsadidae', 'typhlopidae', 'aniliidae')):
                    mec = 'REFUGIO'
            return {'tipo': 'animal', 'MEC': mec, 'Mkg': 0.5, 'guild': 3, 'hab': 'terrestre'}
        if grupo == 'Amphibia':
            return {'tipo': 'animal', 'MEC': 'LENTO', 'Mkg': 0.02, 'guild': 2, 'hab': 'terrestre'}
        return {'tipo': 'animal', 'MEC': 'CURSORIAL', 'Mkg': 0.5, 'guild': 2, 'hab': 'terrestre'}

    for loc in LOCAIS:
        grupos = []
        for grupo, arr in facetas_por_local[loc['id']].items():
            for key, count in arr[:TOPN[grupo]]:
                info = cache.get(str(key)) or cache.get(key)
                if not info or not info.get('nome'):
                    continue
                # só espécie binomial (descarta subespécies/híbridos)
                nome = info['nome'].split(' [')[0].strip()
                if len(nome.split()) < 2:
                    continue
                t = traits(nome, grupo, info)
                grupos.append(dict(
                    nome=nome, grupo=grupo, reino=info.get('reino'),
                    classe=info.get('classe'), ordem=info.get('ordem'),
                    familia=info.get('familia'), gbif_key=key,
                    registros=count, **t,
                    fonte='GBIF occurrence search',
                    fonte_url=f'https://www.gbif.org/species/{key}',
                ))
        # remove duplicados e prioriza mais registrados
        vistos = set()
        final = []
        for s in sorted(grupos, key=lambda x: -x['registros']):
            if s['nome'].lower() in vistos:
                continue
            vistos.add(s['nome'].lower())
            final.append(s)
        saida['locais'][loc['id']] = {
            'id': loc['id'], 'nome': loc['nome'], 'uf': loc['uf'],
            'lat': loc['lat'], 'lon': loc['lon'], 'bioma': loc['bioma'],
            'tipo': loc['tipo'], 'n_especies': len(final),
            'fonte': {
                'nome': 'GBIF occurrence search',
                'url': f'https://www.gbif.org/occurrence/search?geometry={caixa(loc["lat"], loc["lon"])}',
                'consultado': date.today().isoformat(),
            },
            'especies': final,
        }
        print(f'  -> {loc["id"]}: {len(final)} espécies', flush=True)

    def json_limpo(o):
        """NaN/Infinity não são JSON válido e quebram JSON.parse no navegador."""
        if isinstance(o, dict):
            return {k: json_limpo(v) for k, v in o.items()}
        if isinstance(o, (list, tuple)):
            return [json_limpo(v) for v in o]
        if isinstance(o, float) and not np.isfinite(o):
            return None
        return o

    dest = os.path.join(OUT, 'amazonia_especies.json')
    with open(dest, 'w', encoding='utf-8') as f:
        json.dump(json_limpo(saida), f, ensure_ascii=False, indent=1, allow_nan=False)
    total = sum(v['n_especies'] for v in saida['locais'].values())
    print(f'OK {dest}: {len(saida["locais"])} locais, {total} registros de espécies', flush=True)


if __name__ == '__main__':
    main()

# -*- coding: utf-8 -*-
"""Resolve apenas os nomes GBIF que faltam no cache, com concorrência moderada."""
import glob
import json
import os
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed

import requests

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
CACHE = os.path.join(ROOT, 'data', 'treino', '_cache', 'gbif')
SPECIES_CACHE = os.path.join(CACHE, '_species_cache.json')
BASE = 'https://api.gbif.org/v1'
lock = threading.Lock()

with open(SPECIES_CACHE, encoding='utf-8') as f:
    cache = json.load(f)

keys = set()
for p in glob.glob(os.path.join(CACHE, '*_*.json')):
    if os.path.basename(p).startswith('_'):
        continue
    try:
        arr = json.load(open(p, encoding='utf-8'))
    except Exception:
        continue
    for item in arr:
        try:
            keys.add(int(item[0]))
        except Exception:
            pass
missing = sorted(k for k in keys if str(k) not in cache)
print('chaves', len(keys), 'faltam', len(missing), flush=True)


def fetch(key):
    headers = {'User-Agent': 'SistemaFogo/2.0 (pesquisa academica; contato local)'}
    for attempt in range(4):
        try:
            r = requests.get(f'{BASE}/species/{key}', headers=headers, timeout=45)
            if r.status_code == 200:
                js = r.json()
                nome = js.get('scientificName') or js.get('canonicalName') or js.get('species')
                if not nome:
                    return key, None
                return key, {
                    'key': key,
                    'nome': nome,
                    'canonico': js.get('canonicalName'),
                    'reino': js.get('kingdom'),
                    'classe': js.get('class'),
                    'ordem': js.get('order'),
                    'familia': js.get('family'),
                    'genero': js.get('genus'),
                    'status': js.get('taxonomicStatus'),
                    'rank': js.get('rank'),
                }
        except Exception:
            pass
    return key, False


done = 0
with ThreadPoolExecutor(max_workers=6) as ex:
    futs = [ex.submit(fetch, k) for k in missing]
    for fut in as_completed(futs):
        key, val = fut.result()
        if val is False:
            continue  # tenta de novo numa próxima execução
        cache[str(key)] = val
        done += 1
        if done % 25 == 0:
            with lock:
                with open(SPECIES_CACHE, 'w', encoding='utf-8') as f:
                    json.dump(cache, f, ensure_ascii=False)
            print('resolvidos', done, '/', len(missing), flush=True)

with open(SPECIES_CACHE, 'w', encoding='utf-8') as f:
    json.dump(cache, f, ensure_ascii=False)
print('OK cache', len(cache), 'resolvidos', sum(1 for v in cache.values() if v), flush=True)

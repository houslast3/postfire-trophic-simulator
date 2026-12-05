<?php
declare(strict_types=1);

/** Regiões do IBGE */
function fogo_regiao_uf(string $uf): string {
    $map = [
        'N'  => ['AC','AM','AP','PA','RO','RR','TO'],
        'NE' => ['AL','BA','CE','MA','PB','PE','PI','RN','SE'],
        'CO' => ['DF','GO','MS','MT'],
        'SE' => ['ES','MG','RJ','SP'],
        'S'  => ['PR','RS','SC'],
    ];
    foreach ($map as $reg => $ufs) if (in_array($uf, $ufs, true)) return $reg;
    return '';
}

/** Lê listao_especies.json (array de animais + array de plantas, ou objeto {animais,plantas}) */
function fogo_listao(): array {
    static $cache = null;
    if (is_array($cache)) return $cache;
    $p = __DIR__ . '/../data/listao_especies.json';
    if (!is_file($p)) return $cache = ['animais'=>[], 'plantas'=>[]];
    $j = json_decode((string)file_get_contents($p), true);
    if (!is_array($j)) return $cache = ['animais'=>[], 'plantas'=>[]];
    $animais = [];
    $plantas = [];
    if (isset($j['animais']) || isset($j['plantas'])) {
        $animais = $j['animais'] ?? [];
        $plantas = $j['plantas'] ?? [];
    } else {
        foreach ($j as $it) {
            if (!is_array($it) || empty($it['nome'])) continue;
            if (isset($it['UFs']) || (isset($it['tipo']) && $it['tipo']==='planta')) $plantas[] = $it;
            else $animais[] = $it;
        }
    }
    return $cache = ['animais'=>$animais, 'plantas'=>$plantas];
}

/** Carrega especies_por_uf.json (opcional; {UF:[{nome,...}]}) */
function fogo_por_uf(): array {
    static $cache = null;
    if (is_array($cache)) return $cache;
    $p = __DIR__ . '/../data/especies_por_uf.json';
    if (!is_file($p)) return $cache = [];
    $j = json_decode((string)file_get_contents($p), true);
    return $cache = is_array($j) ? $j : [];
}

/** Retorna lista de animais relevantes p/ uma UF (limitado). */
function fogo_animais_uf(string $uf, int $limite = 180): array {
    $L = fogo_listao();
    $animais = $L['animais'];
    $idx = [];
    foreach ($animais as $a) if (!empty($a['nome'])) $idx[strtolower($a['nome'])] = $a;

    $porUf = fogo_por_uf();
    if (!empty($porUf[$uf]) && is_array($porUf[$uf])) {
        $out = [];
        foreach ($porUf[$uf] as $it) {
            $nome = $it['nome'] ?? null;
            if (!$nome) continue;
            $out[] = $idx[strtolower($nome)] ?? $it;
            if (count($out) >= $limite) break;
        }
        if (count($out) >= 20) return $out;
    }
    // fallback: primeiros N com Mkg>0, ordenados por "ordem" p/ diversidade
    usort($animais, fn($a,$b)=> ($b['Mkg']??0) <=> ($a['Mkg']??0));
    return array_slice($animais, 0, $limite);
}

/** Retorna plantas para uma UF (usando campo UFs). */
function fogo_plantas_uf(string $uf, int $limite = 40): array {
    $L = fogo_listao();
    $reg = fogo_regiao_uf($uf);
    $ufsReg = [
        'N'=>['AC','AM','AP','PA','RO','RR','TO'],
        'NE'=>['AL','BA','CE','MA','PB','PE','PI','RN','SE'],
        'CO'=>['DF','GO','MS','MT'],
        'SE'=>['ES','MG','RJ','SP'],
        'S'=>['PR','RS','SC'],
    ][$reg] ?? [];
    $out = [];
    foreach ($L['plantas'] as $p) {
        if (empty($p['nome'])) continue;
        $ufs = $p['UFs'] ?? $p['ufs'] ?? [];
        if (!$ufs || in_array($uf, $ufs, true) || array_intersect($ufs, $ufsReg)) $out[] = $p;
        if (count($out) >= $limite) break;
    }
    return $out;
}
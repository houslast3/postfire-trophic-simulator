<?php
declare(strict_types=1);
require_once __DIR__ . '/../includes/db.php';
try {
    $in = fogo_json_in();
    $nome = trim((string)($in['nome'] ?? ''));
    if ($nome === '') $nome = 'Simulação ' . date('d/m H:i');
    // Rejeita nomes que contenham marcações de erro do hosting
    if (preg_match('/https?:|forum|infinityfree|<|>/i', $nome)) {
        $nome = 'Simulação ' . date('d/m H:i');
    }
    $uf = fogo_uf_valida(isset($in['uf']) ? (string)$in['uf'] : null);
    $mes = isset($in['mes']) ? (int)$in['mes'] : null;
    if ($mes !== null && ($mes < 1 || $mes > 12)) $mes = null;
    $sev = isset($in['severidade']) ? max(0.0, min(1.0, (float)$in['severidade'])) : null;
    $area = isset($in['area_km2']) && is_numeric($in['area_km2']) ? (float)$in['area_km2'] : null;
    $lat = isset($in['lat']) && is_numeric($in['lat']) ? (float)$in['lat'] : null;
    $lon = isset($in['lon']) && is_numeric($in['lon']) ? (float)$in['lon'] : null;

    $db = fogo_db();
    $st = $db->prepare('INSERT INTO simulacoes (nome,uf,mes,severidade,area_km2,lat,lon,dados,metricas)
        VALUES (:nome,:uf,:mes,:sev,:area,:lat,:lon,:dados,:metricas)');
    $st->execute([
        ':nome' => $nome,
        ':uf' => $uf,
        ':mes' => $mes,
        ':sev' => $sev,
        ':area' => $area,
        ':lat' => $lat,
        ':lon' => $lon,
        ':dados' => json_encode($in['dados'] ?? [], JSON_UNESCAPED_UNICODE),
        ':metricas' => json_encode($in['metricas'] ?? [], JSON_UNESCAPED_UNICODE),
    ]);
    fogo_json_out(['ok' => true, 'id' => (int)$db->lastInsertId(), 'nome' => $nome]);
} catch (Throwable $e) {
    fogo_json_out(['ok' => false, 'erro' => $e->getMessage()], 500);
}
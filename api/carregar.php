<?php
declare(strict_types=1);
require_once __DIR__ . '/../includes/db.php';
try {
    $id = (int)($_GET['id'] ?? 0);
    if ($id <= 0) fogo_json_out(['ok'=>false,'erro'=>'id inválido'], 400);
    $db = fogo_db();
    $st = $db->prepare('SELECT * FROM simulacoes WHERE id=:id');
    $st->execute([':id'=>$id]);
    $row = $st->fetch();
    if (!$row) fogo_json_out(['ok'=>false,'erro'=>'não encontrada'], 404);
    $row['dados'] = json_decode($row['dados'] ?: '[]', true) ?: [];
    $row['metricas'] = json_decode($row['metricas'] ?: '[]', true) ?: [];
    if (!empty($row['uf']) && !in_array(strtoupper((string)$row['uf']), FOGO_UFS, true)) $row['uf'] = null;
    if (!empty($row['nome']) && preg_match('/https?:|forum|infinityfree|<|>/i', (string)$row['nome'])) $row['nome'] = 'Simulação #'.$id;
    fogo_json_out(['ok'=>true, 'sim'=>$row]);
} catch (Throwable $e) {
    fogo_json_out(['ok'=>false,'erro'=>$e->getMessage()], 500);
}
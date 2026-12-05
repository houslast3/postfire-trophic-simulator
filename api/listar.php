<?php
declare(strict_types=1);
require_once __DIR__ . '/../includes/db.php';
try {
    $db = fogo_db();
    $rows = $db->query('SELECT id,nome,criado_em,uf,mes,severidade,area_km2 FROM simulacoes ORDER BY id DESC LIMIT 200')->fetchAll();
    // Sanitiza qualquer linha antiga que tenha vazamento do hosting
    foreach ($rows as &$r) {
        if (!empty($r['nome']) && preg_match('/https?:|forum|infinityfree|<|>/i', (string)$r['nome'])) {
            $r['nome'] = 'Simulação #' . $r['id'];
        }
        if (!empty($r['uf']) && !in_array(strtoupper((string)$r['uf']), FOGO_UFS, true)) {
            $r['uf'] = null;
        }
    }
    unset($r);
    fogo_json_out(['ok' => true, 'itens' => $rows]);
} catch (Throwable $e) {
    fogo_json_out(['ok' => false, 'erro' => $e->getMessage(), 'itens' => []], 500);
}
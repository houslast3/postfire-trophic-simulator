<?php
declare(strict_types=1);

const FOGO_UFS = ['AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB','PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO'];

function fogo_db(): PDO {
    static $pdo = null;
    if ($pdo instanceof PDO) return $pdo;
    $dir = __DIR__ . '/../data';
    if (!is_dir($dir)) @mkdir($dir, 0775, true);
    $pdo = new PDO('sqlite:' . $dir . '/fogo.db');
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    $pdo->exec('PRAGMA journal_mode=WAL');
    $pdo->exec("CREATE TABLE IF NOT EXISTS simulacoes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT NOT NULL,
        criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
        uf TEXT, mes INTEGER, severidade REAL,
        area_km2 REAL, lat REAL, lon REAL,
        dados TEXT, metricas TEXT
    )");
    $pdo->exec("CREATE TABLE IF NOT EXISTS fontes (
        chave TEXT PRIMARY KEY,
        valor TEXT,
        atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
    )");
    // --- Amazônia: manchas persistidas e espécies colocadas pelo usuário ---
    $pdo->exec("CREATE TABLE IF NOT EXISTS amazonia_manchas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        local_id TEXT NOT NULL,
        tag TEXT NOT NULL,
        nome TEXT,
        lat REAL NOT NULL,
        lon REAL NOT NULL,
        raio_km REAL NOT NULL DEFAULT 25,
        area_km2 REAL,
        criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
        atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(local_id, tag)
    )");
    $pdo->exec("CREATE TABLE IF NOT EXISTS amazonia_colocacoes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        local_id TEXT NOT NULL,
        mancha_tag TEXT NOT NULL,
        nome TEXT NOT NULL,
        tipo TEXT DEFAULT 'animal',
        dados TEXT,
        fonte TEXT,
        criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(local_id, mancha_tag, nome)
    )");
    $pdo->exec("CREATE INDEX IF NOT EXISTS idx_amz_col_local ON amazonia_colocacoes(local_id)");
    $pdo->exec("CREATE INDEX IF NOT EXISTS idx_amz_mancha_local ON amazonia_manchas(local_id)");

    // Colunas de origem dos dados: 1 = mancha/especie de fabrica, 0 = criada/editada pelo usuario.
    $cols = $pdo->query('PRAGMA table_info(amazonia_manchas)')->fetchAll();
    if (!in_array('fabrica', array_column($cols, 'name'), true)) {
        $pdo->exec('ALTER TABLE amazonia_manchas ADD COLUMN fabrica INTEGER DEFAULT 0');
    }
    $cols = $pdo->query('PRAGMA table_info(amazonia_colocacoes)')->fetchAll();
    if (!in_array('fabrica', array_column($cols, 'name'), true)) {
        $pdo->exec('ALTER TABLE amazonia_colocacoes ADD COLUMN fabrica INTEGER DEFAULT 0');
    }
    return $pdo;
}
function fogo_json_out($data, int $code = 200): void {
    if (!headers_sent()) {
        header_remove('Content-Type');
        header('Content-Type: application/json; charset=utf-8');
        header('X-Fogo-Api: 1');
        header('Cache-Control: no-store, max-age=0');
    }
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
function fogo_json_in(): array {
    $raw = file_get_contents('php://input');
    $d = json_decode($raw ?: '[]', true);
    return is_array($d) ? $d : [];
}
function fogo_uf_valida(?string $uf): ?string {
    if (!$uf) return null;
    $uf = strtoupper(trim($uf));
    return in_array($uf, FOGO_UFS, true) ? $uf : null;
}
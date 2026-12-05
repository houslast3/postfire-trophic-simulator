<?php
declare(strict_types=1);
require_once __DIR__ . '/../includes/db.php';

/**
 * Persistência das manchas amazônicas e das espécies colocadas nelas.
 *
 * GET  index.php?api=amazonia&action=carregar[&local_id=manaus][&incluir_especies=0]
 * POST index.php?api=amazonia&action=semear
 * POST index.php?api=amazonia&action=salvar_lote
 * POST index.php?api=amazonia&action=salvar_mancha
 * POST index.php?api=amazonia&action=salvar_especie
 * POST index.php?api=amazonia&action=apagar_mancha
 * POST index.php?api=amazonia&action=apagar_especie
 */
try {
    $db = fogo_db();
    $action = strtolower(trim((string)($_GET['action'] ?? '')));
    $in = fogo_json_in();
    if ($action === '' && isset($in['action'])) $action = strtolower(trim((string)$in['action']));

    $localValido = static function ($v): string {
        $v = function_exists('mb_strtolower') ? mb_strtolower(trim((string)$v), 'UTF-8') : strtolower(trim((string)$v));
        if (!preg_match('/^[\p{L}0-9_\-]{2,64}$/u', $v)) {
            fogo_json_out(['ok' => false, 'erro' => 'local_id inválido'], 400);
        }
        return $v;
    };
    $tagValida = static function ($v): string {
        $v = strtoupper(trim((string)$v));
        if (!preg_match('/^[A-Z0-9_\-]{1,16}$/', $v)) {
            fogo_json_out(['ok' => false, 'erro' => 'tag inválida'], 400);
        }
        return $v;
    };

    if ($action === 'semear') {
        // Cria uma vez as manchas de fabrica (C1/C2) e as especies GBIF de cada localidade.
        // Nunca sobrescreve uma mancha ou especie que o usuario ja tenha salvo.
        $flag = $db->query("SELECT valor FROM fontes WHERE chave='amazonia_fabrica_v1'")->fetchColumn();
        if ($flag) {
            fogo_json_out(['ok' => true, 'cache' => true]);
        }
        $locFile = __DIR__ . '/../data/amazonia_locais.json';
        $espFile = __DIR__ . '/../data/amazonia_especies.json';
        $locData = is_file($locFile) ? json_decode((string)file_get_contents($locFile), true) : null;
        $espData = is_file($espFile) ? json_decode((string)file_get_contents($espFile), true) : null;
        if (!is_array($locData) || !is_array($locData['locais'] ?? null)) {
            fogo_json_out(['ok' => false, 'erro' => 'dados de localidades indisponiveis'], 500);
        }
        $locais = $locData['locais'];
        $especies = is_array($espData) && is_array($espData['locais'] ?? null) ? $espData['locais'] : [];
        $db->beginTransaction();
        $sm = $db->prepare('INSERT OR IGNORE INTO amazonia_manchas
            (local_id,tag,nome,lat,lon,raio_km,area_km2,fabrica)
            VALUES (:l,:t,:n,:lat,:lon,:r,:a,1)');
        $sc = $db->prepare('INSERT OR IGNORE INTO amazonia_colocacoes
            (local_id,mancha_tag,nome,tipo,dados,fonte,fabrica)
            VALUES (:l,:t,:n,:tipo,:d,:f,1)');
        $nManchas = 0;
        $nEspecies = 0;
        foreach ($locais as $lid => $loc) {
            if (!is_array($loc)) continue;
            $lat = (float)($loc['lat'] ?? 0);
            $lon = (float)($loc['lon'] ?? 0);
            $nome = trim((string)($loc['nome'] ?? $lid));
            $defs = [
                ['tag' => 'C1', 'r' => 25.0, 'lat' => $lat, 'lon' => $lon],
                ['tag' => 'C2', 'r' => 18.0, 'lat' => $lat + 0.12, 'lon' => $lon + 0.14],
            ];
            $arr = is_array($especies[$lid]['especies'] ?? null) ? $especies[$lid]['especies'] : [];
            foreach ($defs as $def) {
                $r = (float)$def['r'];
                $sm->execute([
                    ':l' => (string)$lid, ':t' => $def['tag'], ':n' => $nome . ' ' . $def['tag'],
                    ':lat' => (float)$def['lat'], ':lon' => (float)$def['lon'],
                    ':r' => $r, ':a' => M_PI * $r * $r,
                ]);
                $nManchas += $sm->rowCount();
                // C1 guarda a comunidade completa; C2 uma subamostra (metade + as 18 mais registradas).
                $slice = $def['tag'] === 'C1'
                    ? $arr
                    : array_values(array_filter($arr, static function ($s, $i) {
                        return $i < 18 || ($i % 2 === 0);
                    }, ARRAY_FILTER_USE_BOTH));
                foreach ($slice as $sp) {
                    if (!is_array($sp) || trim((string)($sp['nome'] ?? '')) === '') continue;
                    $payload = $sp;
                    unset($payload['nome']);
                    $tipo = (($sp['tipo'] ?? 'animal') === 'planta') ? 'planta' : 'animal';
                    $sc->execute([
                        ':l' => (string)$lid, ':t' => $def['tag'], ':n' => trim((string)$sp['nome']),
                        ':tipo' => $tipo,
                        ':d' => json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                        ':f' => 'GBIF/fábrica',
                    ]);
                    $nEspecies += $sc->rowCount();
                }
            }
        }
        $st = $db->prepare("INSERT INTO fontes (chave,valor,atualizado_em) VALUES ('amazonia_fabrica_v1',:v,CURRENT_TIMESTAMP)
            ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=CURRENT_TIMESTAMP");
        $st->execute([':v' => json_encode(['manchas' => $nManchas, 'especies' => $nEspecies, 'em' => date('c')])]);
        $db->commit();
        fogo_json_out(['ok' => true, 'cache' => false, 'manchas' => $nManchas, 'especies' => $nEspecies]);
    }

    if ($action === 'carregar') {
        $local = isset($_GET['local_id']) ? $localValido($_GET['local_id']) : null;
        if ($local) {
            $st = $db->prepare('SELECT * FROM amazonia_manchas WHERE local_id=:l ORDER BY tag');
            $st->execute([':l' => $local]);
        } else {
            $st = $db->query('SELECT * FROM amazonia_manchas ORDER BY local_id, tag');
        }
        $manchas = $st->fetchAll();
        $incluirEspecies = !isset($_GET['incluir_especies']) || (string)$_GET['incluir_especies'] !== '0';
        if ($local) {
            $st = $db->prepare('SELECT * FROM amazonia_colocacoes WHERE local_id=:l ORDER BY mancha_tag, nome');
            $st->execute([':l' => $local]);
            $cols = $st->fetchAll();
        } elseif ($incluirEspecies) {
            $st = $db->query('SELECT * FROM amazonia_colocacoes ORDER BY local_id, mancha_tag, nome');
            $cols = $st->fetchAll();
        } else {
            $cols = [];
        }
        foreach ($cols as &$c) {
            $c['dados'] = json_decode($c['dados'] ?: '{}', true) ?: [];
        }
        unset($c);
        fogo_json_out(['ok' => true, 'manchas' => $manchas, 'colocacoes' => $cols]);
    }

    if ($action === 'salvar_mancha') {
        $local = $localValido($in['local_id'] ?? '');
        $tag = $tagValida($in['tag'] ?? '');
        $lat = (float)($in['lat'] ?? 0);
        $lon = (float)($in['lon'] ?? 0);
        if ($lat < -90 || $lat > 90 || $lon < -180 || $lon > 180) {
            fogo_json_out(['ok' => false, 'erro' => 'coordenadas inválidas'], 400);
        }
        $raio = max(0.1, min(500.0, (float)($in['raio_km'] ?? 25)));
        $area = isset($in['area_km2']) ? (float)$in['area_km2'] : (M_PI * $raio * $raio);
        $nome = trim((string)($in['nome'] ?? $tag));
        $st = $db->prepare('INSERT INTO amazonia_manchas (local_id,tag,nome,lat,lon,raio_km,area_km2)
            VALUES (:l,:t,:n,:lat,:lon,:r,:a)
            ON CONFLICT(local_id,tag) DO UPDATE SET
              nome=excluded.nome, lat=excluded.lat, lon=excluded.lon,
              raio_km=excluded.raio_km, area_km2=excluded.area_km2,
              atualizado_em=CURRENT_TIMESTAMP');
        $st->execute([':l' => $local, ':t' => $tag, ':n' => $nome, ':lat' => $lat,
                      ':lon' => $lon, ':r' => $raio, ':a' => $area]);
        fogo_json_out(['ok' => true, 'local_id' => $local, 'tag' => $tag]);
    }

    if ($action === 'salvar_especie') {
        $local = $localValido($in['local_id'] ?? '');
        $tag = $tagValida($in['mancha_tag'] ?? ($in['tag'] ?? ''));
        $nome = trim((string)($in['nome'] ?? ''));
        if ($nome === '' || mb_strlen($nome) > 160) {
            fogo_json_out(['ok' => false, 'erro' => 'nome inválido'], 400);
        }
        $dados = is_array($in['dados'] ?? null) ? $in['dados'] : $in;
        unset($dados['action'], $dados['local_id'], $dados['mancha_tag']);
        $tipo = (($dados['tipo'] ?? 'animal') === 'planta') ? 'planta' : 'animal';
        $fonte = trim((string)($in['fonte'] ?? ($dados['fonte'] ?? 'manual')));
        $st = $db->prepare('INSERT INTO amazonia_colocacoes (local_id,mancha_tag,nome,tipo,dados,fonte)
            VALUES (:l,:t,:n,:tipo,:d,:f)
            ON CONFLICT(local_id,mancha_tag,nome) DO UPDATE SET
              tipo=excluded.tipo, dados=excluded.dados, fonte=excluded.fonte');
        $st->execute([':l' => $local, ':t' => $tag, ':n' => $nome, ':tipo' => $tipo,
                      ':d' => json_encode($dados, JSON_UNESCAPED_UNICODE), ':f' => $fonte]);
        fogo_json_out(['ok' => true, 'id' => (int)$db->lastInsertId()]);
    }

    if ($action === 'apagar_mancha') {
        $local = $localValido($in['local_id'] ?? '');
        $tag = $tagValida($in['tag'] ?? '');
        $db->beginTransaction();
        $st = $db->prepare('DELETE FROM amazonia_colocacoes WHERE local_id=:l AND mancha_tag=:t');
        $st->execute([':l' => $local, ':t' => $tag]);
        $st = $db->prepare('DELETE FROM amazonia_manchas WHERE local_id=:l AND tag=:t');
        $st->execute([':l' => $local, ':t' => $tag]);
        $db->commit();
        fogo_json_out(['ok' => true]);
    }

    if ($action === 'apagar_especie') {
        $local = $localValido($in['local_id'] ?? '');
        $tag = $tagValida($in['mancha_tag'] ?? ($in['tag'] ?? ''));
        $nome = trim((string)($in['nome'] ?? ''));
        $st = $db->prepare('DELETE FROM amazonia_colocacoes WHERE local_id=:l AND mancha_tag=:t AND nome=:n');
        $st->execute([':l' => $local, ':t' => $tag, ':n' => $nome]);
        fogo_json_out(['ok' => true]);
    }

    if ($action === 'salvar_lote') {
        $local = $localValido($in['local_id'] ?? '');
        $manchas = is_array($in['manchas'] ?? null) ? $in['manchas'] : [];
        $colocacoes = is_array($in['colocacoes'] ?? null) ? $in['colocacoes'] : [];
        $db->beginTransaction();
        $sm = $db->prepare('INSERT INTO amazonia_manchas (local_id,tag,nome,lat,lon,raio_km,area_km2)
            VALUES (:l,:t,:n,:lat,:lon,:r,:a)
            ON CONFLICT(local_id,tag) DO UPDATE SET
              nome=excluded.nome, lat=excluded.lat, lon=excluded.lon,
              raio_km=excluded.raio_km, area_km2=excluded.area_km2,
              atualizado_em=CURRENT_TIMESTAMP');
        foreach ($manchas as $m) {
            if (!is_array($m)) continue;
            $tag = $tagValida($m['tag'] ?? '');
            $raio = max(0.1, min(500.0, (float)($m['raio_km'] ?? 25)));
            $sm->execute([
                ':l' => $local, ':t' => $tag,
                ':n' => trim((string)($m['nome'] ?? $tag)),
                ':lat' => (float)($m['lat'] ?? 0), ':lon' => (float)($m['lon'] ?? 0),
                ':r' => $raio,
                ':a' => isset($m['area_km2']) ? (float)$m['area_km2'] : (M_PI * $raio * $raio),
            ]);
        }
        $sc = $db->prepare('INSERT INTO amazonia_colocacoes (local_id,mancha_tag,nome,tipo,dados,fonte)
            VALUES (:l,:t,:n,:tipo,:d,:f)
            ON CONFLICT(local_id,mancha_tag,nome) DO UPDATE SET
              tipo=excluded.tipo, dados=excluded.dados, fonte=excluded.fonte');
        foreach ($colocacoes as $c) {
            if (!is_array($c) || trim((string)($c['nome'] ?? '')) === '') continue;
            $tag = $tagValida($c['mancha_tag'] ?? ($c['tag'] ?? ''));
            $tipo = (($c['tipo'] ?? 'animal') === 'planta') ? 'planta' : 'animal';
            $sc->execute([
                ':l' => $local, ':t' => $tag, ':n' => trim((string)$c['nome']),
                ':tipo' => $tipo,
                ':d' => json_encode($c['dados'] ?? $c, JSON_UNESCAPED_UNICODE),
                ':f' => trim((string)($c['fonte'] ?? 'manual')),
            ]);
        }
        $db->commit();
        fogo_json_out(['ok' => true, 'manchas' => count($manchas), 'colocacoes' => count($colocacoes)]);
    }

    fogo_json_out(['ok' => false, 'erro' => 'ação desconhecida: ' . $action], 400);
} catch (Throwable $e) {
    if (isset($db) && $db instanceof PDO && $db->inTransaction()) $db->rollBack();
    fogo_json_out(['ok' => false, 'erro' => $e->getMessage()], 500);
}

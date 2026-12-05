<?php
declare(strict_types=1);
require_once __DIR__ . '/../includes/db.php';
$in = fogo_json_in();
$id = (int)($in['id'] ?? 0);
if ($id <= 0) fogo_json_out(['ok'=>false,'erro'=>'id inválido'], 400);
$db = fogo_db();
$st = $db->prepare('DELETE FROM simulacoes WHERE id=:id');
$st->execute([':id'=>$id]);
fogo_json_out(['ok'=>true, 'apagado'=>$st->rowCount()]);
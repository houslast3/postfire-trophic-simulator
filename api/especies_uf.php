<?php
declare(strict_types=1);
require_once __DIR__ . '/../includes/db.php';
require_once __DIR__ . '/../includes/especies.php';

$uf = preg_replace('/[^A-Z]/', '', strtoupper((string)($_GET['uf'] ?? '')));
if ($uf === '') fogo_json_out(['ok'=>false,'erro'=>'uf obrigatória'], 400);

$limite = max(20, min(500, (int)($_GET['limite'] ?? 180)));
$animais = fogo_animais_uf($uf, $limite);
$plantas = fogo_plantas_uf($uf, 40);

fogo_json_out([
    'ok' => true,
    'uf' => $uf,
    'regiao' => fogo_regiao_uf($uf),
    'animais' => array_values($animais),
    'plantas' => array_values($plantas),
    'total_animais_listao' => count(fogo_listao()['animais']),
    'total_plantas_listao' => count(fogo_listao()['plantas']),
]);
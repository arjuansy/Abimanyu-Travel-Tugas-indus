<?php
// C:\xampp\htdocs\abimanyu-travel\api\koneksi.php
header('Content-Type: application/json; charset=utf-8');

$host = "127.0.0.1";
$port = 3307;
$user = "root";
$pass = "";
$db   = "db_abimanyu_travel";

$conn = mysqli_connect($host, $user, $pass, $db, $port);

if (!$conn) {
    http_response_code(500);
    echo json_encode([
        "ok" => false,
        "error" => "Koneksi database gagal: " . mysqli_connect_error()
    ]);
    exit;
}

mysqli_set_charset($conn, "utf8mb4");
?>
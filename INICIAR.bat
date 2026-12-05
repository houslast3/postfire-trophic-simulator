@echo off
setlocal
cd /d "%~dp0"
title Sistema Fogo

set "PHP_EXE="
where php >nul 2>nul
if not errorlevel 1 (
  php -v >nul 2>nul
  if not errorlevel 1 set "PHP_EXE=php"
)

rem Locais comuns de instalacao (XAMPP, WAMP, Laragon e PHP standalone)
if not defined PHP_EXE if exist "C:\xampp\php\php.exe" set "PHP_EXE=C:\xampp\php\php.exe"
if not defined PHP_EXE if exist "C:\wamp64\bin\php\php.exe" set "PHP_EXE=C:\wamp64\bin\php\php.exe"
if not defined PHP_EXE if exist "C:\laragon\bin\php\php.exe" set "PHP_EXE=C:\laragon\bin\php\php.exe"
if not defined PHP_EXE if exist "C:\php\php.exe" set "PHP_EXE=C:\php\php.exe"

if not defined PHP_EXE (
  echo.
  echo PHP nao encontrado.
  echo Instale o XAMPP ou coloque o caminho do php.exe no PATH.
  echo Exemplo: C:\xampp\php\php.exe
  echo Download: https://www.apachefriends.org/
  echo.
  pause
  exit /b 1
)

echo === Sistema Fogo ===
echo PHP: %PHP_EXE%
echo Servindo em http://127.0.0.1:8000/index.php
echo Feche esta janela para encerrar o servidor.
echo.

start "" "http://127.0.0.1:8000/index.php"
"%PHP_EXE%" -S 127.0.0.1:8000

echo.
echo Servidor encerrado.
pause

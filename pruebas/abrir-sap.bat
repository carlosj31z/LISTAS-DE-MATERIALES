@echo off
chcp 65001 >nul
title Chrome de pruebas para SAP
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Falta Node.js. Instala la version LTS desde https://nodejs.org y vuelve a abrir este archivo.
  pause
  exit /b 1
)
if not exist node_modules\playwright (
  echo Preparando por primera vez. Puede tardar un minuto...
  call npm run preparar
  if errorlevel 1 (
    echo No se pudo preparar. Copia el mensaje de arriba y enviaselo a Claude.
    pause
    exit /b 1
  )
)
node sap-real.js %*
echo.
echo Envia a Claude el archivo salida\diagnostico.json
if exist salida explorer salida
pause

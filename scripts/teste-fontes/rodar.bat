@echo off
rem Rotina de teste das fontes: 1) regras de gravacao (sem rede)  2) saude das fontes (online).
rem Duplo-clique: so mostra o resultado. Agendado (com argumento): registra no painel e avisa os admins.
chcp 65001 >nul
cd /d "%~dp0..\.."
set NODE_NO_WARNINGS=1
echo === 1. Regras de gravacao ===
node --test "scripts/teste-fontes/*.test.mjs"
set REGRAS=%ERRORLEVEL%
echo.
echo === 2. Saude das fontes ===
if "%~1"=="" (node scripts/teste-fontes/saude-fontes.mjs) else (node scripts/teste-fontes/saude-fontes.mjs --alertar)
set FONTES=%ERRORLEVEL%
if "%~1"=="" pause
if not "%REGRAS%"=="0" exit /b 1
exit /b %FONTES%

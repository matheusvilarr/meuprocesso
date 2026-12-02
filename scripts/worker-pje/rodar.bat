@echo off
rem Worker do PJe: andamentos direto da consulta publica do tribunal (TJDFT).
rem Duplo-clique pra rodar agora. Por padrao SO SIMULA (nao grava nada).
rem Gravacao: PJE_GRAVAR=1 no .env. Agendamento: ver LEIA-ME.md.
chcp 65001 >nul
cd /d "%~dp0"
set NODE_NO_WARNINGS=1
node worker.mjs %*
set CODIGO=%ERRORLEVEL%
if "%~1"=="" pause
exit /b %CODIGO%

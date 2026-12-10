@echo off
REM Roda a fila de conversao STJ (AREsp/REsp -> numero CNJ) e importa os
REM resultados no sistema.
REM   Duplo-clique: mostra o resumo e espera voce apertar uma tecla.
REM   "rodar.bat auto" (Agendador do Windows): sem pausa, grava em fila_stj.log.
REM   Qualquer outro argumento (ex: painel dos workers): sem pausa, saida na tela.

set VENV=%USERPROFILE%\scrapling-env\.venv
set LOG=%USERPROFILE%\scrapling-env\fila_stj.log
set PYTHONIOENCODING=utf-8

if not exist "%VENV%\Scripts\python.exe" (
  echo Venv do Scrapling nao encontrado em %VENV%
  echo Veja scripts\fila_stj\requirements.txt para montar o ambiente.
  if "%~1"=="" pause
  exit /b 1
)

if /i "%1"=="auto" (
  echo. >> "%LOG%"
  echo ===== %date% %time% ===== >> "%LOG%"
  "%VENV%\Scripts\python.exe" "%~dp0worker.py" >> "%LOG%" 2>&1
  exit /b %errorlevel%
)

"%VENV%\Scripts\python.exe" "%~dp0worker.py"
set CODIGO=%errorlevel%
if not "%~1"=="" exit /b %CODIGO%

echo.
pause
exit /b %CODIGO%

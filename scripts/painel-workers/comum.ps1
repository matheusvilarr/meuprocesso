# Configuração comum do painel (painel.ps1) e do executor (executar.ps1) dos workers locais.
# Salvo em UTF-8 COM BOM: o Windows PowerShell 5.1 lê arquivo sem BOM como ANSI e estraga os acentos.

$Raiz         = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$PastaPainel  = $PSScriptRoot
$Historico    = Join-Path $PastaPainel 'historico.log'
$PastaTarefas = '\MeuProcesso\'
$VenvStj      = Join-Path $env:USERPROFILE 'scrapling-env\.venv'

# Horários deslocados dos do computador do Matheus (LEIA-ME de cada worker): se um computador
# estiver desligado, o outro cobre. Rodar junto não estraga nada — DJEN reivindica cada item da
# fila de forma atômica e o PJe relê o processo antes de gravar —, só repete trabalho.
$Workers = @(
  [pscustomobject]@{
    Id = 'djen'; Nome = 'Worker DJEN'; Pasta = 'scripts\worker-djen'
    Resumo = 'Pronto em|Nada a fazer|ERRO|Já tem uma execução'
    Agenda = @{ Inicio = '08:00'; IntervaloH = 2; DuracaoH = 14 }; AgendaTexto = 'a cada 2h, das 8h às 22h'
  }
  [pscustomobject]@{
    Id = 'pje'; Nome = 'Worker PJe'; Pasta = 'scripts\worker-pje'
    Resumo = 'Pronto: |SIMULAÇÃO pronta|ERRO|Já tem uma execução'
    Agenda = @{ Inicio = '08:30'; IntervaloH = 3; DuracaoH = 12 }; AgendaTexto = 'a cada 3h, das 8h30 às 20h30'
  }
  [pscustomobject]@{
    Id = 'teste-fontes'; Nome = 'Teste das fontes'; Pasta = 'scripts\teste-fontes'
    Resumo = '^\d+ fonte\(s\):|ERRO'
    Agenda = @{ Inicio = '12:00' }; AgendaTexto = '1x por dia, 12h'
  }
  [pscustomobject]@{
    Id = 'fila-stj'; Nome = 'Fila STJ'; Pasta = 'scripts\fila_stj'
    Resumo = 'Fila vazia|Nenhum número resolvido|OK: |Falhou|ERRO'
    Agenda = $null; AgendaTexto = 'só manual (rodar agora)'
  }
)

function Get-Worker([string]$id) { $Workers | Where-Object Id -eq $id }

# Agendador e janelas novas podem herdar um PATH de antes da instalação do Node.
function Initialize-Node {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    $nodejs = Join-Path $env:ProgramFiles 'nodejs'
    if (Test-Path (Join-Path $nodejs 'node.exe')) { $env:Path = "$nodejs;$env:Path" }
  }
}

# O que falta neste computador para o worker rodar (lista vazia = pronto).
function Get-Pendencias($w) {
  Initialize-Node
  $p = @()
  $envDjen = Join-Path $Raiz 'scripts\worker-djen\.env'
  if ($w.Id -eq 'fila-stj') {
    if (-not (Test-Path (Join-Path $VenvStj 'Scripts\python.exe'))) { $p += "ambiente Python do Scrapling ($VenvStj)" }
    if (-not ((Test-Path (Join-Path $Raiz 'scripts\fila_stj\.env')) -or (Test-Path $envDjen))) { $p += 'scripts\worker-djen\.env' }
    return $p
  }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { $p += 'Node.js' }
  if (-not (Test-Path (Join-Path $Raiz 'node_modules'))) { $p += 'npm ci na raiz do projeto' }
  $temEnv = (Test-Path $envDjen) -or ($w.Id -eq 'pje' -and (Test-Path (Join-Path $Raiz 'scripts\worker-pje\.env')))
  if (-not $temEnv -and $w.Id -ne 'teste-fontes') { $p += 'scripts\worker-djen\.env' }
  return $p
}

# Última linha de cada worker no historico.log: "aaaa-mm-dd HH:mm | id | situação | duração | resumo".
function Read-UltimasExecucoes {
  $ultimas = @{}
  if (Test-Path $Historico) {
    foreach ($linha in Get-Content $Historico -Encoding UTF8 -Tail 500) {
      $c = $linha -split ' \| ', 5
      if ($c.Count -eq 5) { $ultimas[$c[1]] = [pscustomobject]@{ Quando = $c[0]; Situacao = $c[2]; Duracao = $c[3]; Resumo = $c[4] } }
    }
  }
  $ultimas
}

function Register-Worker($w) {
  $exec = Join-Path $PastaPainel 'executar.ps1'
  $acao = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory $Raiz `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -File `"$exec`" -Worker $($w.Id)"
  $a = $w.Agenda
  $gatilho = New-ScheduledTaskTrigger -Daily -At $a.Inicio
  if ($a.IntervaloH) {
    # +1 min: garante que o último horário (ex.: 22h) ainda cai dentro da janela de repetição.
    $gatilho.Repetition = (New-ScheduledTaskTrigger -Once -At $a.Inicio `
      -RepetitionInterval (New-TimeSpan -Hours $a.IntervaloH) `
      -RepetitionDuration (New-TimeSpan -Minutes ($a.DuracaoH * 60 + 1))).Repetition
  }
  # StartWhenAvailable: computador desligado no horário → roda assim que ligar.
  # WakeToRun: computador suspenso → acorda para rodar (precisa de "Permitir despertadores", ver abaixo).
  $cfg = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2)
  Register-ScheduledTask -TaskPath $PastaTarefas -TaskName $w.Nome -Action $acao -Trigger $gatilho -Settings $cfg `
    -Description "MeuProcesso: $($w.Nome) ($($w.AgendaTexto)). Painel: scripts\painel-workers\painel.bat" -Force | Out-Null
}

# "Permitir despertadores" do plano de energia (Suspender): sem ele ligado, a tarefa com WakeToRun
# não acorda o PC. 0 = desativado, 1 = ativado, 2 = só os importantes (os do Agendador não contam).
$GuidDespertador = 'bd3b718a-0680-4d9d-8ab2-e1d2b4ac806d'
function Get-Despertador {
  try {
    # Os dois últimos 0x... do bloco são o valor na tomada (CA) e na bateria (CC) — o texto vem no idioma do Windows.
    $hex = [regex]::Matches((powercfg /q SCHEME_CURRENT SUB_SLEEP $GuidDespertador | Out-String), '0x([0-9a-fA-F]{8})')
    if ($LASTEXITCODE -ne 0 -or $hex.Count -lt 2) { return $null }
    [pscustomobject]@{
      Tomada  = [Convert]::ToInt32($hex[$hex.Count - 2].Groups[1].Value, 16)
      Bateria = [Convert]::ToInt32($hex[$hex.Count - 1].Groups[1].Value, 16)
    }
  } catch { $null }
}

# Só na tomada: notebook na bateria não é acordado (a rodada fica para quando ele acordar).
function Enable-DespertadorNaTomada {
  powercfg /setacvalueindex SCHEME_CURRENT SUB_SLEEP $GuidDespertador 1 | Out-Null
  if ($LASTEXITCODE -ne 0) { return $false }
  powercfg /setactive SCHEME_CURRENT | Out-Null
  $d = Get-Despertador
  [bool]($d -and $d.Tomada -eq 1)
}

function Get-TarefaWorker($w) {
  Get-ScheduledTask -TaskPath $PastaTarefas -TaskName $w.Nome -ErrorAction SilentlyContinue
}

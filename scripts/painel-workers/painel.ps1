# Painel dos workers deste computador: última e próxima execução, resultado, rodar agora, agendar.
# Abrir com painel.bat (duplo-clique). Atualiza sozinho a cada 20s.
. (Join-Path $PSScriptRoot 'comum.ps1')
$Host.UI.RawUI.WindowTitle = 'MeuProcesso - Painel dos workers'

function Format-Quando($d) {
  if (-not $d -or $d.Year -lt 2000) { return $null }
  $hoje = (Get-Date).Date
  $dia = if ($d.Date -eq $hoje) { 'hoje' } elseif ($d.Date -eq $hoje.AddDays(1)) { 'amanhã' } elseif ($d.Date -eq $hoje.AddDays(-1)) { 'ontem' } else { $d.ToString('dd/MM') }
  "$dia $($d.ToString('HH:mm'))"
}

function Show-Painel {
  Clear-Host
  Write-Host ''
  Write-Host "  MEU PROCESSO - WORKERS DESTE COMPUTADOR ($env:COMPUTERNAME)" -ForegroundColor Cyan -NoNewline
  Write-Host "      $(Get-Date -Format 'dd/MM/yyyy HH:mm:ss')" -ForegroundColor DarkGray
  Write-Host ''
  $ultimas = Read-UltimasExecucoes
  $cores = @{ 'ok' = 'Green'; 'pulou' = 'DarkYellow'; 'falhou' = 'Red'; 'nao-configurado' = 'Yellow' }
  $rotulos = @{ 'ok' = 'OK'; 'pulou' = 'PULOU (já rodando)'; 'falhou' = 'FALHOU'; 'nao-configurado' = 'NÃO CONFIGURADO' }
  $i = 0
  $temTarefa = $false
  foreach ($w in $Workers) {
    $i++
    $tarefa = Get-TarefaWorker $w
    $info = if ($tarefa) { $tarefa | Get-ScheduledTaskInfo } else { $null }
    $trava = Join-Path $Raiz "$($w.Pasta)\.rodando"
    $rodando = ($tarefa -and $tarefa.State -eq 'Running') -or (Test-Path $trava) -or
               (Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
                 Where-Object { $_.CommandLine -match "executar\.ps1.*-Worker $([regex]::Escape($w.Id))(\s|$)" })

    Write-Host ("  [{0}] {1,-20}" -f $i, $w.Nome) -NoNewline
    if ($rodando) { Write-Host 'RODANDO AGORA' -ForegroundColor Magenta } else { Write-Host '' }

    $pend = @(Get-Pendencias $w)
    if ($pend.Count) { Write-Host "      Falta: $($pend -join '; ')" -ForegroundColor Yellow }

    $u = $ultimas[$w.Id]
    if ($u) {
      $quando = Format-Quando ([datetime]::ParseExact($u.Quando, 'yyyy-MM-dd HH:mm', $null))
      Write-Host "      Última:  $quando  " -NoNewline
      Write-Host $rotulos[$u.Situacao] -ForegroundColor $cores[$u.Situacao] -NoNewline
      Write-Host " ($($u.Duracao))"
      $resumo = if ($u.Resumo.Length -gt 110) { $u.Resumo.Substring(0, 107) + '...' } else { $u.Resumo }
      Write-Host "               $resumo" -ForegroundColor DarkGray
    } else {
      Write-Host '      Última:  nunca rodou neste computador' -ForegroundColor DarkGray
    }

    if ($tarefa) {
      $estado = if ($tarefa.State -eq 'Disabled') { ' (DESATIVADA)' } else { '' }
      $prox = Format-Quando $info.NextRunTime
      Write-Host "      Próxima: $(if ($prox) { $prox } else { '-' })   ($($w.AgendaTexto))$estado"
      if (-not $tarefa.Settings.WakeToRun) {
        Write-Host '      Não acorda o PC suspenso — aperte A para atualizar o agendamento.' -ForegroundColor Yellow
      }
      $temTarefa = $true
    } elseif ($w.Agenda) {
      Write-Host "      Próxima: não agendado  (sugerido: $($w.AgendaTexto))" -ForegroundColor DarkGray
    } else {
      Write-Host "      Próxima: $($w.AgendaTexto)" -ForegroundColor DarkGray
    }
    Write-Host ''
  }
  if ($temTarefa) {
    $d = Get-Despertador
    if ($d -and $d.Tomada -ne 1) {
      Write-Host '  Energia: "Permitir despertadores" desligado na tomada — o PC suspenso não acorda. Aperte A.' -ForegroundColor Yellow
      Write-Host ''
    }
  }
  Write-Host '  [1-4] rodar agora   [V] ver saída da última rodada   [H] histórico' -ForegroundColor Cyan
  Write-Host '  [A] agendar         [D] desagendar                   [Enter] atualizar   [S] sair' -ForegroundColor Cyan
}

function Read-Numero([string]$pergunta) {
  $r = Read-Host "  $pergunta (1-$($Workers.Count), Enter cancela)"
  if ($r -match '^\d+$' -and [int]$r -ge 1 -and [int]$r -le $Workers.Count) { return $Workers[[int]$r - 1] }
  $null
}

function Start-Worker($w) {
  $exec = Join-Path $PastaPainel 'executar.ps1'
  Start-Process powershell.exe -WorkingDirectory $Raiz -ArgumentList @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$exec`"", '-Worker', $w.Id, '-Interativo')
}

function Invoke-Agendar {
  Write-Host ''
  foreach ($w in $Workers | Where-Object Agenda) {
    $pend = @(Get-Pendencias $w)
    if ($pend.Count) {
      Write-Host "  $($w.Nome): não agendado — falta $($pend -join '; ')" -ForegroundColor Yellow
      continue
    }
    try {
      Register-Worker $w
      Write-Host "  $($w.Nome): agendado ($($w.AgendaTexto))" -ForegroundColor Green
    } catch { Write-Host "  $($w.Nome): erro ao agendar — $($_.Exception.Message)" -ForegroundColor Red }
  }
  Write-Host ''
  $d = Get-Despertador
  if (-not $d) {
    Write-Host '  Energia: este PC não mostra a opção "Permitir despertadores" — pode não acordar da suspensão.' -ForegroundColor Yellow
  } elseif ($d.Tomada -eq 1) {
    Write-Host '  Energia: o PC acorda da suspensão para rodar (na tomada).' -ForegroundColor Green
  } elseif (Enable-DespertadorNaTomada) {
    Write-Host '  Energia: liguei "Permitir despertadores" na tomada — o PC agora acorda da suspensão para rodar.' -ForegroundColor Green
  } else {
    Write-Host '  Energia: não consegui ligar "Permitir despertadores". Ligue à mão: Painel de Controle → Opções de' -ForegroundColor Yellow
    Write-Host '  Energia → Alterar configurações do plano → avançadas → Suspender → Permitir despertadores → Ativar.' -ForegroundColor Yellow
  }
  if ($d -and $d.Bateria -ne 1) {
    Write-Host '  Na bateria o PC não é acordado: a rodada perdida roda assim que ele acordar.' -ForegroundColor DarkGray
  }
  Write-Host '  Desligado não acorda: roda assim que ligar. A rodada não deixa o PC dormir no meio.' -ForegroundColor DarkGray
  Write-Host '  A Fila STJ fica manual (rodar agora), como no computador do Matheus.' -ForegroundColor DarkGray
  Read-Host '  Enter para voltar' | Out-Null
}

function Invoke-Desagendar {
  $r = Read-Host "  Desagendar qual? (1-$($Workers.Count), T = todos, Enter cancela)"
  $alvo = if ($r -match '^[tT]$') { @($Workers) }
          elseif ($r -match '^\d+$' -and [int]$r -ge 1 -and [int]$r -le $Workers.Count) { @($Workers[[int]$r - 1]) }
          else { @() }
  if (-not $alvo.Count) { return }
  foreach ($x in $alvo) {
    if (Get-TarefaWorker $x) {
      Unregister-ScheduledTask -TaskPath $PastaTarefas -TaskName $x.Nome -Confirm:$false
      Write-Host "  $($x.Nome): removido do Agendador." -ForegroundColor Green
    }
  }
  Read-Host '  Enter para voltar' | Out-Null
}

$ultimoDesenho = [datetime]::MinValue
while ($true) {
  if (((Get-Date) - $ultimoDesenho).TotalSeconds -ge 20) {
    Show-Painel
    $ultimoDesenho = Get-Date
  }
  if (-not [Console]::KeyAvailable) { Start-Sleep -Milliseconds 250; continue }
  $tecla = [Console]::ReadKey($true)
  $c = "$($tecla.KeyChar)".ToLower()
  Write-Host ''
  switch -Regex ($c) {
    '^[1-9]$' { if ([int]$c -le $Workers.Count) { Start-Worker $Workers[[int]$c - 1]; Start-Sleep -Seconds 2 } }
    '^v$'     { $w = Read-Numero 'Ver a saída de qual?'
                if ($w) { $f = Join-Path $PastaPainel "ultima-$($w.Id).txt"
                          if (Test-Path $f) { Start-Process notepad.exe "`"$f`"" } else { Write-Host '  Ainda não rodou.'; Start-Sleep 2 } } }
    '^h$'     { if (Test-Path $Historico) { Start-Process notepad.exe "`"$Historico`"" } }
    '^a$'     { Invoke-Agendar }
    '^d$'     { Invoke-Desagendar }
    '^s$'     { exit 0 }
  }
  $ultimoDesenho = [datetime]::MinValue
}

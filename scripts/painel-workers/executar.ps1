# Roda um worker, guarda a saída e o resultado, e avisa com uma notificação do Windows.
# Chamado pelo Agendador de Tarefas (janela minimizada) ou pelo painel (-Interativo: janela aberta
# e espera Enter no fim). Uso: executar.ps1 -Worker djen|pje|teste-fontes|fila-stj [-Interativo]
param(
  [Parameter(Mandatory)][string]$Worker,
  [switch]$Interativo
)
. (Join-Path $PSScriptRoot 'comum.ps1')

$w = Get-Worker $Worker
if (-not $w) { Write-Host "Worker desconhecido: $Worker"; exit 2 }

[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$env:PYTHONIOENCODING = 'utf-8'
$Host.UI.RawUI.WindowTitle = "MeuProcesso - $($w.Nome)"
Initialize-Node

function Show-Notificacao([string]$titulo, [string]$texto) {
  try {
    $null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
    $null = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
    $esc = { param($s) [Security.SecurityElement]::Escape($s) }
    $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
    $xml.LoadXml("<toast><visual><binding template='ToastGeneric'><text>$(& $esc $titulo)</text><text>$(& $esc $texto)</text></binding></visual></toast>")
    # Identidade do próprio Windows PowerShell — dispensa registrar um app só para notificar.
    $app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show(
      [Windows.UI.Notifications.ToastNotification]::new($xml))
  } catch {}
}

$inicio = Get-Date
$saida  = New-Object System.Collections.Generic.List[string]
Write-Host "== $($w.Nome) - $($inicio.ToString('dd/MM/yyyy HH:mm')) ==" -ForegroundColor Cyan

$pendencias = @(Get-Pendencias $w)
if ($pendencias.Count) {
  $codigo = 2
  $saida.Add("NÃO CONFIGURADO neste computador — falta: $($pendencias -join '; ')")
  Write-Host $saida[-1] -ForegroundColor Yellow
} else {
  # Pelo rodar.bat de cada worker (com argumento = sem pausa no fim), para não duplicar como cada um roda.
  # 2>&1 dentro do cmd: no PowerShell 5.1 o stderr de programa externo vira "erro" vermelho.
  # Impede o PC de suspender no meio da rodada: acordado por tarefa, o Windows volta a dormir em
  # ~2 min se ninguém pedir. Vale enquanto esta linha de execução espera o worker; desfeito no fim.
  $energia = $null
  try {
    Add-Type -Namespace MeuProcesso -Name Energia -ErrorAction Stop -MemberDefinition `
      '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint esFlags);'
    $energia = [MeuProcesso.Energia]
    $null = $energia::SetThreadExecutionState([uint32]2147483649)   # ES_CONTINUOUS | ES_SYSTEM_REQUIRED
  } catch {}

  $pasta = Join-Path $Raiz $w.Pasta
  & cmd.exe /d /c "cd /d `"$pasta`" && .\rodar.bat agendado 2>&1" | ForEach-Object { $saida.Add($_); Write-Host $_ }
  $codigo = $LASTEXITCODE

  if ($energia) { try { $null = $energia::SetThreadExecutionState([uint32]2147483648) } catch {} }   # ES_CONTINUOUS: volta ao normal
}

$duracao = (Get-Date) - $inicio
$durTexto = if ($duracao.TotalMinutes -ge 1) { '{0}m{1:00}s' -f [int][math]::Floor($duracao.TotalMinutes), $duracao.Seconds } else { '{0}s' -f [int]$duracao.TotalSeconds }

$tiraHora = { param($l) ($l -replace '^\[[^\]]+\]\s*', '').Trim() }
$linhaResumo = $saida | Where-Object { (& $tiraHora $_) -match $w.Resumo } | Select-Object -Last 1
if (-not $linhaResumo) { $linhaResumo = $saida | Where-Object { $_.Trim() } | Select-Object -Last 1 }
$resumo = (& $tiraHora "$linhaResumo") -replace '\s*\|\s*', ' / '
if (-not $resumo) { $resumo = '(sem saída)' }

$situacao = if ($codigo -eq 2 -and $pendencias.Count) { 'nao-configurado' }
            elseif ($resumo -match 'Já tem uma execução') { 'pulou' }
            elseif ($codigo -eq 0) { 'ok' } else { 'falhou' }

Set-Content -Path (Join-Path $PastaPainel "ultima-$($w.Id).txt") -Encoding UTF8 -Value (
  @("$($w.Nome) — $($inicio.ToString('dd/MM/yyyy HH:mm:ss')) — $situacao em $durTexto (código $codigo)", '') + $saida)
Add-Content -Path $Historico -Encoding UTF8 -Value (
  '{0} | {1} | {2} | {3} | {4}' -f $inicio.ToString('yyyy-MM-dd HH:mm'), $w.Id, $situacao, $durTexto, $resumo)

$rotulo = @{ 'ok' = 'OK'; 'pulou' = 'já estava rodando'; 'falhou' = 'FALHOU'; 'nao-configurado' = 'não configurado' }[$situacao]
Show-Notificacao "$($w.Nome): $rotulo ($durTexto)" $resumo

if ($Interativo) {
  Write-Host ''
  Write-Host "Resultado: $rotulo em $durTexto" -ForegroundColor $(if ($situacao -eq 'ok') { 'Green' } else { 'Yellow' })
  Read-Host 'Enter para fechar'
}
exit $codigo

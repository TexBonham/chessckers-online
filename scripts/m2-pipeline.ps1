# M2 Task 7, unattended: wait for the teacher games, pack, train, Easy gates, reference matches, balance report.
# Every step resumes or skips through its own DONE marker, so running this again after a reboot carries on.
# Expects the teacher games in <M2>\teacher (default ..\runs\m2 beside the repo; see train/RUNBOOK.md).
# Start detached:  Start-Process pwsh -ArgumentList '-ExecutionPolicy','Bypass','-File','scripts\m2-pipeline.ps1' -WindowStyle Minimized
param([int]$GateGames = 100, [int]$Epochs = 12, [string]$Reports = '', [string]$Repo = '', [string]$Python = '', [string]$M2 = '')
# Failure is judged by exit codes only: tools print harmless warnings on stderr. Run with pwsh (PowerShell 7).
$ErrorActionPreference = 'Continue'
$env:Path = "C:\Program Files\nodejs;" + $env:Path
$m2 = $M2
if ($m2 -eq '') {
  $m2 = Join-Path $PSScriptRoot '..\..\runs\m2'
}
New-Item -ItemType Directory -Force $m2 | Out-Null
$m2 = Resolve-Path $m2
$repo = $Repo
if ($repo -eq '') {
  $repo = Join-Path $PSScriptRoot '..' | Resolve-Path
}
$py = $Python
if ($py -eq '') {
  $py = Join-Path $PSScriptRoot '..\..\venv\Scripts\python.exe' | Resolve-Path
}
$log = Join-Path $m2 'pipeline.log'
Set-Location $repo

function Say($text) {
  $line = "$(Get-Date -Format o)  $text"
  $line | Out-File $log -Append -Encoding utf8
  Write-Host $line
}

function Exec($label, $exe, [string[]]$argList) {
  Say "start: $label"
  & $exe @argList *>> $log
  if ($LASTEXITCODE -ne 0) {
    Say "FAILED: $label (exit $LASTEXITCODE)"
    'failed' | Out-File (Join-Path $m2 'PIPELINE-FAILED') -Encoding utf8
    exit 1
  }
  Say "done: $label"
}

Remove-Item (Join-Path $m2 'PIPELINE-FAILED') -ErrorAction SilentlyContinue
Say 'pipeline started'
while (-not (Test-Path (Join-Path $m2 'teacher\DONE'))) {
  Start-Sleep -Seconds 60
}
Say 'teacher games are DONE'
Exec 'pack' $py @('-m', 'train.pack', '--src', (Join-Path $m2 'teacher'), '--out', (Join-Path $m2 'packed'))
Exec 'train' $py @('-m', 'train.train', '--data', (Join-Path $m2 'packed'), '--run', (Join-Path $m2 'train'), '--name', 'm2', '--epochs', "$Epochs")
$model = Join-Path $m2 'train\model.onnx'
$arenaRuns = @(
  @('gate-search_easy', "trained:${model}:200", 'search:easy', '300'),
  @('gate-mcts_easy', "trained:${model}:200", 'mcts:easy', '300'),
  @('ref-policy-search_easy', "trained:${model}:0", 'search:easy', '300'),
  @('ref-search_medium', "trained:${model}:200", 'search:medium', '1000')
)
foreach ($m in $arenaRuns) {
  Exec "arena $($m[0])" 'npm.cmd' @('run', '-s', 'shard:run', '--', '--kind', 'arena', '--dir', (Join-Path $m2 "arena\$($m[0])"),
    '--games', "$GateGames", '--workers', '8', '--a', $m[1], '--b', $m[2], '--time', $m[3], '--max', '300', '--seed', '1')
}
$reports = $Reports
if ($reports -eq '') {
  $reports = Join-Path $repo 'docs\reports'
}
Exec 'balance: teacher games' 'npm.cmd' @('run', '-s', 'balance', '--', '--in', (Join-Path $m2 'teacher'),
  '--title', 'Balance at M2: 10,000 depth-3 search games', '--out', (Join-Path $reports '2026-12-15-balance-m2-teacher.md'))
Exec 'balance: gate games' 'npm.cmd' @('run', '-s', 'balance', '--', '--in', (Join-Path $m2 'arena\gate-search_easy\report.json'),
  '--in', (Join-Path $m2 'arena\gate-mcts_easy\report.json'), '--title', 'Balance at M2: Easy gate games (trained vs Easy)',
  '--out', (Join-Path $reports '2026-12-15-balance-m2-gates.md'))
'done' | Out-File (Join-Path $m2 'PIPELINE-DONE') -Encoding utf8
Say 'pipeline DONE'

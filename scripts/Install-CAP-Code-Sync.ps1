<#
Sinkron KODE aplikasi CAP antar komputer lokal lewat GitHub (bukan data).

Setiap komputer tetap memakai database sendiri (data/ tidak pernah ikut git).
Yang diselaraskan hanya kode yang sudah di-commit di cabang main:
  - commit baru di GitHub  -> diambil ke komputer ini (fast-forward saja)
  - commit lokal yang belum ada di GitHub -> dikirim (push)
Server yang berjalan dengan `node --watch` otomatis memuat ulang kode baru,
dan sesi login tetap berlaku (disimpan di database).

Pemakaian:
  .\scripts\Install-CAP-Code-Sync.ps1              # pasang tugas terjadwal (tiap 5 menit)
  .\scripts\Install-CAP-Code-Sync.ps1 -Minutes 2   # interval lain
  .\scripts\Install-CAP-Code-Sync.ps1 -RunOnce     # sinkron sekali sekarang
  .\scripts\Install-CAP-Code-Sync.ps1 -Uninstall   # hapus tugas terjadwal

Pengaman:
  - Hanya berjalan di cabang main dan saat tidak ada merge/rebase yang sedang berlangsung.
  - Tarik hanya fast-forward; bila perubahan lokal yang belum di-commit bertabrakan, git
    menolak dan tidak ada yang berubah.
  - Bila kedua komputer sama-sama punya commit baru (bercabang), rebase hanya dicoba saat
    tidak ada perubahan yang belum di-commit; bila bentrok, rebase dibatalkan dan dicatat.
  - Perubahan yang belum di-commit TIDAK pernah di-commit atau dikirim otomatis.
  - Log: runtime\code-sync.log
#>
param(
  [switch]$RunOnce,
  [switch]$Uninstall,
  [ValidateRange(1, 1440)][int]$Minutes = 5
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$taskName = 'CAP Sinkron Kode'

function Find-Git {
  $cmd = Get-Command git -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $candidates = @(
    "$env:ProgramFiles\Git\cmd\git.exe",
    "$env:LOCALAPPDATA\Programs\Git\cmd\git.exe",
    "$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\git\cmd\git.exe"
  )
  foreach ($c in $candidates) { if ($c -and (Test-Path $c)) { return $c } }
  throw 'git tidak ditemukan. Pasang Git for Windows terlebih dahulu.'
}

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Tugas '$taskName' dihapus."
  return
}

if (-not $RunOnce) {
  $null = Find-Git
  # conhost --headless menjalankan PowerShell (dan git di dalamnya) tanpa jendela console sama sekali;
  # -WindowStyle Hidden saja masih membuat jendela berkedip tiap kali tugas berjalan.
  $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" -Argument "--headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`" -RunOnce" -WorkingDirectory $root
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $Minutes)
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
  $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description "Sinkron kode CAP ($root) dengan GitHub tiap $Minutes menit. Data/database tidak ikut." -Force | Out-Null
  Write-Host "Tugas '$taskName' terpasang: tiap $Minutes menit, folder $root."
  Write-Host 'Log: runtime\code-sync.log. Sinkron pertama berjalan 1 menit lagi.'
  return
}

# ---- Sinkron sekali ----
$git = Find-Git
$env:GIT_TERMINAL_PROMPT = '0'
$logDir = Join-Path $root 'runtime'
New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir 'code-sync.log'
if ((Test-Path $log) -and (Get-Item $log).Length -gt 1MB) { Move-Item $log "$log.1" -Force }
function Write-Log([string]$message) { Add-Content -Path $log -Value ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $message) -Encoding UTF8 }
function Invoke-Git {
  $output = & $git -C $root @args 2>&1 | ForEach-Object { "$_" }
  [pscustomobject]@{ Ok = ($LASTEXITCODE -eq 0); Text = ($output -join ' | ') }
}

$ErrorActionPreference = 'Continue'
$branch = (Invoke-Git rev-parse --abbrev-ref HEAD).Text
if ($branch -ne 'main') { Write-Log "LEWATI: cabang aktif '$branch', bukan main."; return }
$gitDir = Join-Path $root '.git'
if ((Test-Path "$gitDir\MERGE_HEAD") -or (Test-Path "$gitDir\rebase-merge") -or (Test-Path "$gitDir\rebase-apply")) { Write-Log 'LEWATI: merge/rebase sedang berlangsung.'; return }

$fetch = Invoke-Git fetch --quiet origin main
if (-not $fetch.Ok) { Write-Log "GAGAL fetch: $($fetch.Text)"; return }
$counts = ((Invoke-Git rev-list --left-right --count HEAD...origin/main).Text -split '\s+')
$ahead = [int]$counts[0]; $behind = [int]$counts[1]
if ($ahead -eq 0 -and $behind -eq 0) { return }

if ($behind -gt 0 -and $ahead -gt 0) {
  $dirty = (Invoke-Git status --porcelain --untracked-files=no).Text
  if ($dirty) { Write-Log "TERTUNDA: bercabang ($ahead lokal, $behind GitHub) dan ada perubahan belum di-commit. Commit dulu, sinkron berikutnya mencoba lagi."; return }
  $rebase = Invoke-Git rebase --quiet origin/main
  if (-not $rebase.Ok) { $null = Invoke-Git rebase --abort; Write-Log "BENTROK: commit lokal dan GitHub mengubah baris yang sama. Rebase dibatalkan, perlu diselesaikan manual. $($rebase.Text)"; return }
  Write-Log "REBASE: $ahead commit lokal ditaruh di atas $behind commit GitHub."
  $behind = 0
}

if ($behind -gt 0) {
  $merge = Invoke-Git merge --ff-only --quiet origin/main
  if (-not $merge.Ok) { Write-Log "TERTUNDA tarik: perubahan lokal yang belum di-commit bertabrakan dengan kode baru. $($merge.Text)"; return }
  Write-Log "TARIK: $behind commit baru dari GitHub -> $((Invoke-Git rev-parse --short HEAD).Text)"
}

$ahead = [int](((Invoke-Git rev-list --left-right --count HEAD...origin/main).Text -split '\s+')[0])
if ($ahead -gt 0) {
  $push = Invoke-Git push --quiet origin main
  if (-not $push.Ok) { Write-Log "GAGAL push: $($push.Text)"; return }
  Write-Log "KIRIM: $ahead commit lokal -> GitHub $((Invoke-Git rev-parse --short HEAD).Text)"
}

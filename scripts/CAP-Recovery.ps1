# CAP Recovery: mengembalikan CAP ke snapshot terbaru yang databasenya terbukti sehat.
# Sumbernya scripts\CAP-Recovery.ps1; salinan di folder utama diperbarui otomatis saat server CAP menyala.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
if ((Split-Path -Leaf $root) -eq 'scripts') { $root = Split-Path -Parent $root }
$runner = Join-Path $root 'scripts\cap_recovery_runner.cjs'

if (-not (Test-Path -LiteralPath $runner)) {
  throw 'CAP Recovery belum tersedia. Jalankan pembaruan CAP Analytics terlebih dahulu.'
}
$bundledNode = Join-Path $root 'runtime\node\bin\node.exe'
$node = if (Test-Path -LiteralPath $bundledNode) { $bundledNode } else { (Get-Command node -ErrorAction Stop).Source }

Write-Host 'Memeriksa snapshot. Untuk database besar ini dapat memakan beberapa menit...'
$name = & $node --no-warnings $runner $node $root none find-healthy
if ($LASTEXITCODE -ne 0 -or -not $name) {
  throw 'Tidak ada snapshot dengan database yang sehat di komputer ini. Tidak ada yang diubah. Periksa folder arsip snapshot.'
}

Write-Host "Snapshot sehat terbaru: $name" -ForegroundColor Cyan
Write-Host 'Data yang dimasukkan sesudah waktu snapshot itu tidak akan tampil lagi. Database sekarang tetap disimpan di data\recovery\snapshots (berakhiran sebelum-pemulihan).'
$answer = Read-Host 'Hentikan CAP, pulihkan snapshot ini, lalu jalankan ulang? (Y/N)'
if ($answer -notmatch '^[Yy]') { exit 0 }

& $node --no-warnings $runner $node $root $name restore
if ($LASTEXITCODE -eq 0) {
  Write-Host 'CAP Recovery selesai. Buka kembali http://localhost:3100.' -ForegroundColor Green
} else {
  $report = Join-Path $root 'data\recovery\last-restart.json'
  if (Test-Path -LiteralPath $report) { Write-Host (Get-Content -LiteralPath $report -Raw -Encoding UTF8 | ConvertFrom-Json).detail -ForegroundColor Yellow }
  throw 'CAP Recovery belum berhasil. Coba jalankan sebagai administrator, atau kirim Paket Diagnostik.'
}
Read-Host 'Tekan Enter untuk menutup'
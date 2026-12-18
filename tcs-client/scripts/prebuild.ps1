param(
    [ValidateSet("client", "server")]
    [string]$Mode = "client",
    [switch]$SkipClean
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$distDir = Join-Path $projectRoot "dist"

if (-not $SkipClean -and (Test-Path $distDir)) {
    Get-ChildItem -Path $distDir -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -like "TCS-*-Setup-*.exe" -or $_.Name -like "TCS-*-Setup-*.exe.blockmap" } |
        Remove-Item -Force -ErrorAction SilentlyContinue
}

$sidebarScript = Join-Path $PSScriptRoot "make-nsis-sidebar.ps1"
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $sidebarScript -Mode $Mode -Lang hr
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $sidebarScript -Mode $Mode -Lang en

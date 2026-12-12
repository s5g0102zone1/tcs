param(
    [string]$Version = "",
    [switch]$BumpMinor,
    [switch]$IncludeLinux,
    [switch]$SkipBuild,
    [switch]$SkipPush,
    [string]$Message = ""
)

$ErrorActionPreference = "Stop"

$ClientDir  = "F:\tcs-client"
$ServerDir  = "F:\tcs-server"
$SyncScript = "C:\Users\Silvio\.tcs-git-sync\sync-to-github.ps1"

$serverPkgPath = Join-Path $ServerDir "package.json"
$currentPkg = Get-Content $serverPkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
$parts = ([string]$currentPkg.version).Split(".")
$major = [int]$parts[0]
$minor = [int]$parts[1]

if ($BumpMinor) {
    $minor = $minor + 1
    $shortVer = "$major.$minor"
} elseif (-not [string]::IsNullOrWhiteSpace($Version)) {
    $clean = $Version.Trim().TrimStart("v", "V")
    $vParts = $clean.Split(".")
    if ($vParts.Count -lt 2) {
        throw "Invalid -Version '$Version'. Use format like 2.22 or 2.22.0."
    }
    $shortVer = "$($vParts[0]).$($vParts[1])"
} else {
    $shortVer = "$major.$minor"
}

$fullVer = "$shortVer.0"
Write-Output "=== TCS Release Pipeline: v$shortVer ($fullVer) ==="

function Replace-InFile {
    param([string]$Path, [string]$Pattern, [string]$Replacement)
    $raw = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
    $updated = [regex]::Replace($raw, $Pattern, $Replacement)
    if ($updated -ne $raw) {
        [System.IO.File]::WriteAllText($Path, $updated, (New-Object System.Text.UTF8Encoding($false)))
        Write-Output "Updated version in $Path -> $shortVer"
    }
}

# Sync version across all 5 locations
Replace-InFile (Join-Path $ClientDir "package.json") '"version"\s*:\s*"[0-9]+\.[0-9]+\.[0-9]+"' "`"version`": `"$fullVer`""
Replace-InFile (Join-Path $ServerDir "package.json") '"version"\s*:\s*"[0-9]+\.[0-9]+\.[0-9]+"' "`"version`": `"$fullVer`""
Replace-InFile (Join-Path $ClientDir "public\index.html") 'Tactical Chat System v[0-9]+\.[0-9]+' "Tactical Chat System v$shortVer"
Replace-InFile (Join-Path $ServerDir "server-ui.html") '(TCS Poslu[^\s]+ v)[0-9]+\.[0-9]+' "`${1}$shortVer"
Replace-InFile (Join-Path $ServerDir "server\server.js") 'TCS-Tactical-Map/[0-9]+\.[0-9]+' "TCS-Tactical-Map/$shortVer"

if (-not $SkipBuild) {
    Write-Output "`n--- Building TCS Client v$shortVer ---"
    Push-Location $ClientDir
    try {
        & npm run build
        if ($LASTEXITCODE -ne 0) { throw "Client build failed ($LASTEXITCODE)" }
    } finally {
        Pop-Location
    }

    Write-Output "`n--- Building TCS Server v$shortVer ---"
    Push-Location $ServerDir
    try {
        & npm run build
        if ($LASTEXITCODE -ne 0) { throw "Server build failed ($LASTEXITCODE)" }
    } finally {
        Pop-Location
    }

    $signScript = Join-Path $ServerDir "scripts\sign-installer.ps1"
    if (Test-Path $signScript) {
        $toSign = @(
            (Join-Path $ClientDir "dist\TCS-Klijent-Setup-$fullVer.exe"),
            (Join-Path $ServerDir "dist\TCS-Server-Setup-$fullVer.exe")
        ) | Where-Object { Test-Path $_ }
        if ($toSign.Count -gt 0) {
            Write-Output "`n--- Digitally signing Windows installers (SHA-256) ---"
            try {
                & $signScript -FilePaths $toSign
            } catch {
                Write-Warning "Signing skipped/warn: $($_.Exception.Message)"
            }
        }
    }

    if ($IncludeLinux) {
        Write-Output "`n--- Building TCS Client Linux v$shortVer ---"
        Push-Location $ClientDir
        try {
            Get-ChildItem (Join-Path $ClientDir "dist") -Filter "TCS-*-Linux-*.tar.gz" -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
            & npm run build:linux
            if ($LASTEXITCODE -ne 0) { throw "Client Linux build failed ($LASTEXITCODE)" }
        } finally {
            Pop-Location
        }

        Write-Output "`n--- Building TCS Server Linux v$shortVer ---"
        Push-Location $ServerDir
        try {
            Get-ChildItem (Join-Path $ServerDir "dist") -Filter "TCS-*-Linux-*.tar.gz" -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
            & npm run build:linux
            if ($LASTEXITCODE -ne 0) { throw "Server Linux build failed ($LASTEXITCODE)" }
        } finally {
            Pop-Location
        }
    }

    # Copy user manuals (.txt and .pdf) directly alongside installers in dist/
    $docsSrc = Join-Path $ServerDir "docs"
    if (Test-Path $docsSrc) {
        foreach ($dOut in @((Join-Path $ClientDir "dist"), (Join-Path $ServerDir "dist"))) {
            if (Test-Path $dOut) {
                Get-ChildItem $dOut -Filter "TCS-Korisnicke-Upute-*" -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
                Get-ChildItem $docsSrc -Filter "TCS-Korisnicke-Upute-*" -File -ErrorAction SilentlyContinue | ForEach-Object {
                    Copy-Item $_.FullName -Destination (Join-Path $dOut $_.Name) -Force
                }
            }
        }
    }
}

if (-not $SkipPush) {
    Write-Output "`n--- Syncing to GitHub ---"
    $commitMsg = if (-not [string]::IsNullOrWhiteSpace($Message)) { $Message } else { "Release v$shortVer" }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $SyncScript -Message $commitMsg
    if ($LASTEXITCODE -ne 0) { throw "GitHub sync failed ($LASTEXITCODE)" }
}

Write-Output "`n=== Done: TCS v$shortVer ==="

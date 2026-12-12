param(
    [string]$Version = "2.39"
)

$ErrorActionPreference = "Stop"

$ServerDocs = "F:\tcs-server\docs"
$ClientDocs = "F:\tcs-client\docs"
$FontsCss   = "F:\tcs-server\assets\fonts\fonts.css"

New-Item -ItemType Directory -Force -Path $ServerDocs, $ClientDocs | Out-Null

# Locate headless Edge or Chrome for crisp PDF rendering with full Croatian diacritics
$browser = @(
    "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    "C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    "C:\Program Files\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $browser) {
    throw "Neither Microsoft Edge nor Google Chrome found for PDF generation."
}

function Convert-TxtToPdf {
    param(
        [string]$TxtPath,
        [string]$PdfPath,
        [string]$DocTitle,
        [string]$DocSubtitle
    )

    $rawText = [System.IO.File]::ReadAllText($TxtPath, [System.Text.Encoding]::UTF8)
    $escaped = [System.Net.WebUtility]::HtmlEncode($rawText)
    $fontsHref = ([System.Uri]::new($FontsCss)).AbsoluteUri

    $html = @"
<!DOCTYPE html>
<html lang="hr">
<head>
<meta charset="UTF-8">
<title>$DocTitle</title>
<link rel="stylesheet" href="$fontsHref">
<style>
  @page {
    size: A4 portrait;
    margin: 14mm 14mm 16mm 14mm;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0;
    font-family: "Inter", "Segoe UI", sans-serif;
    color: #111827;
    background: #ffffff;
  }
  .doc-banner {
    background: linear-gradient(135deg, #0c140f 0%, #15261c 65%, #1d3627 100%);
    color: #ffffff;
    border-radius: 10px;
    padding: 16px 20px;
    margin-bottom: 14px;
    border-left: 5px solid #22c55e;
  }
  .doc-kicker {
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 1.8px;
    color: #d4a853;
    text-transform: uppercase;
    margin-bottom: 4px;
  }
  .doc-title {
    font-family: "Plus Jakarta Sans", "Inter", sans-serif;
    font-size: 18px;
    font-weight: 800;
    margin: 0 0 4px 0;
    letter-spacing: 0.3px;
  }
  .doc-sub {
    font-size: 10.5px;
    color: #cbd5e1;
    margin: 0;
  }
  pre {
    font-family: "Consolas", "Courier New", monospace;
    font-size: 8.6pt;
    line-height: 1.44;
    white-space: pre-wrap;
    word-wrap: break-word;
    margin: 0;
    color: #111827;
  }
</style>
</head>
<body>
  <div class="doc-banner">
    <div class="doc-kicker">TACTICAL CHAT SYSTEM (TCS) &bull; SLUŽBENA DOKUMENTACIJA</div>
    <div class="doc-title">$DocTitle</div>
    <div class="doc-sub">$DocSubtitle</div>
  </div>
  <pre>$escaped</pre>
</body>
</html>
"@

    $tmpHtml = Join-Path $env:TEMP ("tcs-doc-" + [System.Guid]::NewGuid().ToString("N") + ".html")
    $tmpProf = Join-Path $env:TEMP ("tcs-pdf-prof-" + [System.Guid]::NewGuid().ToString("N"))
    try {
        [System.IO.File]::WriteAllText($tmpHtml, $html, [System.Text.UTF8Encoding]::new($false))
        $uri = ([System.Uri]::new($tmpHtml)).AbsoluteUri
        if (Test-Path $PdfPath) { Remove-Item $PdfPath -Force }
        $args = @(
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--no-first-run",
            "--no-default-browser-check",
            "--user-data-dir=`"$tmpProf`"",
            "--no-pdf-header-footer",
            "--print-to-pdf=`"$PdfPath`"",
            "`"$uri`""
        )
        Start-Process -FilePath $browser -ArgumentList ($args -join " ") -WindowStyle Hidden -Wait | Out-Null
        if (-not (Test-Path $PdfPath) -or (Get-Item $PdfPath).Length -lt 1000) {
            throw "Failed to generate PDF: $PdfPath"
        }
        Write-Output ("Generated PDF: {0} ({1:N1} KB)" -f $PdfPath, ((Get-Item $PdfPath).Length / 1KB))
    } finally {
        if (Test-Path $tmpHtml) { Remove-Item $tmpHtml -Force -ErrorAction SilentlyContinue }
        if (Test-Path $tmpProf) { Remove-Item $tmpProf -Recurse -Force -ErrorAction SilentlyContinue }
    }
}

$winTxt = Join-Path $ServerDocs "TCS-Korisnicke-Upute-Windows-v$Version.txt"
$winPdf = Join-Path $ServerDocs "TCS-Korisnicke-Upute-Windows-v$Version.pdf"
$linTxt = Join-Path $ServerDocs "TCS-Korisnicke-Upute-Linux-v$Version.txt"
$linPdf = Join-Path $ServerDocs "TCS-Korisnicke-Upute-Linux-v$Version.pdf"

if (Test-Path $winTxt) {
    Convert-TxtToPdf -TxtPath $winTxt -PdfPath $winPdf -DocTitle "Tactical Chat System v$Version — Korisničke upute (Windows)" -DocSubtitle "Zatvorena LAN mreža • HTTPS / WSS (TLS) • Lokalna autentikacija • Korak po korak"
}
if (Test-Path $linTxt) {
    Convert-TxtToPdf -TxtPath $linTxt -PdfPath $linPdf -DocTitle "Tactical Chat System v$Version — Korisničke upute (Linux)" -DocSubtitle "Desktop GUI + Headless systemd • Samba AD DC & OpenLDAP • HTTPS / WSS (TLS)"
}

# Remove stale older doc versions from both server/docs and client/docs
Get-ChildItem $ServerDocs -Filter "TCS-Korisnicke-Upute-*" -File | Where-Object { $_.Name -notlike "*-v$Version.*" } | Remove-Item -Force
Get-ChildItem $ClientDocs -Filter "TCS-Korisnicke-Upute-*" -File -ErrorAction SilentlyContinue | Remove-Item -Force

# Mirror current v$Version docs into tcs-client/docs so client electron-builder can package them cleanly
Get-ChildItem $ServerDocs -Filter "TCS-Korisnicke-Upute-*-v$Version.*" -File | ForEach-Object {
    Copy-Item $_.FullName -Destination (Join-Path $ClientDocs $_.Name) -Force
}

Write-Output "Synced v$Version manuals to $ServerDocs and $ClientDocs."

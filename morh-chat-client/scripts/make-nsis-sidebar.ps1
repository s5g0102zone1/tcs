param(
    [ValidateSet("client", "server")]
    [string]$Mode = "client"
)

Add-Type -AssemblyName System.Drawing

$projectRoot = Split-Path -Parent $PSScriptRoot
$buildDir = Join-Path $projectRoot "build"
if (-not (Test-Path $buildDir)) {
    New-Item -ItemType Directory -Path $buildDir -Force | Out-Null
}

$outBmpPath = Join-Path $buildDir "installerSidebar.bmp"
$width = 164
$height = 314

$bmp = New-Object System.Drawing.Bitmap($width, $height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.TextRenderingHint = [System.Drawing.TextRenderingHint]::AntiAliasGridFit

# Tamna bazna pozadina
$bgRect = New-Object System.Drawing.Rectangle(0, 0, $width, $height)
$bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(9, 13, 10))
$g.FillRectangle($bgBrush, $bgRect)

# Slika vojnika (centrirani crop da se ne izobliči)
$soldierCandidates = @(
    (Join-Path $projectRoot "assets\soldier-bg.jpg"),
    (Join-Path $projectRoot "assets\soldier-bg.png"),
    (Join-Path $projectRoot "public\assets\soldier-bg.jpg"),
    (Join-Path $projectRoot "public\soldier-bg.jpg")
)
$soldierPath = $soldierCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($soldierPath) {
    try {
        $img = [System.Drawing.Image]::FromFile($soldierPath)
        $scale = [Math]::Max($width / $img.Width, $height / $img.Height)
        $drawW = [int][Math]::Ceiling($img.Width * $scale)
        $drawH = [int][Math]::Ceiling($img.Height * $scale)
        $drawX = [int](($width - $drawW) / 2)
        $drawY = 0
        $g.DrawImage($img, $drawX, $drawY, $drawW, $drawH)
        $img.Dispose()
    } catch {}
}

# Tamni gradijent preko slike vojnika kao na predlošku
$gradBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    $bgRect,
    [System.Drawing.Color]::FromArgb(190, 7, 10, 8),
    [System.Drawing.Color]::FromArgb(230, 7, 10, 8),
    90.0
)
$g.FillRectangle($gradBrush, $bgRect)

# Zaobljena kutija za TCS logo (gore lijevo)
function New-RoundedRectPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $path.AddArc($x, $y, $d, $d, 180, 90)
    $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}

$logoBoxPath = New-RoundedRectPath 10 14 34 34 8
$logoBoxFill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(170, 11, 16, 12))
$logoBoxPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(110, 104, 184, 132), 1)
$g.FillPath($logoBoxFill, $logoBoxPath)
$g.DrawPath($logoBoxPen, $logoBoxPath)

# TCS logo unutar kutije
$logoCandidates = @(
    (Join-Path $projectRoot "assets\tcs-logo-white.png"),
    (Join-Path $projectRoot "public\assets\tcs-logo-white.png"),
    (Join-Path $projectRoot "assets\logo.png")
)
$logoPath = $logoCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($logoPath) {
    try {
        $logoImg = [System.Drawing.Image]::FromFile($logoPath)
        $g.DrawImage($logoImg, 14, 18, 26, 26)
        $logoImg.Dispose()
    } catch {}
}

# Unicode znakovi (bez greške kodiranja)
$bullet = [char]0x2022
$cc     = [char]0x010D # č
$zz     = [char]0x017E # ž
$ZZ     = [char]0x017D # Ž

$goldBrush  = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(199, 154, 72))
$whiteBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
$mutedBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(220, 232, 224))

$kickerFont = New-Object System.Drawing.Font("Segoe UI", 5.6, [System.Drawing.FontStyle]::Bold)
$brandFont  = New-Object System.Drawing.Font("Segoe UI", 7.0, [System.Drawing.FontStyle]::Bold)
$heroFont   = New-Object System.Drawing.Font("Segoe UI", 16.0, [System.Drawing.FontStyle]::Bold)
$descFont   = New-Object System.Drawing.Font("Segoe UI", 7.4, [System.Drawing.FontStyle]::Regular)
$footerFont = New-Object System.Drawing.Font("Segoe UI", 6.5, [System.Drawing.FontStyle]::Bold)

if ($Mode -eq "server") {
    $kickerText = "OPERATIVNI SUSTAV $bullet SERVER"
    $descText   = "Centralni LAN poslu${zz}itelj za sigurnu takti${cc}ku koordinaciju, upravljanje kanalima, nadzor klijenata i arhiviranje."
} else {
    $kickerText = "OPERATIVNI SUSTAV $bullet KLIJENT"
    $descText   = "Zatvoreni LAN komunikacijski sustav za sigurnu takti${cc}ku koordinaciju, kanale, privatne poruke i datoteke."
}

# Gornji tekst desno od loga
$g.DrawString($kickerText, $kickerFont, $goldBrush, (New-Object System.Drawing.RectangleF(49, 16, 110, 14)))
$g.DrawString("TACTICAL CHAT SYSTEM", $brandFont, $whiteBrush, (New-Object System.Drawing.RectangleF(49, 28, 110, 24)))

# Veliki naslov u sredini (kao na predlošku)
$g.DrawString("TACTICAL", $heroFont, $whiteBrush, (New-Object System.Drawing.RectangleF(10, 112, 146, 26)))
$g.DrawString("CHAT",     $heroFont, $whiteBrush, (New-Object System.Drawing.RectangleF(10, 136, 146, 26)))
$g.DrawString("SYSTEM",   $heroFont, $whiteBrush, (New-Object System.Drawing.RectangleF(10, 160, 146, 26)))

# Poseban opis za Klijent / Server
$g.DrawString($descText, $descFont, $mutedBrush, (New-Object System.Drawing.RectangleF(10, 194, 144, 88)))

# Donja oznaka
$g.DrawString("AES-256 $bullet v2.6", $footerFont, $goldBrush, (New-Object System.Drawing.RectangleF(10, 290, 144, 16)))

$g.Dispose()
$bmp.Save($outBmpPath, [System.Drawing.Imaging.ImageFormat]::Bmp)
$bmp.Dispose()

Write-Output "Generirano ($Mode): $outBmpPath (164x314 BMP)"
param(
    [string[]]$TargetBuildDirs = @("F:\tcs-client\build", "F:\tcs-server\build"),
    [string]$LogoSource = "F:\tcs-server\assets\tcs-logo-white.png"
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

if (-not (Test-Path $LogoSource)) {
    throw "Logo source not found: $LogoSource"
}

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

function Render-TcsDarkIconBitmap([int]$size, [System.Drawing.Image]$logoImg) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $pad = [float]($size * 0.04)
    $boxSize = [float]($size - ($pad * 2))
    $radius = [float]($boxSize * 0.22)
    $rect = New-Object System.Drawing.RectangleF($pad, $pad, $boxSize, $boxSize)
    $path = New-RoundedRectPath $pad $pad $boxSize $boxSize $radius

    # Deep dark tactical emerald-black gradient background
    $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        $rect,
        [System.Drawing.Color]::FromArgb(255, 16, 30, 22),
        [System.Drawing.Color]::FromArgb(255, 7, 13, 10),
        135.0
    )
    $g.FillPath($bgBrush, $path)

    # Subtle inner highlight ring + outer crisp dark/gold tactical border
    $borderWidth = [Math]::Max(1.0, [float]($size * 0.032))
    $borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(235, 199, 154, 72), $borderWidth)
    $g.DrawPath($borderPen, $path)

    # Crisp centered white TCS emblem inside the dark badge
    $logoPad = [float]($size * 0.16)
    $logoSize = [float]($size - ($logoPad * 2))
    $g.DrawImage($logoImg, $logoPad, $logoPad, $logoSize, $logoSize)

    $borderPen.Dispose()
    $bgBrush.Dispose()
    $path.Dispose()
    $g.Dispose()
    return $bmp
}

function Write-MultiResIco([string]$outPath, [System.Drawing.Image]$logoImg, [int[]]$sizes = @(16, 24, 32, 48, 64, 128, 256)) {
    $pngChunks = @()
    foreach ($sz in $sizes) {
        $bmp = Render-TcsDarkIconBitmap -size $sz -logoImg $logoImg
        $ms = New-Object System.IO.MemoryStream
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $bmp.Dispose()
        $pngChunks += ,@($sz, $ms.ToArray())
        $ms.Dispose()
    }

    $fs = [System.IO.File]::Open($outPath, [System.IO.FileMode]::Create)
    $bw = New-Object System.IO.BinaryWriter($fs)
    try {
        # ICONDIR header
        $bw.Write([UInt16]0)                    # Reserved
        $bw.Write([UInt16]1)                    # Type: ICO
        $bw.Write([UInt16]$pngChunks.Count)     # Image count

        $offset = 6 + (16 * $pngChunks.Count)
        foreach ($entry in $pngChunks) {
            $sz = [int]$entry[0]
            $bytes = [byte[]]$entry[1]
            $dimByte = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
            $bw.Write($dimByte)                 # Width
            $bw.Write($dimByte)                 # Height
            $bw.Write([byte]0)                  # Color palette
            $bw.Write([byte]0)                  # Reserved
            $bw.Write([UInt16]1)                # Color planes
            $bw.Write([UInt16]32)               # Bits per pixel
            $bw.Write([UInt32]$bytes.Length)    # Data size
            $bw.Write([UInt32]$offset)          # Offset
            $offset += $bytes.Length
        }
        foreach ($entry in $pngChunks) {
            $bw.Write([byte[]]$entry[1])
        }
    } finally {
        $bw.Dispose()
        $fs.Dispose()
    }
}

$logoImg = [System.Drawing.Image]::FromFile($LogoSource)
try {
    foreach ($dir in $TargetBuildDirs) {
        if (-not (Test-Path $dir)) {
            New-Item -ItemType Directory -Force -Path $dir | Out-Null
        }
        $pngPath = Join-Path $dir "icon.png"
        $icoPath = Join-Path $dir "icon.ico"

        $bmp512 = Render-TcsDarkIconBitmap -size 512 -logoImg $logoImg
        $bmp512.Save($pngPath, [System.Drawing.Imaging.ImageFormat]::Png)
        $bmp512.Dispose()

        Write-MultiResIco -outPath $icoPath -logoImg $logoImg
        Write-Output "Generated dark badge icons: $icoPath & $pngPath"
    }
} finally {
    $logoImg.Dispose()
}

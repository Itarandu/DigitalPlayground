# Gera os ícones PNG do launcher (Windows / .NET).
# Uso: powershell -ExecutionPolicy Bypass -File tools/gerar-icones.ps1
Add-Type -AssemblyName System.Drawing

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $here
$outDir = Join-Path $root 'icones'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

function New-RoundedPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $p.AddArc($x, $y, $d, $d, 180, 90)
    $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $p.CloseFigure()
    return $p
}

function New-Icone([int]$size, [string]$file, [double]$escala = 1.0) {
    $bmp = New-Object System.Drawing.Bitmap $size, $size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic

    $rect = New-Object System.Drawing.Rectangle 0, 0, $size, $size
    $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        $rect,
        [System.Drawing.Color]::FromArgb(255, 255, 214, 231),
        [System.Drawing.Color]::FromArgb(255, 199, 226, 255),
        45.0
    )
    $g.FillRectangle($bg, $rect)

    $glow = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(70, 255, 255, 255))
    $g.FillEllipse($glow, -0.10 * $size, 0.55 * $size, 0.75 * $size, 0.75 * $size)
    $g.FillEllipse($glow, 0.55 * $size, -0.18 * $size, 0.65 * $size, 0.65 * $size)

    $s = $size / 512.0 * $escala
    $ox = ($size - 512 * $s) / 2.0
    $oy = ($size - 512 * $s) / 2.0

    # Sombra suave
    $shadow = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(38, 120, 92, 150))
    $sp = New-RoundedPath (80 * $s + $ox) (186 * $s + $oy) (352 * $s) (200 * $s) (76 * $s)
    $g.FillPath($shadow, $sp)
    $sp.Dispose()

    # Corpo do controle
    $body = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(248, 255, 255, 255))
    $bp = New-RoundedPath (80 * $s + $ox) (170 * $s + $oy) (352 * $s) (200 * $s) (76 * $s)
    $g.FillPath($body, $bp)
    $bp.Dispose()

    # Brilho no topo do corpo
    $shine = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(90, 255, 255, 255))
    $shp = New-RoundedPath (104 * $s + $ox) (188 * $s + $oy) (304 * $s) (72 * $s) (36 * $s)
    $g.FillPath($shine, $shp)
    $shp.Dispose()

    # Direcional (D-pad)
    $lilac = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 183, 169, 232))
    $ph = New-RoundedPath (132 * $s + $ox) (252 * $s + $oy) (98 * $s) (36 * $s) (14 * $s)
    $pv = New-RoundedPath (163 * $s + $ox) (221 * $s + $oy) (36 * $s) (98 * $s) (14 * $s)
    $g.FillPath($lilac, $ph)
    $g.FillPath($lilac, $pv)
    $ph.Dispose(); $pv.Dispose()

    # Botões
    $rosa = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 240, 154, 168))
    $menta = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 143, 211, 187))
    $pessego = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 242, 185, 143))
    $r = 19 * $s
    $g.FillEllipse($rosa, (344 * $s + $ox) - $r, (239 * $s + $oy) - $r, $r * 2, $r * 2)
    $g.FillEllipse($menta, (390 * $s + $ox) - $r, (284 * $s + $oy) - $r, $r * 2, $r * 2)
    $g.FillEllipse($pessego, (344 * $s + $ox) - $r, (329 * $s + $oy) - $r, $r * 2, $r * 2)

    # Carinha
    $tinta = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 107, 91, 122))
    $rOlho = 9 * $s
    $g.FillEllipse($tinta, (270 * $s + $ox) - $rOlho, (238 * $s + $oy) - $rOlho, $rOlho * 2, $rOlho * 2)
    $g.FillEllipse($tinta, (310 * $s + $ox) - $rOlho, (238 * $s + $oy) - $rOlho, $rOlho * 2, $rOlho * 2)
    $caneta = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 107, 91, 122)), (7 * $s)
    $caneta.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $caneta.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $g.DrawArc($caneta, (262 * $s + $ox), (260 * $s + $oy), (56 * $s), (48 * $s), 20, 140)

    $bmp.Save((Join-Path $outDir $file), [System.Drawing.Imaging.ImageFormat]::Png)

    $caneta.Dispose(); $tinta.Dispose(); $rosa.Dispose(); $menta.Dispose(); $pessego.Dispose()
    $lilac.Dispose(); $shine.Dispose(); $body.Dispose(); $shadow.Dispose(); $glow.Dispose(); $bg.Dispose()
    $g.Dispose(); $bmp.Dispose()
}

New-Icone 512 'icone-512.png' 1.0
New-Icone 512 'icone-512-maskable.png' 0.78
New-Icone 192 'icone-192.png' 1.0
New-Icone 180 'icone-180.png' 1.0

Get-ChildItem $outDir | Select-Object Name, Length | Format-Table -AutoSize

param(
  [string]$OutFile = 'C:\Users\brhil\AppData\Local\Temp\opencode\hero-templates.json'
)
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Drawing

$base = 'https://cdn.cloudflare.steamstatic.com'
$hs = Invoke-RestMethod 'https://api.opendota.com/api/heroStats' -TimeoutSec 60

# dHash: 9x8 grayscale, 64 bits as hex; sig: 4x4 luminance bytes as hex
function Get-Fingerprint([System.Drawing.Image]$img, [int]$cx, [int]$cy, [int]$cw, [int]$ch) {
  $dh = New-Object System.Drawing.Bitmap 9,8
  $sg = New-Object System.Drawing.Bitmap 4,4
  $g = [System.Drawing.Graphics]::FromImage($dh)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.DrawImage($img, (New-Object System.Drawing.Rectangle 0,0,9,8), (New-Object System.Drawing.Rectangle $cx,$cy,$cw,$ch), [System.Drawing.GraphicsUnit]::Pixel)
  $g.Dispose()
  $g2 = [System.Drawing.Graphics]::FromImage($sg)
  $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g2.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g2.DrawImage($img, (New-Object System.Drawing.Rectangle 0,0,4,4), (New-Object System.Drawing.Rectangle $cx,$cy,$cw,$ch), [System.Drawing.GraphicsUnit]::Pixel)
  $g2.Dispose()

  $v = New-Object 'double[]' 72
  for ($y=0; $y -lt 8; $y++) { for ($x=0; $x -lt 9; $x++) {
    $p = $dh.GetPixel($x,$y); $v[$y*9+$x] = 0.299*$p.R + 0.587*$p.G + 0.114*$p.B
  } }
  $bits = [uint64]0
  $n = 0
  for ($y=0; $y -lt 8; $y++) { for ($x=0; $x -lt 8; $x++) {
    if ($v[$y*9+$x] -gt $v[$y*9+$x+1]) { $bits = $bits -bor ([uint64]1 -shl $n) }
    $n++
  } }
  $hex = $bits.ToString('x16')
  $sig = ''
  for ($y=0; $y -lt 4; $y++) { for ($x=0; $x -lt 4; $x++) {
    $p = $sg.GetPixel($x,$y); $l = [int][Math]::Round(0.299*$p.R + 0.587*$p.G + 0.114*$p.B)
    $sig += $l.ToString('x2')
  } }
  $dh.Dispose(); $sg.Dispose()
  return "$hex$sig"
}

function Get-Image([string]$url) {
  try {
    $r = Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 40
    $ms = New-Object IO.MemoryStream(,$r.Content)
    return [System.Drawing.Bitmap]::FromStream($ms)
  } catch { return $null }
}

$out = [ordered]@{}
$fail = 0
foreach ($h in $hs) {
  $slug = [IO.Path]::GetFileNameWithoutExtension(($h.icon -split '\?')[0])
  $entry = [ordered]@{ n = $h.localized_name; s = $slug; t = @() }
  $wide = Get-Image "$base/apps/dota2/images/dota_react/heroes/$slug.png"
  if ($wide) {
    $w = $wide.Width; $hgt = $wide.Height
    $side = [Math]::Min($w, $hgt)
    $x = [int](($w - $side) / 2); $y = [int](($hgt - $side) / 2)
    $entry.t += (Get-Fingerprint $wide $x $y $side $side)
    $entry.t += (Get-Fingerprint $wide 0 0 $w $hgt)
    $wide.Dispose()
  } else { $entry.t += ''; $entry.t += ''; $fail += 2 }
  $ico = Get-Image "$base/apps/dota2/images/dota_react/heroes/icons/$slug.png"
  if ($ico) {
    $entry.t += (Get-Fingerprint $ico 0 0 $ico.Width $ico.Height)
    $ico.Dispose()
  } else { $entry.t += ''; $fail++ }
  $out["$($h.id)"] = $entry
}
$json = [ordered]@{ version = 1; generated = (Get-Date).ToUniversalTime().ToString('yyyy-MM-dd'); heroes = $out }
$json | ConvertTo-Json -Compress -Depth 5 | Set-Content -LiteralPath $OutFile -Encoding UTF8
"heroes=$($out.Count) missingVariants=$fail bytes=$((Get-Item $OutFile).Length)"



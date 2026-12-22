param([Parameter(Mandatory)][string]$WixBin, [Parameter(Mandatory)][string]$Renderer, [Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = 'Stop'
$root = (Get-Item "$PSScriptRoot/../..").FullName
$pdf = Join-Path $root 'fixtures/control.pdf'
$exe = (Get-Item -LiteralPath $Renderer).FullName
New-Item $Out -ItemType Directory -Force | Out-Null
$obj = Join-Path $Out 'probe.wixobj'
& "$WixBin/candle.exe" "-dProbeExe=$exe" "-dProbePdf=$pdf" -out $obj "$PSScriptRoot/probe.wxs"
if ($LASTEXITCODE) {throw 'WiX compile failed'}
& "$WixBin/light.exe" -sval -out "$Out/render-probe-x64.msi" $obj
if ($LASTEXITCODE) {throw 'WiX link failed'}
Compress-Archive -LiteralPath $exe,$pdf -DestinationPath "$Out/render-probe-portable-x64.zip" -Force


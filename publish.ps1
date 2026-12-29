<#
Arma el modulo, corre las pruebas y lo publica como release en GitHub, desde donde se instala en Foundry.
Antes hay que subir la version en module.json, tambien en el link de "download", y hacer push.
#>
param([string]$Repo = 'S1vori/GorduraHomebrew', [string]$Notes = '')
$ErrorActionPreference = 'Stop'
$version = (Get-Content "$PSScriptRoot\module.json" -Raw -Encoding UTF8 | ConvertFrom-Json).version
if (git -C $PSScriptRoot status --porcelain) { throw 'Hay cambios sin commit.' }
git -C $PSScriptRoot fetch -q origin
if ((git -C $PSScriptRoot rev-parse HEAD) -ne (git -C $PSScriptRoot rev-parse origin/main)) { throw 'Falta subir los commits a origin/main.' }
$out = "$env:TEMP\pmttrpg-publish"
& "$PSScriptRoot\build.ps1" -Out $out
if (git -C $PSScriptRoot status --porcelain) { throw 'El build cambio archivos: revisarlos y hacer commit antes de publicar.' }

$module = "$out\pmttrpg-private-homebrew"
$parts = (Get-ChildItem $module).Name
$zip = "$out\pmttrpg-private-homebrew.zip"
if (Test-Path $zip) { Remove-Item $zip }
& "$env:SystemRoot\System32\tar.exe" -a -c -f $zip -C $module @parts
if ($LASTEXITCODE -ne 0) { throw 'No se pudo armar el zip.' }
if (-not $Notes) { $Notes = "Version $version" }
gh release create "v$version" $zip "$module\module.json" --repo $Repo --title $version --notes $Notes
if ($LASTEXITCODE -ne 0) { throw 'No se pudo publicar.' }
Write-Host "Link para Foundry: https://github.com/$Repo/releases/latest/download/module.json"

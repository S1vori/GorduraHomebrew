<#
Arma el modulo en -Out con el Node que trae Foundry (no hace falta instalar Node).
  .\build.ps1            arma, valida y prueba los scripts
  .\build.ps1 -Install   ademas lo copia a los modulos de Foundry (con Foundry cerrado)
  .\build.ps1 -Images    guarda en el repo las imagenes cambiadas desde Foundry (-Install lo hace solo)
  .\build.ps1 -SrdIndex  actualiza src\srd-index.json tras actualizar el sistema
#>
param(
  [switch]$Install,
  [switch]$SrdIndex,
  [switch]$Images,
  [string]$Out = "$env:TEMP\pmttrpg-build", # fuera del repo: LevelDB no acepta rutas largas
  [string]$Foundry = "$env:ProgramFiles\Foundry Virtual Tabletop",
  [string]$Data = "$env:LOCALAPPDATA\FoundryVTT\Data"
)
$ErrorActionPreference = 'Stop'
$id = 'pmttrpg-private-homebrew'
$exe = Join-Path $Foundry 'Foundry Virtual Tabletop.exe'
$cli = @("$PSScriptRoot\tools\build.cjs", "$Foundry\resources\app", "$Data\systems\projectmoonttrpg")
if ($SrdIndex) { $cli += '--srd-index' } else { $cli += $Out }
$target = Join-Path $Data "modules\$id"
if ($Install -and (Test-Path $target) -and (Get-Process 'Foundry Virtual Tabletop' -ErrorAction SilentlyContinue)) {
  throw 'Cerra Foundry antes de actualizar el modulo.'
}

$previous = $env:ELECTRON_RUN_AS_NODE
$env:ELECTRON_RUN_AS_NODE = '1'
try {
  $code = 0
  if (($Images -or $Install) -and (Test-Path $target)) {
    & $exe $cli[0] $cli[1] $cli[2] --capture $target | Out-Host; $code = $LASTEXITCODE
  }
  if ($Images -and -not $Install) { if ($code -ne 0) { throw "No se pudieron leer las imagenes (codigo $code)." }; return }
  if ($code -eq 0) { & $exe @cli | Out-Host; $code = $LASTEXITCODE }
  if ($code -eq 0 -and -not $SrdIndex) { & $exe "$PSScriptRoot\tools\test.cjs" $cli[2] | Out-Host; $code = $LASTEXITCODE }
} finally { $env:ELECTRON_RUN_AS_NODE = $previous }
if ($code -ne 0) { throw "El build fallo (codigo $code)." }

if ($Install) {
  if (Test-Path $target) { Remove-Item $target -Recurse -Force }
  Copy-Item "$Out\$id" $target -Recurse
  Write-Host "Instalado en $target"
}

param([Parameter(Mandatory=$true)][string]$ExtensionId)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$python = if ($env:APPLYMATE_INSTALL_PYTHON) { $env:APPLYMATE_INSTALL_PYTHON } else { Join-Path $root '.venv\Scripts\python.exe' }
& $python (Join-Path $PSScriptRoot 'install_host.py') install $ExtensionId
exit $LASTEXITCODE

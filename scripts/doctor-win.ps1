param(
  [ValidateSet("auto", "x64", "arm64")][string]$Arch = "auto"
)
$ErrorActionPreference = "Stop"
if ($env:OS -ne "Windows_NT") { throw "Run this script on Windows." }
$Node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $Node) {
  throw "Node.js >=22.12.0 is required. Run scripts\bootstrap-win.cmd -InstallNode. Doctor never installs tools."
}
& $Node.Source "$PSScriptRoot\project-tools.mjs" doctor --platform win --arch $Arch
exit $LASTEXITCODE

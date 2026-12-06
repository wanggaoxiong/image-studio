param(
  [ValidateSet("auto", "x64", "arm64")][string]$Arch = "auto",
  [switch]$CleanRelease,
  [switch]$SkipInstall,
  [ValidateSet("nsis", "dir")][string]$Targets = "nsis"
)
$ErrorActionPreference = "Stop"
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js >=22.12.0 is required. Run scripts\bootstrap-win.ps1." }
$ToolArgs = @("pack", "--platform", "win", "--arch", $Arch, "--targets", $Targets)
if ($CleanRelease) { $ToolArgs += "--clean-release" }
if ($SkipInstall) { $ToolArgs += "--skip-install" }
& node "$PSScriptRoot\project-tools.mjs" @ToolArgs
exit $LASTEXITCODE

param(
  [ValidateSet("auto", "x64", "arm64")][string]$Arch = "auto",
  [switch]$SkipProjectInstall,
  [switch]$InstallNode,
  [switch]$UpgradeNode,
  [switch]$DryRun,
  [switch]$Pack,
  [ValidateSet("nsis", "dir")][string]$Targets = "nsis"
)
$ErrorActionPreference = "Stop"
if ($env:OS -ne "Windows_NT") { throw "Run this script on Windows." }
if ($Pack -and $SkipProjectInstall) { throw "-Pack cannot use -SkipProjectInstall." }
if (-not $Pack -and $PSBoundParameters.ContainsKey('Targets')) { throw "-Targets requires -Pack." }
if ($Pack) { Write-Host "[plan] Prepare dependencies, check, test, build and package: $Targets. Does not run the installer." }
# PROCESSOR_ARCHITEW6432 exposes the native architecture to an emulated shell.
$NativeArch = $env:PROCESSOR_ARCHITEW6432
if (-not $NativeArch) { $NativeArch = $env:PROCESSOR_ARCHITECTURE }
switch ($NativeArch.ToUpperInvariant()) {
  "ARM64" { $HostArch = "arm64" }
  "AMD64" { $HostArch = "x64" }
  default { throw "Unsupported host architecture: $NativeArch. 32-bit Windows is unsupported." }
}
Write-Host "[bootstrap] Project: $(Split-Path $PSScriptRoot -Parent)"
Write-Host "[bootstrap] Physical host: win/$HostArch; target: $Arch. Node installation follows the host, not the target."
function Get-Runtime {
  $Node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  $Npm = Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  $Valid = $false
  $Version = "missing"
  if ($Node) {
    $Version = & $Node.Source -p "process.versions.node"
    if ($LASTEXITCODE -eq 0) {
      & $Node.Source -e 'const [a,b]=process.versions.node.split(/\./).map(Number);process.exit(a>22||a===22&&b>=12?0:1)'
      $Valid = $LASTEXITCODE -eq 0
    }
    Write-Host "[runtime] Node: $($Node.Source) ($Version)"
    Write-Host "[runtime] Node architecture: $(& $Node.Source -p 'process.arch')"
  }
  $NpmValid = $false
  if ($Npm) {
    $NpmVersion = & $Npm.Source --version
    $NpmValid = $LASTEXITCODE -eq 0
    Write-Host "[runtime] npm: $($Npm.Source) ($NpmVersion)"
  }
  $Candidates = @(Get-Command node.exe -All -CommandType Application -ErrorAction SilentlyContinue)
  if ($Candidates.Count -gt 1) { Write-Host "[note] Multiple Node paths detected. First wins: $($Candidates.Source -join '; ')" }
  return @{ Node = $Node; Ready = ($Valid -and $NpmValid) }
}
$Runtime = Get-Runtime
if (-not $Runtime.Ready -or $UpgradeNode) {
  if ($Runtime.Node -and -not $UpgradeNode) {
    if ($DryRun) { Write-Host '[plan] Repair Node/npm with its version manager, or rerun with -UpgradeNode. No changes made.'; exit 0 }
    throw "Existing Node/npm is incompatible or incomplete. Repair it, or explicitly use -UpgradeNode. Requires Node >=22.12.0."
  }
  if (-not $Runtime.Node -and -not ($InstallNode -or $UpgradeNode)) {
    if ($DryRun) { Write-Host '[plan] Node/npm missing; use -InstallNode to authorize installation. No changes made.'; exit 0 }
    throw "Node/npm is missing. Rerun with -InstallNode, or install Node manually and reopen the terminal."
  }
  if ($Runtime.Node -and ($env:NVM_HOME -or $env:VOLTA_HOME -or $env:FNM_DIR -or $Runtime.Node.Source -match '\\(nvm|fnm|fnm_multishells|volta|mise|scoop)\\')) {
    throw "Version-managed Node detected. Install/select Node >=22.12.0 with that manager; no system replacement attempted."
  }
  Write-Host "[plan] WinGet OpenJS.NodeJS.LTS for $HostArch (includes npm). Explicit install/upgrade flag authorizes package/source agreements and installer prompts."
  if ($DryRun) { Write-Host '[plan] No downloads, installs or project changes made.'; exit 0 }
  if (-not (Get-Command winget.exe -ErrorAction SilentlyContinue)) {
    throw "WinGet is unavailable. Install an approved Node.js LTS Windows $HostArch distribution (>=22.12.0, including npm), then reopen the terminal."
  }
  # install also handles an already-installed package; no --force, uninstall, or policy changes.
  & winget.exe install --id OpenJS.NodeJS.LTS --exact --source winget --architecture $HostArch --accept-package-agreements --accept-source-agreements
  if ($LASTEXITCODE -ne 0) { throw "Node installation failed ($LASTEXITCODE). Review WinGet output; no project install attempted." }
  # Preserve process-specific entries while adding new machine/user entries.
  $Paths = ($env:PATH + ';' + [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')).Split(';')
  $env:PATH = ($Paths | Where-Object { $_ } | Select-Object -Unique) -join ';'
  $Runtime = Get-Runtime
  if (-not $Runtime.Ready) { throw "Node/npm is still incompatible or shadowed by PATH. Reopen the terminal, check 'where.exe node' and 'where.exe npm', then rerun." }
  $InstalledArch = & $Runtime.Node.Source -p 'process.arch'
  if ($InstalledArch -ne $HostArch) { throw "Node on PATH is $InstalledArch, expected $HostArch. Resolve PATH or reopen the terminal; no project install attempted." }
}
if ($DryRun) { Write-Host '[plan] Reuse Node/npm; then run project bootstrap. No changes made.'; exit 0 }
$ToolArgs = @('bootstrap', '--platform', 'win', '--arch', $Arch)
if ($Pack) { $ToolArgs = @('pack', '--platform', 'win', '--arch', $Arch, '--targets', $Targets) }
if ($SkipProjectInstall) { $ToolArgs += '--skip-project-install' }
& $Runtime.Node.Source "$PSScriptRoot\project-tools.mjs" @ToolArgs
exit $LASTEXITCODE

# Launch the full CLIHarbor app from a source checkout on Windows.
# Check toolchain availability/versions, then delegate to the safe restart helper.
#   .\start.ps1          build and (re)start
#   .\start.ps1 -Pull    fast-forward from upstream, then restart
#   .\start.ps1 -Stop    stop the helper-owned instance
param(
    [switch]$Pull,
    [switch]$Stop
)
$ErrorActionPreference = 'Stop'
if ($Pull -and $Stop) { throw 'Choose either -Pull or -Stop.' }

$root = $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($root)) {
    $location = Get-Location
    if ($location.Provider.Name -ne 'FileSystem') {
        throw 'Cannot locate CLIHarbor: run .\start.ps1 from a source checkout.'
    }
    $root = $location.ProviderPath
    if (-not (Test-Path -LiteralPath (Join-Path $root 'go.mod') -PathType Leaf) -or
        -not (Test-Path -LiteralPath (Join-Path $root 'tools\dev-restart.ps1') -PathType Leaf)) {
        throw 'Cannot locate CLIHarbor: paste launcher content only from the checkout root, or invoke .\start.ps1 as a file.'
    }
}
$helper = Join-Path $root 'tools\dev-restart.ps1'
if (-not (Test-Path -LiteralPath $helper -PathType Leaf)) {
    throw 'CLIHarbor restart helper is missing. Run start.ps1 from a complete source checkout.'
}

function Get-ToolVersion([string]$Name, [string[]]$Arguments) {
    # Match the task runner's native commands, not PowerShell aliases or npm.ps1.
    $command = Get-Command -Name $Name -CommandType Application -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($null -eq $command) {
        throw "$Name was not found on PATH. Install the approved Go $wantGo and Node $wantNode (npm >=11.6.0 <12); see README.md."
    }

    # PowerShell 7 can otherwise turn a native nonzero exit into a terminating
    # error before we can report the failing probe. This setting is local.
    $PSNativeCommandUseErrorActionPreference = $false
    $output = @(& $command.Source @Arguments)
    $code = $global:LASTEXITCODE
    if ($code -ne 0) {
        throw "$Name version check failed (exit code $code). No restart attempted."
    }
    if ($output.Count -ne 1 -or [string]::IsNullOrWhiteSpace([string]$output[0])) {
        throw "$Name returned no usable version. No restart attempted."
    }
    return ([string]$output[0]).Trim()
}

# Go toolchain selection depends on the current module. Resolve versions from
# the checkout even when invoked by an absolute path from another directory.
Push-Location -LiteralPath $root
try {
    if (-not $Stop) {
        $wantGo = (Get-Content -LiteralPath (Join-Path $root '.go-version') -Raw).Trim()
        $wantNode = (Get-Content -LiteralPath (Join-Path $root '.node-version') -Raw).Trim().TrimStart('v')
        $haveGo = (Get-ToolVersion 'go' @('env', 'GOVERSION')) -replace '^go', ''
        $haveNode = (Get-ToolVersion 'node' @('--version')) -replace '^v', ''
        $haveNpm = Get-ToolVersion 'npm.cmd' @('--version')

        # Version drift is advisory; the build remains authoritative.
        if ($haveGo -ne $wantGo) { Write-Warning "Go $haveGo found; repository pins $wantGo." }
        if ($haveNode -ne $wantNode) { Write-Warning "Node $haveNode found; repository pins $wantNode." }
        $npmVersion = $null
        if (-not [version]::TryParse($haveNpm, [ref]$npmVersion) -or
            $npmVersion -lt [version]'11.6.0' -or $npmVersion -ge [version]'12.0.0') {
            Write-Warning "npm $haveNpm found; repository requires >=11.6.0 <12."
        }
    }

    # Stop must remain available without the build toolchain. Preserve the
    # helper's pull/reexecution, ownership, readiness and failure behavior.
    $global:LASTEXITCODE = 0
    & $helper @PSBoundParameters
    if ($global:LASTEXITCODE -ne 0) { exit $global:LASTEXITCODE }
} finally {
    Pop-Location
}

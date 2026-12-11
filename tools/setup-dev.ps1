# Install the Windows tools needed to build CLIHarbor from a source checkout.
[CmdletBinding(SupportsShouldProcess)]
param()

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
if ($env:OS -ne 'Windows_NT') { throw 'This setup script is for Windows.' }

$root = Split-Path -Parent $PSScriptRoot
$wantGo = (Get-Content -LiteralPath (Join-Path $root '.go-version') -Raw).Trim()
$wantNode = (Get-Content -LiteralPath (Join-Path $root '.node-version') -Raw).Trim().TrimStart('v')
if ($wantGo -notmatch '\A[0-9]+\.[0-9]+\.[0-9]+\z' -or $wantNode -notmatch '\A[0-9]+\.[0-9]+\.[0-9]+\z') {
    throw 'Expected exact Go and Node.js versions in the checkout version files.'
}

function Get-InstalledVersion([string]$Name, [string[]]$Arguments) {
    $application = Get-Command -Name $Name -CommandType Application -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($null -eq $application) { return }
    $output = @(& $application.Source @Arguments)
    if ($LASTEXITCODE -ne 0) { throw "$Name version check failed (exit code $LASTEXITCODE)." }
    if ($output.Count -ne 1 -or [string]::IsNullOrWhiteSpace($output[0])) {
        throw "$Name returned no usable version."
    }
    return $output[0].Trim()
}

function Install-WinGetPackage([string]$Id, [string]$Version) {
    $winget = Get-Command -Name 'winget.exe' -CommandType Application -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($null -eq $winget) {
        throw "WinGet is needed to install $Id. Use an approved Windows App Installer or install the tool manually."
    }
    $installArgs = @('install', '--id', $Id, '--exact', '--source', 'winget', '--no-upgrade')
    if ($Version) { $installArgs += @('--version', $Version) }
    & $winget.Source @installArgs
    if ($LASTEXITCODE -ne 0) {
        throw "WinGet could not install $Id (exit code $LASTEXITCODE). Review its output or use your approved installer."
    }
}

function Install-Node([string]$Version, [string]$Architecture) {
    $ProgressPreference = 'SilentlyContinue'
    $release = "https://nodejs.org/dist/v$Version"
    $name = "node-v$Version-$Architecture.msi"
    $request = @{ UseBasicParsing = $true; MaximumRedirection = 0; TimeoutSec = 180 }
    Write-Host "Downloading and verifying $name..."
    $manifest = (Invoke-WebRequest @request -Uri "$release/SHASUMS256.txt").Content
    $entry = [regex]::Matches($manifest, "(?m)^([a-fA-F0-9]{64})[ `t]+\*?$([regex]::Escape($name))\r?$")
    if ($entry.Count -ne 1) { throw "No unique SHA-256 entry for $name in the official Node.js manifest." }

    $msi = Join-Path ([IO.Path]::GetTempPath()) ('cliharbor-node-' + [Guid]::NewGuid().ToString('N') + '.msi')
    try {
        Invoke-WebRequest @request -Uri "$release/$name" -OutFile $msi
        if ((Get-FileHash -LiteralPath $msi -Algorithm SHA256).Hash -ne $entry[0].Groups[1].Value) {
            throw "SHA-256 mismatch for $name; installer was not run."
        }
        $signature = Get-AuthenticodeSignature -LiteralPath $msi
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.GetNameInfo('SimpleName', $false) -ne 'OpenJS Foundation') {
            throw "Expected a valid OpenJS Foundation signature on $name; installer was not run."
        }
        $installer = Join-Path ([Environment]::SystemDirectory) 'msiexec.exe'
        $process = Start-Process -FilePath $installer -ArgumentList "/i `"$msi`" /norestart" -Wait -PassThru
        if ($process.ExitCode -eq 3010) { throw 'Node.js installed but requires a restart. Restart Windows and rerun setup.' }
        if ($process.ExitCode -ne 0) { throw "Node.js installation failed (exit code $($process.ExitCode))." }
    } finally {
        if (Test-Path -LiteralPath $msi) { Remove-Item -LiteralPath $msi }
    }
}

$git = Get-InstalledVersion 'git.exe' @('--version')
$savedToolchain = $env:GOTOOLCHAIN
try {
    # A presence check must not trigger Go's automatic toolchain download.
    $env:GOTOOLCHAIN = 'local'
    $go = Get-InstalledVersion 'go.exe' @('version')
} finally {
    $env:GOTOOLCHAIN = $savedToolchain
}
$node = Get-InstalledVersion 'node.exe' @('--version')
if ($go -and $go -notlike "go version go$wantGo *") {
    throw "Found '$go'; this checkout pins Go $wantGo. Setup does not replace existing tools. Use the approved toolchain on PATH and retry."
}
if ($node) {
    if ($node -ne "v$wantNode") {
        throw "Found Node.js $node; this checkout pins v$wantNode. Setup does not replace existing tools. Use the approved toolchain on PATH and retry."
    }
    $npm = Get-InstalledVersion 'npm.cmd' @('--version')
    $npmVersion = $null
    if (-not [version]::TryParse($npm, [ref]$npmVersion) -or
        $npmVersion -lt [version]'11.6.0' -or $npmVersion -ge [version]'12.0.0') {
        throw 'Use the npm bundled with the approved Node.js installation on PATH (>=11.6.0 <12), then rerun setup.'
    }
}

if ($git -and $go -and $node) {
    Write-Host 'Development tools are ready. Run .\start.ps1 from the checkout root to build and launch CLIHarbor.'
    return
}
if (-not $node) {
    $architecture = $env:PROCESSOR_ARCHITEW6432
    if (-not $architecture) { $architecture = $env:PROCESSOR_ARCHITECTURE }
    $nodeArch = switch ($architecture) {
        'AMD64' { 'x64' }
        'ARM64' { 'arm64' }
        default { throw "No approved Node.js installer for Windows architecture $architecture." }
    }
}
if (-not $git -and $PSCmdlet.ShouldProcess('Git.Git', 'Install via WinGet')) {
    Install-WinGetPackage 'Git.Git'
}
if (-not $go -and $PSCmdlet.ShouldProcess("GoLang.Go $wantGo", 'Install via WinGet')) {
    Install-WinGetPackage 'GoLang.Go' $wantGo
}
if (-not $node -and $PSCmdlet.ShouldProcess("Node.js $wantNode ($nodeArch)", 'Install official MSI')) {
    Install-Node $wantNode $nodeArch
}
if (-not $WhatIfPreference) {
    Write-Host 'Open a new PowerShell from the Start menu so it picks up PATH changes. Rerun .\tools\setup-dev.ps1 from the checkout to verify the tools before launching.'
}

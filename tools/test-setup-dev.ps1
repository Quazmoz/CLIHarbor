# No real packages are downloaded or installed by this Windows PowerShell check.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$setup = Join-Path $PSScriptRoot 'setup-dev.ps1'
$wantGo = (Get-Content -LiteralPath (Join-Path $root '.go-version') -Raw).Trim()
$wantNode = (Get-Content -LiteralPath (Join-Path $root '.node-version') -Raw).Trim().TrimStart('v')
$state = @{ Installed = $false; BadHash = $false; MsiRuns = 0; Msi = $null; WinGetCalls = @() }
$manifestRoot = "https://nodejs.org/dist/v$wantNode"
$msiName = "node-v$wantNode-x64.msi"

function Get-Command {
    [CmdletBinding()]
    param([string]$Name, [string]$CommandType)
    if ($Name -eq 'winget.exe' -or $state.Installed) {
        [pscustomobject]@{ Source = 'Test-' + $Name }
    }
    if ($Name -eq 'node.exe' -and $state.Installed) {
        [pscustomobject]@{ Source = 'Conflicting-Node' }
    }
}
function Test-winget.exe {
    $state.WinGetCalls += ($args -join ' ')
    $global:LASTEXITCODE = 0
}
function Test-git.exe { $global:LASTEXITCODE = 0; 'git version 2.54.0.windows.1' }
function Test-go.exe {
    if ($env:GOTOOLCHAIN -ne 'local') { throw 'Go probe allowed automatic toolchain downloads.' }
    $global:LASTEXITCODE = 0
    "go version go$wantGo windows/amd64"
}
function Test-node.exe { $global:LASTEXITCODE = 0; "v$wantNode" }
function Test-npm.cmd { $global:LASTEXITCODE = 0; '11.6.0' }

function Invoke-WebRequest {
    param([switch]$UseBasicParsing, [int]$MaximumRedirection, [int]$TimeoutSec, [string]$Uri, [string]$OutFile)
    if ($state.Installed -or $WhatIfPreference) { throw 'Setup attempted an unnecessary download.' }
    if ($Uri -eq "$manifestRoot/SHASUMS256.txt") {
        # SHA-256 of an empty file; the mocked MSI is never executed.
        [pscustomobject]@{ Content = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  $msiName`n" }
    } elseif ($Uri -eq "$manifestRoot/$msiName" -and $OutFile) {
        $state.Msi = $OutFile
        $bytes = [byte[]]@()
        if ($state.BadHash) { $bytes = [byte[]]@(1) }
        [IO.File]::WriteAllBytes($OutFile, $bytes)
    } else {
        throw "Unexpected download: $Uri"
    }
}
function Get-AuthenticodeSignature([string]$LiteralPath) {
    $certificate = [pscustomobject]@{}
    Add-Member -InputObject $certificate -MemberType ScriptMethod -Name GetNameInfo -Value { 'OpenJS Foundation' }
    [pscustomobject]@{ Status = 'Valid'; SignerCertificate = $certificate }
}
function Start-Process([string]$FilePath, [string]$ArgumentList, [switch]$Wait, [switch]$PassThru) {
    if (-not $Wait -or -not $PassThru -or (Split-Path -Leaf $FilePath) -ne 'msiexec.exe' -or
        $ArgumentList -ne "/i `"$($state.Msi)`" /norestart") {
        throw "Unexpected installer invocation: $FilePath $ArgumentList"
    }
    $state.MsiRuns++
    [pscustomobject]@{ ExitCode = 0 }
}

$savedArchitecture = $env:PROCESSOR_ARCHITECTURE
$savedWow = $env:PROCESSOR_ARCHITEW6432
try {
    $env:PROCESSOR_ARCHITECTURE = 'AMD64'
    $env:PROCESSOR_ARCHITEW6432 = $null

    & $setup -WhatIf
    if ($state.WinGetCalls.Count -or $state.MsiRuns) { throw 'Preview ran an installer.' }
    & $setup
    $expectedCalls = @(
        'install --id Git.Git --exact --source winget --no-upgrade'
        "install --id GoLang.Go --exact --source winget --no-upgrade --version $wantGo"
    )
    if (($state.WinGetCalls -join "`n") -cne ($expectedCalls -join "`n")) {
        throw "Unexpected WinGet arguments: $($state.WinGetCalls -join '; ')"
    }
    if ($state.MsiRuns -ne 1 -or (Test-Path -LiteralPath $state.Msi)) {
        throw "Expected one Node.js installation and MSI cleanup; saw $($state.MsiRuns) installer calls."
    }

    $state.BadHash = $true
    $failure = $null
    try { & $setup } catch { $failure = $_.Exception.Message }
    if ($failure -notlike 'SHA-256 mismatch*' -or $state.MsiRuns -ne 1 -or (Test-Path -LiteralPath $state.Msi)) {
        throw "A bad checksum was not handled safely: $failure"
    }

    $state.Installed = $true
    $state.WinGetCalls = @()
    & $setup
    if ($state.WinGetCalls.Count -or $state.MsiRuns -ne 1) { throw 'Setup reinstalled an existing tool.' }

    Write-Host 'PASS: Windows setup preview, missing tools, checksum failure and repeat verification.'
} finally {
    $env:PROCESSOR_ARCHITECTURE = $savedArchitecture
    $env:PROCESSOR_ARCHITEW6432 = $savedWow
}

# Windows-only, disposable launcher contract tests. No real builds or processes
# are started by the fixture helper. Run with Windows PowerShell or PowerShell 7.
$ErrorActionPreference = 'Stop'
$source = Split-Path -Parent $PSScriptRoot
$temp = Join-Path ([IO.Path]::GetTempPath()) ('cliharbor-start-' + [Guid]::NewGuid().ToString('N'))
$root = Join-Path $temp ('checkout & space ' + [char]0x00FC)
$elsewhere = Join-Path $temp 'elsewhere'
$fakeBin = Join-Path $temp 'fake-bin'
$helperDir = Join-Path $root 'tools'
$marker = Join-Path $root 'invoked'
$initialPath = $env:PATH
$initialLocation = Get-Location
$initialFail = $env:CLIHARBOR_TEST_FAIL
$initialHelperExit = $env:CLIHARBOR_TEST_HELPER_EXIT
try {
    New-Item -ItemType Directory -Path $helperDir, $elsewhere, $fakeBin -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $source 'start.ps1') -Destination $root
    $start = Join-Path $root 'start.ps1'
    Set-Content -LiteralPath (Join-Path $root '.go-version') -Value '1.27.3'
    Set-Content -LiteralPath (Join-Path $root '.node-version') -Value '24.21.0'
    Set-Content -LiteralPath (Join-Path $root 'go.mod') -Value 'module github.com/Quazmoz/CLIHarbor'
    $helper = Join-Path $helperDir 'dev-restart.ps1'
    Set-Content -LiteralPath $helper -Value @(
        'param([switch]$Pull, [switch]$Stop)'
        'if ((Get-Location).ProviderPath -ne (Split-Path -Parent $PSScriptRoot)) { throw "wrong helper working directory" }'
        'Set-Content -LiteralPath (Join-Path $PSScriptRoot "..\invoked") -Value "$Pull,$Stop"'
        'if ($env:CLIHARBOR_TEST_HELPER_EXIT) { exit ([int]$env:CLIHARBOR_TEST_HELPER_EXIT) }'
    )
    $commands = @{
        'go.cmd' = @('if not "%1 %2"=="env GOVERSION" exit /b 81', 'echo go1.27.3')
        'node.cmd' = @('if not "%1"=="--version" exit /b 82', 'echo v24.21.0')
        'npm.cmd' = @('if not "%1"=="--version" exit /b 83', 'echo 11.6.0')
    }
    foreach ($name in $commands.Keys) {
        $lines = @(
            '@echo off'
            'if not exist ".go-version" exit /b 84'
            ('if "%CLIHARBOR_TEST_FAIL%"=="' + $name + '" exit /b 23')
        ) + $commands[$name]
        Set-Content -LiteralPath (Join-Path $fakeBin $name) -Encoding Ascii -Value $lines
    }
    # Isolate the fake toolchain from real tools on the test machine.
    $env:PATH = $fakeBin + [IO.Path]::PathSeparator + [Environment]::SystemDirectory
    $env:CLIHARBOR_TEST_FAIL = $null
    $env:CLIHARBOR_TEST_HELPER_EXIT = $null
    Set-Location -LiteralPath $elsewhere

    function Assert-Invocation([string]$Expected) {
        if ((Get-Content -LiteralPath $marker -Raw).Trim() -ne $Expected) {
            throw "Expected helper arguments $Expected"
        }
        if ((Get-Location).ProviderPath -ne $elsewhere) { throw 'Launcher changed caller working directory.' }
        Remove-Item -LiteralPath $marker
    }
    function Assert-Rejected([string]$Expected, [scriptblock]$Action) {
        $failure = $null
        try { & $Action } catch { $failure = $_.Exception.Message }
        if ($failure -notlike $Expected) { throw "Expected $Expected, got: $failure" }
        if (Test-Path -LiteralPath $marker) { throw 'Rejected launch invoked helper.' }
        if ((Get-Location).ProviderPath -ne $elsewhere) { throw 'Rejected launch changed caller working directory.' }
    }

    & $start
    Assert-Invocation 'False,False'
    & $start -Pull
    Assert-Invocation 'True,False'
    Assert-Rejected 'Choose either -Pull or -Stop.' { & $start -Pull -Stop }

    $hostExe = (Get-Process -Id $PID).Path
    $quotedRoot = "'" + $root.Replace("'", "''") + "'"
    $quotedStart = "'" + $start.Replace("'", "''") + "'"
    $inlineCommand = 'Set-Location -LiteralPath ' + $quotedRoot +
        '; & ([ScriptBlock]::Create((Get-Content -LiteralPath ' + $quotedStart + ' -Raw)))'
    & $hostExe -NoProfile -NonInteractive -Command $inlineCommand
    if ($LASTEXITCODE -ne 0) { throw 'Pasted launcher content failed from the checkout root.' }
    Assert-Invocation 'False,False'
    & $hostExe -NoProfile -NonInteractive -Command ($inlineCommand + ' -Stop')
    if ($LASTEXITCODE -ne 0) { throw 'Pasted launcher content failed with -Stop.' }
    Assert-Invocation 'False,True'

    $quotedElsewhere = "'" + $elsewhere.Replace("'", "''") + "'"
    $invalidInlineCommand = 'Set-Location -LiteralPath ' + $quotedElsewhere +
        '; try { & ([ScriptBlock]::Create((Get-Content -LiteralPath ' + $quotedStart +
        ' -Raw))); exit 0 } catch { if ($_.Exception.Message -like ''Cannot locate CLIHarbor*'') { exit 42 }; exit 99 }'
    & $hostExe -NoProfile -NonInteractive -Command $invalidInlineCommand *> $null
    if ($LASTEXITCODE -ne 42) { throw "Expected invalid pasted-launcher checkout rejection (42), got $LASTEXITCODE." }
    if (Test-Path -LiteralPath $marker) { throw 'Invalid pasted-launcher checkout invoked helper.' }

    foreach ($name in $commands.Keys) {
        $env:CLIHARBOR_TEST_FAIL = $name
        $commandName = if ($name -eq 'npm.cmd') { $name } else { [IO.Path]::GetFileNameWithoutExtension($name) }
        Assert-Rejected "$commandName version check failed (exit code 23)*" { & $start }
    }
    $env:CLIHARBOR_TEST_FAIL = $null
    Remove-Item -LiteralPath (Join-Path $fakeBin 'npm.cmd')
    Assert-Rejected 'npm.cmd was not found on PATH*' { & $start }
    # Stop must not read version pins or require any native toolchain.
    Remove-Item -LiteralPath (Join-Path $root '.go-version')
    & $start -Stop
    Assert-Invocation 'False,True'

    Set-Content -LiteralPath (Join-Path $root '.go-version') -Value '1.27.3'
    Set-Content -LiteralPath (Join-Path $fakeBin 'npm.cmd') -Value @('@echo off', 'echo 11.6.0')
    $env:CLIHARBOR_TEST_HELPER_EXIT = '37'
    & $start
    if ($LASTEXITCODE -ne 37) { throw "Helper exit 37 not propagated: $LASTEXITCODE" }
    Assert-Invocation 'False,False'

    Remove-Item -LiteralPath $helper
    Assert-Rejected 'CLIHarbor restart helper is missing*' { & $start -Stop }

    Write-Host 'PASS: start.ps1 file/inline working directory, flags, native probes, missing tools, stop, helper failure and missing helper.'
} finally {
    $env:PATH = $initialPath
    $env:CLIHARBOR_TEST_FAIL = $initialFail
    $env:CLIHARBOR_TEST_HELPER_EXIT = $initialHelperExit
    Set-Location -LiteralPath $initialLocation.ProviderPath
    Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
}

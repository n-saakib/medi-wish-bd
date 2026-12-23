<#
.SYNOPSIS
  Runs the api-smoke skipped-test guard of ci.yml against fixture reports (check E2E-55-41).

.DESCRIPTION
  The guard must pass a report in which every test passed, also when a *.demo.integration.test.ts file skips. It must
  fail a skipped, pending or todo test in another file, a report without tests and a missing report.

  The guard line is read from .github/workflows/ci.yml and run in Git for Windows' bash with "bash -e", as GitHub runs
  it. CiWorkflowPolicyTest, which CI runs, only compares the line's text, so run this again whenever the line changes.
  Needs Git and Node.js; uses no build, network, database or port, and removes the temporary folder it creates.

  Exit code: 0 passed; 1 failed; 3 Git Bash or Node.js is missing.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File ci/Test-CiAcceptance.ps1
#>
[CmdletBinding()]
param()

Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'

# git --exec-path is <Git>/mingw64/libexec/git-core, wherever git.exe itself was found.
$bash = if (Get-Command git -ErrorAction SilentlyContinue) { Join-Path (& git --exec-path) '..\..\..\bin\bash.exe' }
if (-not $bash -or -not (Test-Path -LiteralPath $bash) -or -not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host 'ERROR: this script needs Git for Windows (bash.exe) and Node.js on PATH.'
    exit 3
}
$temp = Join-Path $env:TEMP ('mw-ci-acceptance-' + [guid]::NewGuid().ToString('N'))
$utf8 = New-Object System.Text.UTF8Encoding($false)

# One message per case whose outcome is wrong; nothing when the guard behaves.
function Test-SkipGuard {
    $workflow = Join-Path (Split-Path -Parent $PSScriptRoot) '.github\workflows\ci.yml'
    $guard = @(Get-Content -LiteralPath $workflow | ForEach-Object { $_.Trim() } |
            Where-Object { $_ -match '^node -e ' -and $_ -match 'test-results/smoke\.json' })
    if ($guard.Count -ne 1) { return "ci.yml has $($guard.Count) skip guards; expected one" }
    $script = Join-Path $temp 'guard.sh'
    [IO.File]::WriteAllText($script, $guard[0] + "`n", $utf8)

    # Report maps a test file to the statuses of its tests; $null writes no report.
    $cases = @(
        @{ Name = 'every test passed'; Passes = $true; Report = @{ smoke = @('passed', 'passed') } }
        @{ Name = 'a skip in a demo file'; Passes = $true; Report = @{ smoke = @('passed'); 'example.demo' = @('skipped') } }
        @{ Name = 'a skipped test'; Passes = $false
            Report = @{ smoke = @('passed'); 'example.demo' = @('skipped'); orders = @('passed', 'skipped') } }
        @{ Name = 'a pending test'; Passes = $false; Report = @{ smoke = @('passed'); orders = @('pending') } }
        @{ Name = 'a todo test'; Passes = $false; Report = @{ smoke = @('passed'); orders = @('todo') } }
        @{ Name = 'a report without tests'; Passes = $false; Report = @{} }
        @{ Name = 'no report'; Passes = $false; Report = $null }
    )
    foreach ($case in $cases) {
        $folder = Join-Path $temp $case.Name
        New-Item -ItemType Directory -Path (Join-Path $folder 'test-results') | Out-Null
        if ($null -ne $case.Report) {
            # The shape of Vitest's JSON reporter.
            $files = @($case.Report.Keys | ForEach-Object {
                    $results = @($case.Report[$_] | ForEach-Object { @{ status = $_ } })
                    @{ name = "/ci/frontend/tests/$_.integration.test.ts"; assertionResults = $results }
                })
            $total = @($files | ForEach-Object { $_.assertionResults }).Count
            $json = ConvertTo-Json -Depth 5 @{ numTotalTests = $total; testResults = $files }
            [IO.File]::WriteAllText((Join-Path $folder 'test-results\smoke.json'), $json, $utf8)
        }
        Push-Location -LiteralPath $folder
        try {
            # The guard reports a failure on stderr, which must not stop this script.
            $ErrorActionPreference = 'Continue'
            & $bash -e ($script -replace '\\', '/') 2>&1 | Out-Null
            $exit = $LASTEXITCODE
        } finally {
            $ErrorActionPreference = 'Stop'
            Pop-Location
        }
        if (($exit -eq 0) -ne $case.Passes) { "$($case.Name): expected pass=$($case.Passes), exit $exit" }
    }
}

New-Item -ItemType Directory -Path $temp | Out-Null
try { $problems = @(Test-SkipGuard) }
finally { Remove-Item -LiteralPath $temp -Recurse -Force }

$status = if ($problems) { 'FAIL' } else { 'PASS' }
Write-Host "[$status] E2E-55-41 skip guard rejects skipped, empty and missing runs"
$problems | ForEach-Object { Write-Host "       $_" }
exit [int][bool]$problems

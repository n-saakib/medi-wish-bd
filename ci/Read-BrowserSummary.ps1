<#
.SYNOPSIS
Reads the single complete summary emitted by the protected browser reporter.
#>
[CmdletBinding()]
param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Text)
$ErrorActionPreference = 'Stop'
$pattern = '(?m)^(\d+) passed, (\d+) failed, (\d+) skipped, (\d+) flaky, (\d+) not run\r?$'
$summary = [regex]::Matches($Text, $pattern)
if ($summary.Count -ne 1) { throw 'Browser diagnostics require exactly one complete summary line.' }
$projects = [regex]::Matches($Text, '(?m)^(chrome|msedge) (?:tests/browser/[A-Za-z0-9_./-]+|test-file):\d+ passed\r?$')
$skippedLines = [regex]::Matches($Text, '(?m)^(chrome|msedge) (?:tests/browser/[A-Za-z0-9_./-]+|test-file):\d+ skipped\r?$')
[pscustomobject]@{
    Passed = [int]$summary[0].Groups[1].Value
    Failed = [int]$summary[0].Groups[2].Value
    Skipped = [int]$summary[0].Groups[3].Value
    Flaky = [int]$summary[0].Groups[4].Value
    NotRun = [int]$summary[0].Groups[5].Value
    ChromePassed = @($projects | Where-Object { $_.Groups[1].Value -eq 'chrome' }).Count
    MsedgePassed = @($projects | Where-Object { $_.Groups[1].Value -eq 'msedge' }).Count
    ChromeSkipped = @($skippedLines | Where-Object { $_.Groups[1].Value -eq 'chrome' }).Count
    MsedgeSkipped = @($skippedLines | Where-Object { $_.Groups[1].Value -eq 'msedge' }).Count
}

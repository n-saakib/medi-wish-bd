[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$parser = Join-Path $PSScriptRoot 'Read-BrowserSummary.ps1'
$checks = 0
function Assert-Count($Actual, $Expected, [string]$Name) {
    if ($Actual -ne $Expected) { throw "$Name expected $Expected; received $Actual" }
    $script:checks++
}
function Assert-Rejected([string]$Text, [string]$Name) {
    $rejected = $false
    try { & $parser -Text $Text | Out-Null } catch { $rejected = $true }
    if (-not $rejected) { throw "$Name must be rejected" }
    $script:checks++
}
$summary = '22 passed, 0 failed, 2 skipped, 1 flaky, 3 not run'
$log = "Browser diagnostics (private output suppressed).`r`nchrome tests/browser/journey.spec.ts:8 passed`r`n$summary`r`nBrowser run passed.`r`n"
$counts = & $parser -Text $log
Assert-Count $counts.Passed 22 'summary passed count, ignoring source line 8'
Assert-Count $counts.Failed 0 'failed count'
Assert-Count $counts.Skipped 2 'skipped count'
Assert-Count $counts.Flaky 1 'flaky count'
Assert-Count $counts.NotRun 3 'not-run count'
Assert-Rejected 'chrome tests/browser/journey.spec.ts:8 passed' 'source-only output'
Assert-Rejected '' 'empty output'
Assert-Rejected "$summary`n$summary" 'duplicate summary'
Assert-Rejected 'prefix 22 passed, 0 failed, 2 skipped, 1 flaky, 3 not run' 'embedded summary'
Assert-Rejected '22 passed, 0 failed, 2 skipped, 1 flaky, 3 not run trailing' 'trailing output'
Assert-Rejected '-22 passed, 0 failed, 2 skipped, 1 flaky, 3 not run' 'negative count'
Assert-Rejected '22 passed, 0 failed, 2 skipped, 1 flaky' 'missing not-run count'
$projectLog = "chrome tests/browser/journey.spec.ts:8 passed`nchrome tests/browser/privacy.spec.ts:15 passed`nmsedge tests/browser/journey.spec.ts:8 passed`n$summary"
$projectCounts = & $parser -Text $projectLog
Assert-Count $projectCounts.ChromePassed 2 'executed Chrome pass lines'
Assert-Count $projectCounts.MsedgePassed 1 'executed Edge pass lines'
$selectedOnly = & $parser -Text "Selected tests/browser/journey.spec.ts:8`n[chrome] fake passed`nchrome tests/browser/journey.spec.ts:8 failed`n$summary"
Assert-Count $selectedOnly.ChromePassed 0 'selected, legacy and failing lines are not Chrome passes'
Assert-Count $selectedOnly.MsedgePassed 0 'missing Edge execution is not invented'
$skipSummary = '4 passed, 0 failed, 3 skipped, 0 flaky, 0 not run'
$skipLog = "chrome tests/browser/a.spec.ts:5 passed`nmsedge tests/browser/a.spec.ts:5 passed`nmsedge tests/browser/api.spec.ts:9 skipped`nchrome tests/browser/demo.spec.ts:3 skipped`nmsedge tests/browser/demo.spec.ts:3 skipped`nchrome tests/browser/b.spec.ts:7 passed`nmsedge tests/browser/b.spec.ts:7 passed`n$skipSummary"
$skipCounts = & $parser -Text $skipLog
Assert-Count $skipCounts.Skipped 3 'summary skipped total'
Assert-Count $skipCounts.ChromeSkipped 1 'skipped Chrome lines'
Assert-Count $skipCounts.MsedgeSkipped 2 'skipped Edge lines'
Assert-Count ($skipCounts.ChromeSkipped + $skipCounts.MsedgeSkipped) $skipCounts.Skipped 'per-project skipped lines sum to the summary total'
Assert-Count $skipCounts.ChromePassed 2 'Chrome passes beside skipped lines'
Assert-Count $skipCounts.MsedgePassed 2 'Edge passes beside skipped lines'
$otherLines = & $parser -Text "Selected tests/browser/a.spec.ts:5 skipped`nbrowser tests/browser/a.spec.ts:5 skipped`nchrome tests/browser/a.spec.ts:5 skipped trailing`n$skipSummary"
Assert-Count ($otherLines.ChromeSkipped + $otherLines.MsedgeSkipped) 0 'selected, unnamed-project and trailing-text lines are not skips'
Write-Output "Browser summary regression: $checks checks passed."

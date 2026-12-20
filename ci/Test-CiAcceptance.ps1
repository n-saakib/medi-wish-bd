<#
.SYNOPSIS
  End-to-end acceptance checks for Ticket 55: a reproducible build verified by GitHub Actions CI.

.DESCRIPTION
  Runs named checks (E2E-55-01 ... E2E-55-70). Each check has one sub-ticket tag (T0-T8): the sub-ticket whose
  "Done when" first requires it. A gate runs the checks of a sub-ticket and of every sub-ticket it depends on
  (T1 -> {T2, T3}; T2 -> T4; {T3, T4} -> T5; T5 -> {T6, T7}; {T6, T7} -> T8).

  Candidate: every level reads one candidate, cloned once into the work directory before any check runs:
  -Candidate WorkingTree snapshots the tracked files (committed, staged and unstaged) and refuses to start while
  untracked, non-ignored files exist, because the snapshot would leave them out; -Candidate HEAD takes the last
  commit. Only the branch, remote-ref and clean-tree checks (01, 02, 67) read the checkout itself. -BaseRef is
  resolved once, at the start, to a commit SHA that the migration checks use and the summary records.

  Levels:
    Static  reads the candidate's files, its git metadata and the ticket evidence; no build.            (default)
    Build   also runs targeted builds and CLI checks in the candidate (policy test, probe, health unit tests,
            wrapper download). Random free ports only.
    Full    also mirrors selected ci.yml job commands (the mvnw, npm, node and harness lines) in the candidate,
            and reconstructs locally what the workflow's other steps do (run-owned roles and schemas, the base and
            head migration runs); plus the controlled failures and policy mutations. It is a local stand-in: only
            GitHub Actions runs prove that the workflow itself executes. Needs a PostgreSQL 18 test cluster
            (medi_wish_test on -DbPort 55432 or 55433) and the browser-suite ports 18115 and 3115-3119, all moved
            by -PortShift. The api-smoke API is started by the test-API harness command (kind "harness"), exactly as
            frontend/docs/tests/browser/testApi.ts.md documents it. A job's time limit is its timeout-minutes, or
            -JobTimeoutMinutes when given; running past it is an ERROR, never a verdict. Takes hours.

  Results: PASS, FAIL (the check found a defect), ERROR (environment or harness problem, not a verdict),
  BLOCKED (needs a GitHub Actions run; pushing is not authorized), NOTRUN (needs a higher -Level, or a job it
  depends on failed). A gate passes only when every one of its checks is PASS. The GitHub checks are manual
  attestations: with -PushAuthorized they check the recorded evidence lines (distinct run URLs and the required
  fields), not the runs themselves, so their PASS needs human review of the linked runs.

  Exit code: 0 all selected checks passed; 1 a check failed; 3 an environment/harness error or a usage error
  (unknown -Id, empty selection, untracked files, an existing -WorkDir); 2 otherwise (blocked or not run).

  The script never pushes, never uses the medi_wish_dev database, never runs "mvnw clean" and never edits the
  checkout it is run from. It briefly creates the ref refs/ci-acceptance/<run> to clone uncommitted work and
  deletes it before exiting. It creates its work directory exclusively (it must not exist; a marker file holds
  the run ID) and deletes only directories inside that directory. Before its first subprocess it clears inherited
  variables that could redirect a build (Spring, DB, Java, Maven, wrapper, Node and npm options) and restores them at
  exit; workflow paths it resolves (working-directory, tee targets) must stay inside the clone.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File ci/Test-CiAcceptance.ps1 -Gate T2 -Level Build
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File ci/Test-CiAcceptance.ps1 -Gate T5 -Level Full
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File ci/Test-CiAcceptance.ps1 -List
#>
[CmdletBinding()]
param(
    [ValidateSet('T0', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8')][string]$Gate = 'T8',
    [string[]]$Id,
    [ValidateSet('Static', 'Build', 'Full')][string]$Level = 'Static',
    [ValidateSet('WorkingTree', 'HEAD')][string]$Candidate = 'WorkingTree',
    [switch]$PushAuthorized,
    [switch]$List,
    [string]$TicketDir,
    [string]$WorkDir,
    [switch]$KeepWorkDir,
    [string]$PgBin,
    [string]$DbHost = '127.0.0.1',
    [int]$DbPort = 55432,
    [string]$DbAdmin = 'postgres',
    [ValidateRange(0, 1000)][int]$PortShift = 0,
    [ValidateRange(0, 360)][int]$JobTimeoutMinutes = 0,
    [string]$BaseRef = 'dev',
    [string]$M2Repository = (Join-Path $env:USERPROFILE '.m2\repository'),
    [switch]$MavenOffline
)

Set-StrictMode -Version 1
$ErrorActionPreference = 'Continue'

# ---------------------------------------------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------------------------------------------
$BaseCommit = 'e2cb50d4'                # frozen base (55-plan-refresh.md); do not move it when dev advances
$TicketBranch = 'ticket-55-ci-build'
$Database = 'medi_wish_test'           # the only database this script ever connects to
$ApiPort = 18115 + $PortShift           # fixed by frontend/tests/browser/testApi.ts, moved by MEDI_WISH_TEST_PORT_SHIFT
$BrowserPorts = @($ApiPort, (3115 + $PortShift), (3116 + $PortShift), (3117 + $PortShift), (3118 + $PortShift), (3119 + $PortShift))
$ClusterPorts = @(55432, 55433)         # the only ports testApi.ts accepts for TEST_DB_PORT
$TimeoutCap = 360                       # GitHub's ceiling for timeout-minutes (plan OQ7)
$StepEnvAllowed = @('MEDI_WISH_TEST_CLOSURE_SWEEP')   # the only step-level env keys a workflow step may set (C6)
# Extra variables of the frozen migration start set beyond DB_*, APP_ENVIRONMENT=testing and the JWT key (C3). T1 adds a
# profile or SERVER_* variable here only if the migration-only start fails without it; ci.yml, Get-JarEnv and check 24
# all read this one table.
$MigrationExtraEnv = [ordered]@{}
$RequiredJobs = @('backend', 'frontend', 'api-smoke', 'browser', 'migration-upgrade')
$DbJobs = @('backend', 'api-smoke', 'browser', 'migration-upgrade')
$RoleJobs = @('backend', 'api-smoke', 'browser', 'migration-upgrade')   # jobs that must use the test-db action
$OwnRoleFalseJobs = @('api-smoke', 'browser')                          # their harness creates its own mw_browser_* role
$AllowedActions = @('checkout', 'setup-java', 'setup-node', 'upload-artifact', 'download-artifact', 'cache')
$ServicePassword = 'ci-local-only'
$Invocations = @('default', 'sweep')    # the two browser invocations
$BrowserProjects = @('chrome', 'msedge')
$StoryDeps = @{
    T0 = @(); T1 = @('T0'); T2 = @('T1'); T3 = @('T1'); T4 = @('T2'); T5 = @('T3', 'T4'); T6 = @('T5'); T7 = @('T5'); T8 = @('T6', 'T7')
}
$LevelRank = @{ Static = 0; Build = 1; Full = 2 }
# Inherited variables that could point a child process at another database, profile, API, option set or download
# source (matched case-insensitively, so npm_config_* too). Cleared before the first subprocess, restored at exit.
$RedirectingEnv = '^(SPRING[._]|DB_|APP_|TEST_DB_|MEDI_WISH_|JAVA_TOOL_OPTIONS$|JDK_JAVA_OPTIONS$|_JAVA_OPTIONS$|MAVEN_OPTS$|MAVEN_ARGS$|MVNW_|NODE_OPTIONS$|NPM_CONFIG_)'

# Resolve the git executable once: the helper function "Git" would otherwise shadow it (PowerShell names are case-insensitive).
$GitExe = @(Get-Command git -CommandType Application -ErrorAction SilentlyContinue)[0].Source
if (-not $GitExe) { Write-Host 'ERROR: git is not on PATH.'; exit 3 }
$RepoRoot = (& $GitExe -C $PSScriptRoot rev-parse --show-toplevel 2>$null)
if (-not $RepoRoot) { Write-Host 'ERROR: run this script from inside the Medi Wish repository.'; exit 3 }
$RepoRoot = [IO.Path]::GetFullPath($RepoRoot)
$CommonDir = (& $GitExe -C $RepoRoot rev-parse --path-format=absolute --git-common-dir 2>$null)
$MainRoot = [IO.Path]::GetFullPath((Split-Path -Parent $CommonDir))
if (-not $TicketDir) {
    # The ticket folder is git-ignored: use this worktree's copy when it has one (the main checkout has no evidence/ yet).
    $ticketRel = '.scratch\launch-reconciliation\ticket-drafts\55 - Build and verify a reproducible application through CI'
    $TicketDir = if (Test-Path -LiteralPath (Join-Path $RepoRoot $ticketRel)) { Join-Path $RepoRoot $ticketRel } else { Join-Path $MainRoot $ticketRel }
}
# The GUID suffix keeps two runs started in the same second apart.
$RunId = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 12)
if (-not $WorkDir) { $WorkDir = Join-Path $env:TEMP "mw-ci-acceptance\$RunId" }
$script:RunDir = [IO.Path]::GetFullPath($WorkDir)
$script:RunDirOwned = $false
$RunMarker = '.mw-ci-acceptance-run'
$script:CandRoot = $null
$script:BaseSha = $null
$AttestationNote = 'manual attestation, needs human review (the script checks the evidence line, not the run)'
$SuiteKeys = @('backend-unit', 'backend-it', 'frontend-unit', 'frontend-integration', 'browser')
$script:Counter = 0
$script:Memo = @{}
$script:Roles = New-Object System.Collections.Generic.List[string]
$script:Background = New-Object System.Collections.Generic.List[object]
$script:Secrets = New-Object System.Collections.Generic.List[string]
$script:Summary = [ordered]@{ runId = $RunId; repo = $RepoRoot; gate = $Gate; level = $Level; candidate = $Candidate; dbPort = $DbPort; portShift = $PortShift; jobTimeoutMinutes = $JobTimeoutMinutes; jobs = [ordered]@{}; counts = [ordered]@{}; results = @() }
$script:TempRef = $null
$script:SavedEnv = @{}
$script:BrowserBefore = $null    # mw_browser_ roles seen just before the api-smoke or browser job started (null when neither is running)
$script:HoldProcess = $null   # the idle mw_e2e_hold_ session; only the final cleanup stops it
$script:RunStartBrowserRoles = $null   # mw_browser_ roles that existed when the run started (E2E-55-52)
$script:RunStartE2eRoles = $null   # mw_e2e_ roles (hold roles included) that existed when the run started (E2E-55-52)

# ---------------------------------------------------------------------------------------------------------------
# Result helpers
# ---------------------------------------------------------------------------------------------------------------
# Every result goes through New-Result, so a command tail in a detail never prints or saves a value this run generated.
function New-Result([string]$Status, [string]$Detail) { [pscustomobject]@{ Status = $Status; Detail = (Protect-Text $Detail) } }
function Pass([string]$Detail = 'ok') { New-Result 'PASS' $Detail }
function Fail([string]$Detail) { New-Result 'FAIL' $Detail }
function NotRun([string]$Detail) { New-Result 'NOTRUN' $Detail }
function From-Problems($Problems, [string]$OkDetail) {
    if (@($Problems).Count -gt 0) { Fail (@($Problems) -join ' | ') } else { Pass $OkDetail }
}
# Thrown messages: 'FAIL: ...' becomes FAIL, 'ENV: ...' becomes ERROR (environment), 'NOTRUN: ...' becomes NOTRUN.
function Stop-Check([string]$Message) { throw $Message }

# ---------------------------------------------------------------------------------------------------------------
# Generic helpers
# ---------------------------------------------------------------------------------------------------------------
function P($Object, [string]$Name) {
    if ($null -eq $Object) { return $null }
    if ($Object -is [System.Collections.IDictionary]) { if ($Object.Contains($Name)) { return $Object[$Name] } else { return $null } }
    if ($Object -is [string] -or $Object -is [ValueType]) { return $null }
    $prop = $Object.PSObject.Properties[$Name]
    if ($null -ne $prop) { return $prop.Value }
    return $null
}
function Has($Object, [string]$Name) {
    if ($null -eq $Object -or $Object -is [string] -or $Object -is [ValueType]) { return $false }
    if ($Object -is [System.Collections.IDictionary]) { return $Object.Contains($Name) }
    return ($null -ne $Object.PSObject.Properties[$Name])
}
function Keys($Object) {
    if ($null -eq $Object -or $Object -is [string] -or $Object -is [ValueType]) { return @() }
    if ($Object -is [System.Collections.IDictionary]) { return @($Object.Keys) }
    return @($Object.PSObject.Properties | ForEach-Object { $_.Name })
}
function New-Hex([int]$Bytes) {
    $b = New-Object byte[] $Bytes
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
    return (($b | ForEach-Object { $_.ToString('x2') }) -join '')
}
function New-Base64Key {
    $b = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
    return [Convert]::ToBase64String($b)
}
function Read-Text([string]$Path) { if (Test-Path -LiteralPath $Path) { return [IO.File]::ReadAllText($Path) } return $null }
function Write-Text([string]$Path, [string]$Text) {
    $dir = Split-Path -Parent $Path
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding $false))
}
# Repo, Git and Git-Exit read the candidate clone; RepoGit and RepoGit-Exit read the checkout the script runs from.
function Repo([string]$Relative) { return (Join-Path (Ensure-Candidate).Root ($Relative -replace '/', '\')) }
function Git {
    $out = & $GitExe -C (Ensure-Candidate).Root @args 2>$null
    return $out
}
function Git-Exit {
    & $GitExe -C (Ensure-Candidate).Root @args 2>$null | Out-Null
    return $LASTEXITCODE
}
function RepoGit {
    $out = & $GitExe -C $RepoRoot @args 2>$null
    return $out
}
function RepoGit-Exit {
    & $GitExe -C $RepoRoot @args 2>$null | Out-Null
    return $LASTEXITCODE
}
# Creates the work directory exclusively for this run: it must not exist yet, and a marker file holding the run ID,
# created with CreateNew, proves ownership before anything under it is deleted.
function Ensure-RunDir {
    if ($script:RunDirOwned) { return }
    # cmd.exe (Invoke-Logged, Remove-RunSubdir) would expand %NAME% inside a path, so such a path is never used.
    if ($script:RunDir.Contains('%')) { Stop-Check "ENV: work directory $($script:RunDir) contains '%', which cmd.exe would expand; pass a -WorkDir without it" }
    if (Test-Path -LiteralPath $script:RunDir) { Stop-Check "ENV: work directory $($script:RunDir) already exists; pass a new -WorkDir (the script deletes only inside a directory it created)" }
    [void][IO.Directory]::CreateDirectory($script:RunDir)
    $fs = [IO.File]::Open((Join-Path $script:RunDir $RunMarker), [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try { $bytes = [Text.Encoding]::ASCII.GetBytes($RunId); $fs.Write($bytes, 0, $bytes.Length) } finally { $fs.Dispose() }
    $script:RunDirOwned = $true
}
# Deletes a directory only when this run owns the work directory and the target lies strictly inside it.
# "rmdir /s /q" removes a junction or symbolic link inside the tree without entering it, and removes read-only files
# (Git objects); Windows PowerShell 5.1's Remove-Item -Recurse can follow a junction and delete its target's contents.
# The path goes to cmd.exe, so one containing '%' (which cmd.exe expands even inside quotes) is refused.
function Remove-RunSubdir([string]$Path) {
    $full = [IO.Path]::GetFullPath($Path)
    $root = $script:RunDir.TrimEnd('\') + '\'
    $marker = Join-Path $script:RunDir $RunMarker
    $refuse = $null
    if (-not $script:RunDirOwned -or (Read-Text $marker) -ne $RunId) { $refuse = 'the work directory was not created by this run' }
    elseif (-not $full.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -or $full.Length -le $root.Length) { $refuse = "it is not inside $root" }
    elseif ($full.Contains('%')) { $refuse = "the path contains '%', which cmd.exe would expand" }
    elseif ((Test-Path -LiteralPath $full) -and ((Get-Item -LiteralPath $full -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { $refuse = 'it is a link' }
    if ($refuse) { Write-Host "  refused to delete ${full}: $refuse"; return }
    if (Test-Path -LiteralPath $full) { & cmd.exe /d /v:off /c "rmdir /s /q `"$full`"" 2>&1 | Out-Null }
}
# A harness timeout is an environment problem, never a verdict (C7): the check ends ERROR.
function Assert-Finished($R, [string]$What) {
    if ($R.TimedOut) { Stop-Check "ENV: $What did not finish within its time limit ($($R.Seconds) s); raise -JobTimeoutMinutes (a timeout is not a verdict)" }
}
# The time limit of a job's subprocesses in seconds: -JobTimeoutMinutes when given, else the job's timeout-minutes in the
# candidate's workflow, else $FallbackSec (for example while the workflow does not exist yet).
function Get-LimitSec([string]$Job, [int]$FallbackSec = 1800) {
    if ($JobTimeoutMinutes -gt 0) { return ($JobTimeoutMinutes * 60) }
    $t = $null
    try { $t = P (Get-Job (Get-CloneWorkflow) $Job) 'timeout-minutes' } catch { }
    if ($null -ne $t -and [int]$t -gt 0) { return ([int]$t * 60) }
    return $FallbackSec
}
function Test-PortFree([int]$Port) {
    try { $l = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Loopback), $Port; $l.Start(); $l.Stop(); return $true } catch { return $false }
}
function Get-FreePort {
    $l = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Loopback), 0
    $l.Start(); $port = $l.LocalEndpoint.Port; $l.Stop(); return $port
}
function Test-Listening([int]$Port) {
    $c = New-Object Net.Sockets.TcpClient
    try { $c.Connect('127.0.0.1', $Port); return $true } catch { return $false } finally { $c.Close() }
}
function Once([string]$Key, [scriptblock]$Body) {
    if (-not $script:Memo.ContainsKey($Key)) {
        try { $script:Memo[$Key] = @{ Value = (& $Body); Error = $null } }
        catch { $script:Memo[$Key] = @{ Value = $null; Error = $_.Exception.Message } }
    }
    $m = $script:Memo[$Key]
    if ($m.Error) { throw $m.Error }
    return $m.Value
}
function Compare-Version([string]$A, [string]$B) {
    $x = @($A.Split('.') | ForEach-Object { [int]$_ }); $y = @($B.Split('.') | ForEach-Object { [int]$_ })
    for ($i = 0; $i -lt 3; $i++) { if ($x[$i] -ne $y[$i]) { return [Math]::Sign($x[$i] - $y[$i]) } }
    return 0
}

# Runs a command through cmd.exe with stdout and stderr in one log file under the run directory.
function Invoke-Logged([string]$Name, [string]$Command, [string]$WorkDir, [int]$TimeoutSec = 600) {
    Ensure-RunDir
    $script:Counter++
    $safe = ($Name -replace '[^A-Za-z0-9._-]', '-')
    $log = Join-Path $script:RunDir ('{0:D3}-{1}.log' -f $script:Counter, $safe)
    $psi = New-Object Diagnostics.ProcessStartInfo
    $psi.FileName = $env:ComSpec
    $psi.Arguments = '/d /s /c "' + $Command + ' > "' + $log + '" 2>&1"'
    $psi.WorkingDirectory = $WorkDir
    $psi.UseShellExecute = $false
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $p = [Diagnostics.Process]::Start($psi)
    $timedOut = -not $p.WaitForExit($TimeoutSec * 1000)
    if ($timedOut) { Stop-Tree $p.Id; [void]$p.WaitForExit(15000) }
    $sw.Stop()
    $exit = if ($timedOut) { -1 } else { $p.ExitCode }
    $text = Read-Text $log
    if ($null -eq $text) { $text = '' }
    return [pscustomobject]@{ Name = $Name; ExitCode = $exit; TimedOut = $timedOut; Seconds = [Math]::Round($sw.Elapsed.TotalSeconds, 1); Log = $log; Output = $text }
}
function Start-Logged([string]$Name, [string]$Command, [string]$WorkDir, [string]$LogPath) {
    Ensure-RunDir
    $psi = New-Object Diagnostics.ProcessStartInfo
    $psi.FileName = $env:ComSpec
    $psi.Arguments = '/d /s /c "' + $Command + ' > "' + $LogPath + '" 2>&1"'
    $psi.WorkingDirectory = $WorkDir
    $psi.UseShellExecute = $false
    $p = [Diagnostics.Process]::Start($psi)
    $script:Background.Add($p)
    return $p
}
function Stop-Tree([int]$ProcessId) { & taskkill.exe /PID $ProcessId /T /F 2>&1 | Out-Null }
function Invoke-WithEnv([hashtable]$Vars, [scriptblock]$Body) {
    $saved = @{}
    foreach ($k in $Vars.Keys) { $saved[$k] = [Environment]::GetEnvironmentVariable($k, 'Process'); [Environment]::SetEnvironmentVariable($k, $Vars[$k], 'Process') }
    try { & $Body } finally { foreach ($k in $saved.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k], 'Process') } }
}
function Get-Tail([string]$Text, [int]$Lines = 6) {
    $all = @($Text -split "`r?`n" | Where-Object { $_.Trim() })
    return (($all | Select-Object -Last $Lines) -join ' / ')
}
function Test-ContainsSecret([string]$Text) {
    if (-not $Text) { return $false }
    foreach ($s in $script:Secrets) { if ($s -and $Text.Contains($s)) { return $true } }
    return $false
}
# Replaces every value this run generated (role passwords and the JWT key) in a text that is printed or saved.
function Protect-Text([string]$Text) {
    if (-not $Text) { return $Text }
    foreach ($s in $script:Secrets) { if ($s) { $Text = $Text.Replace($s, '[withheld]') } }
    return $Text
}
# Retained diagnostics must not keep a generated secret: every text file left under the work directory (top-level and
# nested logs, copied reports, tee targets and diagnostic logs in a clone kept with -KeepWorkDir) that contains one is replaced
# by a notice. The walk does not enter links, node_modules or .git; summary.json is protected when it is written.
function Protect-RetainedLogs {
    if (-not $script:RunDirOwned -or -not $script:Secrets.Count) { return }
    $dirs = New-Object System.Collections.Generic.Stack[string]
    $dirs.Push($script:RunDir)
    while ($dirs.Count) {
        $dir = $dirs.Pop()
        try {
            foreach ($d in [IO.Directory]::GetDirectories($dir)) {
                $leaf = [IO.Path]::GetFileName($d)
                if ($leaf -in @('node_modules', '.git') -or ([IO.File]::GetAttributes($d) -band [IO.FileAttributes]::ReparsePoint)) { continue }
                $dirs.Push($d)
            }
            foreach ($f in [IO.Directory]::GetFiles($dir)) {
                if ([IO.Path]::GetExtension($f) -notin @('.log', '.txt', '.json', '.xml', '.html', '.out', '.md')) { continue }
                if ((New-Object IO.FileInfo $f).Length -gt 64MB) { continue }
                if (Test-ContainsSecret (Read-Text $f)) { Write-Text $f "withheld: this file contained a value generated by run $RunId`n" }
            }
        }
        catch { Write-Host "  could not check $dir for generated values: $($_.Exception.Message)" }
    }
}
# Clears every inherited redirecting variable before the first subprocess (Java, Node, npm, Maven) and restores it at exit.
function Clear-RedirectingEnv {
    foreach ($name in @([Environment]::GetEnvironmentVariables('Process').Keys)) {
        if ($name -match $RedirectingEnv) {
            $script:SavedEnv[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
            [Environment]::SetEnvironmentVariable($name, $null, 'Process')
        }
    }
}
function Restore-RedirectingEnv {
    foreach ($k in @($script:SavedEnv.Keys)) { [Environment]::SetEnvironmentVariable($k, $script:SavedEnv[$k], 'Process') }
    $script:SavedEnv = @{}
}
# Resolves a workflow-supplied relative path against $Base; FAIL unless the result stays inside $Root (the clone).
function Resolve-Inside([string]$Root, [string]$Base, [string]$Relative, [string]$What) {
    $rootFull = [IO.Path]::GetFullPath($Root).TrimEnd('\')
    if (-not $Relative) { return [IO.Path]::GetFullPath($Base) }
    $rel = $Relative -replace '/', '\'
    if ($rel.StartsWith('~') -or [IO.Path]::IsPathRooted($rel)) { Stop-Check "FAIL: $What '$Relative' is not relative to the checkout" }
    try { $full = [IO.Path]::GetFullPath((Join-Path $Base $rel)) } catch { Stop-Check "FAIL: $What '$Relative' is not a valid path" }
    if ($full -ne $rootFull -and -not $full.StartsWith($rootFull + '\', [StringComparison]::OrdinalIgnoreCase)) { Stop-Check "FAIL: $What '$Relative' resolves outside the checkout ($full)" }
    return $full
}

# Git for Windows' bash, used to run a workflow's own bash fragments (the npm assertion, the Vitest-JSON skip guard) against
# fixtures, and the api-smoke harness line itself. Found next to git.exe; never the WSL launcher in System32.
function Get-GitBash {
    return (Once 'git-bash' {
            $dir = Split-Path -Parent $GitExe
            for ($i = 0; $i -lt 3 -and $dir; $i++) {
                foreach ($rel in @('bin\bash.exe', 'usr\bin\bash.exe')) { $p = Join-Path $dir $rel; if (Test-Path -LiteralPath $p) { return $p } }
                $dir = Split-Path -Parent $dir
            }
            Stop-Check "ENV: Git for Windows' bash.exe was not found next to $GitExe; it runs the workflow's bash fragments against fixtures"
        })
}
function ConvertTo-BashPath([string]$Path) { return ('/' + $Path.Substring(0, 1).ToLowerInvariant() + ($Path.Substring(2) -replace '\\', '/')) }
# Runs $Body as a bash script in $WorkDir with extra variables, with the options GitHub Actions uses for the step's
# shell: "shell: bash" runs bash -eo pipefail, an unset shell runs bash -e.
function Invoke-BashFragment([string]$Name, [string]$Body, [string]$WorkDir, [string]$Shell, [hashtable]$Vars = @{}, [int]$TimeoutSec = 120) {
    Ensure-RunDir
    $file = Join-Path $script:RunDir ('{0}-{1}.sh' -f $Name, (New-Hex 4))
    $options = if ($Shell -eq 'bash') { 'set -eo pipefail' } else { 'set -e' }
    Write-Text $file (($options + "`n" + $Body + "`n") -replace "`r`n", "`n")
    $bash = Get-GitBash
    return (Invoke-WithEnv $Vars { Invoke-Logged $Name ('"' + $bash + '" "' + ($file -replace '\\', '/') + '"') $WorkDir $TimeoutSec })
}

# ---------------------------------------------------------------------------------------------------------------
# YAML: parsed with the SnakeYAML jar that the backend build already downloads (no new dependency).
# ---------------------------------------------------------------------------------------------------------------
$YamlToJsonSource = @'
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.yaml.snakeyaml.LoaderOptions;
import org.yaml.snakeyaml.Yaml;
import org.yaml.snakeyaml.constructor.SafeConstructor;

/** Converts one YAML document to ASCII JSON. YAML 1.1 reads the key "on" as true; it is written back as "on". */
public class YamlToJson {
    public static void main(String[] args) throws Exception {
        Object document = new Yaml(new SafeConstructor(new LoaderOptions())).load(Files.readString(Path.of(args[0])));
        StringBuilder out = new StringBuilder();
        write(document, out);
        Files.writeString(Path.of(args[1]), out.toString(), StandardCharsets.US_ASCII);
    }

    static void write(Object value, StringBuilder out) {
        if (value == null) {
            out.append("null");
        } else if (value instanceof Map<?, ?> map) {
            out.append('{');
            boolean first = true;
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (!first) out.append(',');
                first = false;
                Object key = entry.getKey();
                String name = key instanceof Boolean flag ? (flag ? "on" : "off") : String.valueOf(key);
                string(name, out);
                out.append(':');
                write(entry.getValue(), out);
            }
            out.append('}');
        } else if (value instanceof List<?> list) {
            out.append('[');
            for (int i = 0; i < list.size(); i++) {
                if (i > 0) out.append(',');
                write(list.get(i), out);
            }
            out.append(']');
        } else if (value instanceof Boolean || value instanceof Integer || value instanceof Long) {
            out.append(value);
        } else {
            string(String.valueOf(value), out);
        }
    }

    static void string(String text, StringBuilder out) {
        out.append('"');
        for (char c : text.toCharArray()) {
            if (c == '"' || c == '\\') out.append('\\').append(c);
            else if (c < 0x20 || c > 0x7e) out.append(String.format("\\u%04x", (int) c));
            else out.append(c);
        }
        out.append('"');
    }
}
'@

function Get-SnakeYamlJar {
    return (Once 'snakeyaml' {
            $root = Join-Path $M2Repository 'org\yaml\snakeyaml'
            if (-not (Test-Path -LiteralPath $root)) { Stop-Check "ENV: SnakeYAML is not in $root; run the backend build once (mvnw.cmd -o verify) so Maven downloads it" }
            $best = Get-ChildItem -LiteralPath $root -Directory | Where-Object { $_.Name -match '^\d+(\.\d+)+$' -and (Test-Path (Join-Path $_.FullName "snakeyaml-$($_.Name).jar")) } |
                Sort-Object { [version]$_.Name } | Select-Object -Last 1
            if (-not $best) { Stop-Check "ENV: no snakeyaml-<version>.jar under $root" }
            return (Join-Path $best.FullName "snakeyaml-$($best.Name).jar")
        })
}
function ConvertFrom-Yaml([string]$Path) {
    $item = Get-Item -LiteralPath $Path
    $key = 'yaml:' + $item.FullName + ':' + $item.Length + ':' + $item.LastWriteTimeUtc.Ticks
    return (Once $key {
            Ensure-RunDir
            $src = Join-Path $script:RunDir 'YamlToJson.java'
            if (-not (Test-Path -LiteralPath $src)) { Write-Text $src $YamlToJsonSource }
            $jar = Get-SnakeYamlJar
            $json = Join-Path $script:RunDir ('yaml-' + (New-Hex 4) + '.json')
            $r = Invoke-Logged 'yaml-to-json' ('java -cp "' + $jar + '" "' + $src + '" "' + $item.FullName + '" "' + $json + '"') $script:RunDir 120
            if ($r.ExitCode -ne 0) {
                if ($r.Output -match 'YAMLException|ScannerException|ParserException|ComposerException') { Stop-Check "FAIL: $Path is not valid YAML: $(Get-Tail $r.Output 3)" }
                Stop-Check "ENV: could not run the YAML reader (java 25 + SnakeYAML): $(Get-Tail $r.Output 3)"
            }
            return ((Read-Text $json) | ConvertFrom-Json)
        })
}

# ---------------------------------------------------------------------------------------------------------------
# Workflow model
# ---------------------------------------------------------------------------------------------------------------
function Get-WorkflowAt([string]$Root) {
    $wfPath = Join-Path $Root '.github\workflows\ci.yml'
    $actionPath = Join-Path $Root '.github\actions\test-db\action.yml'
    if (-not (Test-Path -LiteralPath $wfPath)) { Stop-Check 'FAIL: .github/workflows/ci.yml does not exist (T2 creates it)' }
    $ctx = [ordered]@{ Root = $Root; Path = $wfPath; Text = (Read-Text $wfPath); Doc = (ConvertFrom-Yaml $wfPath); ActionPath = $actionPath; ActionText = $null; ActionDoc = $null }
    if (Test-Path -LiteralPath $actionPath) { $ctx.ActionText = Read-Text $actionPath; $ctx.ActionDoc = ConvertFrom-Yaml $actionPath }
    return [pscustomobject]$ctx
}
function Get-Workflow { return (Once 'wf-repo' { Get-WorkflowAt (Ensure-Candidate).Root }) }
function Get-Jobs($Wf) {
    $jobs = P $Wf.Doc 'jobs'
    return @(Keys $jobs | ForEach-Object { [pscustomobject]@{ Name = $_; Job = (P $jobs $_) } })
}
function Get-Job($Wf, [string]$Name) { return (P (P $Wf.Doc 'jobs') $Name) }
function Get-Steps($Wf) {
    $list = New-Object System.Collections.Generic.List[object]
    foreach ($j in (Get-Jobs $Wf)) {
        $i = 0
        foreach ($s in @(P $j.Job 'steps')) {
            $i++
            if ($null -eq $s) { continue }
            $name = P $s 'name'; if (-not $name) { $name = "step $i" }
            $wd = P $s 'working-directory'
            if (-not $wd) { $wd = P (P (P $j.Job 'defaults') 'run') 'working-directory' }
            $shell = P $s 'shell'
            if (-not $shell) { $shell = P (P (P $j.Job 'defaults') 'run') 'shell' }
            if (-not $shell) { $shell = P (P (P $Wf.Doc 'defaults') 'run') 'shell' }
            $list.Add([pscustomobject]@{ Source = "ci.yml:$($j.Name):$name"; Job = $j.Name; Step = $s; Run = (P $s 'run'); Uses = (P $s 'uses'); WorkDir = $wd; Shell = $shell; Env = (P $s 'env'); If = (P $s 'if') })
        }
    }
    if ($Wf.ActionDoc) {
        $i = 0
        foreach ($s in @(P (P $Wf.ActionDoc 'runs') 'steps')) {
            $i++
            if ($null -eq $s) { continue }
            $name = P $s 'name'; if (-not $name) { $name = "step $i" }
            $list.Add([pscustomobject]@{ Source = "action.yml:$name"; Job = '(test-db action)'; Step = $s; Run = (P $s 'run'); Uses = (P $s 'uses'); WorkDir = (P $s 'working-directory'); Shell = (P $s 'shell'); Env = (P $s 'env'); If = (P $s 'if') })
        }
    }
    return $list
}
function Get-JobSteps($Wf, [string]$JobName) { return @(Get-Steps $Wf | Where-Object { $_.Job -eq $JobName }) }
function Get-UsesName([string]$Uses) { if ($Uses -match '^actions/([a-z-]+)@') { return $Matches[1] } return $null }

# Splits a run block into logical lines and classifies each one.
function Get-RunLines([string]$Run) {
    $lines = New-Object System.Collections.Generic.List[string]
    $pending = ''
    foreach ($raw in ($Run -split "`r?`n")) {
        $line = $raw.TrimEnd()
        if ($line.EndsWith('\')) { $pending += $line.Substring(0, $line.Length - 1) + ' '; continue }
        $full = ($pending + $line).Trim(); $pending = ''
        if ($full -and -not $full.StartsWith('#')) { $lines.Add(($full -replace '\s+', ' ')) }
    }
    if ($pending.Trim()) { $lines.Add($pending.Trim()) }
    return $lines
}
function Get-LineKind([string]$Line) {
    # The test-API harness command (frontend/docs/tests/browser/testApi.ts.md) is classified before 'hidden': it holds
    # npm and node calls inside one execSync list on purpose.
    if ($Line -match '^node\s+--input-type=module\s+-e\s+"' -and $Line -match 'startTestApi') { return 'harness' }
    if ($Line -match '\bjava\s+(-\S+\s+)*-jar\b') { return 'java' }
    if ($Line -match '^(sh\s+|bash\s+)?(\./)?mvnw(\s|$)') { return 'mvnw' }
    if ($Line -match '^npx\s+playwright\s+install\b') { return 'ci-only' }
    if ($Line -match '^npm\s+(ci|run\s+[\w:.-]+)(\s|$)') { return 'npm' }
    if ($Line -match '^node\s+tools/health-probe\.ts(\s|$)') { return 'probe' }
    if ($Line -match '^node\s+tools/browser-test\.ts(\s|$)') { return 'node' }
    if ($Line -match '(^|[\s;&|(])((\./)?mvnw\b|mvn\s|npm\s+(ci|run|install|i)\b|node\s+tools/)') { return 'hidden' }
    return 'plumbing'
}
# The only conditions that may skip a step or job (CiWorkflowPolicy.CONDITIONS): failure() on an upload-artifact step,
# always() on the browser default-diagnostics copy, inputs.own-role == 'true' on the test-db role step, and the pull_request
# condition on migration-upgrade. Anything else could silently disable a check, so the commands of such a job are not trusted.
function Get-StepConditionProblem($S) {
    if ($null -eq $S.If) { return $null }
    $text = ([string]$S.If).Trim() -replace '^\$\{\{\s*(.*?)\s*\}\}$', '$1'
    $run = [string]$S.Run
    if ($S.Source -like 'action.yml:*') { $ok = ($text -ceq "inputs.own-role == 'true'" -and $run -match 'CREATE ROLE') }
    else { $ok = (($text -ceq 'failure()' -and ([string]$S.Uses) -like 'actions/upload-artifact@*') -or ($text -ceq 'always()' -and $run -match 'playwright-output-default\.log')) }
    if ($ok) { return $null }
    return "$($S.Source): step condition '$text' is not allowed"
}
# The build and test commands of one job, in order, with their working directory.
function Get-JobCommands($Wf, [string]$JobName) {
    $cmds = New-Object System.Collections.Generic.List[object]
    foreach ($s in (Get-JobSteps $Wf $JobName)) {
        $skip = Get-StepConditionProblem $s
        if ($skip) { Stop-Check "FAIL: $skip" }
        if (-not $s.Run) { continue }
        foreach ($line in (Get-RunLines ([string]$s.Run))) {
            $cmds.Add([pscustomobject]@{ Line = $line; Kind = (Get-LineKind $line); WorkDir = $s.WorkDir; Shell = $s.Shell; Source = $s.Source; Env = $s.Env })
        }
    }
    return $cmds
}
function Test-Untranslatable($Cmd) {
    if ($Cmd.Kind -eq 'hidden') { return "command is not at the start of its line (use working-directory, not cd/&&): $($Cmd.Line)" }
    if ($Cmd.Kind -eq 'harness') { return (Test-HarnessLine $Cmd.Line) }
    if ($Cmd.Kind -in @('mvnw', 'npm', 'probe', 'node')) {
        $core = $Cmd.Line -replace '\s*(2>&1\s*)?\|\s*tee\s+(-a\s+)?\S+\s*$', ''
        if ($core -match '[$`]|&&|;|\|') { return "command uses shell expansion or chaining the local stand-in cannot mirror: $($Cmd.Line)" }
        if ($Cmd.WorkDir -and ([string]$Cmd.WorkDir) -match '\$') { return "working-directory uses an expression: $($Cmd.WorkDir)" }
    }
    return $null
}
# The harness command (kind "harness", C5): one line that equals the code block in testApi.ts.md apart from the command
# list inside execSync('...'). The list is the only part a workflow may change and may chain with && (the other
# command kinds may not chain).
function Get-HarnessTemplate {
    return (Once 'harness-template' {
            $doc = Read-Text (Repo 'frontend/docs/tests/browser/testApi.ts.md')
            if (-not $doc) { Stop-Check 'FAIL: frontend/docs/tests/browser/testApi.ts.md is missing; it holds the harness command' }
            $m = [regex]::Match($doc, '(?m)^(node --input-type=module -e ".*")\s*$')
            if (-not $m.Success) { Stop-Check 'FAIL: testApi.ts.md has no one-line node --input-type=module -e "..." harness command' }
            return ($m.Groups[1].Value -replace '\s+', ' ')
        })
}
function Split-HarnessLine([string]$Line) {
    $m = [regex]::Match($Line, "^(.*?execSync\()'([^']*)'(,.*)$")
    if (-not $m.Success) { return $null }
    return [pscustomobject]@{ Prefix = $m.Groups[1].Value; Inner = $m.Groups[2].Value; Suffix = $m.Groups[3].Value }
}
function Format-HarnessLine([string]$Inner) {
    $t = Split-HarnessLine (Get-HarnessTemplate)
    if (-not $t) { Stop-Check "FAIL: the harness command in testApi.ts.md has no execSync('...') command list" }
    return ($t.Prefix + "'" + $Inner + "'" + $t.Suffix)
}
function Test-HarnessLine([string]$Line) {
    $parts = Split-HarnessLine $Line
    if (-not $parts) { return "harness line has no execSync('...') command list: $Line" }
    if ((($Line -replace '\s+', ' ')) -cne (Format-HarnessLine $parts.Inner)) { return 'harness line differs from the testApi.ts.md command apart from its inner command list' }
    foreach ($part in ($parts.Inner -split '\s*&&\s*')) {
        if ($part -notmatch '^(node tools/health-probe\.ts( --wait \d+)?|npm run [\w:.-]+( -- [^&|;$`<>]+)?|npx vitest run [^&|;$`<>]+)$') { return "harness command list holds an unsupported command: $part" }
    }
    return $null
}
function ConvertTo-LocalCommand($Cmd) {
    $line = $Cmd.Line
    $tee = $null
    if ($line -match '^(.*?)\s*(2>&1\s*)?\|\s*tee\s+(-a\s+)?(\S+)\s*$') { $line = $Matches[1]; $tee = $Matches[4] }
    if ($Cmd.Kind -eq 'mvnw') {
        $line = $line -replace '^(sh\s+|bash\s+)?(\./)?mvnw', '.\mvnw.cmd'
        if ($MavenOffline) { $line += ' -o' }
    }
    return [pscustomobject]@{ Command = $line; Tee = $tee }
}
function Resolve-StepDir([string]$Root, $WorkDirValue) {
    if (-not $WorkDirValue) { return $Root }
    return (Resolve-Inside $Root $Root ([string]$WorkDirValue) 'working-directory')
}
# The npm assertions of a job (E2E-55-18): bash run lines that test $(npm --version) against packageManager with
# test, [ or [[.
function Get-NpmAssertions($Steps) {
    $found = New-Object System.Collections.Generic.List[object]
    foreach ($s in $Steps) {
        if (-not $s.Run -or ($s.Shell -and $s.Shell -ne 'bash')) { continue }
        foreach ($line in (Get-RunLines ([string]$s.Run))) {
            if ($line -match '\$\(\s*npm\s+(-v|--version)\s*\)' -and $line -match 'packageManager' -and $line -match '(^|[;&|!]\s*|\b(if|then)\s+)(test|\[\[?)\s') {
                $found.Add([pscustomobject]@{ Line = $line; WorkDir = $s.WorkDir; Shell = $s.Shell; Source = $s.Source })
            }
        }
    }
    return $found
}
# Runs one npm assertion with a fake npm first on PATH; returns a problem, or $null when it passes on a match and fails
# on a mismatch.
function Test-NpmAssertion($Assertion, [string]$Version) {
    if ($Assertion.Line -match '\$\{\{') { return 'the npm assertion uses a ${{ }} expression; read packageManager from package.json' }
    $root = (Ensure-Candidate).Root
    $dir = Resolve-StepDir $root $Assertion.WorkDir
    $fake = Join-Path $script:RunDir 'fake-npm'
    if (-not (Test-Path -LiteralPath (Join-Path $fake 'npm'))) { Write-Text (Join-Path $fake 'npm') "#!/bin/sh`nprintf '%s\n' `"`$MW_FAKE_NPM_VERSION`"`n" }
    $fakeUnix = ConvertTo-BashPath $fake
    $body = "export PATH='$fakeUnix':`"`$PATH`"`n" + $Assertion.Line
    $same = Invoke-BashFragment 'npm-assert-match' $body $dir $Assertion.Shell @{ MW_FAKE_NPM_VERSION = $Version }
    $other = Invoke-BashFragment 'npm-assert-mismatch' $body $dir $Assertion.Shell @{ MW_FAKE_NPM_VERSION = '0.0.1' }
    if ($same.ExitCode -ne 0) { return "the npm assertion fails although npm prints packageManager's $Version (exit $($same.ExitCode)): $(Get-Tail $same.Output 2)" }
    if ($other.ExitCode -eq 0) { return 'the npm assertion passes when npm prints 0.0.1, not packageManager''s version' }
    return $null
}
# The api-smoke skip guard (C5): the workflow's own `node -e` fragment over test-results/smoke.json, run in Git Bash. It
# fails the job when a test with status skipped, pending or todo sits in a file not named *.demo.integration.test.ts.
function Get-GuardStep($Wf) {
    $steps = @(Get-JobSteps $Wf 'api-smoke' | Where-Object { $_.Run -and ([string]$_.Run) -match 'smoke\.json' -and ([string]$_.Run) -match '\bnode\s+-e\b' })
    if ($steps.Count -ne 1) { Stop-Check "FAIL: api-smoke needs exactly one step that runs a node -e fragment over test-results/smoke.json (the skip guard); found $($steps.Count)" }
    return $steps[0]
}
function Invoke-SmokeGuard($Wf, [string]$Root) {
    $step = Get-GuardStep $Wf
    $dir = Resolve-StepDir $Root $step.WorkDir
    return (Invoke-BashFragment 'smoke-guard' ([string]$step.Run) $dir $step.Shell @{})
}
# Vitest 5.0.1's JSON reporter shape: summed numPendingTests/numTodoTests and testResults[].assertionResults[].status.
function New-VitestJson($Files) {
    $pending = 0; $todo = 0
    $results = @(foreach ($f in $Files) {
            $items = @(foreach ($st in $f.Statuses) { if ($st -eq 'pending' -or $st -eq 'skipped') { $pending++ } elseif ($st -eq 'todo') { $todo++ }; [ordered]@{ status = $st; title = 'fixture' } })
            [ordered]@{ name = $f.Name; status = 'passed'; assertionResults = $items }
        })
    return (ConvertTo-Json -Depth 6 ([ordered]@{ numTotalTests = @($results | ForEach-Object { $_.assertionResults.Count } | Measure-Object -Sum).Sum; numPendingTests = $pending; numTodoTests = $todo; testResults = $results }))
}
# Runs the guard fragment against fixtures: clean and the accepted demo skip must pass; a skipped, pending or todo test
# in another file and a missing report must fail.
function Test-SmokeGuard($Wf) {
    $problems = New-Object System.Collections.Generic.List[string]
    $step = Get-GuardStep $Wf
    $demo = @{ Name = 'C:\ci\frontend\tests\environmentIsolation.demo.integration.test.ts'; Statuses = @('skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped') }
    $smoke = @{ Name = '/ci/frontend/tests/smoke.integration.test.ts'; Statuses = @('passed', 'passed') }
    $cases = @(
        @{ Name = 'clean'; Files = @($smoke); Pass = $true },
        @{ Name = 'demo-skip'; Files = @($smoke, $demo); Pass = $true },
        @{ Name = 'other-skip'; Files = @($smoke, $demo, @{ Name = '/ci/frontend/tests/orders.integration.test.ts'; Statuses = @('passed', 'skipped') }); Pass = $false },
        @{ Name = 'pending'; Files = @($smoke, @{ Name = '/ci/frontend/tests/orders.integration.test.ts'; Statuses = @('pending') }); Pass = $false },
        @{ Name = 'todo'; Files = @($smoke, @{ Name = '/ci/frontend/tests/orders.integration.test.ts'; Statuses = @('todo') }); Pass = $false },
        @{ Name = 'missing-report'; Files = $null; Pass = $false }
    )
    foreach ($case in $cases) {
        $fx = Join-Path $script:RunDir ('guard-fixture-' + $case.Name)
        $dir = Resolve-StepDir $fx $step.WorkDir
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
        if ($case.Files) { Write-Text (Join-Path $dir 'test-results\smoke.json') (New-VitestJson $case.Files) }
        $r = Invoke-BashFragment "smoke-guard-$($case.Name)" ([string]$step.Run) $dir $step.Shell @{}
        if ($case.Pass -and $r.ExitCode -ne 0) { $problems.Add("the guard fails the '$($case.Name)' fixture (exit $($r.ExitCode)): $(Get-Tail $r.Output 2)") }
        if (-not $case.Pass -and $r.ExitCode -eq 0) { $problems.Add("the guard passes the '$($case.Name)' fixture; it must fail the job") }
    }
    return $problems
}

# ---------------------------------------------------------------------------------------------------------------
# Ticket evidence (git-ignored planning files in the main checkout)
# ---------------------------------------------------------------------------------------------------------------
function Get-EvidenceText {
    if (-not (Test-Path -LiteralPath $TicketDir)) { Stop-Check "ENV: ticket folder not found: $TicketDir (planning files are git-ignored; pass -TicketDir)" }
    $parts = New-Object System.Collections.Generic.List[string]
    $t1 = Join-Path $TicketDir '55.T1-contract-evidence.md'
    if (Test-Path -LiteralPath $t1) { $parts.Add((Read-Text $t1)) }
    $ev = Join-Path $TicketDir 'evidence'
    if (Test-Path -LiteralPath $ev) { Get-ChildItem -LiteralPath $ev -Filter '*.md' | ForEach-Object { $parts.Add((Read-Text $_.FullName)) } }
    return ($parts -join "`n")
}
function Get-RunUrlPattern {
    $url = (RepoGit remote get-url origin)
    if ($url -match 'github\.com[:/]([^/]+)/([^/.]+?)(\.git)?$') { return ('https://github\.com/' + [regex]::Escape($Matches[1]) + '/' + [regex]::Escape($Matches[2]) + '/actions/runs/\d+') }
    return 'https://github\.com/[^/\s]+/[^/\s]+/actions/runs/\d+'
}
# For the checks that need GitHub Actions: once a push is authorized, each is attested by an evidence line
# "E2E-55-NN: <run URL> ..." recorded from the real run. The script checks the line (distinct run URLs and the
# required fields); it cannot verify the run, so a PASS is a manual attestation that needs human review.
function Get-EvidenceLines([string]$CheckId) {
    return @((Get-EvidenceText) -split "`r?`n" | Where-Object { $_ -match ('(^|[\s*-])' + [regex]::Escape($CheckId) + ':') })
}
# Per-suite counts "<suite>=N" for every suite key in a piece of evidence text; $null when one is missing.
function Get-SuiteCounts([string]$Text) {
    $h = [ordered]@{}
    foreach ($k in $SuiteKeys) {
        $m = [regex]::Match($Text, '(?<![\w-])' + [regex]::Escape($k) + '=(\d+)\b')
        if (-not $m.Success) { return $null }
        $h[$k] = [int]$m.Groups[1].Value
    }
    return $h
}
function Format-SuiteCounts($Counts) { return (($SuiteKeys | ForEach-Object { "$_=$($Counts[$_])" }) -join ' ') }
# Each check reads exactly one evidence line, so every field (URLs, result, SHAs, counts) comes from one coherent record;
# a second line for the same ID (an older run, a re-run) is ambiguous and fails until the record is edited in place.
function Test-EvidenceLine([string]$CheckId, [int]$MinUrls = 1, [string[]]$MustMatch = @(), [string[]]$MustNotMatch = @()) {
    $lines = @(Get-EvidenceLines $CheckId)
    if ($lines.Count -eq 0) { return (Fail "no evidence line '${CheckId}: <GitHub Actions run URL> ...' in $TicketDir\evidence") }
    if ($lines.Count -gt 1) { return (Fail "$($lines.Count) evidence lines for ${CheckId}; keep exactly one record holding every field (edit it in place)") }
    $joined = $lines[0]
    $urls = @([regex]::Matches($joined, (Get-RunUrlPattern)) | ForEach-Object { $_.Value } | Select-Object -Unique)
    $problems = New-Object System.Collections.Generic.List[string]
    if ($urls.Count -lt $MinUrls) { $problems.Add("needs $MinUrls distinct GitHub Actions run URL(s) of origin, found $($urls.Count)") }
    foreach ($m in $MustMatch) { if ($joined -notmatch $m) { $problems.Add("evidence line lacks the field /$m/") } }
    foreach ($m in $MustNotMatch) { if ($joined -match $m) { $problems.Add("evidence line states /$m/") } }
    return (From-Problems $problems "${AttestationNote}: $($lines[0].Trim())")
}
# The delivered-story baseline: exactly one evidence line "baseline-counts: backend-unit=N backend-it=N frontend-unit=N
# frontend-integration=N browser=N" (tests that ran, skipped ones excluded), recorded in T0 and raised in place as
# stories land. Counts = the suite counts (null when the line is missing or ambiguous); Problem says why.
function Get-BaselineCounts {
    $found = @([regex]::Matches((Get-EvidenceText), '(?im)^[\s*-]*baseline-counts:\s*(.+)$'))
    if ($found.Count -eq 0) { return [pscustomobject]@{ Counts = $null; Problem = 'no baseline-counts line in the evidence' } }
    if ($found.Count -gt 1) { return [pscustomobject]@{ Counts = $null; Problem = "$($found.Count) baseline-counts lines in the evidence; keep exactly one current baseline (raise it in place)" } }
    $h = [ordered]@{}
    foreach ($p in [regex]::Matches($found[0].Groups[1].Value, '([a-z-]+)=(\d+)')) {
        if ($h.Contains($p.Groups[1].Value)) { return [pscustomobject]@{ Counts = $null; Problem = "baseline-counts names $($p.Groups[1].Value) twice" } }
        $h[$p.Groups[1].Value] = [int]$p.Groups[2].Value
    }
    return [pscustomobject]@{ Counts = $h; Problem = $null }
}
# Accepted skips: evidence lines "accepted-skip: <class>#<method> <decision>"; any other skipped backend test fails 51.
function Get-AcceptedSkips {
    return @([regex]::Matches((Get-EvidenceText), '(?im)^[\s*-]*accepted-skip:\s*(\S+)') | ForEach-Object { $_.Groups[1].Value })
}

# Browser accepted skips: one evidence line "accepted-skip-count: <invocation> <project>=N" per invocation (default,
# sweep) and project (chrome, msedge); a distinct prefix from accepted-skip:, which names backend methods.
function Get-AcceptedSkipCounts {
    $counts = [ordered]@{}; $problems = New-Object System.Collections.Generic.List[string]
    foreach ($m in [regex]::Matches((Get-EvidenceText), '(?im)^[\s*-]*accepted-skip-count:\s*(\w+)\s+(\w+)=(\d+)\s*$')) {
        $key = $m.Groups[1].Value.ToLowerInvariant() + ' ' + $m.Groups[2].Value.ToLowerInvariant()
        if ($counts.Contains($key)) { $problems.Add("two accepted-skip-count lines for $key") } else { $counts[$key] = [int]$m.Groups[3].Value }
    }
    foreach ($inv in $Invocations) { foreach ($proj in $BrowserProjects) { if (-not $counts.Contains("$inv $proj")) { $problems.Add("no 'accepted-skip-count: $inv $proj=N' line") } } }
    return [pscustomobject]@{ Counts = $counts; Problems = @($problems) }
}
# The measuring pass's minutes per job: exactly one evidence line "job-minutes: backend=N frontend=N api-smoke=N browser=N
# migration-upgrade=N" (N = the job's seconds / 60, rounded up to one decimal).
function Get-JobMinutes {
    $found = @([regex]::Matches((Get-EvidenceText), '(?im)^[\s*-]*job-minutes:\s*(.+)$'))
    if ($found.Count -ne 1) { return [pscustomobject]@{ Minutes = $null; Problem = "$($found.Count) job-minutes lines in the evidence; keep exactly one (copy the line the measuring pass printed)" } }
    $h = [ordered]@{}
    foreach ($m in [regex]::Matches($found[0].Groups[1].Value, '([a-z-]+)=(\d+(\.\d+)?)')) { $h[$m.Groups[1].Value] = [double]::Parse($m.Groups[2].Value, [Globalization.CultureInfo]::InvariantCulture) }
    $missing = @($RequiredJobs | Where-Object { -not $h.Contains($_) })
    if ($missing.Count) { return [pscustomobject]@{ Minutes = $null; Problem = "job-minutes lacks $($missing -join ', ')" } }
    return [pscustomobject]@{ Minutes = $h; Problem = $null }
}

# ---------------------------------------------------------------------------------------------------------------
# Full level: environment, scratch clone, database roles
# ---------------------------------------------------------------------------------------------------------------
function Get-Psql {
    $dir = $PgBin
    if (-not $dir) {
        $default = 'C:\Program Files\PostgreSQL\18\bin'
        if (Test-Path -LiteralPath (Join-Path $default 'psql.exe')) { $dir = $default }
    }
    if ($dir) { return (Join-Path $dir 'psql.exe') }
    $cmd = Get-Command psql -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    Stop-Check 'ENV: psql 18 not found; pass -PgBin <PostgreSQL 18 bin directory>'
}
function Invoke-AdminSql([string]$Sql) {
    if ($Sql -match '"|%') { Stop-Check 'ENV: harness bug: admin SQL must not contain double quotes or percent signs' }
    $psql = Get-Psql
    $cmd = '"' + $psql + '" -X -q -A -t -v ON_ERROR_STOP=1 -h ' + $DbHost + ' -p ' + $DbPort + ' -U ' + $DbAdmin + ' -d ' + $Database + ' -c "' + $Sql + '"'
    $r = Invoke-Logged 'psql' $cmd $script:RunDir 120
    if ($r.ExitCode -ne 0) { Stop-Check "ENV: admin SQL failed on $Database at ${DbHost}:${DbPort}: $(Get-Tail $r.Output 2)" }
    return $r.Output.Trim()
}
# One idle psql session as a run-owned mw_e2e_hold_* role. Other sessions stop the 55433 cluster once no mw_* session is
# connected, which a long run's idle stretches would otherwise allow. It is killed and its role dropped in the final
# cleanup; this script itself never stops anyone's cluster.
function Start-HoldSession {
    $role = New-RunRole -Prefix 'mw_e2e_hold_'
    $psi = New-Object Diagnostics.ProcessStartInfo
    $psi.FileName = Get-Psql
    $psi.Arguments = '-X -q -h ' + $DbHost + ' -p ' + $DbPort + ' -U ' + $role.Name + ' -d ' + $Database
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardInput = $true; $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true
    $psi.EnvironmentVariables['PGPASSWORD'] = $role.Password
    $p = [Diagnostics.Process]::Start($psi)
    $script:Background.Add($p)
    $script:HoldProcess = $p
    for ($i = 0; $i -lt 20; $i++) {
        if ([int](Invoke-AdminSql "SELECT count(*) FROM pg_stat_activity WHERE usename = '$($role.Name)'") -gt 0) { return }
        Start-Sleep -Milliseconds 500
    }
    Stop-Check "ENV: the idle hold session of $($role.Name) did not connect to ${DbHost}:${DbPort}"
}
function Ensure-FullEnvironment {
    return (Once 'full-env' {
            Ensure-RunDir
            $problems = New-Object System.Collections.Generic.List[string]
            if ($DbPort -notin $ClusterPorts) { Stop-Check "ENV: -DbPort $DbPort is not accepted: testApi.ts refuses any TEST_DB_PORT except $($ClusterPorts -join ' or ') on a loopback host" }
            $psql = Get-Psql
            if (-not (Test-Path -LiteralPath $psql)) { Stop-Check "ENV: $psql does not exist" }
            $isready = Join-Path (Split-Path -Parent $psql) 'pg_isready.exe'
            $r = Invoke-Logged 'pg_isready' ('"' + $isready + '" -h ' + $DbHost + ' -p ' + $DbPort) $script:RunDir 30
            if ($r.ExitCode -ne 0) {
                Stop-Check ("ENV: no PostgreSQL 18 test cluster is accepting connections on ${DbHost}:${DbPort}. Pass -DbPort 55432 or 55433 for a cluster that is running, " +
                    'or start one with the documented safe detached start (the test-clusters note: pg_ctl started detached with -w, data directory and log under backend\target) and leave it running. This script never starts or stops a cluster.')
            }
            $v = Invoke-AdminSql "SELECT current_database() || ':' || (current_setting('server_version_num')::int / 10000)"
            if ($v -ne "${Database}:18") { Stop-Check "ENV: expected ${Database}:18, the server reports '$v'" }
            $java = Invoke-Logged 'java-version' 'java -version' $script:RunDir 60
            if ($java.Output -notmatch 'version "25') { $problems.Add('java on PATH is not Java 25') }
            $node = Invoke-Logged 'node-version' 'node -v' $script:RunDir 60
            if ($node.Output -notmatch 'v24\.') { $problems.Add('node on PATH is not Node 24') }
            $pm = [string]((Read-Text (Repo 'frontend/package.json')) | ConvertFrom-Json).packageManager
            $npm = (Invoke-Logged 'npm-version' 'npm -v' $script:RunDir 60).Output.Trim()
            if ($pm -notmatch '^npm@(\d+\.\d+\.\d+)$' -or $npm -ne $Matches[1]) { $problems.Add("npm $npm does not match packageManager '$pm'") }
            $script:Summary.versions = [ordered]@{ java = (Get-Tail $java.Output 1); node = $node.Output.Trim(); npm = $npm }
            if ($problems.Count) { Stop-Check ('ENV: ' + ($problems -join '; ')) }
            $script:RunStartBrowserRoles = @(Get-BrowserRoles)
            $script:RunStartE2eRoles = @(Get-E2eRoles)
            Start-HoldSession
            return $true
        })
}
function New-RunRole([switch]$OwnSchema, [string]$Prefix = 'mw_e2e_') {
    $role = $Prefix + (New-Hex 6)
    $password = New-Hex 24
    $script:Secrets.Add($password)
    $sql = "CREATE ROLE $role LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '$password'; GRANT CONNECT, CREATE ON DATABASE $Database TO $role;"
    if ($OwnSchema) { $sql += " CREATE SCHEMA $role AUTHORIZATION $role;" }
    [void](Invoke-AdminSql $sql)
    $script:Roles.Add($role)
    return [pscustomobject]@{ Name = $role; Password = $password }
}
function Remove-RunRole([string]$Role) {
    [void](Invoke-AdminSql "DROP OWNED BY $Role CASCADE; REVOKE ALL ON DATABASE $Database FROM $Role; DROP ROLE $Role;")
    [void]$script:Roles.Remove($Role)
}
# The frozen migration start set (C3): DB_*, APP_ENVIRONMENT=testing, the JWT key and $MigrationExtraEnv; no port, profile or
# server variable unless T1 added one. -OmitEnvironment drops APP_ENVIRONMENT for the controlled start failure (E2E-55-43).
function Get-JarEnv($Role, [switch]$OmitEnvironment) {
    $jwt = New-Base64Key
    $script:Secrets.Add($jwt)
    $vars = @{
        DB_HOST = $DbHost; DB_PORT = [string]$DbPort; DB_NAME = $Database; DB_USERNAME = $Role.Name; DB_PASSWORD = $Role.Password
        APP_AUTH_JWT_SECRET = $jwt
    }
    if (-not $OmitEnvironment) { $vars.APP_ENVIRONMENT = 'testing' }
    foreach ($k in $MigrationExtraEnv.Keys) { $vars[$k] = [string]$MigrationExtraEnv[$k] }
    return $vars
}
# The one candidate every level reads: a clone of the working-tree snapshot or of HEAD, made before any check runs.
function Ensure-Candidate {
    return (Once 'candidate' {
            Ensure-RunDir
            $sha = [string](RepoGit rev-parse --verify HEAD)
            if ($LASTEXITCODE -ne 0 -or $sha -notmatch '^[0-9a-f]{40}$') { Stop-Check 'ENV: git rev-parse HEAD failed' }
            $kind = 'HEAD'
            if ($Candidate -eq 'WorkingTree') {
                $untracked = @(RepoGit ls-files --others --exclude-standard)
                if ($LASTEXITCODE -ne 0) { Stop-Check "ENV: git ls-files failed (exit $LASTEXITCODE)" }
                if ($untracked.Count) {
                    $shown = ($untracked | Select-Object -First 10) -join ', '
                    if ($untracked.Count -gt 10) { $shown += " and $($untracked.Count - 10) more" }
                    Stop-Check "ENV: untracked files would be left out of the working-tree snapshot: $shown. git add or remove them, or use -Candidate HEAD"
                }
                # An empty result means a clean tree only when git succeeded and status agrees; otherwise HEAD would be tested in its place.
                $stash = ((@(RepoGit stash create)) -join '').Trim()
                if ($LASTEXITCODE -ne 0) { Stop-Check "ENV: git stash create failed (exit $LASTEXITCODE); the working-tree snapshot could not be made" }
                if ($stash) {
                    if ($stash -notmatch '^[0-9a-f]{40}$') { Stop-Check "ENV: git stash create returned '$stash', not a commit SHA" }
                    $sha = $stash; $kind = 'working tree (tracked and staged files)'
                }
                else {
                    $dirty = @(RepoGit status --porcelain --untracked-files=no)
                    if ($LASTEXITCODE -ne 0 -or $dirty.Count) { Stop-Check 'ENV: git stash create returned no snapshot, but tracked files are modified (or git status failed)' }
                }
            }
            $root = Join-Path $script:RunDir 'repo'
            $r = Invoke-Logged 'git-clone' ('git clone --no-checkout "' + $MainRoot + '" "' + $root + '"') $script:RunDir 600
            if ($r.ExitCode -ne 0) { Stop-Check "ENV: git clone failed: $(Get-Tail $r.Output 2)" }
            if ($kind -eq 'HEAD') {
                $r = Invoke-Logged 'git-fetch' ('git -C "' + $root + '" fetch --quiet "' + $RepoRoot + '" ' + $sha) $script:RunDir 600
            }
            else {
                $ref = "refs/ci-acceptance/$RunId"
                if ((RepoGit-Exit update-ref $ref $sha) -ne 0) { Stop-Check "ENV: git update-ref $ref failed; the snapshot cannot be cloned" }
                $script:TempRef = $ref
                $r = Invoke-Logged 'git-fetch' ('git -C "' + $root + '" fetch --quiet "' + $RepoRoot + '" ' + $script:TempRef) $script:RunDir 600
            }
            if ($r.ExitCode -ne 0) { Stop-Check "ENV: fetching the candidate into the clone failed: $(Get-Tail $r.Output 2)" }
            $r = Invoke-Logged 'git-checkout' ('git -C "' + $root + '" checkout --quiet --detach ' + $sha) $script:RunDir 600
            if ($r.ExitCode -ne 0) { Stop-Check "ENV: checkout of $sha failed: $(Get-Tail $r.Output 2)" }
            if (Test-Path -LiteralPath (Join-Path $root 'backend\.env')) { Stop-Check 'FAIL: the fresh clone contains backend/.env' }
            $script:Summary.candidateSha = $sha
            $script:Summary.candidateKind = $kind
            $script:CandRoot = $root
            return [pscustomobject]@{ Root = $root; Sha = $sha; Kind = $kind }
        })
}
# Full-level work in the candidate also needs the database and tools; jobs check their own ports.
function Ensure-Clone {
    [void](Ensure-FullEnvironment)
    return (Ensure-Candidate)
}
function Get-CloneWorkflow { return (Once 'wf-clone' { Get-WorkflowAt (Ensure-Clone).Root }) }

# The step-level env of a command: only the allow-listed keys (C6); a job-level env is never applied locally (C5).
function Get-StepEnvVars($Cmd) {
    $vars = @{}
    foreach ($k in (Keys $Cmd.Env)) {
        $value = [string](P $Cmd.Env $k)
        if ($k -notin $StepEnvAllowed) { Stop-Check "FAIL: $($Cmd.Source) sets step env $k; only $($StepEnvAllowed -join ', ') is allowed" }
        if ($value -match '\$\{\{') { Stop-Check "FAIL: $($Cmd.Source) sets step env $k from an expression" }
        $vars[$k] = $value
    }
    return $vars
}
# What the CI job-level env carries for the harness, set from the parameters instead (C5): the CI value 55432 can never
# override -DbPort 55433. The admin password comes from the caller's environment (PGPASSWORD or pgpass).
function Get-HarnessEnv {
    return @{ PSQL = (Get-Psql); TEST_DB_HOST = $DbHost; TEST_DB_PORT = [string]$DbPort; TEST_DB_ADMIN = $DbAdmin; MEDI_WISH_TEST_PORT_SHIFT = [string]$PortShift }
}
# Runs a harness line verbatim through Git Bash (the stand-in for the runner's bash).
function Invoke-HarnessLine([string]$Line, [string]$Dir, [string]$Shell, [int]$TimeoutSec, [hashtable]$Vars = @{}) {
    $all = Get-HarnessEnv
    foreach ($k in $Vars.Keys) { $all[$k] = $Vars[$k] }
    return (Invoke-BashFragment 'harness' $Line $Dir $Shell $all $TimeoutSec)
}
# Which of the two browser invocations a node command is: the sweep one sets MEDI_WISH_TEST_CLOSURE_SWEEP.
function Get-InvocationName($Cmd) { if (Has $Cmd.Env 'MEDI_WISH_TEST_CLOSURE_SWEEP') { return 'sweep' } return 'default' }

# Runs the build/test commands of one workflow job in the clone, in order, stopping at the first failure. Every command
# gets what is left of the job's time limit (Get-LimitSec); running out is an ERROR, never a verdict (C7). $After runs
# after each command with the command, its result and its directory.
function Invoke-JobCommands([string]$JobName, [string]$Root, [string[]]$Kinds, [scriptblock]$After = $null) {
    $wf = Get-CloneWorkflow
    $cmds = @(Get-JobCommands $wf $JobName | Where-Object { $_.Kind -in $Kinds })
    if ($cmds.Count -eq 0) { Stop-Check "FAIL: job '$JobName' has no $($Kinds -join '/') commands" }
    $limit = Get-LimitSec $JobName
    $used = 0.0
    $results = New-Object System.Collections.Generic.List[object]
    foreach ($c in $cmds) {
        $bad = Test-Untranslatable $c
        if ($bad) { Stop-Check "FAIL: $bad" }
        $vars = Get-StepEnvVars $c
        $left = [int][Math]::Floor($limit - $used)
        if ($left -lt 1) { Stop-Check "ENV: job '$JobName' used its $([Math]::Round($limit / 60)) min limit before '$($c.Line)' started; raise -JobTimeoutMinutes (a timeout is not a verdict)" }
        $local = ConvertTo-LocalCommand $c
        $dir = Resolve-StepDir $Root $c.WorkDir
        $teePath = if ($local.Tee) { Resolve-Inside $Root $dir $local.Tee 'tee destination' } else { $null }
        if ($c.Kind -eq 'harness') { $r = Invoke-HarnessLine $local.Command $dir $c.Shell $left $vars }
        else { $r = Invoke-WithEnv $vars { Invoke-Logged "$JobName-$($local.Command)" $local.Command $dir $left } }
        $used += [double]$r.Seconds
        Assert-Finished $r "$JobName '$($local.Command)'"
        if ($teePath) { Write-Text $teePath $r.Output }
        $results.Add([pscustomobject]@{ Command = $local.Command; Dir = $dir; Result = $r; Cmd = $c })
        if ($After) { & $After $c $r $dir }
        if ($r.ExitCode -ne 0) { break }
    }
    return $results
}
function Format-Steps($Results) {
    return (($Results | ForEach-Object { "'$($_.Command)' exit $($_.Result.ExitCode) in $($_.Result.Seconds)s" }) -join '; ')
}
function Get-ReportCounts([string]$Dir) {
    $c = [ordered]@{ tests = 0; failures = 0; errors = 0; skipped = 0; skippedCases = @() }
    $names = New-Object System.Collections.Generic.List[string]
    if (Test-Path -LiteralPath $Dir) {
        foreach ($f in (Get-ChildItem -LiteralPath $Dir -Filter 'TEST-*.xml')) {
            $x = [xml](Read-Text $f.FullName)
            $s = $x.testsuite
            $c.tests += [int]$s.tests; $c.failures += [int]$s.failures; $c.errors += [int]$s.errors; $c.skipped += [int]$s.skipped
            foreach ($tc in @($s.SelectNodes('testcase'))) { if ($tc.SelectSingleNode('skipped')) { $names.Add($tc.GetAttribute('classname') + '#' + $tc.GetAttribute('name')) } }
        }
    }
    $c.skippedCases = @($names)
    return [pscustomobject]$c
}

# Tests that ran (skipped ones excluded) per suite, from whatever jobs have run so far ($null for a suite whose job has
# not). The jobs refresh counts.ran with it, and E2E-55-51 compares it with the baseline, so both use one function.
function Get-RanCounts {
    $c = $script:Summary.counts
    $u = P $c 'backendUnit'; $i = P $c 'backendIntegration'
    $ran = [ordered]@{}
    $ran['backend-unit'] = $(if ($u) { [int]$u.tests - [int]$u.skipped } else { $null })
    $ran['backend-it'] = $(if ($i) { [int]$i.tests - [int]$i.skipped } else { $null })
    $ran['frontend-unit'] = P $c 'frontendUnit'
    $ran['frontend-integration'] = P $c 'frontendIntegration'
    $ran['browser'] = P $c 'browser'
    return $ran
}
function Update-RanCounts { $script:Summary.counts.ran = Get-RanCounts }
# The backend job is a prerequisite only when it ran in this run; a rerun with -Id does not rebuild and retest it (C10).
function Assert-BackendUsable {
    $m = $script:Memo['job-backend']
    if ($m -and ($m.Error -or -not $m.Value -or -not $m.Value.Ok)) { Stop-Check 'NOTRUN: the backend job failed (E2E-55-30)' }
}
function Ensure-BackendJob {
    return (Once 'job-backend' {
            $clone = Ensure-Clone
            $role = New-RunRole
            try {
                $vars = @{ TEST_DB_HOST = $DbHost; TEST_DB_PORT = [string]$DbPort; TEST_DB_NAME = $Database; TEST_DB_USERNAME = $role.Name; TEST_DB_PASSWORD = $role.Password }
                $results = Invoke-WithEnv $vars { Invoke-JobCommands 'backend' $clone.Root @('mvnw') }
            }
            finally { Remove-RunRole $role.Name }
            $ok = (@($results | Where-Object { $_.Result.ExitCode -ne 0 }).Count -eq 0)
            $target = Join-Path $clone.Root 'backend\target'
            $jar = Join-Path $target 'medi-wish.jar'
            $unit = Get-ReportCounts (Join-Path $target 'surefire-reports')
            $it = Get-ReportCounts (Join-Path $target 'failsafe-reports')
            $script:Summary.counts.backendUnit = $unit
            $script:Summary.counts.backendIntegration = $it
            $seconds = ($results | ForEach-Object { [double]$_.Result.Seconds } | Measure-Object -Sum).Sum
            $script:Summary.jobs.backend = [ordered]@{ ok = $ok; seconds = $seconds; steps = (Format-Steps $results) }
            Update-RanCounts
            return [pscustomobject]@{ Ok = $ok; Results = $results; Jar = $jar; Unit = $unit; It = $it; Seconds = $seconds }
        })
}
function Ensure-FrontendJob {
    return (Once 'job-frontend' {
            $clone = Ensure-Clone
            $results = Invoke-WithEnv @{ TEST_DB_HOST = $DbHost; TEST_DB_PORT = [string]$DbPort } { Invoke-JobCommands 'frontend' $clone.Root @('npm') }
            $ok = (@($results | Where-Object { $_.Result.ExitCode -ne 0 }).Count -eq 0)
            $seconds = ($results | ForEach-Object { [double]$_.Result.Seconds } | Measure-Object -Sum).Sum
            $all = ($results | ForEach-Object { $_.Result.Output }) -join "`n"
            if ($all -match 'Tests\s+(\d+) passed') { $script:Summary.counts.frontendUnit = [int]$Matches[1] }
            $script:Summary.counts.frontendUnitSkipped = $(if ($all -match 'Tests\s+[^\r\n]*?(\d+) skipped') { [int]$Matches[1] } else { 0 })
            $script:Summary.jobs.frontend = [ordered]@{ ok = $ok; seconds = $seconds; steps = (Format-Steps $results) }
            Update-RanCounts
            return [pscustomobject]@{ Ok = $ok; Results = $results; Seconds = $seconds; Output = $all }
        })
}
function Ensure-NpmCi {
    return (Once 'npm-ci' {
            $clone = Ensure-Candidate
            $r = Invoke-Logged 'npm-ci' 'npm ci' (Join-Path $clone.Root 'frontend') (Get-LimitSec 'frontend' 1800)
            Assert-Finished $r 'npm ci'
            if ($r.ExitCode -ne 0) { Stop-Check "FAIL: npm ci failed in the clone: $(Get-Tail $r.Output 3)" }
            return $true
        })
}
# The packaged jar: the backend job's jar when that job ran, otherwise a plain package build (no tests).
function Ensure-Jar {
    return (Once 'jar' {
            $clone = Ensure-Clone
            $jar = Join-Path $clone.Root 'backend\target\medi-wish.jar'
            if ($script:Memo.ContainsKey('job-backend') -and $script:Memo['job-backend'].Value -and $script:Memo['job-backend'].Value.Ok) { return $jar }
            $cmd = '.\mvnw.cmd -B -ntp -DskipTests package'
            if ($MavenOffline) { $cmd += ' -o' }
            $r = Invoke-Logged 'package-jar' $cmd (Join-Path $clone.Root 'backend') (Get-LimitSec 'backend' 1800)
            Assert-Finished $r 'packaging the jar'
            if ($r.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $jar)) { Stop-Check "FAIL: packaging the jar failed: $(Get-Tail $r.Output 3)" }
            return $jar
        })
}
function Wait-Http([int]$Port, [int]$Seconds) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) { if (Test-Listening $Port) { return $true }; Start-Sleep -Milliseconds 500 }
    return $false
}

# The lines a measuring pass prints for the evidence (copy them into evidence/*.md; checks 08, 51 and 64 read them):
# baseline-counts, one accepted-skip per skipped backend method, one accepted-skip-count per browser invocation and
# project, and job-minutes. Only values this run measured are printed.
function Write-BaselineCandidates {
    $lines = New-Object System.Collections.Generic.List[string]
    $c = $script:Summary.counts
    $ran = P $c 'ran'
    if ($ran -and @($SuiteKeys | Where-Object { $null -eq $ran[$_] }).Count -eq 0) {
        $lines.Add('baseline-counts: ' + (($SuiteKeys | ForEach-Object { "$_=$($ran[$_])" }) -join ' '))
    }
    foreach ($k in @('backendUnit', 'backendIntegration')) {
        $r = P $c $k
        if ($r) { foreach ($name in @($r.skippedCases)) { if ($name) { $lines.Add("accepted-skip: $name (candidate; add the reason and confirm it)") } } }
    }
    $bs = P $c 'browserSkipped'
    if ($bs) { foreach ($inv in $bs.Keys) { foreach ($proj in $bs[$inv].Keys) { $lines.Add("accepted-skip-count: $inv $proj=$($bs[$inv][$proj])") } } }
    $jobs = P $script:Summary 'jobs'
    if ($jobs -and @($RequiredJobs | Where-Object { -not (Has $jobs $_) }).Count -eq 0) {
        $lines.Add('job-minutes: ' + (($RequiredJobs | ForEach-Object { '{0}={1}' -f $_, ([Math]::Ceiling([double]$jobs[$_].seconds / 60 * 10) / 10).ToString('0.0', [Globalization.CultureInfo]::InvariantCulture) }) -join ' '))
    }
    if ($lines.Count) { Write-Host ''; Write-Host 'Baseline candidates (evidence lines):'; foreach ($l in $lines) { Write-Host "  $l" } }
    return $lines.ToArray()
}

# ---------------------------------------------------------------------------------------------------------------
# Check registry
# ---------------------------------------------------------------------------------------------------------------
$script:Checks = New-Object System.Collections.Generic.List[object]
function Register-Check([string]$CheckId, [string]$Tag, [string]$CheckLevel, [string]$Title, [string]$Covers, [scriptblock]$Body, [switch]$Blocked) {
    $script:Checks.Add([pscustomobject]@{ Id = $CheckId; Tag = $Tag; Level = $CheckLevel; Title = $Title; Covers = $Covers; Body = $Body; Blocked = [bool]$Blocked })
}

# ============================ T0: branch, preconditions and invariants ============================
Register-Check 'E2E-55-01' T0 Static 'Ticket branch based on dev@e2cb50d4 (the frozen base)' 'T0 branch; AGENTS.md branch rule' {
    $branch = (RepoGit symbolic-ref --quiet --short HEAD)
    if (-not $branch) { return (Fail 'HEAD is detached; work on the ticket branch') }
    if ($branch -in @('dev', 'test', 'main')) { return (Fail "on shared branch '$branch'; never edit or commit here") }
    if ($branch -ne $TicketBranch) { return (Fail "on branch '$branch', not the ticket branch $TicketBranch") }
    if ((RepoGit-Exit merge-base --is-ancestor $BaseCommit HEAD) -ne 0) { return (Fail "HEAD does not descend from $BaseCommit") }
    return (Pass "branch $branch, HEAD $((RepoGit rev-parse --short HEAD)) descends from $BaseCommit")
}
Register-Check 'E2E-55-02' T0 Static 'Nothing pushed without authorization' 'AC4 (no push without authorization); D13' {
    $branch = (RepoGit symbolic-ref --quiet --short HEAD)
    $remote = @(RepoGit for-each-ref --format='%(refname)' refs/remotes/origin/)
    $pushed = @($remote | Where-Object { $_ -eq "refs/remotes/origin/$branch" -or $_ -like 'refs/remotes/origin/ci-proof-*' })
    if ($pushed.Count -and -not $PushAuthorized) { return (Fail "remote-tracking refs exist without an authorized push: $($pushed -join ', ')") }
    if ($pushed.Count) { return (Pass "pushed under authorization: $($pushed -join ', ')") }
    return (Pass 'no origin ref for the ticket branch or a ci-proof branch')
}
Register-Check 'E2E-55-03' T0 Static 'CI files live in tracked, non-ignored paths' 'facts: scripts/, .scratch/, agent-docs/ are ignored' {
    $problems = New-Object System.Collections.Generic.List[string]
    foreach ($p in @('.github/workflows/ci.yml', '.github/actions/test-db/action.yml', 'ci/Test-CiAcceptance.ps1', 'backend/docs/ci.md')) {
        if ((Git-Exit check-ignore -q --no-index $p) -eq 0) { $problems.Add("$p is git-ignored") }
    }
    return (From-Problems $problems 'none of the CI paths is ignored')
}
Register-Check 'E2E-55-04' T0 Static 'Maven wrapper scripts tracked; mvnw stored with LF' 'facts: mvnw LF; AC1 repeatable builds' {
    $problems = New-Object System.Collections.Generic.List[string]
    $eol = (Git ls-files --eol backend/mvnw)
    if (-not $eol) { return (Fail 'backend/mvnw is not tracked') }
    if ($eol -notmatch '^i/lf\s') { $problems.Add("backend/mvnw is not stored with LF: $eol") }
    if (-not (Git ls-files backend/mvnw.cmd)) { $problems.Add('backend/mvnw.cmd is not tracked') }
    $first = (Read-Text (Repo 'backend/mvnw')) -split "`r?`n" | Select-Object -First 1
    if ($first -notmatch '^#!/bin/sh') { $problems.Add("backend/mvnw does not start with #!/bin/sh: $first") }
    return (From-Problems $problems 'mvnw i/lf with a /bin/sh shebang; mvnw.cmd tracked')
}
Register-Check 'E2E-55-05' T0 Static 'Dependency inputs pinned in pom.xml, package.json and the lockfile' 'AC1 pinned inputs; end goal 3; R1 lock changes' {
    $problems = New-Object System.Collections.Generic.List[string]
    $pom = [xml](Read-Text (Repo 'backend/pom.xml'))
    $props = @{}
    foreach ($n in $pom.SelectNodes("//*[local-name()='properties']/*")) { $props[$n.LocalName] = $n.InnerText.Trim() }
    foreach ($v in $pom.SelectNodes("//*[local-name()='version']")) {
        if ($v.ParentNode.LocalName -eq 'project') { continue }
        $value = $v.InnerText.Trim()
        if ($value -match '^\$\{(.+)\}$' -and $props.ContainsKey($Matches[1])) { $value = $props[$Matches[1]] }
        $owner = $v.ParentNode.SelectSingleNode("*[local-name()='artifactId']")
        $label = if ($owner) { $owner.InnerText } else { $v.ParentNode.LocalName }
        if ($value -match '[\[\(]|LATEST|RELEASE|SNAPSHOT') { $problems.Add("pom.xml ${label}: $value is not a fixed release version") }
    }
    $npmrc = Read-Text (Repo 'frontend/.npmrc')
    if ($npmrc -notmatch '(?m)^save-exact=true') { $problems.Add('frontend/.npmrc lacks save-exact=true') }
    if ($npmrc -notmatch '(?m)^engine-strict=true') { $problems.Add('frontend/.npmrc lacks engine-strict=true') }
    Ensure-RunDir
    $js = Join-Path $script:RunDir 'lock-sync.mjs'
    Write-Text $js @'
import { readFileSync } from 'node:fs';
const [pkgPath, lockPath] = process.argv.slice(2);
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
const problems = [];
if (!(lock.lockfileVersion >= 2)) problems.push(`lockfileVersion ${lock.lockfileVersion} is below 2`);
const root = (lock.packages ?? {})[''] ?? {};
for (const field of ['dependencies', 'devDependencies']) {
  const declared = pkg[field] ?? {};
  const locked = root[field] ?? {};
  for (const [name, version] of Object.entries(declared)) {
    if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) problems.push(`package.json ${field}.${name} is not exact: ${version}`);
    if (locked[name] !== version) problems.push(`${field}.${name} ${version} is not what the lockfile root records (${locked[name] ?? 'missing'})`);
  }
  for (const name of Object.keys(locked)) if (!(name in declared)) problems.push(`the lockfile root lists ${field}.${name}, package.json does not`);
}
console.log(problems.length ? problems.join('\n') : 'OK');
process.exitCode = problems.length ? 1 : 0;
'@
    $r = Invoke-Logged 'lock-sync' ('node "' + $js + '" "' + (Repo 'frontend/package.json') + '" "' + (Repo 'frontend/package-lock.json') + '"') $script:RunDir 60
    if ($r.ExitCode -ne 0) { foreach ($l in ($r.Output -split "`r?`n" | Where-Object { $_.Trim() })) { $problems.Add($l.Trim()) } }
    return (From-Problems $problems 'no ranges, LATEST/RELEASE or foreign SNAPSHOTs; package.json exact and equal to the lockfile root')
}
Register-Check 'E2E-55-06' T0 Static 'Browser diagnostics stay private (no traces, videos, screenshots)' 'AC3 diagnostics exclude private data; end goal 6' {
    $cfg = Read-Text (Repo 'frontend/playwright.config.ts')
    $problems = New-Object System.Collections.Generic.List[string]
    foreach ($k in @('trace', 'video', 'screenshot')) { if ($cfg -notmatch "\b${k}:\s*'off'") { $problems.Add("playwright.config.ts: $k is not 'off'") } }
    foreach ($ch in @('chrome', 'msedge')) { if ($cfg -notmatch "channel:\s*'$ch'") { $problems.Add("no '$ch' channel project") } }
    if ($cfg -notmatch 'forbidOnly:\s*true') { $problems.Add('forbidOnly is not true (a stray .only would shrink the suite)') }
    return (From-Problems $problems "trace/video/screenshot off; chrome and msedge projects; forbidOnly")
}
Register-Check 'E2E-55-07' T0 Static 'Documentation parity for every changed backend/frontend file' 'AGENTS.md docs rule; D8' {
    $problems = New-Object System.Collections.Generic.List[string]
    $changed = @{}
    foreach ($l in @(Git diff --name-status $BaseCommit)) {
        $parts = $l -split "`t"
        if ($parts.Count -ge 2) { $changed[$parts[$parts.Count - 1]] = $parts[0].Substring(0, 1) }
    }
    foreach ($u in @(Git ls-files --others --exclude-standard)) { $changed[$u] = 'A' }
    $paths = @($changed.Keys)
    foreach ($path in $paths) {
        if ($path -notmatch '^(backend|frontend)/(.+)$') { continue }
        $area = $Matches[1]; $rel = $Matches[2]
        if ($rel -match '^docs/' -or $rel -match '^(AGENTS\.md|mvnw|mvnw\.cmd|\.mvn/.*)$') { continue }
        $page = "$area/docs/$rel.md"
        $status = $changed[$path]
        if ($status -eq 'D') { if (Test-Path -LiteralPath (Repo $page)) { $problems.Add("$path was deleted but $page remains") }; continue }
        if (-not (Test-Path -LiteralPath (Repo $page))) { $problems.Add("$path has no mirror page $page"); continue }
        if (-not $changed.ContainsKey($page)) { $problems.Add("$path changed but $page did not") }
        if ($status -eq 'A') {
            $index = Read-Text (Repo "$area/docs/index.md")
            if (-not $index.Contains((Split-Path -Leaf $page))) { $problems.Add("$area/docs/index.md does not list $page") }
        }
    }
    if (@($paths | Where-Object { $_ -match '^(\.github|ci)/' -or $_ -eq '.gitattributes' }).Count -and -not $changed.ContainsKey('backend/docs/ci.md')) {
        $problems.Add('.github/, ci/ or .gitattributes changed but backend/docs/ci.md did not')
    }
    return (From-Problems $problems "$($paths.Count) changed path(s) since $BaseCommit checked")
}
Register-Check 'E2E-55-08' T0 Static 'Local baseline recorded in the evidence' 'T0 step 3 (baseline counts)' {
    $ev = Join-Path $TicketDir 'evidence'
    if (-not (Test-Path -LiteralPath $ev)) { return (Fail "no evidence folder: $ev") }
    $hit = @(Get-ChildItem -LiteralPath $ev -Filter '*.md' | Where-Object { (Read-Text $_.FullName) -match '(?i)baseline' -and (Read-Text $_.FullName) -match '(?i)tests? (run|passed)|\d+ (unit|integration) tests' })
    if (-not $hit.Count) { return (Fail 'no evidence/*.md records the baseline with test counts') }
    $baseline = Get-BaselineCounts
    if ($baseline.Problem) { return (Fail "$($baseline.Problem); record one 'baseline-counts: $(($SuiteKeys | ForEach-Object { "$_=N" }) -join ' ')' line (E2E-55-51 compares against it)") }
    $counts = $baseline.Counts
    $missing = @($SuiteKeys | Where-Object { -not $counts.Contains($_) })
    if ($missing.Count) { return (Fail "baseline-counts lacks $($missing -join ', ')") }
    $skips = Get-AcceptedSkipCounts
    if ($skips.Problems.Count) { return (Fail "browser skip counts incomplete: $($skips.Problems -join '; ') (copy the lines the measuring pass printed)") }
    return (Pass "baseline in $($hit[0].Name): $(($SuiteKeys | ForEach-Object { "$_=$($counts[$_])" }) -join ' '); browser skips $(($skips.Counts.Keys | ForEach-Object { "$_=$($skips.Counts[$_])" }) -join ', ')")
}

# ============================ T1: contract and research records ============================
Register-Check 'E2E-55-09' T1 Static 'T1 evidence: primary sources, action SHAs and exact versions' 'T1 step 1; D4, D5, D10; AC1 research gate' {
    $file = Join-Path $TicketDir '55.T1-contract-evidence.md'
    if (-not (Test-Path -LiteralPath $file)) { return (Fail "missing $file") }
    $t = Read-Text $file
    $problems = New-Object System.Collections.Generic.List[string]
    foreach ($a in @('checkout', 'setup-java', 'setup-node', 'upload-artifact', 'download-artifact')) {
        if ($t -notmatch ("actions/$a[^\n]*\b[0-9a-f]{40}\b")) { $problems.Add("no 40-hex commit SHA recorded on the actions/$a line") }
    }
    if ($t -notmatch 'postgres:18(\.\d+)*[^\n]*sha256:[0-9a-f]{64}') { $problems.Add('no postgres:18.x image digest') }
    if ($t -notmatch '(?i)temurin[^\n]*\b25\.\d+\.\d+') { $problems.Add('no exact Temurin 25.x.y') }
    if ($t -notmatch '\b24\.\d+\.\d+\b') { $problems.Add('no exact Node 24.x.y') }
    if ($t -notmatch '(?i)postgresql-client-18|docker exec') { $problems.Add('no psql 18 install decision (D10)') }
    if ([regex]::Matches($t, 'https://').Count -lt 8) { $problems.Add('fewer than 8 source links') }
    if ($t -notmatch '(?i)access(ed)?[^\n]*2026-\d\d-\d\d') { $problems.Add('no access date') }
    if ($t -notmatch 'e2cb50d4') { $problems.Add('the frozen base e2cb50d4 is not recorded (the October evidence is history only)') }
    return (From-Problems $problems 'SHAs, digest, versions, D10 and sources recorded')
}
Register-Check 'E2E-55-10' T1 Static 'T1 evidence: characterization, frozen contract, decisions and U1 list' 'T1 steps 2-5' {
    $file = Join-Path $TicketDir '55.T1-contract-evidence.md'
    if (-not (Test-Path -LiteralPath $file)) { return (Fail "missing $file") }
    $t = Read-Text $file
    $problems = New-Object System.Collections.Generic.List[string]
    if ($t -notmatch '100644') { $problems.Add('mvnw mode characterization (100644) not recorded') }
    if ($t -notmatch 'web-application-type=none') { $problems.Add('migrate-and-exit characterization not recorded') }
    if ($t -notmatch '(?i)check ?sum') { $problems.Add('Liquibase checksum characterization not recorded') }
    if ($t -notmatch '(?i)PGPASSWORD|\.pgpass') { $problems.Add('testApi.ts admin authentication not recorded') }
    if ($t -notmatch '(?i)D1[^\n]*D12[^\n]*accepted|accepted[^\n]*D1[^\n]*D12') { $problems.Add('D1-D12 acceptance not recorded') }
    if ($t -notmatch '(?i)push[^\n]*not (yet )?authori[sz]ed|not (yet )?authori[sz]ed[^\n]*push') { $problems.Add("'push not authorized' decision not recorded") }
    if ($t -notmatch 'U1') { $problems.Add('U1 case list missing') }
    if ($t -notmatch 'APP_ENVIRONMENT') { $problems.Add('APP_ENVIRONMENT characterization (C2) not recorded') }
    if ($t -notmatch '55432') { $problems.Add('the 55432 service-port contract (C4) not recorded') }
    if ($t -notmatch 'mvnw[^\n]*verify' -or $t -notmatch 'npm run verify') { $problems.Add('local <-> CI command table missing') }
    return (From-Problems $problems 'characterization, contract, decisions and U1 recorded')
}

# ============================ T2: the pipeline definition ============================
Register-Check 'E2E-55-11' T2 Static 'One workflow file and the test-db action, tracked with LF' 'end goal 1; .gitattributes *.yml' {
    $problems = New-Object System.Collections.Generic.List[string]
    $wfDir = Repo '.github/workflows'
    $files = @(); if (Test-Path -LiteralPath $wfDir) { $files = @(Get-ChildItem -LiteralPath $wfDir -File | ForEach-Object { $_.Name }) }
    if ($files.Count -ne 1 -or $files[0] -ne 'ci.yml') { $problems.Add("expected exactly .github/workflows/ci.yml, found: $(if ($files.Count) { $files -join ', ' } else { 'none' })") }
    if ((Read-Text (Repo '.gitattributes')) -notmatch '(?m)^\*\.yml\s+text\s+eol=lf\s*$') { $problems.Add('.gitattributes lacks "*.yml text eol=lf"') }
    foreach ($p in @('.github/workflows/ci.yml', '.github/actions/test-db/action.yml')) {
        $eol = (Git ls-files --eol $p)
        if (-not $eol) { $problems.Add("$p is not in the index (git add it)"); continue }
        if ($eol -notmatch '^i/lf\s') { $problems.Add("$p is not stored with LF: $eol") }
        if ($eol -notmatch 'eol=lf') { $problems.Add("$p is not covered by eol=lf: $eol") }
    }
    return (From-Problems $problems 'ci.yml and test-db/action.yml tracked, LF, eol=lf')
}
Register-Check 'E2E-55-12' T2 Static 'backend/mvnw is executable in the index (100755)' 'facts: ./mvnw Permission denied; accepted mvnw fix' {
    $s = (Git ls-files -s backend/mvnw)
    if ($s -match '^100755 ') { return (Pass $s) }
    return (Fail "mode is not 100755: $s (git update-index --chmod=+x backend/mvnw)")
}
Register-Check 'E2E-55-13' T2 Static 'Maven wrapper verifies the distribution SHA-256' 'end goal 3 (wrapper checks the download)' {
    $t = Read-Text (Repo 'backend/.mvn/wrapper/maven-wrapper.properties')
    $problems = New-Object System.Collections.Generic.List[string]
    if ($t -notmatch '(?m)^distributionSha256Sum=([0-9a-f]{64})\s*$') { $problems.Add('no lowercase 64-hex distributionSha256Sum (mvnw.cmd compares lowercase)') }
    if ($t -notmatch '(?m)^distributionType=only-script\s*$') { $problems.Add('distributionType is not only-script') }
    if ($t -notmatch '(?m)^distributionUrl=https://repo\.maven\.apache\.org/maven2/org/apache/maven/apache-maven/(\d+\.\d+\.\d+)/apache-maven-\1-bin\.zip\s*$') { $problems.Add('distributionUrl is not a fixed Maven Central release') }
    return (From-Problems $problems 'distributionSha256Sum set for a fixed Maven release')
}
Register-Check 'E2E-55-14' T2 Static 'Triggers: pull requests, pushes to dev/test/main, manual; never pull_request_target' 'end goal 1; D2' {
    $wf = Get-Workflow; $on = P $wf.Doc 'on'
    $problems = New-Object System.Collections.Generic.List[string]
    if ($null -eq $on) { return (Fail 'no "on" section') }
    $events = if ($on -is [string]) { @($on) } elseif ($on -is [array]) { @($on) } else { Keys $on }
    foreach ($e in @('pull_request', 'push', 'workflow_dispatch')) { if ($e -notin $events) { $problems.Add("missing trigger $e") } }
    foreach ($e in @('pull_request_target', 'workflow_run', 'release')) { if ($e -in $events) { $problems.Add("forbidden trigger $e") } }
    $branches = @(P (P $on 'push') 'branches')
    foreach ($b in @('dev', 'test', 'main')) { if ($b -notin $branches) { $problems.Add("push.branches lacks $b") } }
    return (From-Problems $problems "events: $($events -join ', '); push branches: $($branches -join ', ')")
}
Register-Check 'E2E-55-15' T2 Static 'Least privilege (contents: read only) and per-ref concurrency' 'end goal 5; D3' {
    $wf = Get-Workflow
    $problems = New-Object System.Collections.Generic.List[string]
    $perm = P $wf.Doc 'permissions'
    $keys = @(Keys $perm)
    if ($keys.Count -ne 1 -or $keys[0] -ne 'contents' -or (P $perm 'contents') -ne 'read') { $problems.Add("top-level permissions must be exactly {contents: read}, found: $(($perm | ConvertTo-Json -Compress))") }
    foreach ($j in (Get-Jobs $wf)) { if (Has $j.Job 'permissions') { $problems.Add("job $($j.Name) declares permissions") } }
    $conc = P $wf.Doc 'concurrency'
    if (-not $conc -or [string](P $conc 'group') -notmatch 'github\.ref') { $problems.Add('concurrency.group must include github.ref') }
    if (-not (Has $conc 'cancel-in-progress')) { $problems.Add('concurrency.cancel-in-progress is not set') }
    return (From-Problems $problems 'permissions {contents: read}; concurrency per ref')
}
Register-Check 'E2E-55-16' T2 Static 'Required jobs, dependencies and runners; no deployment' 'end goal 1, 8; D12 job names; AC4 deferral' {
    $wf = Get-Workflow
    $problems = New-Object System.Collections.Generic.List[string]
    $names = @(Get-Jobs $wf | ForEach-Object { $_.Name })
    foreach ($n in $RequiredJobs) { if ($n -notin $names) { $problems.Add("missing job $n") } }
    foreach ($n in @('api-smoke', 'browser')) { if ('backend' -notin @(P (Get-Job $wf $n) 'needs')) { $problems.Add("$n does not need backend") } }
    # Exactly the one permitted condition: "!=", a broader "||" or a different event must not pass.
    $cond = ([string](P (Get-Job $wf 'migration-upgrade') 'if')).Trim()
    if ($cond -notmatch '^(\$\{\{\s*github\.event_name\s*==\s*''pull_request''\s*\}\}|github\.event_name\s*==\s*''pull_request'')$') {
        $problems.Add("migration-upgrade if is '$cond', not exactly github.event_name == 'pull_request'")
    }
    foreach ($j in (Get-Jobs $wf)) {
        if ((P $j.Job 'runs-on') -ne 'ubuntu-24.04') { $problems.Add("job $($j.Name) runs-on '$(P $j.Job 'runs-on')', not ubuntu-24.04") }
        if (Has $j.Job 'container') { $problems.Add("job $($j.Name) uses container: (services would not be on 127.0.0.1)") }
        if (Has $j.Job 'environment') { $problems.Add("job $($j.Name) targets a deployment environment (AC4 defers deployment)") }
        if ($j.Name -match '(?i)deploy|release|publish') { $problems.Add("job $($j.Name) looks like release/deployment work (deferred)") }
    }
    if ($wf.Text -match '(?i)docker\s+push|gh\s+release|npm\s+publish|mvnw?\b[^\n]*\bdeploy\b') { $problems.Add('workflow publishes or deploys (deferred by AC4)') }
    return (From-Problems $problems "jobs: $($names -join ', ')")
}
Register-Check 'E2E-55-17' T2 Static 'Every action pinned to a commit SHA with its version in a comment' 'end goal 3; D4' {
    $wf = Get-Workflow
    $problems = New-Object System.Collections.Generic.List[string]
    $count = 0
    foreach ($pair in @(@('ci.yml', $wf.Text), @('action.yml', $wf.ActionText))) {
        if (-not $pair[1]) { continue }
        foreach ($line in ($pair[1] -split "`r?`n")) {
            if ($line -notmatch '^\s*(-\s+)?uses:\s*(\S+)\s*(#\s*(.*))?$') { continue }
            $count++
            $uses = $Matches[2].Trim("'`""); $comment = $Matches[4]
            if ($uses.StartsWith('./')) { continue }
            if ($uses -notmatch '^actions/([a-z-]+)@[0-9a-f]{40}$') { $problems.Add("$($pair[0]): '$uses' is not actions/<name>@<40-hex SHA>"); continue }
            if ($Matches[1] -notin $AllowedActions) { $problems.Add("$($pair[0]): actions/$($Matches[1]) is not an allowed action") }
            if ($comment -notmatch '^v\d+(\.\d+){0,2}\b') { $problems.Add("$($pair[0]): '$uses' has no '# vX.Y.Z' comment") }
        }
    }
    if ($count -eq 0) { $problems.Add('no uses: lines found') }
    if (-not $wf.ActionText) { $problems.Add('.github/actions/test-db/action.yml is missing') }
    return (From-Problems $problems "$count uses: lines pinned")
}
Register-Check 'E2E-55-18' T2 Static 'Exact Java 25 and Node 24 versions, equal to the Docker build; resolved versions logged, npm asserted' 'end goal 3 (incl. reproducibility boundary); D5' {
    $wf = Get-Workflow
    $problems = New-Object System.Collections.Generic.List[string]
    $envs = P $wf.Doc 'env'
    $java = [string](P $envs 'JAVA_VERSION'); $node = [string](P $envs 'NODE_VERSION')
    if ($java -notmatch '^25\.\d+\.\d+(\.\d+)?(\+\d+(\.\d+)?(\.[A-Z]+)?)?$') { $problems.Add("env.JAVA_VERSION '$java' is not an exact Java 25 release") }
    if ($node -notmatch '^24\.\d+\.\d+$') { $problems.Add("env.NODE_VERSION '$node' is not an exact 24.x.y") }
    $docker = @([regex]::Matches((Read-Text (Repo 'docker/frontend.Dockerfile')), 'node:(\d+\.\d+\.\d+)') | ForEach-Object { $_.Groups[1].Value } | Select-Object -Unique)
    if ($docker.Count -ne 1 -or $docker[0] -ne $node) { $problems.Add("NODE_VERSION '$node' differs from docker/frontend.Dockerfile ($($docker -join ', '))") }
    $engines = [string]((Read-Text (Repo 'frontend/package.json')) | ConvertFrom-Json).engines.node
    $em = [regex]::Match($engines, '^>=(\d+\.\d+\.\d+)\s+<(\d+)$')
    if ($em.Success -and $node -match '^\d+\.\d+\.\d+$') {
        if ((Compare-Version $node $em.Groups[1].Value) -lt 0 -or [int]($node.Split('.')[0]) -ge [int]$em.Groups[2].Value) { $problems.Add("NODE_VERSION $node does not satisfy engines '$engines'") }
    }
    else { $problems.Add("cannot compare NODE_VERSION with engines '$engines'") }
    foreach ($s in (Get-Steps $wf)) {
        switch (Get-UsesName ([string]$s.Uses)) {
            'setup-java' {
                $with = P $s.Step 'with'
                if ((P $with 'distribution') -ne 'temurin') { $problems.Add("$($s.Source): distribution is not temurin") }
                $v = [string](P $with 'java-version')
                if ($v -ne $java -and $v -notmatch '^\$\{\{\s*env\.JAVA_VERSION\s*\}\}$') { $problems.Add("$($s.Source): java-version '$v' is not env.JAVA_VERSION") }
            }
            'setup-node' {
                $v = [string](P (P $s.Step 'with') 'node-version')
                if ($v -ne $node -and $v -notmatch '^\$\{\{\s*env\.NODE_VERSION\s*\}\}$') { $problems.Add("$($s.Source): node-version '$v' is not env.NODE_VERSION") }
            }
        }
    }
    # Section 1 item 3: what is not pinned (runner image, browsers) is logged, and npm must equal packageManager. The npm
    # assertion is a one-line bash test of $(npm --version) against packageManager; each distinct one is run in Git Bash
    # in its working directory with a fake npm first on PATH: it must pass when npm prints packageManager's version and
    # fail when npm prints another version.
    $pmVersion = if ([string]((Read-Text (Repo 'frontend/package.json')) | ConvertFrom-Json).packageManager -match '^npm@(\d+\.\d+\.\d+)$') { $Matches[1] } else { $null }
    if (-not $pmVersion) { $problems.Add('frontend/package.json packageManager is not npm@x.y.z') }
    $tried = @{}
    foreach ($j in (Get-Jobs $wf)) {
        $steps = @(Get-JobSteps $wf $j.Name)
        $runs = (@($steps | Where-Object { $_.Run }) | ForEach-Object { [string]$_.Run }) -join "`n"
        $uses = @($steps | ForEach-Object { Get-UsesName ([string]$_.Uses) })
        if ($runs -notmatch 'ImageOS' -or $runs -notmatch 'ImageVersion') { $problems.Add("job $($j.Name) does not log the runner image (`$ImageOS/`$ImageVersion)") }
        if ('setup-java' -in $uses -and $runs -notmatch '\bjava\s+(-version|--version)\b') { $problems.Add("job $($j.Name) does not log the resolved Java version (java -version)") }
        if ('setup-node' -in $uses) {
            if ($runs -notmatch '\bnode\s+(-v|--version)\b') { $problems.Add("job $($j.Name) does not log the resolved Node version (node --version)") }
            $assert = @(Get-NpmAssertions $steps)
            if (-not $assert.Count) { $problems.Add("job $($j.Name) has no one-line bash test comparing `$(npm --version) with packageManager (for example: test `"`$(npm --version)`" = `"`$(node -p ...packageManager...)`")") }
            foreach ($a in $assert) {
                if (-not $pmVersion) { break }
                $key = "$($a.WorkDir)|$($a.Shell)|$($a.Line)"
                if (-not $tried.ContainsKey($key)) { $tried[$key] = Test-NpmAssertion $a $pmVersion }
                if ($tried[$key]) { $problems.Add("$($a.Source): $($tried[$key])") }
            }
        }
        if ($j.Name -eq 'browser' -and ($runs -notmatch 'google-chrome(-stable)?\s+--version' -or $runs -notmatch 'microsoft-edge(-stable)?\s+--version')) {
            $problems.Add('job browser does not log the installed Chrome and Edge versions (google-chrome --version, microsoft-edge --version)')
        }
    }
    return (From-Problems $problems "Java $java, Node $node; resolved versions logged; npm assertion passes on npm $pmVersion and fails on another version")
}
Register-Check 'E2E-55-19' T2 Static 'Throwaway PostgreSQL 18 service, digest-pinned and identical in every DB job' 'end goal 3, 5; AC2 real PostgreSQL' {
    $wf = Get-Workflow
    $problems = New-Object System.Collections.Generic.List[string]
    $images = New-Object System.Collections.Generic.List[string]
    foreach ($j in (Get-Jobs $wf)) {
        foreach ($svcName in (Keys (P $j.Job 'services'))) {
            $svc = P (P $j.Job 'services') $svcName
            $img = [string](P $svc 'image'); $images.Add($img)
            if ($img -notmatch '^postgres:18(\.\d+)*@sha256:[0-9a-f]{64}$') { $problems.Add("job $($j.Name): image '$img' is not postgres:18.x@sha256:<digest>") }
            $senv = P $svc 'env'
            if ((P $senv 'POSTGRES_PASSWORD') -ne $ServicePassword) { $problems.Add("job $($j.Name): POSTGRES_PASSWORD is not the documented throwaway '$ServicePassword'") }
            if ((P $senv 'POSTGRES_DB') -ne $Database) { $problems.Add("job $($j.Name): POSTGRES_DB is not $Database") }
            if (@(P $svc 'ports') -notcontains '55432:5432') { $problems.Add("job $($j.Name): service does not publish 55432:5432 (testApi.ts accepts only 55432 or 55433)") }
            if ([string](P $svc 'options') -notmatch 'pg_isready') { $problems.Add("job $($j.Name): no pg_isready health check") }
        }
    }
    foreach ($n in $DbJobs) { if (@(Keys (P (Get-Job $wf $n) 'services')).Count -eq 0) { $problems.Add("job $n has no PostgreSQL service") } }
    if (@($images | Select-Object -Unique).Count -gt 1) { $problems.Add("service images differ: $(@($images | Select-Object -Unique) -join ', ')") }
    $pg = [string](P (P $wf.Doc 'env') 'PG_IMAGE')
    if ($pg -and $images.Count -and $pg -ne $images[0]) { $problems.Add("env.PG_IMAGE '$pg' differs from the service image") }
    return (From-Problems $problems "$($images.Count) service(s): $(@($images | Select-Object -Unique) -join ', ')")
}
Register-Check 'E2E-55-20' T2 Static 'Caches hold dependency downloads only' 'end goal 4; D6; R1' {
    $wf = Get-Workflow
    $problems = New-Object System.Collections.Generic.List[string]
    $javaCache = $false; $nodeCache = $false
    foreach ($s in (Get-Steps $wf)) {
        $with = P $s.Step 'with'
        switch (Get-UsesName ([string]$s.Uses)) {
            'setup-java' { if ((P $with 'cache') -eq 'maven') { $javaCache = $true } }
            'setup-node' {
                if ((P $with 'cache') -eq 'npm') { $nodeCache = $true }
                if ((P $with 'cache') -and (P $with 'cache-dependency-path') -ne 'frontend/package-lock.json') { $problems.Add("$($s.Source): cache-dependency-path is not frontend/package-lock.json") }
            }
            'cache' {
                $path = [string](P $with 'path')
                if ($path -match 'target|\.next|node_modules|\.env') { $problems.Add("$($s.Source): caches a build output or local file: $path") }
                $key = [string](P $with 'key')
                if ($path -match '\.m2' -and ($key -notmatch 'pom\.xml' -or $key -notmatch 'maven-wrapper\.properties')) { $problems.Add("$($s.Source): Maven cache key must hash pom.xml and maven-wrapper.properties") }
            }
        }
    }
    if (-not $javaCache -and @(Get-Steps $wf | Where-Object { (Get-UsesName ([string]$_.Uses)) -eq 'cache' -and [string](P (P $_.Step 'with') 'path') -match '\.m2' }).Count -eq 0) { $problems.Add('no Maven dependency cache') }
    if (-not $nodeCache) { $problems.Add('no npm cache on setup-node') }
    return (From-Problems $problems 'maven and npm download caches only; no target/, .next/ or node_modules')
}
Register-Check 'E2E-55-21' T2 Static 'Artifacts: failure-only private-safe diagnostics, short retention; no api-smoke log' 'end goal 6; D7; OQ9; AC3' {
    $wf = Get-Workflow
    $problems = New-Object System.Collections.Generic.List[string]
    $failureUploads = @{}
    foreach ($s in (Get-Steps $wf)) {
        $name = Get-UsesName ([string]$s.Uses)
        if ($name -ne 'upload-artifact') { continue }
        $with = P $s.Step 'with'
        $paths = @(([string](P $with 'path')) -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ })
        $days = P $with 'retention-days'
        if ($null -eq $days -or [int]$days -gt 7 -or [int]$days -lt 1) { $problems.Add("$($s.Source): retention-days '$days' is not 1-7") }
        $isJar = ($paths.Count -eq 1 -and $paths[0] -eq 'backend/target/medi-wish.jar')
        if ($isJar) {
            if ([int]$days -ne 1) { $problems.Add("$($s.Source): the jar is kept $days days, not 1") }
            if ((P $with 'if-no-files-found') -ne 'error') { $problems.Add("$($s.Source): the jar upload does not fail when missing") }
            continue
        }
        if ([string](P $s.Step 'if') -notmatch 'failure\(\)') { $problems.Add("$($s.Source): diagnostic upload is not limited to failure()") }
        foreach ($p in $paths) {
            if ($p -match '(?i)\.env|\.next|node_modules|test-results|playwright-report|trace|\.zip$|\.webm$|\.png$|\.sql$|dump') { $problems.Add("$($s.Source): forbidden upload path $p") }
            elseif ($p -match 'target' -and $p -notmatch '^backend/target/(surefire-reports|failsafe-reports|\*-reports)/?$') { $problems.Add("$($s.Source): uploads build output $p") }
        }
        $failureUploads[$s.Job] = @($failureUploads[$s.Job]) + $paths
    }
    if (-not (@($failureUploads['backend']) -match 'surefire|\*-reports').Count -or -not (@($failureUploads['backend']) -match 'failsafe|\*-reports').Count) { $problems.Add('backend does not upload Surefire and Failsafe reports on failure') }
    # OQ9: api-smoke uploads no API log; the Vitest verbose output in the job log is its diagnostic.
    if (@($failureUploads['api-smoke'] | Where-Object { $_ }).Count) { $problems.Add('api-smoke uploads a diagnostic; OQ9 says it uploads none (no API log, no scan)') }
    if (-not (@($failureUploads['browser']) -match '^frontend/playwright-output\*\.log$').Count) { $problems.Add('browser does not upload frontend/playwright-output*.log (both invocations) on failure') }
    foreach ($n in @('api-smoke', 'browser')) {
        $dl = @(Get-JobSteps $wf $n | Where-Object { (Get-UsesName ([string]$_.Uses)) -eq 'download-artifact' -and [string](P (P $_.Step 'with') 'path') -match '^backend/target/?$' })
        if (-not $dl.Count) { $problems.Add("$n does not download the jar to backend/target") }
    }
    return (From-Problems $problems 'jar kept 1 day; backend reports and Playwright output only on failure, 7 days or less; no api-smoke upload')
}
Register-Check 'E2E-55-22' T2 Static 'Run-step hygiene: no offline Maven, npm install, ignored failures or injection' 'end goal 2, 4; policy rules 7, 10; T6 security review' {
    $wf = Get-Workflow
    $problems = New-Object System.Collections.Generic.List[string]
    $all = ($wf.Text + "`n" + $wf.ActionText)
    foreach ($s in (Get-Steps $wf)) {
        if (-not $s.Run) { continue }
        $run = [string]$s.Run
        if ($run -match 'mvnw[^\n]*\s(-o|--offline)(\s|$)') { $problems.Add("$($s.Source): Maven offline flag") }
        if ($run -match '(^|\s)npm\s+(install|i)(\s|$)') { $problems.Add("$($s.Source): npm install (use npm ci)") }
        if ($run -match '\|\|\s*true') { $problems.Add("$($s.Source): '|| true' hides failures") }
        foreach ($m in [regex]::Matches($run, '\$\{\{\s*github\.(event\.[A-Za-z0-9_.]+|head_ref)')) {
            if ($m.Groups[1].Value -ne 'event.pull_request.base.sha') { $problems.Add("$($s.Source): interpolates github.$($m.Groups[1].Value) into a script") }
        }
        if ($run -match '\|\s*tee\b' -and $s.Shell -ne 'bash' -and $run -notmatch 'set -[a-z]*o pipefail|set -o pipefail') { $problems.Add("$($s.Source): pipes into tee without pipefail (shell: bash or set -o pipefail)") }
    }
    if ($all -match 'continue-on-error:\s*true') { $problems.Add('continue-on-error: true') }
    if ($all -match 'secrets\.') { $problems.Add('references secrets.') }
    if ($all -match '(^|[\s/"''])(scripts/|\.scratch|agent-docs)') { $problems.Add('references a git-ignored path (scripts/, .scratch, agent-docs)') }
    foreach ($s in (Get-Steps $wf)) {
        if ((Get-UsesName ([string]$s.Uses)) -ne 'checkout') { continue }
        $pc = P (P $s.Step 'with') 'persist-credentials'
        if (-not ($pc -eq $false -or [string]$pc -eq 'false')) { $problems.Add("$($s.Source): persist-credentials is not false") }
        if ($s.Job -eq 'migration-upgrade' -and [string](P (P $s.Step 'with') 'fetch-depth') -ne '0') { $problems.Add("$($s.Source): migration-upgrade checkout needs fetch-depth: 0") }
    }
    return (From-Problems $problems 'no -o, npm install, || true, continue-on-error, secrets, event injection or ignored paths; checkouts drop credentials')
}
Register-Check 'E2E-55-23' T2 Static "No real secrets: only the throwaway '$ServicePassword' literal; databases on 127.0.0.1" 'end goal 5; AC3; section 4.2; T6 no production data' {
    $wf = Get-Workflow
    $problems = New-Object System.Collections.Generic.List[string]
    foreach ($pair in @(@('ci.yml', $wf.Text), @('action.yml', $wf.ActionText))) {
        if (-not $pair[1]) { continue }
        foreach ($m in [regex]::Matches($pair[1], '(?im)\b[\w-]*(password|passwd|secret)[\w-]*\s*[:=]\s*[''"]?([^''"\s#,}\]]*)')) {
            $v = $m.Groups[2].Value
            if ($v -and $v -ne $ServicePassword -and -not $v.StartsWith('$')) { $problems.Add("$($pair[0]): literal credential value for $($m.Value.Split(':=')[0].Trim())") }
        }
        foreach ($m in [regex]::Matches($pair[1], '(?im)\b(TEST_DB_HOST|DB_HOST|PGHOST)\s*[:=]\s*[''"]?([^''"\s#,}\]]+)')) {
            if ($m.Groups[2].Value -notin @('127.0.0.1', 'localhost')) { $problems.Add("$($pair[0]): $($m.Groups[1].Value) is $($m.Groups[2].Value), not local") }
        }
        foreach ($m in [regex]::Matches($pair[1], '\bpsql\b[^\n]*\s-h\s+([^\s]+)')) {
            if ($m.Groups[1].Value -notin @('127.0.0.1', 'localhost') -and -not $m.Groups[1].Value.StartsWith('$')) { $problems.Add("$($pair[0]): psql connects to $($m.Groups[1].Value)") }
        }
    }
    return (From-Problems $problems "only '$ServicePassword'; all database hosts local")
}
Register-Check 'E2E-55-24' T2 Static 'Run-owned role from the test-db composite action in the four database jobs' 'section 4.2; end goal 5 isolated fixtures; C1-C4' {
    $wf = Get-Workflow
    $problems = New-Object System.Collections.Generic.List[string]
    if (-not $wf.ActionDoc) { return (Fail '.github/actions/test-db/action.yml is missing') }
    if ((P (P $wf.ActionDoc 'runs') 'using') -ne 'composite') { $problems.Add('action.yml runs.using is not composite') }
    $actionSteps = @(Get-Steps $wf | Where-Object { $_.Source -like 'action.yml:*' -and $_.Run })
    $runs = ($actionSteps | ForEach-Object { [string]$_.Run }) -join "`n"
    foreach ($needle in @('openssl rand', '::add-mask::', 'GITHUB_ENV', 'TEST_DB_USERNAME', 'TEST_DB_PASSWORD')) { if (-not $runs.Contains($needle)) { $problems.Add("action.yml does not contain '$needle'") } }
    if ($runs -notmatch '(?i)GRANT\s+CONNECT\s*,\s*CREATE\s+ON\s+DATABASE\s+medi_wish_test') { $problems.Add('action.yml does not grant CONNECT, CREATE on medi_wish_test') }
    foreach ($s in $actionSteps) { if ($s.Shell -ne 'bash') { $problems.Add("$($s.Source): composite run steps need shell: bash") } }
    # Section 4.2: the role owns a schema of its own name (application.yaml sets none) and the action exports the DB_*
    # variables the jar reads next to TEST_DB_*; the service port is 55432 everywhere (C4).
    if ($runs -notmatch '(?i)CREATE\s+SCHEMA\s+\S+\s+AUTHORIZATION\s') { $problems.Add('action.yml does not create a schema owned by the role (CREATE SCHEMA <role> AUTHORIZATION <role>)') }
    foreach ($v in @('DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USERNAME', 'DB_PASSWORD')) { if ($runs -notmatch ('(?<![\w])' + $v + '=')) { $problems.Add("action.yml does not export $v (the jar reads DB_*, not TEST_DB_*)") } }
    foreach ($v in @('DB_PORT', 'TEST_DB_PORT')) { if ($runs -notmatch ('(?<![\w])' + $v + '\W{1,4}55432\b')) { $problems.Add("action.yml does not export $v=55432") } }
    # C4: pg_trgm is installed once as postgres, and the own-role input (a string) gates the role, schema and export
    # steps through step `if`, never through step env.
    if ($runs -notmatch '(?i)CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+pg_trgm\s+SCHEMA\s+public') { $problems.Add('action.yml does not run CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public') }
    $input = P (P $wf.ActionDoc 'inputs') 'own-role'
    if (-not $input) { $problems.Add("action.yml has no 'own-role' input") }
    elseif ([string](P $input 'default') -ne 'true') { $problems.Add("the own-role input does not default to 'true'") }
    $gated = @($actionSteps | Where-Object { [string](P $_.Step 'if') -match "inputs\.own-role\s*==\s*'true'" })
    if (-not $gated.Count) { $problems.Add("no action step is gated with if: inputs.own-role == 'true'") }
    foreach ($s in $actionSteps) {
        if ($s.Run -match 'GRANT\s+CONNECT' -and -not ([string](P $s.Step 'if') -match "inputs\.own-role\s*==\s*'true'")) { $problems.Add("$($s.Source): creates the role without the own-role gate") }
        if ($s.Env -and (($s.Env | ConvertTo-Json -Compress) -match 'own-role')) { $problems.Add("$($s.Source): passes inputs.own-role through step env (use step if)") }
    }
    foreach ($n in $RoleJobs) {
        $uses = @(Get-JobSteps $wf $n | Where-Object { [string]$_.Uses -match '^\./\.github/actions/test-db/?$' })
        if (-not $uses.Count) { $problems.Add("job $n does not use ./.github/actions/test-db"); continue }
        $own = [string](P (P $uses[0].Step 'with') 'own-role')
        if ($n -in $OwnRoleFalseJobs -and $own -ne 'false') { $problems.Add("job $n must call test-db with own-role: 'false' (its harness creates the mw_browser_* role)") }
        if ($n -notin $OwnRoleFalseJobs -and $own -eq 'false') { $problems.Add("job $n calls test-db with own-role: 'false' but has no harness role of its own") }
    }
    # The migration-only start: DB_*, APP_ENVIRONMENT=testing, a JWT key made with openssl rand -base64 32, and the extra
    # variables T1 froze ($MigrationExtraEnv). api-smoke and browser get theirs from the harness (C5), so they set no key.
    $mig = (Get-Job $wf 'migration-upgrade')
    $text = $runs + "`n" + ($mig | ConvertTo-Json -Depth 20 -Compress)
    if (-not $text.Contains('APP_AUTH_JWT_SECRET')) { $problems.Add('job migration-upgrade does not set APP_AUTH_JWT_SECRET (the context fails without it, even for the migration-only start)') }
    if ($text -notmatch 'openssl rand -base64 32') { $problems.Add('job migration-upgrade: the JWT key is not generated with openssl rand -base64 32 (32 random bytes)') }
    if ($text -match 'APP_AUTH_MFA_SECRET_KEY') { $problems.Add('job migration-upgrade still sets APP_AUTH_MFA_SECRET_KEY (Ticket 62 removed it)') }
    if ($text -notmatch '(?<![\w])APP_ENVIRONMENT\W{1,4}testing\b') { $problems.Add('job migration-upgrade does not set APP_ENVIRONMENT=testing (C2)') }
    foreach ($k in $MigrationExtraEnv.Keys) { if ($text -notmatch ('(?<![\w])' + [regex]::Escape($k) + '\W{1,4}' + [regex]::Escape([string]$MigrationExtraEnv[$k]) + '\b')) { $problems.Add("job migration-upgrade does not set $k=$($MigrationExtraEnv[$k]) (T1's migration start set)") } }
    foreach ($n in $OwnRoleFalseJobs) {
        $jobText = (Get-Job $wf $n) | ConvertTo-Json -Depth 20 -Compress
        if ($jobText -match 'APP_AUTH_(JWT_SECRET|MFA_SECRET_KEY)|openssl rand') { $problems.Add("job $n generates or sets an auth key; the harness supplies it (C5)") }
    }
    return (From-Problems $problems "composite action creates a masked run-owned role with its own schema (when own-role is true), installs pg_trgm and exports TEST_DB_* and DB_* on 55432; used by $($RoleJobs -join ', '); migration-upgrade sets the frozen start set")
}
Register-Check 'E2E-55-25' T2 Static 'CI runs the local commands, in a form the local stand-in can mirror' 'end goal 1 (exactly the local commands); AC1 aligned with local commands; C5, C6' {
    $wf = Get-Workflow
    $problems = New-Object System.Collections.Generic.List[string]
    $need = [ordered]@{
        'backend'           = @('^mvnw(\s+-\S+)*\s+verify$', '^mvnw(\s+\S+)*\s+-Pcompatibility(\s+\S+)*\s+verify$', '^mvnw(\s+\S+)*\s+-DskipTests(\s+\S+)*\s+package$')
        'frontend'          = @('^npm ci$', '^npm run verify$')
        'api-smoke'         = @('^npm ci$')
        'browser'           = @('^npm ci$', '^npx playwright install --with-deps chrome msedge$', '^node tools/browser-test\.ts$')
        'migration-upgrade' = @('^mvnw(\s+\S+)*\s+-DskipTests(\s+\S+)*\s+package$')
    }
    foreach ($job in $need.Keys) {
        $cmds = @(Get-JobCommands $wf $job)
        $normal = @($cmds | ForEach-Object { ($_.Line -replace '\s*(2>&1\s*)?\|\s*tee\s+(-a\s+)?\S+\s*$', '') -replace '^(sh\s+|bash\s+)?(\./)?mvnw', 'mvnw' })
        foreach ($pattern in $need[$job]) { if (-not @($normal | Where-Object { $_ -match $pattern }).Count) { $problems.Add("job ${job}: no command matching /$pattern/") } }
        foreach ($c in $cmds) { $bad = Test-Untranslatable $c; if ($bad) { $problems.Add("job ${job}: $bad") } }
    }
    # api-smoke (C5): no hand-started jar; one harness line (the documented test-API command) whose inner list holds the
    # probe wait, the integration tests and the probe.
    $smoke = @(Get-JobCommands $wf 'api-smoke')
    if (@($smoke | Where-Object { $_.Kind -eq 'java' }).Count) { $problems.Add('api-smoke starts the jar by hand; the test-API harness command starts it (C5)') }
    $harness = @($smoke | Where-Object { $_.Kind -eq 'harness' })
    if ($harness.Count -ne 1) { $problems.Add("api-smoke has $($harness.Count) harness lines; it needs exactly one (the testApi.ts.md command)") }
    else {
        $inner = (Split-HarnessLine $harness[0].Line).Inner
        foreach ($need1 in @('node tools/health-probe.ts --wait', 'npm run test:integration', 'npm run probe')) { if (-not $inner.Contains($need1)) { $problems.Add("the harness command list lacks '$need1': $inner") } }
    }
    # browser (C6): both invocations through the private-output wrapper, the default one first, the sweep one through the
    # allow-listed step env only, and no direct playwright call whose raw failure text would reach the job log.
    $browser = @(Get-JobCommands $wf 'browser')
    $nodes = @($browser | Where-Object { $_.Kind -eq 'node' })
    if ($nodes.Count -ne 2) { $problems.Add("browser runs node tools/browser-test.ts $($nodes.Count) time(s); it needs the default and the sweep invocation") }
    else {
        if ((Get-InvocationName $nodes[0]) -ne 'default' -or (Get-InvocationName $nodes[1]) -ne 'sweep') { $problems.Add('browser must run the default invocation first, then the sweep one (step env MEDI_WISH_TEST_CLOSURE_SWEEP)') }
        foreach ($n in $nodes) { if ($n.Line -match '--grep') { $problems.Add("browser passes --grep ($($n.Line)); playwright.config.ts applies the sweep grep itself") } }
    }
    foreach ($c in $browser) { if ($c.Line -match '\bplaywright\s+test\b|npm\s+run\s+test:browser') { $problems.Add("browser calls Playwright directly: $($c.Line)") } }
    # Conditions: the policy's CONDITIONS rule. A job if only on migration-upgrade; a step if only the documented ones.
    foreach ($j in (Get-Jobs $wf)) {
        if ((Has $j.Job 'if') -and $j.Name -ne 'migration-upgrade') { $problems.Add("job $($j.Name) has a condition; only migration-upgrade may") }
    }
    foreach ($st in @(Get-Steps $wf)) { $bad = Get-StepConditionProblem $st; if ($bad) { $problems.Add($bad) } }
    # Step env (C5, C6): only allow-listed keys, in every step of every job, harness steps included.
    foreach ($st in @(Get-Steps $wf | Where-Object { $_.Source -like 'ci.yml:*' })) {
        foreach ($k in (Keys $st.Env)) { if ($k -notin $StepEnvAllowed) { $problems.Add("$($st.Source): step env $k is not allowed (allowed: $($StepEnvAllowed -join ', '))") } }
    }
    # The harness's database variables are job-level env in the two harness jobs; the local stand-in sets its own (C5).
    foreach ($n in $OwnRoleFalseJobs) {
        $jenv = P (Get-Job $wf $n) 'env'
        foreach ($pair in @(@('TEST_DB_HOST', '127.0.0.1'), @('TEST_DB_PORT', '55432'), @('TEST_DB_ADMIN', 'postgres'), @('PGPASSWORD', $ServicePassword), @('PSQL', '/usr/lib/postgresql/18/bin/psql'))) {
            if ([string](P $jenv $pair[0]) -ne $pair[1]) { $problems.Add("job ${n}: job-level env $($pair[0]) is '$(P $jenv $pair[0])', not '$($pair[1])'") }
        }
    }
    $mig = @(Get-JobCommands $wf 'migration-upgrade')
    if (-not @($mig | Where-Object { $_.Line -match 'git worktree add\b' }).Count -or $wf.Text -notmatch 'github\.event\.pull_request\.base\.sha') { $problems.Add('migration-upgrade does not build the base from pull_request.base.sha') }
    # The PR base may store mvnw without the executable bit (dev@e2cb50d4 has 100644), so the base build calls it through sh.
    $baseBuild = @($mig | Where-Object { $_.Kind -eq 'mvnw' -and [string]$_.WorkDir -match '(^|/)base(/|$)' })
    if (-not $baseBuild.Count) { $problems.Add('migration-upgrade has no mvnw build with a working-directory in the base worktree (../base/backend)') }
    elseif (@($baseBuild | Where-Object { $_.Line -notmatch '^(sh|bash)\s+\./mvnw\b' }).Count) { $problems.Add('the base build must run "sh ./mvnw": the PR base can store mvnw as 100644 (dev@e2cb50d4 does)') }
    # The three starts in step order (Ensure-MigrationJob runs them the same way): the base jar, then the candidate jar twice,
    # after the base worktree and the base build exist.
    $mj = @($mig | Where-Object { $_.Kind -eq 'java' })
    if ($mj.Count -ne 3) { $problems.Add("migration-upgrade runs the jar $($mj.Count) time(s); needs exactly base, head and head again") }
    else {
        if ($mj[0].Line -notmatch '\bjava\s+-jar\s+base/backend/target/medi-wish\.jar(\s|$)') { $problems.Add('the first migration-upgrade start must run base/backend/target/medi-wish.jar (the PR base upgrades to the candidate)') }
        foreach ($k in 1, 2) { if ($mj[$k].Line -notmatch '\bjava\s+-jar\s+backend/target/medi-wish\.jar(\s|$)') { $problems.Add("migration-upgrade start $($k + 1) must run backend/target/medi-wish.jar (the candidate)") } }
        $worktreeAt = -1; $baseAt = -1
        for ($k = 0; $k -lt $mig.Count; $k++) {
            if ($worktreeAt -lt 0 -and $mig[$k].Line -match 'git worktree add --detach base "\$BASE_SHA"') { $worktreeAt = $k }
            if ($baseAt -lt 0 -and $mig[$k].Kind -eq 'mvnw' -and [string]$mig[$k].WorkDir -match '(^|/)base(/|$)') { $baseAt = $k }
        }
        if (-not ($worktreeAt -ge 0 -and $worktreeAt -lt $baseAt -and $baseAt -lt $mig.IndexOf($mj[0]))) { $problems.Add('migration-upgrade must add the base worktree (git worktree add --detach base "$BASE_SHA"), then build it, before the first start') }
    }
    if (@($mj | Where-Object { $_.Line -notmatch '--spring\.main\.web-application-type=none' }).Count) { $problems.Add('a migration-upgrade jar run lacks --spring.main.web-application-type=none') }
    return (From-Problems $problems 'every job runs the documented local commands; api-smoke the harness line; browser two wrapper invocations')
}
Register-Check 'E2E-55-26' T2 Static 'CiWorkflowPolicy and its test exist, tagged regression, parse with SnakeYAML' 'D9; section 4.4; U1' {
    $dir = Repo 'backend/src/test/java/bd/mediwish/build'
    $policy = Join-Path $dir 'CiWorkflowPolicy.java'; $test = Join-Path $dir 'CiWorkflowPolicyTest.java'
    $problems = New-Object System.Collections.Generic.List[string]
    if (-not (Test-Path -LiteralPath $policy)) { $problems.Add('CiWorkflowPolicy.java missing') }
    if (-not (Test-Path -LiteralPath $test)) { $problems.Add('CiWorkflowPolicyTest.java missing') }
    if ($problems.Count) { return (Fail ($problems -join ' | ')) }
    $pt = Read-Text $policy; $tt = Read-Text $test; $both = $pt + $tt
    if ($tt -notmatch '@Tag\("regression"\)') { $problems.Add('the test is not tagged regression') }
    if ($both -notmatch 'org\.yaml\.snakeyaml' -or $both -notmatch 'SafeConstructor|LoaderOptions') { $problems.Add('does not load YAML with SnakeYAML SafeConstructor/LoaderOptions') }
    $methods = [regex]::Matches($tt, '@(Test|ParameterizedTest)\b').Count
    if ($methods -lt 14) { $problems.Add("only $methods test methods; section 4.4 has 14 rules") }
    foreach ($token in @('pull_request_target', 'contents', 'ubuntu-24.04', 'sha256', 'migration-upgrade', 'offline', 'npm install', 'continue-on-error', 'retention-days', 'persist-credentials', $ServicePassword, 'SNAPSHOT', 'distributionSha256Sum', 'frontend.Dockerfile', 'engines')) {
        if (-not $both.Contains($token)) { $problems.Add("no rule mentions '$token'") }
    }
    return (From-Problems $problems "$methods test methods")
}
Register-Check 'E2E-55-27' T2 Build 'Policy test passes on the real workflow' 'D9; U1; T2 done-when' {
    $backend = Repo 'backend'
    $report = Join-Path $backend 'target\surefire-reports\TEST-bd.mediwish.build.CiWorkflowPolicyTest.xml'
    if (Test-Path -LiteralPath $report) { Remove-Item -LiteralPath $report -Force }
    $r = Invoke-Logged 'policy-test' '.\mvnw.cmd -o -B -ntp test -Dtest=CiWorkflowPolicyTest' $backend 1200
    if ($r.Output -match '(?i)offline|Could not resolve|Cannot access') { if ($r.ExitCode -ne 0) { return (New-Result 'ERROR' "offline Maven could not resolve dependencies: $(Get-Tail $r.Output 2)") } }
    if (-not (Test-Path -LiteralPath $report)) { return (Fail "no Surefire report (exit $($r.ExitCode)): $(Get-Tail $r.Output 3)") }
    $c = Get-ReportCounts (Split-Path -Parent $report)
    $x = [xml](Read-Text $report); $s = $x.testsuite
    $problems = New-Object System.Collections.Generic.List[string]
    if ($r.ExitCode -ne 0) { $problems.Add("mvnw exit $($r.ExitCode)") }
    if ([int]$s.tests -lt 28) { $problems.Add("$($s.tests) tests; expected at least 28 (14 rules x real file + broken sample)") }
    if ([int]$s.failures + [int]$s.errors -gt 0) { $problems.Add("$($s.failures) failures, $($s.errors) errors") }
    if ([int]$s.skipped -gt 0) { $problems.Add("$($s.skipped) skipped") }
    return (From-Problems $problems "$($s.tests) tests passed")
}
Register-Check 'E2E-55-28' T2 Build 'Wrapper downloads Maven with the SHA-256 check; a wrong sum is refused' 'end goal 3; T2 step 3 (run without -o)' {
    $props = Read-Text (Repo 'backend/.mvn/wrapper/maven-wrapper.properties')
    if ($props -notmatch '(?m)^distributionSha256Sum=([0-9a-f]{64})') { return (Fail 'no distributionSha256Sum to verify') }
    $version = if ($props -match 'apache-maven-(\d+\.\d+\.\d+)-bin') { $Matches[1] } else { '?' }
    $results = @{}
    foreach ($case in @('good', 'tampered')) {
        $dir = Join-Path $script:RunDir "wrapper-$case"
        New-Item -ItemType Directory -Force -Path (Join-Path $dir '.mvn\wrapper') | Out-Null
        Copy-Item -LiteralPath (Repo 'backend/mvnw.cmd') -Destination $dir
        $p = $props
        if ($case -eq 'tampered') { $p = $p -replace '(?m)^distributionSha256Sum=[0-9a-f]{64}', ('distributionSha256Sum=' + ('0' * 64)) }
        Write-Text (Join-Path $dir '.mvn\wrapper\maven-wrapper.properties') $p
        $results[$case] = Invoke-WithEnv @{ MAVEN_USER_HOME = (Join-Path $dir 'm2home') } { Invoke-Logged "wrapper-$case" '.\mvnw.cmd -v' $dir 600 }
    }
    $good = $results['good']; $bad = $results['tampered']
    if ($good.ExitCode -ne 0 -and $good.Output -match '(?i)SHA-256') { return (Fail "the recorded distributionSha256Sum does not match the download: $(Get-Tail $good.Output 2)") }
    if ($good.ExitCode -ne 0) { return (New-Result 'ERROR' "wrapper download failed (network?): $(Get-Tail $good.Output 2)") }
    $problems = New-Object System.Collections.Generic.List[string]
    if ($good.Output -notmatch ('Apache Maven ' + [regex]::Escape($version))) { $problems.Add("download did not report Apache Maven $version") }
    if ($bad.ExitCode -eq 0) { $problems.Add('a wrong distributionSha256Sum was accepted') }
    elseif ($bad.Output -notmatch '(?i)SHA-256') { $problems.Add("the wrong sum failed for another reason: $(Get-Tail $bad.Output 2)") }
    return (From-Problems $problems "Maven $version verified; the tampered sum was refused")
}
Register-Check 'E2E-55-29' T2 Static 'backend/docs/ci.md documents the pipeline; both indexes link it' 'D8; T2 step 5; AGENTS.md docs parity' {
    $problems = New-Object System.Collections.Generic.List[string]
    $ci = Read-Text (Repo 'backend/docs/ci.md')
    if (-not $ci) { return (Fail 'backend/docs/ci.md missing') }
    if ((Read-Text (Repo 'backend/docs/index.md')) -notmatch '\(ci\.md\)') { $problems.Add('backend/docs/index.md does not link ci.md') }
    if ((Read-Text (Repo 'frontend/docs/index.md')) -notmatch 'backend/docs/ci\.md') { $problems.Add('frontend/docs/index.md does not link backend/docs/ci.md') }
    $needles = [ordered]@{
        'mvnw verify' = 'mvnw(\.cmd)?[^\n]*verify'; '-Pcompatibility' = '-Pcompatibility'; 'npm ci' = 'npm ci'; 'npm run verify' = 'npm run verify'
        'test:integration' = 'test:integration'; 'test:browser' = 'test:browser'; 'probe --wait' = 'health-probe\.ts --wait'
        "$ServicePassword is not a secret" = "$ServicePassword[\s\S]{0,300}not a (real )?secret|not a (real )?secret[\s\S]{0,300}$ServicePassword"
        'retention' = '(?i)retention'; 'branch protection' = '(?i)branch protection'; 'naming convention' = '(?i)naming convention'
        'distributionSha256Sum' = 'distributionSha256Sum'; 'acceptance checks' = 'Test-CiAcceptance\.ps1'
    }
    foreach ($k in $needles.Keys) { if ($ci -notmatch $needles[$k]) { $problems.Add("ci.md does not cover $k") } }
    foreach ($j in $RequiredJobs) { if (-not $ci.Contains($j)) { $problems.Add("ci.md does not name job $j") } }
    foreach ($f in @('CiWorkflowPolicy.java', 'CiWorkflowPolicyTest.java')) {
        if (-not (Test-Path -LiteralPath (Repo "backend/docs/src/test/java/bd/mediwish/build/$f.md"))) { $problems.Add("mirror page for $f missing") }
        if (-not (Read-Text (Repo 'backend/docs/index.md')).Contains("$f.md")) { $problems.Add("backend/docs/index.md does not list $f.md") }
    }
    return (From-Problems $problems 'ci.md complete and linked; policy pages mirrored')
}

# Policy mutations: each edit of a copy of the real files must make CiWorkflowPolicyTest fail on the assertion of
# the broken rule (a failed test case whose name or message matches the mutation's Expect pattern). A failure of
# another rule is FAIL; a compile error, a missing report or a test error is ERROR, never a successful rejection.
function Get-PolicyReports([string]$Backend) {
    $dir = Join-Path $Backend 'target\surefire-reports'
    if (-not (Test-Path -LiteralPath $dir)) { return @() }
    return @(Get-ChildItem -LiteralPath $dir -Filter 'TEST-bd.mediwish.build.CiWorkflowPolicyTest*.xml')
}
function Invoke-PolicyMutations([object[]]$Mutations) {
    $clone = Ensure-Clone
    $backend = Join-Path $clone.Root 'backend'
    $problems = New-Object System.Collections.Generic.List[string]
    $errors = New-Object System.Collections.Generic.List[string]
    $passed = New-Object System.Collections.Generic.List[string]
    foreach ($m in $Mutations) {
        $file = Join-Path $clone.Root ($m.File -replace '/', '\')
        if (-not (Test-Path -LiteralPath $file)) { $problems.Add("$($m.Name): $($m.File) missing in the candidate"); continue }
        $original = Read-Text $file
        $mutated = & $m.Edit $original
        if ($null -eq $mutated -or $mutated -eq $original) { $errors.Add("$($m.Name): the harness could not apply the mutation (pattern not found in $($m.File))"); continue }
        try {
            Write-Text $file $mutated
            foreach ($old in (Get-PolicyReports $backend)) { Remove-Item -LiteralPath $old.FullName -Force }
            $r = Invoke-Logged "mutation-$($m.Name)" '.\mvnw.cmd -o -B -ntp test -Dtest=CiWorkflowPolicyTest' $backend 900
        }
        finally { Write-Text $file $original }
        if ($r.ExitCode -eq 0) { $problems.Add("$($m.Name): policy test still passed"); continue }
        $reports = @(Get-PolicyReports $backend)
        if (-not $reports.Count) { $errors.Add("$($m.Name): failed without a test report (compile or environment error): $(Get-Tail $r.Output 2)"); continue }
        $failed = New-Object System.Collections.Generic.List[string]
        $testErrors = 0
        foreach ($rep in $reports) {
            $s = ([xml](Read-Text $rep.FullName)).testsuite
            $testErrors += [int]$s.errors
            foreach ($tc in @($s.SelectNodes('testcase'))) {
                $fl = $tc.SelectSingleNode('failure')
                # A failed 'mutation target' assertion only says the mutated real file lost a fixture's anchor text; it is not the broken rule.
                if ($fl -and $fl.GetAttribute('message') -notmatch 'mutation target') { $failed.Add(($tc.GetAttribute('name') + ': ' + $fl.GetAttribute('message'))) }
            }
        }
        if ($testErrors -gt 0) { $errors.Add("$($m.Name): $testErrors test error(s), not an assertion failure: $(Get-Tail $r.Output 2)"); continue }
        if (-not $failed.Count) { $errors.Add("$($m.Name): mvnw exit $($r.ExitCode) but no failed assertion in the report"); continue }
        if (-not @($failed | Where-Object { $_ -match $m.Expect }).Count) { $problems.Add("$($m.Name): failed, but not on the expected rule /$($m.Expect)/: $(($failed | Select-Object -First 3) -join '; ')"); continue }
        $passed.Add($m.Name)
    }
    $r = Invoke-Logged 'policy-after-mutations' '.\mvnw.cmd -o -B -ntp test -Dtest=CiWorkflowPolicyTest' $backend 900
    if ($r.ExitCode -ne 0) { $problems.Add('the restored files do not pass the policy test') }
    if ($problems.Count) { return (Fail ((@($problems) + @($errors)) -join ' | ')) }
    if ($errors.Count) { return (New-Result 'ERROR' ('harness or test error, not a rejection: ' + ($errors -join ' | '))) }
    return (Pass "rejected on the expected rule: $($passed -join ', ')")
}
function Edit-First([string]$Text, [string]$Pattern, [string]$Replacement) {
    $rx = New-Object Text.RegularExpressions.Regex $Pattern, 'Multiline'
    if (-not $rx.IsMatch($Text)) { return $null }
    return $rx.Replace($Text, $Replacement, 1)
}
# Expect: a case-insensitive pattern that the failed test's name or failure message must match (the broken rule).
function New-Mutation([string]$Name, [string]$File, [string]$Expect, [scriptblock]$Edit) { [pscustomobject]@{ Name = $Name; File = $File; Expect = "(?i)$Expect"; Edit = $Edit } }
$Wf = '.github/workflows/ci.yml'
$T2Mutations = @(
    (New-Mutation 'unpinned-action' $Wf 'pin|sha' { param($t) Edit-First $t '@[0-9a-f]{40}' '@v4' }),
    (New-Mutation 'write-permission' $Wf 'permission' { param($t) Edit-First $t '^(\s*)contents:\s*read\s*$' '$1contents: write' }),
    (New-Mutation 'pull-request-target' $Wf 'pull_?request_?target|trigger' { param($t) Edit-First $t '^on:\s*$' "on:`n  pull_request_target:" }),
    (New-Mutation 'latest-runner' $Wf 'runs-?on|runner|ubuntu' { param($t) Edit-First $t 'runs-on:\s*ubuntu-24\.04' 'runs-on: ubuntu-latest' }),
    (New-Mutation 'image-without-digest' $Wf 'digest|image|sha256' { param($t) Edit-First $t '(image:\s*postgres:18[0-9.]*)@sha256:[0-9a-f]{64}' '$1' }),
    (New-Mutation 'migration-on-push' $Wf 'migration' { param($t) Edit-First $t "^(\s+)if:[^\n]*pull_request[^\n]*\n" '' }),
    (New-Mutation 'migration-head-only' $Wf 'base jar' { param($t) Edit-First $t 'java -jar base/backend/target/medi-wish\.jar' 'java -jar backend/target/medi-wish.jar' }),
    (New-Mutation 'migration-inverted' $Wf 'migration' { param($t) Edit-First $t '^(\s+if:[^\n]*?github\.event_name\s*)==(\s*''pull_request'')' '$1!=$2' }),
    # An if on a step or job could disable a check without failing it (the policy's CONDITIONS rule).
    (New-Mutation 'disabled-step' $Wf 'condition' { param($t) Edit-First $t '^(([ ]+)- name: Package jar\r?\n)' "`$1`$2  if: false`n" }),
    (New-Mutation 'disabled-job' $Wf 'condition' { param($t) Edit-First $t '^(  api-smoke:\r?\n)' "`$1    if: false`n" }),
    (New-Mutation 'offline-maven' $Wf 'offline' { param($t) Edit-First $t '(mvnw[^\n]*?)\bverify\b' '$1-o verify' }),
    (New-Mutation 'npm-install' $Wf 'npm ?(install|ci)' { param($t) Edit-First $t '\bnpm ci\b' 'npm install' }),
    (New-Mutation 'continue-on-error' $Wf 'continue-?on-?error' { param($t) Edit-First $t '^(\s+)- name:([^\n]*)$' "`$1- name:`$2`n`$1  continue-on-error: true" }),
    (New-Mutation 'or-true' $Wf '\|\| ?true|or ?true|ignored? fail' { param($t) Edit-First $t 'npm run verify' 'npm run verify || true' }),
    (New-Mutation 'long-retention' $Wf 'retention' { param($t) Edit-First $t 'retention-days:\s*\d+' 'retention-days: 30' }),
    (New-Mutation 'persisted-credentials' $Wf 'persist-?credentials' { param($t) Edit-First $t 'persist-credentials:\s*false' 'persist-credentials: true' }),
    (New-Mutation 'cached-target' $Wf 'cache|target' { param($t) Edit-First $t "(cache-dependency-path:\s*)frontend/package-lock\.json" '$1backend/target' }),
    (New-Mutation 'other-password' $Wf 'password|secret|credential' { param($t) Edit-First $t 'POSTGRES_PASSWORD:\s*ci-local-only' 'POSTGRES_PASSWORD: hunter2-real' }),
    (New-Mutation 'node-drift' $Wf 'node' { param($t) Edit-First $t "(NODE_VERSION:\s*['""]?)24\.\d+\.\d+" '${1}24.15.0' }),
    (New-Mutation 'missing-job' $Wf 'job' { param($t) Edit-First $t '^  frontend:' '  frontend-renamed:' }),
    (New-Mutation 'version-range' 'backend/pom.xml' 'range|version|pom' { param($t) Edit-First $t '<version>\$\{jobrunr\.version\}</version>' '<version>[8.8,)</version>' }),
    (New-Mutation 'no-wrapper-sum' 'backend/.mvn/wrapper/maven-wrapper.properties' 'sha-?256|checksum|wrapper' { param($t) Edit-First $t '(?m)^distributionSha256Sum=[0-9a-f]{64}\r?\n?' '' }),
    # Plan refresh C2-C7: each new rule has its own mutation (Expect is the rule's name or topic in the failed assertion).
    (New-Mutation 'migration-environment' $Wf 'environment' { param($t) Edit-First $t '(APP_ENVIRONMENT\W{1,4})testing' '${1}production' }),
    (New-Mutation 'service-port' $Wf 'port|55432' { param($t) Edit-First $t '55432:5432' '5432:5432' }),
    (New-Mutation 'no-pg-trgm' '.github/actions/test-db/action.yml' 'trgm|extension' { param($t) Edit-First $t 'CREATE EXTENSION IF NOT EXISTS pg_trgm' 'CREATE EXTENSION IF NOT EXISTS pgcrypto' }),
    (New-Mutation 'no-sweep-run' $Wf 'sweep' { param($t) Edit-First $t '^\s*MEDI_WISH_TEST_CLOSURE_SWEEP:[^\n]*\n' '' }),
    (New-Mutation 'smoke-without-harness' $Wf 'harness|smoke' { param($t) Edit-First $t '^(\s+)node --input-type=module -e [^\n]*$' '${1}npm run test:integration' }),
    (New-Mutation 'timeout-over-cap' $Wf 'timeout' { param($t) Edit-First $t 'timeout-minutes:\s*\d+' 'timeout-minutes: 361' }),
    (New-Mutation 'own-role-true' $Wf 'own-?role|role' { param($t) Edit-First $t "^\s*own-role:\s*'false'\s*\n" '' }),
    # Keeps both wrapper steps and adds a third, direct Playwright step, so only the direct-Playwright rule can reject it.
    (New-Mutation 'browser-direct-playwright' $Wf 'playwright directly' { param($t) Edit-First $t '^(\s+)- name: Keep the default run' ('${1}- name: Direct Playwright' + "`n" + '${1}  working-directory: frontend' + "`n" + '${1}  run: npx playwright test' + "`n" + '${1}- name: Keep the default run') })
)
Register-Check 'E2E-55-30' T2 Full 'Fresh clone: backend job commands pass (unit, PostgreSQL 18 integration, migrations, compatibility, package)' 'AC1, AC2; end goal 1 backend; T2 local build still passes' {
    $job = Ensure-BackendJob
    $problems = New-Object System.Collections.Generic.List[string]
    if (-not $job.Ok) { $problems.Add("failed: $(Format-Steps $job.Results) :: $(Get-Tail $job.Results[-1].Result.Output 4)") }
    if (-not (Test-Path -LiteralPath $job.Jar)) { $problems.Add('no backend/target/medi-wish.jar') }
    if ($job.Unit.tests -le 0) { $problems.Add('no Surefire tests ran') }
    if ($job.It.tests -le 0) { $problems.Add('no Failsafe tests ran') }
    return (From-Problems $problems "unit $($job.Unit.tests) (skipped $($job.Unit.skipped)), integration $($job.It.tests) (skipped $($job.It.skipped)); $(Format-Steps $job.Results)")
}
Register-Check 'E2E-55-31' T2 Full 'Fresh clone: frontend job commands pass (npm ci, lint, types, unit, build)' 'AC1, AC2; end goal 1 frontend' {
    $job = Ensure-FrontendJob
    if (-not $job.Ok) { return (Fail "failed: $(Format-Steps $job.Results) :: $(Get-Tail $job.Results[-1].Result.Output 4)") }
    return (Pass (Format-Steps $job.Results))
}
Register-Check 'E2E-55-32' T2 Full "Policy test rejects each broken rule ($($T2Mutations.Count) mutations of the real files)" 'U1 (cases detect a broken rule); section 4.4 rules 1-14' {
    [void](Ensure-BackendJob)
    return (Invoke-PolicyMutations $T2Mutations)
}

# ============================ T3: probe and denied-path smoke ============================
Register-Check 'E2E-55-33' T3 Static 'waitForHealth, --wait parsing and the denied-path test exist and are documented' 'section 4.3; T3 steps 1-2, 4' {
    $problems = New-Object System.Collections.Generic.List[string]
    $health = Read-Text (Repo 'frontend/src/lib/health.ts')
    if ($health -notmatch 'export\s+(async\s+)?function\s+waitForHealth|export\s+const\s+waitForHealth') { $problems.Add('src/lib/health.ts does not export waitForHealth') }
    if ((Read-Text (Repo 'frontend/tools/health-probe.ts')) -notmatch '--wait') { $problems.Add('tools/health-probe.ts has no --wait option') }
    $unit = Read-Text (Repo 'frontend/tests/health.test.ts')
    if ($unit -notmatch 'waitForHealth') { $problems.Add('tests/health.test.ts does not test waitForHealth') }
    $smoke = Read-Text (Repo 'frontend/tests/smoke.integration.test.ts')
    if (-not $smoke) { $problems.Add('tests/smoke.integration.test.ts missing') }
    else { foreach ($n in @('/api/user/me', '401', 'AUTHENTICATION_REQUIRED', 'requestId', '400', 'INVALID_REQUEST')) { if (-not $smoke.Contains($n)) { $problems.Add("smoke.integration.test.ts does not assert $n") } } }
    if (-not (Test-Path -LiteralPath (Repo 'frontend/docs/tests/smoke.integration.test.ts.md'))) { $problems.Add('docs/tests/smoke.integration.test.ts.md missing') }
    if (-not (Read-Text (Repo 'frontend/docs/index.md')).Contains('smoke.integration.test.ts.md')) { $problems.Add('frontend/docs/index.md does not list the smoke test page') }
    if ((Read-Text (Repo 'frontend/docs/tools/health-probe.ts.md')) -notmatch '--wait') { $problems.Add('docs/tools/health-probe.ts.md does not document --wait') }
    if ((Read-Text (Repo 'frontend/docs/src/lib/health.ts.md')) -notmatch 'waitForHealth') { $problems.Add('docs/src/lib/health.ts.md does not document waitForHealth') }
    return (From-Problems $problems 'probe wait, unit tests, denied-path test and docs present')
}
Register-Check 'E2E-55-34' T3 Build 'Probe CLI: usage errors exit 2, waits then exits 1 or 0, prints no URL, body or header' 'section 4.3 probe contract; D11; T3 step 3' {
    $frontend = Repo 'frontend'
    $problems = New-Object System.Collections.Generic.List[string]
    $closed = Get-FreePort
    $noUrl = @{ MEDI_WISH_API_URL = "http://127.0.0.1:$closed" }
    foreach ($bad in @('--wait abc', '--wait 0', '--wait 601', '--wait')) {
        $r = Invoke-WithEnv $noUrl { Invoke-Logged "probe-usage" "node tools/health-probe.ts $bad" $frontend 60 }
        if ($r.ExitCode -ne 2) { $problems.Add("'$bad' exited $($r.ExitCode), expected 2") }
        elseif ($r.Output -notmatch '(?i)usage') { $problems.Add("'$bad' printed no usage message") }
    }
    $r = Invoke-WithEnv $noUrl { Invoke-Logged 'probe-once-closed' 'node tools/health-probe.ts' $frontend 60 }
    if ($r.ExitCode -ne 1 -or $r.Seconds -gt 15) { $problems.Add("one-shot probe on a closed port exited $($r.ExitCode) after $($r.Seconds)s (expected 1, quickly)") }
    $r = Invoke-WithEnv $noUrl { Invoke-Logged 'probe-wait-closed' 'node tools/health-probe.ts --wait 3' $frontend 60 }
    if ($r.ExitCode -ne 1) { $problems.Add("--wait 3 on a closed port exited $($r.ExitCode), expected 1") }
    if ($r.Seconds -lt 2.5 -or $r.Seconds -gt 20) { $problems.Add("--wait 3 on a closed port took $($r.Seconds)s (expected about 3)") }
    if ($r.Output.Contains("127.0.0.1:$closed")) { $problems.Add('the probe printed the API URL (an environment value)') }
    $secret = 'cipass' + (New-Hex 6)
    $r = Invoke-WithEnv @{ MEDI_WISH_API_URL = "http://ciuser:$secret@127.0.0.1:$closed" } { Invoke-Logged 'probe-credentials' 'node tools/health-probe.ts --wait 2' $frontend 60 }
    if ($r.ExitCode -ne 1) { $problems.Add("--wait 2 with URL credentials exited $($r.ExitCode), expected 1") }
    if ($r.Output.Contains($secret)) { $problems.Add('the probe printed URL credentials') }
    # A fake API: an invalid body with a marker, then 503 DOWN, then 200 UP after 4 s.
    $port = Get-FreePort; $marker = New-Hex 6
    $server = Join-Path $script:RunDir 'fake-health.mjs'
    Write-Text $server @'
import { createServer } from 'node:http';
const [port, readyAfter, marker] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4]];
const start = Date.now();
createServer((request, response) => {
  const age = Date.now() - start;
  response.setHeader('Content-Type', 'application/json');
  response.setHeader('X-Ci-Proof', `header-secret-${marker}`);
  if (age < readyAfter / 2) { response.writeHead(200); response.end(JSON.stringify({ status: 'UP', detail: `body-secret-${marker}` })); return; }
  if (age < readyAfter) { response.writeHead(503); response.end(JSON.stringify({ status: 'DOWN' })); return; }
  response.writeHead(200); response.end(JSON.stringify({ status: 'UP' }));
}).listen(port, '127.0.0.1');
'@
    $p = Start-Logged 'fake-health' ('node "' + $server + '" ' + $port + ' 4000 ' + $marker) $script:RunDir (Join-Path $script:RunDir 'fake-health.log')
    try {
        if (-not (Wait-Http $port 10)) { $problems.Add('the fake health server did not start') }
        else {
            $r = Invoke-WithEnv @{ MEDI_WISH_API_URL = "http://127.0.0.1:$port" } { Invoke-Logged 'probe-wait-healthy' 'node tools/health-probe.ts --wait 20' $frontend 60 }
            $lines = @($r.Output -split "`r?`n" | Where-Object { $_.Trim() })
            if ($r.ExitCode -ne 0) { $problems.Add("--wait 20 against a server that becomes healthy exited $($r.ExitCode): $(Get-Tail $r.Output 3)") }
            if ($r.Seconds -lt 1.5) { $problems.Add("--wait returned after $($r.Seconds)s; it did not wait for readiness") }
            if ($lines.Count -lt 2 -or $lines[-1] -notmatch '(?i)healthy') { $problems.Add("expected state-change lines ending in 'healthy', got: $($lines -join ' / ')") }
            if ($r.Output -match "body-secret-$marker|header-secret-$marker|\{\s*""status""") { $problems.Add('the probe printed a response body or header') }
            if ($r.Output.Contains("127.0.0.1:$port")) { $problems.Add('the probe printed the API URL') }
        }
    }
    finally { Stop-Tree $p.Id }
    return (From-Problems $problems 'usage exit 2; closed port exit 1 after the wait; becomes healthy exit 0; nothing private printed')
}
Register-Check 'E2E-55-35' T3 Build 'Health unit tests pass (waitForHealth with a fake clock and probe)' 'U1 waitForHealth and argument cases; T3 done-when' {
    $frontend = Repo 'frontend'
    [void](Ensure-NpmCi)
    $r = Invoke-Logged 'vitest-health' 'npx vitest run --project unit tests/health.test.ts' $frontend 600
    if ($r.ExitCode -ne 0) { return (Fail "vitest exit $($r.ExitCode): $(Get-Tail $r.Output 4)") }
    $n = if ($r.Output -match 'Tests\s+(\d+) passed') { [int]$Matches[1] } else { 0 }
    if ($n -lt 8) { return (Fail "only $n health tests; U1 lists at least 8 waitForHealth and argument cases") }
    return (Pass "$n health unit tests passed")
}
Register-Check 'E2E-55-36' T3 Full 'Real backend through the harness command: probe waits until healthy; smoke and probe tests pass; stopped backend exits 1' 'AC2 smoke probe; AC5 real API; contract + acceptance; C5; T3 step 3' {
    $clone = Ensure-Clone
    Assert-BackendUsable
    [void](Ensure-NpmCi)
    $jar = Ensure-Jar
    $frontend = Join-Path $clone.Root 'frontend'
    if (-not (Test-PortFree $ApiPort)) { Stop-Check "ENV: port $ApiPort is in use (another server or agent); free it first or pass -PortShift" }
    $problems = New-Object System.Collections.Generic.List[string]
    $line = Format-HarnessLine 'node tools/health-probe.ts --wait 90 && npx vitest run --project integration --reporter=verbose tests/smoke.integration.test.ts tests/health-probe.integration.test.ts && npm run probe'
    $run = Invoke-HarnessLine $line $frontend 'bash' (Get-LimitSec 'api-smoke' 900)
    Assert-Finished $run 'the harness command'
    if ($run.ExitCode -ne 0) { $problems.Add("the harness command exited $($run.ExitCode): $(Get-Tail $run.Output 5)") }
    if ($run.Output -notmatch '(?i)healthy') { $problems.Add('the probe did not report healthy') }
    foreach ($f in @('smoke.integration.test.ts', 'health-probe.integration.test.ts')) { if (-not $run.Output.Contains($f)) { $problems.Add("$f did not run") } }
    $down = Invoke-WithEnv @{ MEDI_WISH_API_URL = "http://127.0.0.1:$ApiPort" } { Invoke-Logged 't3-probe-stopped' 'node tools/health-probe.ts --wait 3' $frontend 60 }
    if ($down.ExitCode -ne 1) { $problems.Add("probe after stopping the backend exited $($down.ExitCode), expected 1") }
    return (From-Problems $problems "harness command passed in $($run.Seconds)s; stopped backend exit 1")
}

# ============================ T4: environment, isolation and secrets ============================
Register-Check 'E2E-55-37' T4 Static 'No Windows-only process calls in test and tool code' 'T4 step 1 portability' {
    $problems = New-Object System.Collections.Generic.List[string]
    $files = @(Git ls-files frontend/tests frontend/tools frontend/playwright.config.ts frontend/vitest.config.ts backend/src/test/java)
    foreach ($f in $files) {
        $t = Read-Text (Repo $f); if (-not $t) { continue }
        $i = 0
        foreach ($line in ($t -split "`r?`n")) {
            $i++
            if ($line -match '\b(spawn|spawnSync|exec|execSync|execFile|execFileSync)\s*\(\s*[''"`](cmd|cmd\.exe|powershell|pwsh)[''"`]' -or
                $line -match '\b(spawn|spawnSync|exec|execSync|execFile|execFileSync)\s*\(\s*[''"`][^''"`]*\.(cmd|bat|exe)[''"`]' -or
                $line -match 'new\s+ProcessBuilder\s*\([^)]*"(cmd|cmd\.exe|powershell|[^"]*\.(exe|cmd|bat))"' -or
                $line -match '\bpath\.win32\b') { $problems.Add("${f}:$i $($line.Trim())") }
        }
    }
    return (From-Problems $problems "$($files.Count) files scanned")
}
Register-Check 'E2E-55-38' T4 Static "Every job has timeout-minutes between 1 and $TimeoutCap (GitHub's ceiling)" 'T4 step 3; recovery (timed-out jobs end); C7, OQ7' {
    $wf = Get-Workflow
    $problems = New-Object System.Collections.Generic.List[string]
    foreach ($j in (Get-Jobs $wf)) {
        $t = P $j.Job 'timeout-minutes'
        if ($null -eq $t -or [int]$t -lt 1 -or [int]$t -gt $TimeoutCap) { $problems.Add("job $($j.Name): timeout-minutes '$t'") }
    }
    return (From-Problems $problems (((Get-Jobs $wf) | ForEach-Object { "$($_.Name)=$(P $_.Job 'timeout-minutes')" }) -join ', '))
}
Register-Check 'E2E-55-39' T4 Static 'Generated secrets masked before use (role password in test-db, JWT in migration-upgrade)' 'T4 step 2; AC3; end goal 5; OQ9' {
    $wf = Get-Workflow
    $problems = New-Object System.Collections.Generic.List[string]
    $generators = 0
    foreach ($s in (Get-Steps $wf)) {
        if (-not $s.Run) { continue }
        $run = [string]$s.Run
        if ($run -notmatch 'openssl rand|/dev/urandom|randomBytes|uuidgen') { continue }
        $generators++
        $mask = $run.IndexOf('::add-mask::')
        if ($mask -lt 0) { $problems.Add("$($s.Source): generates a value without ::add-mask::"); continue }
        foreach ($sink in @('GITHUB_ENV', 'GITHUB_OUTPUT', 'psql')) {
            $at = $run.IndexOf($sink)
            if ($at -ge 0 -and $at -lt $mask) { $problems.Add("$($s.Source): $sink is used before ::add-mask::") }
        }
        foreach ($m in [regex]::Matches($run, '(?m)echo\s+"?([A-Z_]*(PASSWORD|SECRET|KEY)[A-Z_]*)=\$\{?(\w+)')) {
            $var = $m.Groups[3].Value
            $escapedVar = [regex]::Escape($var)
            $valueMask = [regex]::Match($run, ('::add-mask::\$(?:\{' + $escapedVar + '\}|' + $escapedVar + '\b)'))
            if (-not $valueMask.Success) { $problems.Add("$($s.Source): $($m.Groups[1].Value) is exported without masking `$$var"); continue }
            foreach ($use in [regex]::Matches($run, ('\$(?:\{' + $escapedVar + '\}|' + $escapedVar + '\b)'))) {
                if ($use.Index -lt $valueMask.Index) { $problems.Add("$($s.Source): `$$var is used before its own ::add-mask::"); break }
            }
        }
    }
    if ($generators -eq 0) { $problems.Add('no step generates the role password or the JWT key') }
    $ci = Read-Text (Repo 'backend/docs/ci.md')
    if ($ci -notmatch '(?i)add-mask|mask') { $problems.Add('ci.md does not document masking') }
    return (From-Problems $problems "$generators generating step(s) masked before any sink; no api-smoke log is uploaded or scanned (OQ9)")
}
$T4Mutations = @(
    (New-Mutation 'unmasked-secret' '.github/actions/test-db/action.yml' 'mask' { param($t) Edit-First $t '^[^\n]*::add-mask::[^\n]*\n' '' }),
    (New-Mutation 'no-timeout' $Wf 'timeout' { param($t) Edit-First $t '^\s+timeout-minutes:\s*\d+\s*\n' '' })
)
Register-Check 'E2E-55-40' T4 Full 'Policy test rejects an unmasked secret and a job without a timeout' 'T4 step 4 (policy extended)' {
    [void](Ensure-BackendJob)
    return (Invoke-PolicyMutations $T4Mutations)
}

# ============================ T5: the pipeline run locally (T5a) and on GitHub (T5b) ============================
function Ensure-SmokeJob {
    return (Once 'job-api-smoke' {
            Assert-BackendUsable
            $jar = Ensure-Jar
            if (-not (Test-Path -LiteralPath $jar)) { Stop-Check "FAIL: no jar at $jar for the api-smoke job" }
            $clone = Ensure-Clone
            if (-not (Test-PortFree $ApiPort)) { Stop-Check "ENV: port $ApiPort is in use (another server or agent); free it first or pass -PortShift" }
            $script:BrowserBefore = @(Get-BrowserRoles)
            try { $results = Invoke-JobCommands 'api-smoke' $clone.Root @('npm', 'harness') }
            finally { $left = @(Report-BrowserLeftovers) }
            $ok = (@($results | Where-Object { $_.Result.ExitCode -ne 0 }).Count -eq 0)
            $seconds = ($results | ForEach-Object { [double]$_.Result.Seconds } | Measure-Object -Sum).Sum
            $all = ($results | ForEach-Object { $_.Result.Output }) -join "`n"
            # The real report the harness run wrote, and the verdict of the workflow's own skip guard on it (C5).
            $guard = Invoke-SmokeGuard (Get-CloneWorkflow) $clone.Root
            $harness = @($results | Where-Object { $_.Cmd.Kind -eq 'harness' })
            $report = $null
            if ($harness.Count) {
                $reportPath = Join-Path (Resolve-StepDir $clone.Root $harness[0].Cmd.WorkDir) 'test-results\smoke.json'
                if (Test-Path -LiteralPath $reportPath) { try { $report = (Read-Text $reportPath) | ConvertFrom-Json } catch { $report = $null } }
            }
            if ($report) {
                $script:Summary.counts.frontendIntegration = [int]$report.numPassedTests
                $script:Summary.counts.frontendIntegrationSkipped = [int]$report.numPendingTests + [int]$report.numTodoTests
            }
            $script:Summary.jobs.'api-smoke' = [ordered]@{ ok = $ok; seconds = $seconds; guardPassed = ($guard.ExitCode -eq 0); steps = (Format-Steps $results) }
            Update-RanCounts
            return [pscustomobject]@{ Ok = $ok; Results = $results; Output = $all; Guard = $guard; Report = $report; LeftRoles = $left; Seconds = $seconds }
        })
}
# Roles of earlier or concurrent runs (the idle mw_e2e_hold_ role of a cut-off run among them) may exist on the shared
# cluster, so E2E-55-52 judges only the mw_e2e_ roles that appeared after the run's start snapshot.
function Get-E2eRoles { return @((Invoke-AdminSql "SELECT rolname FROM pg_roles WHERE starts_with(rolname, 'mw_e2e_')") -split "`r?`n" | Where-Object { $_.Trim() }) }
function Get-BrowserRoles { return @((Invoke-AdminSql "SELECT rolname FROM pg_roles WHERE starts_with(rolname, 'mw_browser_')") -split "`r?`n" | Where-Object { $_.Trim() }) }
# The browser suite and the api-smoke harness (testApi.ts) create their own mw_browser_<12 hex> role and schema and drop
# them in teardown, which a timeout's forced kill skips. testApi.ts does not report its role name, and the harness
# neither creates that role nor holds its ports, so a new role may also belong to another suite on the same cluster. A new
# role therefore counts as leftover only when no pg_stat_activity session uses it, and it is only reported, never dropped.
function Get-LeftoverBrowserRoles([string[]]$Before) {
    $unused = @((Invoke-AdminSql "SELECT rolname FROM pg_roles r WHERE starts_with(rolname, 'mw_browser_') AND NOT EXISTS (SELECT 1 FROM pg_stat_activity a WHERE a.usename = r.rolname)") -split "`r?`n" | Where-Object { $_.Trim() })
    return @($unused | Where-Object { $_ -match '^mw_browser_[0-9a-f]{12}$' -and $_ -notin @($Before) })
}
function Report-BrowserLeftovers {
    if ($null -eq $script:BrowserBefore) { return @() }
    $before = $script:BrowserBefore
    $script:BrowserBefore = $null
    $left = @(Get-LeftoverBrowserRoles $before)
    if ($left.Count) {
        Write-Host "  mw_browser_ role(s) appeared during the api-smoke or browser job, have no session and remain; not dropped, because the harness cannot prove they are this run's: $($left -join ', ')"
        Write-Host '  once no other browser suite runs on the cluster, drop each with: DROP OWNED BY <role> CASCADE; REVOKE ALL ON DATABASE medi_wish_test FROM <role>; DROP ROLE <role>;'
    }
    return $left
}
function Ensure-BrowserJob {
    return (Once 'job-browser' {
            Assert-BackendUsable
            $jar = Ensure-Jar
            if (-not (Test-Path -LiteralPath $jar)) { Stop-Check "FAIL: no jar at $jar for the browser job" }
            $clone = Ensure-Clone
            $problems = New-Object System.Collections.Generic.List[string]
            foreach ($port in $BrowserPorts) { if (-not (Test-PortFree $port)) { $problems.Add("port $port is in use (another server or agent); free it first or pass -PortShift") } }
            if ($problems.Count) { Stop-Check ('ENV: ' + ($problems -join '; ')) }
            $script:BrowserBefore = @(Get-BrowserRoles)
            # The wrapper truncates playwright-output.log on every start; keep the default invocation's copy, as the workflow does.
            $keepDefault = {
                param($c, $r, $dir)
                $log = Join-Path $dir 'playwright-output.log'
                if ($c.Kind -eq 'node' -and (Get-InvocationName $c) -eq 'default' -and (Test-Path -LiteralPath $log)) { Copy-Item -LiteralPath $log -Destination (Join-Path $dir 'playwright-output-default.log') -Force }
            }
            try { $results = Invoke-WithEnv (Get-HarnessEnv) { Invoke-JobCommands 'browser' $clone.Root @('npm', 'node') $keepDefault } }
            finally { $left = @(Report-BrowserLeftovers) }
            $ok = (@($results | Where-Object { $_.Result.ExitCode -ne 0 }).Count -eq 0)
            $seconds = ($results | ForEach-Object { [double]$_.Result.Seconds } | Measure-Object -Sum).Sum
            $all = ($results | ForEach-Object { $_.Result.Output }) -join "`n"
            # One summary per invocation (each output is that invocation's whole artifact), summed for the totals.
            $summaries = [ordered]@{}
            foreach ($res in @($results | Where-Object { $_.Cmd.Kind -eq 'node' })) {
                $name = Get-InvocationName $res.Cmd
                try { $summaries[$name] = & (Repo 'ci/Read-BrowserSummary.ps1') -Text $res.Result.Output }
                catch { if ($res.Result.ExitCode -eq 0) { Stop-Check "FAIL: the $name browser invocation printed no unique complete summary line" } }
            }
            $skipped = [ordered]@{}
            foreach ($inv in $summaries.Keys) { $skipped[$inv] = [ordered]@{ chrome = [int]$summaries[$inv].ChromeSkipped; msedge = [int]$summaries[$inv].MsedgeSkipped } }
            $script:Summary.counts.browser = [int](@($summaries.Values | ForEach-Object { $_.Passed }) | Measure-Object -Sum).Sum
            $script:Summary.counts.browserNotRun = [int](@($summaries.Values | ForEach-Object { $_.NotRun }) | Measure-Object -Sum).Sum
            $script:Summary.counts.browserSkipped = $skipped
            $script:Summary.counts.browserInvocations = $summaries
            $script:Summary.jobs.browser = [ordered]@{ ok = $ok; seconds = $seconds; steps = (Format-Steps $results) }
            Update-RanCounts
            return [pscustomobject]@{ Ok = $ok; Results = $results; Output = $all; Summaries = $summaries; LeftRoles = $left; Seconds = $seconds }
        })
}
function Get-MigrationArgs($Wf) {
    $found = New-Object System.Collections.Generic.List[string]
    foreach ($c in (Get-JobCommands $Wf 'migration-upgrade')) {
        if ($c.Kind -ne 'java') { continue }
        foreach ($m in [regex]::Matches($c.Line, '--spring\.[A-Za-z0-9.-]+=[^\s''"&;|]+')) { if (-not $found.Contains($m.Value)) { $found.Add($m.Value) } }
    }
    if (-not $found.Contains('--spring.main.web-application-type=none')) { Stop-Check 'FAIL: migration-upgrade does not run the jar with --spring.main.web-application-type=none' }
    return $found
}
function Invoke-Migrate([string]$Name, [string]$Jar, $Role, [string[]]$MigrationArgs, [switch]$OmitEnvironment) {
    $vars = Get-JarEnv $Role -OmitEnvironment:$OmitEnvironment
    $cmd = 'java -jar "' + $Jar + '" ' + ($MigrationArgs -join ' ')
    $r = Invoke-WithEnv $vars { Invoke-Logged $Name $cmd (Split-Path -Parent $Jar) $(if ($JobTimeoutMinutes -gt 0) { $JobTimeoutMinutes * 60 } else { 600 }) }
    $rows = $null
    if ($r.ExitCode -eq 0) { $rows = Invoke-AdminSql "SELECT count(*) FROM $($Role.Name).databasechangelog" }
    return [pscustomobject]@{ Result = $r; Rows = $rows }
}
function Ensure-BaseJar {
    return (Once 'base-jar' {
            $clone = Ensure-Clone; $wf = Get-CloneWorkflow
            $baseSha = $script:BaseSha
            if (-not $baseSha) { Stop-Check "ENV: -BaseRef $BaseRef did not resolve to a commit at the start of the run" }
            $baseRoot = Join-Path $script:RunDir 'base'
            $r = Invoke-Logged 'base-worktree' ('git -C "' + $clone.Root + '" worktree add --detach "' + $baseRoot + '" ' + $baseSha) $script:RunDir 600
            if ($r.ExitCode -ne 0) { Stop-Check "ENV: git worktree add for the base failed: $(Get-Tail $r.Output 2)" }
            $all = @(Get-JobCommands $wf 'migration-upgrade' | Where-Object { $_.Kind -eq 'mvnw' -and $_.Line -match '\bpackage\b' })
            $pkg = @($all | Where-Object { [string]$_.WorkDir -match '(^|/)base(/|$)' } | Select-Object -First 1)
            if (-not $pkg.Count) { $pkg = @($all | Select-Object -First 1) }
            if (-not $pkg.Count) { Stop-Check 'FAIL: migration-upgrade has no mvnw package command' }
            $local = ConvertTo-LocalCommand $pkg[0]
            $r = Invoke-Logged 'base-package' $local.Command (Join-Path $baseRoot 'backend') (Get-LimitSec 'migration-upgrade' 1800)
            Assert-Finished $r 'building the base jar'
            $jar = Join-Path $baseRoot 'backend\target\medi-wish.jar'
            if ($r.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $jar)) { Stop-Check "FAIL: building the base jar ($BaseRef) failed: $(Get-Tail $r.Output 3)" }
            return [pscustomobject]@{ Jar = $jar; Sha = $baseSha; Package = $local.Command; Seconds = $r.Seconds }
        })
}
# The number of `- changeSet:` entries in the master changelog (47 today); every one is applied on a fresh schema.
function Get-ChangesetCount([string]$Root) {
    $file = Join-Path $Root 'backend\src\main\resources\db\changelog\db.changelog-master.yaml'
    if (-not (Test-Path -LiteralPath $file)) { Stop-Check "FAIL: no changelog at $file" }
    return @([regex]::Matches((Read-Text $file), '(?m)^\s*-\s*changeSet:')).Count
}
function Ensure-MigrationJob {
    return (Once 'job-migration-upgrade' {
            $clone = Ensure-Clone; $wf = Get-CloneWorkflow
            $margs = Get-MigrationArgs $wf
            $base = Ensure-BaseJar
            $r = Invoke-Logged 'head-package' $base.Package (Join-Path $clone.Root 'backend') (Get-LimitSec 'migration-upgrade' 1800)
            Assert-Finished $r 'building the head jar'
            $headJar = Join-Path $clone.Root 'backend\target\medi-wish.jar'
            if ($r.ExitCode -ne 0) { Stop-Check "FAIL: building the head jar failed: $(Get-Tail $r.Output 3)" }
            $role = New-RunRole -OwnSchema
            try {
                $runs = @(
                    (Invoke-Migrate 'migrate-base' $base.Jar $role $margs),
                    (Invoke-Migrate 'migrate-head' $headJar $role $margs),
                    (Invoke-Migrate 'migrate-head-again' $headJar $role $margs)
                )
                $noEnv = Invoke-Migrate 'migrate-head-no-environment' $headJar $role $margs -OmitEnvironment
            }
            finally { Remove-RunRole $role.Name }
            $seconds = $base.Seconds + $r.Seconds + ($runs | ForEach-Object { [double]$_.Result.Seconds } | Measure-Object -Sum).Sum
            $ok = (@($runs | Where-Object { $_.Result.ExitCode -ne 0 }).Count -eq 0)
            $changesets = Get-ChangesetCount $clone.Root
            $script:Summary.jobs.'migration-upgrade' = [ordered]@{ ok = $ok; seconds = $seconds; base = $base.Sha; rows = (($runs | ForEach-Object { $_.Rows }) -join '/'); changesets = $changesets }
            return [pscustomobject]@{ Ok = $ok; Runs = $runs; NoEnv = $noEnv; Changesets = $changesets; Base = $base; HeadJar = $headJar; Args = $margs; Seconds = $seconds }
        })
}
Register-Check 'E2E-55-41' T5 Full 'api-smoke job: the harness line passes, skip guard clean, a failing API test fails the job' 'AC2 smoke probe; AC5 real API; contract + acceptance; sanity/smoke; C5' {
    $job = Ensure-SmokeJob
    $problems = New-Object System.Collections.Generic.List[string]
    if (-not $job.Ok) { $problems.Add("failed: $(Format-Steps $job.Results) :: $(Get-Tail $job.Results[-1].Result.Output 4)") }
    $probe = @($job.Results | Where-Object { $_.Result.Output -match '(?i)healthy' })
    if (-not $probe.Count) { $problems.Add('the probe did not report healthy') }
    foreach ($f in @('smoke.integration.test.ts', 'session.integration.test.ts')) { if (-not $job.Output.Contains($f)) { $problems.Add("$f did not run") } }
    if ($job.Guard.ExitCode -ne 0) { $problems.Add("the skip guard failed on the real test-results/smoke.json: $(Get-Tail $job.Guard.Output 3)") }
    if (-not $job.Report) { $problems.Add('the harness run wrote no readable test-results/smoke.json') }
    foreach ($p in (Test-SmokeGuard (Get-CloneWorkflow))) { $problems.Add($p) }
    if (Test-ContainsSecret $job.Output) { $problems.Add('the api-smoke output contains a generated password or key') }
    # A workflow that runs the smoke tests without the harness is a policy failure (the tests would skip silently).
    $mutation = @($T2Mutations | Where-Object { $_.Name -eq 'smoke-without-harness' })
    if ($mutation.Count -ne 1) { $problems.Add("mutation 'smoke-without-harness' is not defined") }
    else { $m = Invoke-PolicyMutations $mutation; if ($m.Status -ne 'PASS') { $problems.Add("smoke-without-harness: $($m.Detail)") } }
    # The harness line itself must fail the job on a failing API test (the one-line execSync wrapper relies on a rejected
    # top-level await to exit non-zero), then pass once the test is repaired.
    $clone = Ensure-Clone
    $frontend = Join-Path $clone.Root 'frontend'
    $harness = @($job.Results | Where-Object { $_.Cmd.Kind -eq 'harness' })
    if (-not $harness.Count) { $problems.Add('no harness step ran') }
    else {
        $proof = Join-Path $frontend 'tests\ciProof.integration.test.ts'
        $inner = 'npm run test:integration -- tests/ciProof.integration.test.ts'
        $line = Format-HarnessLine $inner
        $limit = Get-LimitSec 'api-smoke' 900
        try {
            Write-Text $proof "import { expect, it } from 'vitest';`n`nit('ci proof controlled failure', () => {`n  expect(1).toBe(2);`n});`n"
            $red = Invoke-HarnessLine $line $frontend 'bash' $limit
            Assert-Finished $red 'the failing ciProof harness run'
            Write-Text $proof "import { expect, it } from 'vitest';`n`nit('ci proof controlled failure', () => {`n  expect(1).toBe(1);`n});`n"
            $green = Invoke-HarnessLine $line $frontend 'bash' $limit
            Assert-Finished $green 'the repaired ciProof harness run'
        }
        finally { Remove-Item -LiteralPath $proof -Force -ErrorAction SilentlyContinue }
        if ($red.ExitCode -eq 0) { $problems.Add('the harness line exited 0 with a failing API test') }
        elseif ($red.Output -notmatch 'ci proof controlled failure') { $problems.Add("the failing harness run did not name the test: $(Get-Tail $red.Output 3)") }
        if ($green.ExitCode -ne 0) { $problems.Add("the repaired harness run exited $($green.ExitCode): $(Get-Tail $green.Output 3)") }
        if ((& $GitExe -C $clone.Root status --porcelain --untracked-files=all -- frontend/tests 2>$null)) { $problems.Add('the clone was not restored') }
    }
    return (From-Problems $problems "$(Format-Steps $job.Results); guard clean on the real report and 6 fixtures; failing API test fails the harness line, repaired one passes")
}
Register-Check 'E2E-55-42' T5 Full 'browser job: Chrome and Edge suites pass against the real jar and PostgreSQL' 'AC2 browser suites; cumulative checkpoint' {
    $job = Ensure-BrowserJob
    $problems = New-Object System.Collections.Generic.List[string]
    if (-not $job.Ok) { $problems.Add("failed: $(Format-Steps $job.Results) :: $(Get-Tail $job.Results[-1].Result.Output 5)") }
    # One summary per invocation. Skips are not judged here (E2E-55-51 compares them with the accepted counts).
    foreach ($inv in $Invocations) { if (-not $job.Summaries.Contains($inv)) { $problems.Add("no summary for the $inv invocation") } }
    foreach ($inv in $job.Summaries.Keys) {
        foreach ($p in @('Failed', 'Flaky', 'NotRun')) { if ($job.Summaries[$inv].$p -gt 0) { $problems.Add("$($job.Summaries[$inv].$p) $p in the $inv invocation") } }
    }
    $chrome = [int](@($job.Summaries.Values | ForEach-Object { $_.ChromePassed }) | Measure-Object -Sum).Sum
    $edge = [int](@($job.Summaries.Values | ForEach-Object { $_.MsedgePassed }) | Measure-Object -Sum).Sum
    if ($chrome -le 0) { $problems.Add('no executed Chrome tests in the output') }
    if ($edge -le 0) { $problems.Add('no executed Edge tests in the output') }
    # A new mw_browser_ role is leftover only when no pg_stat_activity session uses it (a concurrent suite's role has one).
    if ($job.LeftRoles.Count) { $problems.Add("mw_browser_ role(s) appeared during the browser job, have no session and remain (its teardown did not run); not dropped, ownership unproven: $($job.LeftRoles -join ', ')") }
    return (From-Problems $problems (Format-Steps $job.Results))
}
Register-Check 'E2E-55-43' T5 Full 'migration-upgrade job: base schema upgrades to head, and head is idempotent' 'end goal 1 migration-upgrade; AC2 migrations; migration/data integrity' {
    $job = Ensure-MigrationJob
    $problems = New-Object System.Collections.Generic.List[string]
    $names = @('base', 'head', 'head again')
    for ($i = 0; $i -lt 3; $i++) {
        $r = $job.Runs[$i].Result
        if ($r.TimedOut) { $problems.Add("$($names[$i]) run did not exit within its time limit (does the jar keep running with $($job.Args -join ' ')?)") }
        elseif ($r.ExitCode -ne 0) { $problems.Add("$($names[$i]) run exited $($r.ExitCode): $(Get-Tail $r.Output 3)") }
    }
    if ($job.Ok) {
        $rows = @($job.Runs | ForEach-Object { [int]$_.Rows })
        if ($rows[1] -lt $rows[0]) { $problems.Add("head has fewer changesets ($($rows[1])) than base ($($rows[0]))") }
        if ($rows[2] -ne $rows[1]) { $problems.Add("second head run changed the changelog ($($rows[1]) -> $($rows[2]))") }
        # The row count must equal the changesets the head changelog declares, and be above zero.
        if ($job.Changesets -le 0) { $problems.Add('the head changelog declares no changesets') }
        elseif ($rows[1] -ne $job.Changesets) { $problems.Add("head applied $($rows[1]) changelog rows but the changelog declares $($job.Changesets) changesets") }
    }
    # Controlled start failure: the same start set without APP_ENVIRONMENT must not start the jar.
    if ($job.NoEnv.Result.TimedOut) { $problems.Add('the start without APP_ENVIRONMENT did not exit within its time limit') }
    elseif ($job.NoEnv.Result.ExitCode -eq 0) { $problems.Add('the jar started without APP_ENVIRONMENT (exit 0); the testing environment variable is not enforced') }
    return (From-Problems $problems "base $($job.Base.Sha.Substring(0, 7)) -> head -> head; changelog rows $(($job.Runs | ForEach-Object { $_.Rows }) -join '/') = $($job.Changesets) changesets; start without APP_ENVIRONMENT exit $($job.NoEnv.Result.ExitCode)")
}
Register-Check 'E2E-55-44' T5 Full 'Controlled failure: a failing backend unit test fails mvnw and is named; removing it passes' 'I1 (reject then pass after repair); AC6' {
    [void](Ensure-BackendJob)
    $clone = Ensure-Clone
    $backend = Join-Path $clone.Root 'backend'
    $src = Join-Path $backend 'src\test\java\bd\mediwish\build\CiProofTest.java'
    Write-Text $src "package bd.mediwish.build;`n`nimport static org.junit.jupiter.api.Assertions.assertEquals;`n`nimport org.junit.jupiter.api.Test;`n`nclass CiProofTest {`n    @Test`n    void controlledFailure() {`n        assertEquals(1, 2);`n    }`n}`n"
    try { $red = Invoke-Logged 'cf-unit-red' ('.\mvnw.cmd -B -ntp test' + $(if ($MavenOffline) { ' -o' } else { '' })) $backend (Get-LimitSec 'backend' 1800) }
    finally {
        Remove-Item -LiteralPath $src -Force -ErrorAction SilentlyContinue
        Get-ChildItem -Path (Join-Path $backend 'target\test-classes\bd\mediwish\build') -Filter 'CiProofTest*.class' -ErrorAction SilentlyContinue | Remove-Item -Force
    }
    $redReports = Join-Path $script:RunDir 'cf-unit-red-reports'
    if (Test-Path -LiteralPath (Join-Path $backend 'target\surefire-reports')) { Copy-Item -Recurse -Force (Join-Path $backend 'target\surefire-reports') $redReports }
    Assert-Finished $red 'the failing unit-test run'
    $green = Invoke-Logged 'cf-unit-green' ('.\mvnw.cmd -B -ntp test' + $(if ($MavenOffline) { ' -o' } else { '' })) $backend (Get-LimitSec 'backend' 1800)
    Assert-Finished $green 'the repaired unit-test run'
    $problems = New-Object System.Collections.Generic.List[string]
    if ($red.ExitCode -eq 0) { $problems.Add('mvnw passed with a failing test') }
    elseif ($red.Output -notmatch 'CiProofTest') { $problems.Add("mvnw failed but did not name CiProofTest: $(Get-Tail $red.Output 3)") }
    if ($green.ExitCode -ne 0) { $problems.Add("after removing the test mvnw exit $($green.ExitCode): $(Get-Tail $green.Output 3)") }
    if ((& $GitExe -C $clone.Root status --porcelain --untracked-files=all -- backend/src 2>$null)) { $problems.Add('the clone was not restored') }
    return (From-Problems $problems "red exit $($red.ExitCode) naming CiProofTest; green exit $($green.ExitCode)")
}
Register-Check 'E2E-55-45' T5 Full 'Controlled failure: an edited applied changeset fails the upgrade on its checksum; the original passes' 'I1; R1 (migration changes cannot hide); end goal 4' {
    $base = Ensure-BaseJar
    $clone = Ensure-Clone; $wf = Get-CloneWorkflow
    $margs = Get-MigrationArgs $wf
    $cfRoot = Join-Path $script:RunDir 'cf-migration'
    $r = Invoke-Logged 'cf-migration-worktree' ('git -C "' + $clone.Root + '" worktree add --detach "' + $cfRoot + '" HEAD') $script:RunDir 600
    if ($r.ExitCode -ne 0) { return (New-Result 'ERROR' "worktree add failed: $(Get-Tail $r.Output 2)") }
    $changelog = Join-Path $cfRoot 'backend\src\main\resources\db\changelog\db.changelog-master.yaml'
    $t = Read-Text $changelog
    $edited = Edit-First $t '(constraintName:\s*)(pk_user_roles)\b' '${1}${2}_ci_proof'
    if (-not $edited) { $edited = Edit-First $t '(constraintName:\s*)(\w+)' '${1}${2}_ci_proof' }
    if (-not $edited) { return (New-Result 'ERROR' 'harness: no constraintName in the changelog to edit') }
    Write-Text $changelog $edited
    $pkg = Invoke-Logged 'cf-migration-package' $base.Package (Join-Path $cfRoot 'backend') (Get-LimitSec 'migration-upgrade' 1800)
    Assert-Finished $pkg 'building the edited jar'
    $editedJar = Join-Path $cfRoot 'backend\target\medi-wish.jar'
    if ($pkg.ExitCode -ne 0) { return (New-Result 'ERROR' "building the edited jar failed: $(Get-Tail $pkg.Output 3)") }
    $headJar = Ensure-Jar
    $role = New-RunRole -OwnSchema
    try {
        $first = Invoke-Migrate 'cf-migrate-base' $base.Jar $role $margs
        $red = Invoke-Migrate 'cf-migrate-edited' $editedJar $role $margs
        $green = Invoke-Migrate 'cf-migrate-original' $headJar $role $margs
    }
    finally { Remove-RunRole $role.Name }
    $problems = New-Object System.Collections.Generic.List[string]
    if ($first.Result.ExitCode -ne 0) { $problems.Add("base migration failed: $(Get-Tail $first.Result.Output 2)") }
    if ($red.Result.ExitCode -eq 0) { $problems.Add('the edited changeset was accepted') }
    elseif ($red.Result.Output -notmatch '(?i)check ?sum') { $problems.Add("the edited jar failed without a checksum error: $(Get-Tail $red.Result.Output 3)") }
    if ($green.Result.ExitCode -ne 0) { $problems.Add("the original head jar failed after the refusal: $(Get-Tail $green.Result.Output 2)") }
    return (From-Problems $problems 'edited changeset refused with a checksum error; the original upgrades')
}
Register-Check 'E2E-55-46' T5 Full 'Controlled failure: a lockfile out of sync fails npm ci; the original installs' 'I1; R1 (dependency-lock changes cannot hide); end goal 4' {
    [void](Ensure-FrontendJob)
    $clone = Ensure-Clone
    $frontend = Join-Path $clone.Root 'frontend'
    $pkgPath = Join-Path $frontend 'package.json'
    $original = Read-Text $pkgPath
    $drifted = Edit-First $original '"dependencies":\s*\{' "`"dependencies`": {`n    `"left-pad`": `"1.3.0`","
    if (-not $drifted) { return (New-Result 'ERROR' 'harness: no dependencies block in package.json') }
    try { Write-Text $pkgPath $drifted; $red = Invoke-Logged 'cf-lock-red' 'npm ci' $frontend (Get-LimitSec 'frontend' 900) }
    finally { Write-Text $pkgPath $original }
    Assert-Finished $red 'the drifted npm ci'
    $green = Invoke-Logged 'cf-lock-green' 'npm ci' $frontend (Get-LimitSec 'frontend' 1800)
    Assert-Finished $green 'the restored npm ci'
    $problems = New-Object System.Collections.Generic.List[string]
    if ($red.ExitCode -eq 0) { $problems.Add('npm ci accepted a lockfile out of sync') }
    elseif ($red.Output -notmatch '(?i)in sync|package-lock|lock file') { $problems.Add("npm ci failed for another reason: $(Get-Tail $red.Output 3)") }
    if ($green.ExitCode -ne 0) { $problems.Add("npm ci failed after the revert: $(Get-Tail $green.Output 3)") }
    return (From-Problems $problems "drift refused (exit $($red.ExitCode)); original installs")
}
Register-Check 'E2E-55-47' T5 Full 'Controlled failure: an unpinned action fails the policy test; the original passes' 'I1 step 4; D4' {
    [void](Ensure-BackendJob)
    return (Invoke-PolicyMutations @($T2Mutations[0]))
}
function Invoke-FrontendControlledFailure([string]$Name, [string]$RelPath, [string]$Content, [string]$ExpectPattern, [string]$GreenCommand) {
    [void](Ensure-FrontendJob)
    $clone = Ensure-Clone
    $frontend = Join-Path $clone.Root 'frontend'
    $file = Join-Path $frontend ($RelPath -replace '/', '\')
    try { Write-Text $file $Content; $red = Invoke-WithEnv @{ TEST_DB_HOST = $DbHost; TEST_DB_PORT = [string]$DbPort } { Invoke-Logged "$Name-red" 'npm run verify' $frontend (Get-LimitSec 'frontend' 1800) } }
    finally { Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue }
    Assert-Finished $red "the failing $Name run"
    $green = Invoke-WithEnv @{ TEST_DB_HOST = $DbHost; TEST_DB_PORT = [string]$DbPort } { Invoke-Logged "$Name-green" $GreenCommand $frontend (Get-LimitSec 'frontend' 1200) }
    Assert-Finished $green "the repaired $Name run"
    $problems = New-Object System.Collections.Generic.List[string]
    if ($red.ExitCode -eq 0) { $problems.Add("npm run verify passed with $RelPath") }
    elseif ($red.Output -notmatch $ExpectPattern) { $problems.Add("npm run verify failed for another reason: $(Get-Tail $red.Output 4)") }
    if ($green.ExitCode -ne 0) { $problems.Add("'$GreenCommand' failed after removing $RelPath") }
    if ((& $GitExe -C $clone.Root status --porcelain --untracked-files=all -- frontend/src frontend/tests 2>$null)) { $problems.Add('the clone was not restored') }
    return (From-Problems $problems "npm run verify red (exit $($red.ExitCode)); '$GreenCommand' green after the repair")
}
Register-Check 'E2E-55-48' T5 Full 'Controlled failure: a lint error fails the frontend job; removing it passes' 'story: failing lint prevents acceptance; I1' {
    return (Invoke-FrontendControlledFailure 'cf-lint' 'src/ciProofLint.ts' "const unusedCiProof = 1;`nexport {};`n" '(?s)ciProofLint\.ts.*unusedCiProof' 'npm run lint')
}
Register-Check 'E2E-55-49' T5 Full 'Controlled failure: a type error fails the frontend job; removing it passes' 'story: failing types prevent acceptance; I1' {
    return (Invoke-FrontendControlledFailure 'cf-types' 'src/ciProofTypes.ts' "export const ciProofTypes: number = 'not a number';`n" 'ciProofTypes\.ts[^\n]*TS2322|TS2322[^\n]*ciProofTypes' 'npm run typecheck')
}
Register-Check 'E2E-55-50' T5 Full 'Controlled failure: a failing frontend unit test fails the frontend job; removing it passes' 'story: failing units prevent acceptance; I1' {
    return (Invoke-FrontendControlledFailure 'cf-unit-frontend' 'tests/ciProof.test.ts' "import { expect, it } from 'vitest';`n`nit('controlled failure', () => {`n  expect(1).toBe(2);`n});`n" 'ciProof\.test\.ts' 'npm run test:unit')
}
# Tests that ran (skipped ones excluded) must reach the delivered-story baseline. Skips: a backend skip needs an
# accepted-skip line naming it; browser skips are compared exactly per invocation and project with the accepted-skip-count
# lines (the reporter prints per-test skipped lines and a total, no categories); api-smoke skips are the guard's verdict
# (C5, no count line); frontend unit skips and browser not-run stay 0.
Register-Check 'E2E-55-51' T5 Full 'Every suite ran and counts are recorded (nothing silently empty)' 'end goal 7 (new stories picked up); cumulative checkpoint; T8 counts' {
    $clone = Ensure-Clone
    $parserProof = Invoke-Logged 'browser-summary-regression' 'powershell -NoProfile -ExecutionPolicy Bypass -File ci/Test-BrowserSummary.ps1' $clone.Root 30
    if ($parserProof.ExitCode -ne 0) { return (Fail 'the browser summary command regression failed') }
    $b = Ensure-BackendJob; [void](Ensure-FrontendJob); $smoke = Ensure-SmokeJob; $browser = Ensure-BrowserJob
    $c = $script:Summary.counts
    $problems = New-Object System.Collections.Generic.List[string]
    Update-RanCounts
    $ran = $c.ran
    $record = Get-BaselineCounts
    $baseline = $record.Counts
    if ($record.Problem) { $problems.Add("$($record.Problem) (E2E-55-08)") }
    foreach ($k in $SuiteKeys) {
        if ($ran[$k] -le 0) { $problems.Add("$k ran 0 tests") }
        elseif ($baseline -and $baseline.Contains($k) -and $ran[$k] -lt $baseline[$k]) { $problems.Add("$k ran $($ran[$k]) tests, fewer than the baseline $($baseline[$k])") }
    }
    $accepted = Get-AcceptedSkips
    foreach ($name in (@($b.Unit.skippedCases) + @($b.It.skippedCases))) { if ($name -notin $accepted) { $problems.Add("skipped without an accepted-skip line: $name") } }
    foreach ($k in @('frontendUnitSkipped', 'browserNotRun')) { if ([int]$c[$k] -gt 0) { $problems.Add("$k is $($c[$k])") } }
    if ($smoke.Guard.ExitCode -ne 0) { $problems.Add("the api-smoke skip guard failed on the real smoke.json: $(Get-Tail $smoke.Guard.Output 2)") }
    $skips = Get-AcceptedSkipCounts
    foreach ($p in $skips.Problems) { $problems.Add("$p (E2E-55-08)") }
    $skipText = @()
    foreach ($inv in $Invocations) {
        if (-not $browser.Summaries.Contains($inv)) { $problems.Add("no browser summary for the $inv invocation"); continue }
        $sum = $browser.Summaries[$inv]
        if ([int]$sum.ChromeSkipped + [int]$sum.MsedgeSkipped -ne [int]$sum.Skipped) { $problems.Add("$inv invocation: per-project skipped lines ($([int]$sum.ChromeSkipped) + $([int]$sum.MsedgeSkipped)) differ from the summary's $($sum.Skipped) skipped") }
        foreach ($proj in $BrowserProjects) {
            $actual = [int]$(if ($proj -eq 'chrome') { $sum.ChromeSkipped } else { $sum.MsedgeSkipped })
            $skipText += "$inv/$proj=$actual"
            if ($skips.Counts.Contains("$inv $proj") -and $skips.Counts["$inv $proj"] -ne $actual) { $problems.Add("browser $inv $proj skipped $actual, the accepted-skip-count line says $($skips.Counts["$inv $proj"])") }
        }
    }
    $text = "ran: $(($SuiteKeys | ForEach-Object { "$_=$($ran[$_])" }) -join ' '); baseline: $(if ($baseline) { ($SuiteKeys | ForEach-Object { "$_=$($baseline[$_])" }) -join ' ' } else { 'none' }); backend skipped $($b.Unit.skipped + $b.It.skipped) (accepted only); browser skipped $($skipText -join ' '); api-smoke guard $(if ($smoke.Guard.ExitCode -eq 0) { 'clean' } else { 'failed' })"
    return (From-Problems $problems $text)
}
Register-Check 'E2E-55-52' T5 Full 'Runs leave no roles, schemas, processes or ports behind' 'end goal 5 (throwaway fixtures); recovery' {
    $problems = New-Object System.Collections.Generic.List[string]
    # Takes the start snapshot when this check runs alone.
    [void](Ensure-FullEnvironment)
    # The idle mw_e2e_hold_ session and its role stay until the final cleanup, so they are neither stopped nor counted.
    foreach ($p in $script:Background.ToArray()) { if (-not $p.HasExited -and $p -ne $script:HoldProcess) { Stop-Tree $p.Id } }
    # Only mw_e2e_ roles and schemas that appeared after the run's start snapshot count; earlier ones belong to other runs.
    $before = @($script:RunStartE2eRoles)
    $mine = @(Get-E2eRoles | Where-Object { -not $_.StartsWith('mw_e2e_hold_') -and $_ -notin $before })
    $schemas = @((Invoke-AdminSql "SELECT nspname FROM pg_namespace WHERE starts_with(nspname, 'mw_e2e_')") -split "`r?`n" | Where-Object { $_.Trim() -and -not $_.StartsWith('mw_e2e_hold_') -and $_ -notin $before })
    if ($mine.Count) { $problems.Add("$($mine.Count) mw_e2e_ role(s) created during this run remain: $($mine -join ', ')") }
    if ($schemas.Count) { $problems.Add("$($schemas.Count) mw_e2e_ schema(s) created during this run remain: $($schemas -join ', ')") }
    # mw_browser_ roles created since the run began and used by no session: a teardown that did not run.
    $left = @(Get-LeftoverBrowserRoles @($script:RunStartBrowserRoles))
    if ($left.Count) { $problems.Add("mw_browser_ role(s) created during this run remain with no session: $($left -join ', ')") }
    foreach ($port in $BrowserPorts) { if (-not (Test-PortFree $port)) { $problems.Add("port $port still in use") } }
    return (From-Problems $problems "no mw_e2e_ roles or schemas (the hold session aside), no unused mw_browser_ roles; ports $($BrowserPorts -join ', ') free")
}
Register-Check 'E2E-55-53' T5 Static 'GitHub: a green run of every job on the ticket branch' 'AC1, AC5; T5b step 1' -Blocked { Test-EvidenceLine 'E2E-55-53' 1 @('(?i)green|success', 'backend', 'frontend', 'api-smoke', 'browser', 'migration-upgrade', '(?i)checked[- ]out [0-9a-f]{40}', '(?i)runner image \S*\d', 'npm 11\.19\.0') }
Register-Check 'E2E-55-54' T5 Static 'GitHub: backend red on a failing unit test (named in the report), then green' 'I1 on GitHub; T5b step 3.1' -Blocked { Test-EvidenceLine 'E2E-55-54' 2 @('CiProofTest', '(?i)\bred\b|fail', '(?i)green|success') }
Register-Check 'E2E-55-55' T5 Static 'GitHub: migration-upgrade red on an edited changeset (checksum), then green' 'I1 on GitHub; T5b step 3.2' -Blocked { Test-EvidenceLine 'E2E-55-55' 2 @('(?i)check ?sum', 'migration-upgrade', '(?i)\bred\b|fail', '(?i)green|success') }
Register-Check 'E2E-55-56' T5 Static 'GitHub: api-smoke shows healthy and the denied paths; browser ran chrome and msedge' 'contract; T5b step 4' -Blocked { Test-EvidenceLine 'E2E-55-56' 1 @('(?i)healthy', '401', '400', '(?i)chrome \d+(\.\d+)+', '(?i)msedge \d+(\.\d+)+') }
Register-Check 'E2E-55-57' T5 Static 'GitHub: the ci-proof branch was handled as the user decided' 'T5b step 3 (delete only on a yes)' -Blocked { Test-EvidenceLine 'E2E-55-57' 0 @('(?i)deleted|kept', 'ci-proof-') }

# ============================ T6: regression, security and recovery ============================
Register-Check 'E2E-55-58' T6 Static 'Policy covers secrets, script injection and non-local hosts; security tag' 'T6 steps 2-3; R1 regression tag' {
    $dir = Repo 'backend/src/test/java/bd/mediwish/build'
    $both = (Read-Text (Join-Path $dir 'CiWorkflowPolicy.java')) + (Read-Text (Join-Path $dir 'CiWorkflowPolicyTest.java'))
    $problems = New-Object System.Collections.Generic.List[string]
    if (-not $both) { return (Fail 'policy sources missing') }
    foreach ($n in @('secrets.', 'github.event', 'base.sha', '127.0.0.1')) { if (-not $both.Contains($n)) { $problems.Add("no rule mentions '$n'") } }
    if ($both -notmatch '@Tag\("security"\)') { $problems.Add('no test tagged security') }
    return (From-Problems $problems 'security rules present and tagged')
}
$T6Mutations = @(
    (New-Mutation 'secret-reference' $Wf 'secret' { param($t) Edit-First $t '^env:\s*$' "env:`n  CI_PROOF: `${{ secrets.CI_PROOF }}" }),
    (New-Mutation 'event-injection' $Wf 'inject|github\.event' { param($t) Edit-First $t 'npm run verify' 'npm run verify "${{ github.event.pull_request.title }}"' }),
    (New-Mutation 'remote-db-host' '.github/actions/test-db/action.yml' 'host|127\.0\.0\.1|local' { param($t) Edit-First $t 'TEST_DB_HOST=127\.0\.0\.1' 'TEST_DB_HOST=db.example.com' })
)
Register-Check 'E2E-55-59' T6 Full 'Policy test rejects a secret reference, an injected event field and a remote database host' 'T6 steps 2-3 (rules shown to fail)' {
    [void](Ensure-BackendJob)
    return (Invoke-PolicyMutations $T6Mutations)
}
Register-Check 'E2E-55-60' T6 Static 'ci.md records no production data, fork safety and recovery (re-run all jobs)' 'T6 steps 2-4' {
    $ci = Read-Text (Repo 'backend/docs/ci.md')
    $problems = New-Object System.Collections.Generic.List[string]
    if (-not $ci) { return (Fail 'backend/docs/ci.md missing') }
    foreach ($pair in @(@('(?i)production data', 'no production data'), @('(?i)fork', 'fork pull requests'), @('(?i)re-?run all jobs', 're-run all jobs'), @('(?i)cancel|timed? out', 'cancelled or timed-out jobs'), @('(?i)secrets?', 'secrets'))) {
        if ($ci -notmatch $pair[0]) { $problems.Add("ci.md does not cover $($pair[1])") }
    }
    return (From-Problems $problems 'security and recovery documented')
}
Register-Check 'E2E-55-61' T6 Full 'Failure diagnostics (the exact upload paths) are useful and hold no secrets, .env or traces' 'AC3; end goal 6; T6 step 5 (local part)' {
    $clone = Ensure-Clone; $wf = Get-CloneWorkflow
    [void](Ensure-SmokeJob); [void](Ensure-BrowserJob)
    $problems = New-Object System.Collections.Generic.List[string]
    # Harness-generated values cannot cover credentials issued inside Playwright. Exercise the browser runner's
    # actual console/artifact boundary with a controlled failure as well as inspecting the job diagnostics below.
    # The wrapper truncates playwright-output.log on every start, so the file left by the job is the sweep invocation's;
    # the default invocation's copy is playwright-output-default.log (the harness, like the workflow, makes it between runs).
    $frontendDir = Join-Path $clone.Root 'frontend'
    $logs = [ordered]@{ default = (Join-Path $frontendDir 'playwright-output-default.log'); sweep = (Join-Path $frontendDir 'playwright-output.log') }
    $before = @{}
    foreach ($k in $logs.Keys) { $before[$k] = $(if (Test-Path -LiteralPath $logs[$k]) { [Convert]::ToBase64String([IO.File]::ReadAllBytes($logs[$k])) } else { $null }) }
    $privacy = Invoke-Logged 'browser-diagnostic-privacy' 'npm run test:unit -- tests/browserDiagnostics.test.ts' $frontendDir 300
    Assert-Finished $privacy 'the browser diagnostic privacy regression'
    if ($privacy.ExitCode -ne 0) { $problems.Add('the controlled browser diagnostic privacy regression failed') }
    foreach ($k in $logs.Keys) {
        $after = $(if (Test-Path -LiteralPath $logs[$k]) { [Convert]::ToBase64String([IO.File]::ReadAllBytes($logs[$k])) } else { $null })
        if ($null -eq $before[$k] -or $before[$k] -cne $after) { $problems.Add("the $k browser diagnostic artifact changed during the privacy fixture or is missing") ; continue }
        $expected = $script:Summary.counts.browserInvocations[$k]
        try {
            $artifactCounts = & (Repo 'ci/Read-BrowserSummary.ps1') -Text (Read-Text $logs[$k])
            if (-not $expected -or $artifactCounts.Passed -ne $expected.Passed -or $artifactCounts.Skipped -ne $expected.Skipped -or $artifactCounts.NotRun -ne $expected.NotRun) {
                $problems.Add("the $k browser artifact summary disagrees with that invocation's real summary")
            }
        } catch { $problems.Add("the $k browser diagnostic artifact has no unique complete summary line") }
    }
    $files = New-Object System.Collections.Generic.List[string]
    # Each expected diagnostic is required on its own: every failure-upload path, and the backend reports and the
    # Playwright output (both invocations' logs) per job; one non-empty path must not stand in for a missing one.
    # api-smoke uploads nothing (OQ9).
    $perJob = @{}
    foreach ($s in (Get-Steps $wf)) {
        if ((Get-UsesName ([string]$s.Uses)) -ne 'upload-artifact' -or [string](P $s.Step 'if') -notmatch 'failure\(\)') { continue }
        foreach ($p in (([string](P (P $s.Step 'with') 'path')) -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ })) {
            if ($p -match '(^|/)\.\.(/|$)' -or $p -match '^(/|\\|~|[A-Za-z]:)') { $problems.Add("$($s.Source): upload path $p leaves the checkout"); continue }
            $local = Join-Path $clone.Root ($p.TrimEnd('/') -replace '/', '\')
            $found = @(Get-ChildItem -Path $local -Recurse -File -Force -ErrorAction SilentlyContinue)
            if (-not $found.Count) { $problems.Add("$($s.Source): upload path $p holds no files after the local run") }
            foreach ($item in $found) { $files.Add($item.FullName) }
            $perJob[$s.Job] = [int]$perJob[$s.Job] + $found.Count
        }
    }
    foreach ($pair in @(@('backend', 'Surefire/Failsafe reports'), @('browser', 'Playwright output'))) {
        if (-not [int]$perJob[$pair[0]]) { $problems.Add("no $($pair[1]) from job $($pair[0]) to inspect") }
    }
    $red = Join-Path $script:RunDir 'cf-unit-red-reports'
    if (Test-Path -LiteralPath $red) { foreach ($item in (Get-ChildItem -LiteralPath $red -Recurse -File)) { $files.Add($item.FullName) } }
    else { $problems.Add('no red-run reports to inspect (run E2E-55-44 first)') }
    foreach ($f in $files) {
        $leaf = Split-Path -Leaf $f
        if ($leaf -match '(?i)^\.env|\.zip$|\.webm$|\.png$|^trace') { $problems.Add("forbidden diagnostic file $f") }
        if (Test-ContainsSecret (Read-Text $f)) { $problems.Add("$f contains a generated secret") }
    }
    if ((Test-Path -LiteralPath $red) -and -not @(Get-ChildItem -LiteralPath $red -Recurse -File | Where-Object { (Read-Text $_.FullName) -match 'CiProofTest' }).Count) { $problems.Add('the red-run reports do not name the failing test') }
    return (From-Problems $problems "$($files.Count) diagnostic file(s) inspected; failing test named; generated-value scan and controlled browser privacy regression executed")
}
Register-Check 'E2E-55-62' T6 Static 'GitHub: a cache-hit re-run still runs every test and migration' 'R1 proof run; T6 step 1' -Blocked { Test-EvidenceLine 'E2E-55-62' 1 @('(?i)failsafe', '(?i)cache hit|warm cache', 'migration-upgrade') }
Register-Check 'E2E-55-63' T6 Static 'GitHub: failure artifacts downloaded and inspected' 'AC3; T6 step 5' -Blocked { Test-EvidenceLine 'E2E-55-63' 1 @('(?i)artifact', '(?i)inspected', '(?i)no secret') }

# ============================ T7: sanity and non-functional ============================
# C7: every job starts at the cap; after the measuring pass timeout-minutes = clamp(ceil(2 x N), 10, 360), N being the
# job-minutes value recorded in the evidence (seconds / 60, rounded up to one decimal). The checked pass must also fit.
Register-Check 'E2E-55-64' T7 Full "Job timeouts follow the recorded measurement: clamp(ceil(2 x N), 10, $TimeoutCap) and cover this run" 'T7 step 2; T4 step 3; C7, OQ7' {
    $wf = Get-CloneWorkflow
    $problems = New-Object System.Collections.Generic.List[string]
    $measured = [ordered]@{ backend = (Ensure-BackendJob).Seconds; frontend = (Ensure-FrontendJob).Seconds; 'api-smoke' = (Ensure-SmokeJob).Seconds; browser = (Ensure-BrowserJob).Seconds; 'migration-upgrade' = (Ensure-MigrationJob).Seconds }
    $recorded = Get-JobMinutes
    if ($recorded.Problem) { $problems.Add("$($recorded.Problem) (E2E-55-08 evidence)") }
    $parts = @()
    foreach ($k in $measured.Keys) {
        $now = [Math]::Ceiling([double]$measured[$k] / 60)
        $limit = P (Get-Job $wf $k) 'timeout-minutes'
        $parts += "$k ${now}m/${limit}m"
        if ($null -eq $limit) { $problems.Add("$k has no timeout-minutes"); continue }
        if ([int]$limit -lt $now) { $problems.Add("$k took about $now min in this run but times out after $limit") }
        if ($recorded.Minutes) {
            $n = [double]$recorded.Minutes[$k]
            $want = [int][Math]::Min($TimeoutCap, [Math]::Max(10, [Math]::Ceiling(2 * $n)))
            if ([int]$limit -ne $want) { $problems.Add("$k timeout-minutes is $limit; clamp(ceil(2 x $n), 10, $TimeoutCap) = $want") }
        }
    }
    $script:Summary.timings = $measured
    return (From-Problems $problems ($parts -join ', '))
}
Register-Check 'E2E-55-65' T7 Static 'GitHub: CI job durations recorded with cold and warm caches' 'T7 step 2' -Blocked { Test-EvidenceLine 'E2E-55-65' 1 @('(?i)warm', '(?i)cold') }
# Evidence: "E2E-55-66: <run URL> linux backend-unit=N ... browser=N; windows backend-unit=N ... browser=N" (tests that ran).
Register-Check 'E2E-55-66' T7 Static 'GitHub: Linux CI and Windows local run the same per-suite test counts' 'T7 step 3 compatibility' -Blocked {
    $r = Test-EvidenceLine 'E2E-55-66' 1 @('(?i)\blinux\b', '(?i)\bwindows\b')
    if ($r.Status -ne 'PASS') { return $r }
    $joined = @(Get-EvidenceLines 'E2E-55-66')[0]
    $problems = New-Object System.Collections.Generic.List[string]
    $sides = @{}
    foreach ($os in @('linux', 'windows')) {
        $m = [regex]::Match($joined, '(?i)\b' + $os + '\b([^;]*)')
        $sides[$os] = if ($m.Success) { Get-SuiteCounts $m.Groups[1].Value } else { $null }
        if (-not $sides[$os]) { $problems.Add("no '$os $(($SuiteKeys | ForEach-Object { "$_=N" }) -join ' ')' counts (separate the two sides with ';')") }
    }
    if ($sides['linux'] -and $sides['windows']) {
        foreach ($k in $SuiteKeys) { if ($sides['linux'][$k] -ne $sides['windows'][$k]) { $problems.Add("$k differs: linux $($sides['linux'][$k]), windows $($sides['windows'][$k])") } }
        $ran = $script:Summary.counts['ran']
        if ($ran) { foreach ($k in $SuiteKeys) { if ($sides['windows'][$k] -ne $ran[$k]) { $problems.Add("windows $k=$($sides['windows'][$k]) differs from this run's $k=$($ran[$k])") } } }
    }
    return (From-Problems $problems "$($r.Detail); linux = windows: $(if ($sides['linux']) { Format-SuiteCounts $sides['linux'] })")
}

# ============================ T8: demonstrate and close ============================
Register-Check 'E2E-55-67' T8 Static 'Final revision is committed; the tested candidate is HEAD' 'T8 step 1 (one revision)' {
    $dirty = @(RepoGit status --porcelain --untracked-files=normal)
    if ($dirty.Count) { return (Fail "working tree not clean ($($dirty.Count) path(s)); commit (with authorization) and rerun with -Candidate HEAD") }
    $head = (RepoGit rev-parse HEAD); $sha = (Ensure-Candidate).Sha
    if ($sha -ne $head) { return (Fail "the tested candidate $sha is not HEAD $head; rerun with -Candidate HEAD") }
    return (Pass "HEAD $head clean and tested as the candidate")
}
Register-Check 'E2E-55-68' T8 Static 'Deferred work recorded' 'AC4 deferral; T8 step 5' {
    $file = Join-Path $TicketDir '55-deferred-work.md'
    if (-not (Test-Path -LiteralPath $file)) { return (Fail "missing $file") }
    $t = Read-Text $file
    $problems = New-Object System.Collections.Generic.List[string]
    foreach ($pair in @(@('(?i)production build|release', 'production build and release'), @('(?i)deploy', 'deployment'), @('(?i)production[- ]migration', 'manual production-migration gate'),
            @('(?i)dependabot|renovate', 'dependency update bot'), @('(?i)actionlint', 'actionlint'), @('(?i)windows[^\n]*runner|runner[^\n]*windows', 'Windows CI runner'), @('(?i)sign|attest', 'signed or attested artifacts'),
            # Plan refresh C7, C8, F5 and the header: items the story closes without.
            @('\bD13\b', 'D13 (GitHub runs refused)'), @('\b403\b', 'the 403 credential'), @('(?i)shard', 'browser sharding'),
            @('(?i)start[- ]failure|failed start|jar start', 'the api-smoke start-failure log (OQ9)'), @('(?i)demo[^\n]*(excluded|opt-in)|(excluded|opt-in)[^\n]*demo', 'opt-in demos excluded from CI'),
            @('(?i)owner[- ]confirm', 'the owner-confirmation item (closure without a GitHub run)'), @('(?i)platform-diff', 'the unchanged blocked-check rules (platform-diff: for 66/69)'))) {
        if ($t -notmatch $pair[0]) { $problems.Add("does not record $($pair[1])") }
    }
    # A job recorded above 180 min cannot meet the 2x rule within the 360 cap; that must be written down.
    $recorded = Get-JobMinutes
    if ($recorded.Minutes -and @($recorded.Minutes.Values | Where-Object { $_ -gt 180 }).Count -and $t -notmatch '(?i)single job cannot meet the 2x rule') { $problems.Add("a job was recorded above 180 min but the file lacks 'single job cannot meet the 2x rule; sharding is the owner's decision'") }
    return (From-Problems $problems 'all deferred items recorded')
}
Register-Check 'E2E-55-69' T8 Static 'GitHub: a green run on the tested SHA and base, with the local per-suite counts' 'AC1, AC5; T8 steps 1-2' -Blocked {
    # Same revision = the SHA the run actually checked out (a pull_request run tests GitHub's merge commit), tested
    # locally on a verification branch with -BaseRef set to the run's base SHA. Evidence: "E2E-55-69: <run URL> green
    # checked out <sha> base <sha> backend-unit=N backend-it=N frontend-unit=N frontend-integration=N browser=N".
    $sha = (Ensure-Candidate).Sha
    if (-not $script:BaseSha) { return (New-Result 'ERROR' "environment: -BaseRef $BaseRef did not resolve; pass the run's base SHA") }
    $r = Test-EvidenceLine 'E2E-55-69' 1 @('(?i)green|success', ('(?i)checked[- ]out ' + $sha), ('(?i)\bbase ' + $script:BaseSha))
    if ($r.Status -ne 'PASS') { return $r }
    $ci = Get-SuiteCounts (@(Get-EvidenceLines 'E2E-55-69')[0])
    if (-not $ci) { return (Fail "the evidence line lacks the CI per-suite counts: $(($SuiteKeys | ForEach-Object { "$_=N" }) -join ' ')") }
    $ran = $script:Summary.counts['ran']
    if (-not $ran) { return (NotRun 'needs the local per-suite counts of E2E-55-51 in the same run (the T8 gate at -Level Full)') }
    $problems = @($SuiteKeys | Where-Object { $ci[$_] -ne $ran[$_] } | ForEach-Object { "$_ CI $($ci[$_]) differs from local $($ran[$_])" })
    return (From-Problems $problems "$($r.Detail); CI = local: $(Format-SuiteCounts $ci)")
}
# Evidence: "E2E-55-70: enforced on dev test main; required checks backend frontend api-smoke browser migration-upgrade;
# branches must be up to date".
Register-Check 'E2E-55-70' T8 Static 'GitHub: branch protection enforces the five required checks, up to date, on dev, test and main' 'D12; T8 step 4' -Blocked {
    Test-EvidenceLine 'E2E-55-70' 0 (@('(?i)\benforced\b', '\bdev\b', '\btest\b', '\bmain\b', '(?i)up[- ]to[- ]date') + @($RequiredJobs | ForEach-Object { '(?<![\w-])' + [regex]::Escape($_) + '(?![\w-])' })) @('(?i)not (yet )?enforced')
}

# ---------------------------------------------------------------------------------------------------------------
# Selection and run
# ---------------------------------------------------------------------------------------------------------------
function Get-GateTags([string]$Tag) {
    $set = New-Object System.Collections.Generic.HashSet[string]
    $queue = New-Object System.Collections.Generic.Queue[string]
    $queue.Enqueue($Tag)
    while ($queue.Count) { $t = $queue.Dequeue(); if ($set.Add($t)) { foreach ($d in $StoryDeps[$t]) { $queue.Enqueue($d) } } }
    return @($set)
}

if ($List) {
    foreach ($c in $script:Checks) {
        $b = if ($c.Blocked) { 'manual attestation' } else { '' }
        Write-Host ('{0}  {1}  {2,-6} {3,-18} {4}' -f $c.Id, $c.Tag, $c.Level, $b, $c.Title)
    }
    foreach ($t in @('T0', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8')) {
        $tags = Get-GateTags $t
        $ids = @($script:Checks | Where-Object { $_.Tag -in $tags } | ForEach-Object { $_.Id.Substring(7) })
        Write-Host ("Gate {0} = tags {1}: {2}" -f $t, (($tags | Sort-Object) -join ','), ($ids -join ' '))
    }
    exit 0
}

$gateTags = Get-GateTags $Gate
$selected = @($script:Checks | Where-Object { $_.Tag -in $gateTags })
if ($PSBoundParameters.ContainsKey('Id')) {
    $wanted = @($Id | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ } | ForEach-Object { if ($_ -match '^\d+$') { 'E2E-55-{0:D2}' -f [int]$_ } else { $_ } })
    $known = @($script:Checks | ForEach-Object { $_.Id })
    $unknown = @($wanted | Where-Object { $_ -notin $known })
    if ($unknown.Count) { Write-Host "ERROR: unknown check ID(s): $($unknown -join ', '). Valid IDs are E2E-55-01 to E2E-55-70 (or 1 to 70); -List prints them."; exit 3 }
    $selected = @($script:Checks | Where-Object { $_.Id -in $wanted })
}
if ($selected.Count -eq 0) { Write-Host 'ERROR: no checks selected; pass -Gate or -Id with at least one check (-List prints them).'; exit 3 }
Write-Host "Ticket 55 acceptance checks: gate $Gate ($((($gateTags | Sort-Object) -join ', '))), level $Level, candidate $Candidate"
Write-Host "Repository $RepoRoot; work directory $($script:RunDir)"
# Before any check: a sanitized environment, the exclusive work directory, the one candidate every level reads, and
# the frozen base SHA.
Clear-RedirectingEnv
try { Ensure-RunDir; $cand = Ensure-Candidate }
catch {
    $msg = [string]$_.Exception.Message -replace '^(ENV|FAIL): ', ''
    Write-Host "ERROR: $msg"
    if ($script:TempRef) { [void](RepoGit update-ref -d $script:TempRef) }
    if ($script:RunDirOwned -and -not $KeepWorkDir) { Remove-RunSubdir (Join-Path $script:RunDir 'repo') }
    Restore-RedirectingEnv
    exit 3
}
$script:BaseSha = (RepoGit rev-parse --verify --quiet "$BaseRef^{commit}")
$script:Summary.baseRef = $BaseRef
$script:Summary.baseSha = $script:BaseSha
Write-Host "Candidate $($cand.Kind) $($cand.Sha); base $BaseRef = $(if ($script:BaseSha) { $script:BaseSha } else { 'unresolved' })"
$results = New-Object System.Collections.Generic.List[object]
try {
    foreach ($c in $selected) {
        if ($c.Blocked -and -not $PushAuthorized) {
            $r = New-Result 'BLOCKED' 'push not authorized: needs a GitHub Actions run (rerun with -PushAuthorized once the user allows the push and the run is recorded in the evidence)'
        }
        elseif ($LevelRank[$c.Level] -gt $LevelRank[$Level]) { $r = NotRun "needs -Level $($c.Level)" }
        else {
            try {
                $out = & $c.Body
                $r = @($out | Where-Object { $null -ne $_ -and $_.PSObject.Properties['Status'] }) | Select-Object -Last 1
                if (-not $r) { $r = New-Result 'ERROR' 'harness: the check returned no result' }
            }
            catch {
                $msg = [string]$_.Exception.Message
                if ($msg.StartsWith('FAIL: ')) { $r = Fail $msg.Substring(6) }
                elseif ($msg.StartsWith('NOTRUN: ')) { $r = NotRun $msg.Substring(8) }
                elseif ($msg.StartsWith('ENV: ')) { $r = New-Result 'ERROR' ('environment: ' + $msg.Substring(5)) }
                else { $r = New-Result 'ERROR' ("harness: $msg (line $($_.InvocationInfo.ScriptLineNumber))") }
            }
        }
        $color = @{ PASS = 'Green'; FAIL = 'Red'; ERROR = 'Magenta'; BLOCKED = 'Yellow'; NOTRUN = 'DarkGray' }[$r.Status]
        Write-Host ('[{0,-7}] {1} ({2}, {3}) {4}' -f $r.Status, $c.Id, $c.Tag, $c.Level, $c.Title) -ForegroundColor $color
        if ($r.Detail) { Write-Host ('          ' + $r.Detail) }
        $results.Add([pscustomobject]@{ id = $c.Id; tag = $c.Tag; level = $c.Level; title = $c.Title; covers = $c.Covers; status = $r.Status; detail = $r.Detail })
    }
}
finally {
    foreach ($p in $script:Background.ToArray()) { try { if (-not $p.HasExited) { Stop-Tree $p.Id } } catch { } }
    try { [void](Report-BrowserLeftovers) } catch { Write-Host "  could not check for browser-suite roles: $($_.Exception.Message)" }
    foreach ($role in $script:Roles.ToArray()) { try { Remove-RunRole $role } catch { Write-Host "  could not drop role ${role}: $($_.Exception.Message)" } }
    if ($script:TempRef) { [void](RepoGit update-ref -d $script:TempRef) }
    Restore-RedirectingEnv
    if (-not $KeepWorkDir) {
        foreach ($sub in @('repo', 'base', 'cf-migration')) { Remove-RunSubdir (Join-Path $script:RunDir $sub) }
    }
    Protect-RetainedLogs
}

$script:Summary.results = $results
Ensure-RunDir
$script:Summary.baselineCandidates = @(Write-BaselineCandidates)
Protect-Text ($script:Summary | ConvertTo-Json -Depth 6) | Set-Content -LiteralPath (Join-Path $script:RunDir 'summary.json') -Encoding UTF8
$counts = @{}
foreach ($s in @('PASS', 'FAIL', 'ERROR', 'BLOCKED', 'NOTRUN')) { $counts[$s] = @($results | Where-Object { $_.status -eq $s }).Count }
Write-Host ''
Write-Host ("Summary: {0} PASS, {1} FAIL, {2} ERROR, {3} BLOCKED, {4} NOTRUN (details: {5})" -f $counts.PASS, $counts.FAIL, $counts.ERROR, $counts.BLOCKED, $counts.NOTRUN, (Join-Path $script:RunDir 'summary.json'))
foreach ($t in @('T0', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8')) {
    if ($t -notin $gateTags) { continue }
    $mine = @($results | Where-Object { $_.tag -eq $t })
    if (-not $mine.Count) { continue }
    $state = if (@($mine | Where-Object { $_.status -eq 'FAIL' }).Count) { 'FAIL' }
    elseif (@($mine | Where-Object { $_.status -eq 'ERROR' }).Count) { 'ERROR' }
    elseif (@($mine | Where-Object { $_.status -eq 'BLOCKED' }).Count) { 'BLOCKED' }
    elseif (@($mine | Where-Object { $_.status -eq 'NOTRUN' }).Count) { 'INCOMPLETE' }
    else { 'PASS' }
    Write-Host ("  {0} checks: {1}" -f $t, $state)
}
$attested = @($results | Where-Object { $_.status -eq 'PASS' -and $_.id -in @($script:Checks | Where-Object { $_.Blocked } | ForEach-Object { $_.Id }) })
if ($attested.Count) { Write-Host "  note: $($attested.Count) PASS result(s) are manual attestations of GitHub runs ($(($attested | ForEach-Object { $_.id }) -join ', ')); a person must review the linked runs" }
if ($counts.FAIL) { exit 1 }
if ($counts.ERROR) { exit 3 }
if ($counts.BLOCKED -or $counts.NOTRUN) { exit 2 }
exit 0

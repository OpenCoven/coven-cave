param([Parameter(Mandatory)][string]$Candidate, [Parameter(Mandatory)][string]$Baseline)
$ErrorActionPreference = 'Stop'
$localState = Join-Path $env:LOCALAPPDATA 'ai.opencoven.cave'
$cacheRoot = Join-Path $localState 'sidecar-runtime'
$receipt = Join-Path $env:RUNNER_TEMP 'installer-receipt.jsonl'
$baselineDigest = '28461699281ef384901b85a7c2164b7086d0a470258ea38a786ea73ff8a94674'
$baselineArchive = 'afc6f4275d29108031059f7a6f49a2a7eee53e49c346e10a52f9876a2995af18'
function Digest([string]$path) { (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() }
function Save-Row($row) {
    $line = $row | ConvertTo-Json -Compress
    Add-Content -LiteralPath $receipt -Value $line
    Write-Host $line
}
function Install-Msi($stage,$action,$path) {
    $path = (Resolve-Path -LiteralPath $path).Path
    $log = Join-Path $env:RUNNER_TEMP "$stage-msi.log"
    $p = Start-Process msiexec.exe -ArgumentList "$action `"$path`" /quiet /norestart /L*v `"$log`"" -Wait -PassThru
    Save-Row @{stage=$stage;msi=(Digest $path);operation=$action;exitCode=$p.ExitCode}
    if ($p.ExitCode -ne 0) { Select-String -LiteralPath $log -Pattern 'Return value 3|Error [0-9]{4}' | Select-Object -Last 15; throw "$stage installer failed: $($p.ExitCode)" }
}
function Start-Installed($stage,$expectedArchive,$expectedFiles,$expectWarm) {
    $installed = Join-Path $env:ProgramFiles 'CovenCave'
    $app = @(Get-ChildItem -LiteralPath $installed -File -Filter '*.exe' | Where-Object Name -in @('app.exe','CovenCave.exe'))
    if ($app.Count -ne 1) { throw "Expected one installed executable in $installed" }
    $exe = $app[0].FullName
    $archiveDir = Join-Path $installed 'resources/server-archive'
    $mf = Join-Path $archiveDir 'manifest.json'
    $archive = Join-Path $archiveDir 'server.tar.zst'
    $manifest = Get-Content -Raw -LiteralPath $mf | ConvertFrom-Json
    $archiveHash = Digest $archive
    if ($archiveHash -ne $expectedArchive -or $manifest.archiveSha256 -ne $archiveHash -or $manifest.fileCount -ne $expectedFiles) { throw "$stage installed a different archive" }
    $key = "v$($manifest.schemaVersion)-$($manifest.payloadSha256)"
    $generation = Join-Path $cacheRoot $key
    $marker = Join-Path $generation '.complete.json'
    $before = if (Test-Path -LiteralPath $marker) { (Get-Item -LiteralPath $marker).LastWriteTimeUtc.Ticks } else { $null }
    if ($expectWarm -ne ($null -ne $before)) { throw "$stage unexpected prelaunch cache state" }
    $since = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $child = Start-Process -FilePath $exe -PassThru
    try {
        $events = Join-Path $localState 'daemon-diagnostics.jsonl'
        $deadline = (Get-Date).AddMinutes(3)
        do {
            Start-Sleep -Milliseconds 800
            if ($child.HasExited) { throw "$stage app exited with $($child.ExitCode)" }
            $recent = @(if (Test-Path $events) { Get-Content $events -Tail 120 | ForEach-Object { try { $_ | ConvertFrom-Json } catch {} } | Where-Object { $_.process.pid -eq $child.Id -and $_.timestampUnixMs -ge $since } })
            $ready = $recent | Where-Object { $_.phase -eq 'startup' -and $_.outcome -eq 'succeeded' -and $_.endpoint.classification -eq 'ready' } | Select-Object -Last 1
        } until ($ready -or (Get-Date) -gt $deadline)
        if (!$ready) { $recent | Select-Object phase,outcome,endpoint,error | ConvertTo-Json -Depth 3 | Write-Host; throw "$stage had no native startup receipt" }
        $listener = Get-NetTCPConnection -LocalPort 3020 -State Listen | Select-Object -First 1
        $node = Get-CimInstance Win32_Process -Filter "ProcessId = $($listener.OwningProcess)"
        if ($node.Name -ne 'node.exe' -or $node.CommandLine -notlike "*$key*server.mjs*" -or $node.ExecutablePath -notlike "$installed\*") { throw "$stage wrong listening sidecar or generation" }
        $saved = Get-Content -LiteralPath $marker -Raw | ConvertFrom-Json
        $after = (Get-Item $marker).LastWriteTimeUtc.Ticks
        if ($saved.treeSha256 -ne $manifest.treeSha256 -or $saved.payloadSha256 -ne $manifest.payloadSha256 -or ($expectWarm -and $after -ne $before)) { throw "$stage cache marker mismatch" }
        $row = @{stage=$stage;exe=$exe;exeSha=(Digest $exe);manifest=$mf;manifestSha=(Digest $mf);archive=$archive;archiveSha=$archiveHash;files=$manifest.fileCount;cache=$generation;beforeMarker=$before;afterMarker=$after;nativePid=$child.Id;ready=$ready.eventId;node=$node.ExecutablePath;nodePid=$node.ProcessId;port=3020}
        Save-Row $row
        return $row
    } finally {
        if (!$child.HasExited) { Stop-Process -Id $child.Id; $child.WaitForExit(10000) | Out-Null }
        $end=(Get-Date).AddSeconds(15)
        while ((Get-NetTCPConnection -LocalPort 3020 -State Listen -ErrorAction SilentlyContinue) -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 300 }
    }
}
if ((Digest $Baseline) -ne $baselineDigest) { throw 'Baseline MSI SHA-256 mismatch' }
if (Test-Path $cacheRoot) { throw 'Cold qualification requires a fresh cache root' }
$expected = Get-Content -Raw -LiteralPath (Join-Path (Split-Path $Candidate) 'candidate-manifest.json') | ConvertFrom-Json
Install-Msi 'install-candidate-clean' '/i' $Candidate
$coldNew = Start-Installed 'cold-candidate' $expected.archiveSha256 $expected.fileCount $false
$warmClean = Start-Installed 'warm-clean-candidate' $expected.archiveSha256 $expected.fileCount $true
Install-Msi 'remove-clean-candidate' '/x' $Candidate
Install-Msi 'install-baseline' '/i' $Baseline
$old = Start-Installed 'cold-baseline' $baselineArchive 8988 $false
$warmOld = Start-Installed 'warm-baseline' $baselineArchive 8988 $true
Install-Msi 'upgrade' '/i' $Candidate
$candidateMarker = Join-Path $coldNew.cache '.complete.json'
$updated = Start-Installed 'update-candidate' $expected.archiveSha256 $expected.fileCount (Test-Path $candidateMarker)
if ($updated.exeSha -eq $old.exeSha -or $updated.cache -eq $old.cache) { throw 'Upgrade did not replace both reader and generation' }
$warmNew = Start-Installed 'warm-candidate' $expected.archiveSha256 $expected.fileCount $true
Install-Msi 'remove-candidate' '/x' $Candidate
Install-Msi 'reinstall-baseline' '/i' $Baseline
$oldMarker = Join-Path $old.cache '.complete.json'
$restored = Start-Installed 'rollback-relaunch' $baselineArchive 8988 (Test-Path $oldMarker)
if ($restored.exeSha -ne $old.exeSha -or $restored.manifestSha -ne $old.manifestSha -or $restored.cache -ne $old.cache) { throw 'Rollback did not restore the baseline executable and runtime' }

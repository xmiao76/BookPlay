<#
.SYNOPSIS
Verifies a BookPlay backup and restores it to a new, isolated local folder.
.DESCRIPTION
Defaults to the latest complete live backup in DatabaseBackup. Pass a folder
to choose an older backup or a backup created with -Local. Use only backups
you trust. The original backup and the usual development database stay intact.
DatabaseBackup and LocalRestores sit beside the repository, outside Git.
Use an up-to-date Node 24 or newer and run npm ci in the repository.
Run npm run build before using -Start or -ResumePath. The app runs on
loopback with development sign-in and mock AI.
Use a private browser window and stop the server with Ctrl+C.
.EXAMPLE
.\scripts\Restore-BookPlay-Local.ps1 -Start
.EXAMPLE
.\scripts\Restore-BookPlay-Local.ps1 -BackupPath '..\DatabaseBackup\bookplay-live-20261221-120000-000'
.EXAMPLE
.\scripts\Restore-BookPlay-Local.ps1 -BackupPath 'D:\Backups\selected' -VerifyOnly
.EXAMPLE
.\scripts\Restore-BookPlay-Local.ps1 -ResumePath '..\LocalRestores\bookplay-20261221-140000-000' -Port 5190
#>
[CmdletBinding(DefaultParameterSetName = 'Restore')]
param(
    [Parameter(Position = 0, ParameterSetName = 'Restore')]
    [string]$BackupPath,
    [Parameter(ParameterSetName = 'Restore')]
    [string]$RestoreRoot,
    [Parameter(ParameterSetName = 'Restore')]
    [switch]$Start,
    [Parameter(ParameterSetName = 'Restore')]
    [switch]$VerifyOnly,
    [Parameter(Mandatory, ParameterSetName = 'Resume')]
    [string]$ResumePath,
    [ValidateRange(1024, 65535)]
    [int]$Port = 5180
)

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
if (-not $RestoreRoot) { $RestoreRoot = Join-Path (Split-Path -Parent $project) 'LocalRestores' }
if ($VerifyOnly -and $Start) { throw 'Choose either -VerifyOnly or -Start.' }
$psPath = $ExecutionContext.SessionState.Path
if ($ResumePath) {
    $arguments = @('resume', $psPath.GetUnresolvedProviderPathFromPSPath($ResumePath), $Port)
} else {
    $source = if ($BackupPath) { $psPath.GetUnresolvedProviderPathFromPSPath($BackupPath) } else { 'latest' }
    $target = $psPath.GetUnresolvedProviderPathFromPSPath($RestoreRoot)
    $action = if ($VerifyOnly) { 'verify' } else { 'restore' }
    $arguments = @($action, $source, $target)
    if ($Start) { $arguments += $Port }
}
Push-Location -LiteralPath $project
try {
    & node (Join-Path $PSScriptRoot 'BookPlay-Storage.cjs') @arguments
    if ($LASTEXITCODE -ne 0) { throw 'BookPlay local operation failed. See the message above.' }
} finally {
    Pop-Location
}

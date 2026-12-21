<#
.SYNOPSIS
Saves the live BookPlay D1 database and R2 bucket in a new timestamped folder.
.DESCRIPTION
Run during quiet hours. A live D1 export briefly blocks database requests.
Avoid uploads, deletions and cover changes until the backup finishes. Keep the
folder private. The SQL contains reader accounts, sessions and conversations.
Run npm ci in the repository with an up-to-date Node 24 or newer. For live
backups, sign in with npx wrangler login. The default DatabaseBackup folder
sits beside the repository, outside Git.
.EXAMPLE
.\scripts\Backup-BookPlay.ps1 -CheckOnly
.EXAMPLE
.\scripts\Backup-BookPlay.ps1
.EXAMPLE
.\scripts\Backup-BookPlay.ps1 -BackupRoot 'D:\Private Backups\BookPlay'
.EXAMPLE
.\scripts\Backup-BookPlay.ps1 -Local
#>
[CmdletBinding()]
param(
    [string]$BackupRoot,
    [switch]$Local,
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
if (-not $BackupRoot) { $BackupRoot = Join-Path (Split-Path -Parent $project) 'DatabaseBackup' }
$root = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($BackupRoot)
$source = if ($Local) { 'local' } else { 'live' }
$action = if ($CheckOnly) { 'check' } else { 'backup' }
Push-Location -LiteralPath $project
try {
    & node (Join-Path $PSScriptRoot 'BookPlay-Storage.cjs') $action $source $root
    if ($LASTEXITCODE -ne 0) { throw 'BookPlay backup did not complete. See the message above.' }
} finally {
    Pop-Location
}

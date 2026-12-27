param(
    [string]$OutFile = "ccn-cpd-vps-bundle.tar.gz",
    [switch]$SkipLegacyStorage
)

$ErrorActionPreference = "Stop"
$IncludeLegacyStorage = -not $SkipLegacyStorage
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $RepoRoot

$StageDir = Join-Path $env:TEMP ("ccn_vps_stage_" + [guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

try {
    Write-Host "Preparing clean VPS deployment bundle from $RepoRoot ..."

    # 1. Root config & SvelteKit source files
    $rootFiles = @(
        "Dockerfile", ".dockerignore", "package.json", "package-lock.json",
        "svelte.config.js", "vite.config.ts", "tailwind.config.js",
        "postcss.config.js", "tsconfig.json", ".npmrc"
    )
    foreach ($f in $rootFiles) {
        if (Test-Path $f) { Copy-Item $f -Destination (Join-Path $StageDir $f) -Force }
    }

    foreach ($dir in @("src", "static", "supabase")) {
        if (Test-Path $dir) {
            Copy-Item $dir -Destination (Join-Path $StageDir $dir) -Recurse -Force
        }
    }

    # 2. Docker configuration (excluding local dev .env, db volume, logs, local storage volume)
    $DockerStage = Join-Path $StageDir "docker"
    New-Item -ItemType Directory -Path $DockerStage -Force | Out-Null
    Copy-Item "docker\.env.example" -Destination $DockerStage -Force
    Copy-Item "docker\docker-compose*.yml" -Destination $DockerStage -Force
    Copy-Item "docker\README_DOCKER.md" -Destination $DockerStage -Force
    Copy-Item "docker\utils" -Destination (Join-Path $DockerStage "utils") -Recurse -Force
    Copy-Item "docker\vps" -Destination (Join-Path $DockerStage "vps") -Recurse -Force

    $VolumesStage = Join-Path $DockerStage "volumes"
    New-Item -ItemType Directory -Path $VolumesStage -Force | Out-Null
    foreach ($v in @("api", "functions", "pooler", "proxy", "realtime", "snippets")) {
        if (Test-Path "docker\volumes\$v") {
            Copy-Item "docker\volumes\$v" -Destination (Join-Path $VolumesStage $v) -Recurse -Force
        }
    }

    # Include PostgreSQL init SQL files (excluding local PGDATA in docker\volumes\db\data)
    if (Test-Path "docker\volumes\db") {
        $DbVolStage = Join-Path $VolumesStage "db"
        New-Item -ItemType Directory -Path $DbVolStage -Force | Out-Null
        Copy-Item "docker\volumes\db\*.sql" -Destination $DbVolStage -Force
        if (Test-Path "docker\volumes\db\init") {
            Copy-Item "docker\volumes\db\init" -Destination (Join-Path $DbVolStage "init") -Recurse -Force
        }
    }

    # Copy any local chat/discussion attachments already created in docker/volumes/ccn-storage
    if (Test-Path "docker\volumes\ccn-storage") {
        Copy-Item "docker\volumes\ccn-storage" -Destination (Join-Path $VolumesStage "ccn-storage") -Recurse -Force
    }

    # 3. Database extracted dumps (auth_data.sql, public.sql, storage_data.sql)
    if (Test-Path "backups\extracted") {
        New-Item -ItemType Directory -Path (Join-Path $StageDir "backups") -Force | Out-Null
        Copy-Item "backups\extracted" -Destination (Join-Path $StageDir "backups\extracted") -Recurse -Force
    }

    # 4. Optional legacy storage directory
    if ($IncludeLegacyStorage -and (Test-Path "eplynudfieaotifhorjl.storage")) {
        Copy-Item "eplynudfieaotifhorjl.storage" -Destination (Join-Path $StageDir "eplynudfieaotifhorjl.storage") -Recurse -Force
    }

    # Normalize CRLF -> LF on all Linux shell scripts & configs so bash/Caddy run cleanly on Ubuntu
    Get-ChildItem -Path $DockerStage -Recurse -Include *.sh,Caddyfile* | ForEach-Object {
        $text = [System.IO.File]::ReadAllText($_.FullName)
        $lf = $text -replace "`r`n", "`n"
        [System.IO.File]::WriteAllText($_.FullName, $lf, (New-Object System.Text.UTF8Encoding($false)))
    }

    $DestTar = Join-Path $RepoRoot $OutFile
    if (Test-Path $DestTar) { Remove-Item $DestTar -Force }
    & tar -czf $DestTar -C $StageDir .
    if ($LASTEXITCODE -ne 0) { throw "tar failed with exit code $LASTEXITCODE" }

    $sizeMb = [math]::Round((Get-Item $DestTar).Length / 1MB, 2)
    Write-Host "Bundle created: $DestTar ($sizeMb MB)"
} finally {
    Remove-Item $StageDir -Recurse -Force -ErrorAction SilentlyContinue
}

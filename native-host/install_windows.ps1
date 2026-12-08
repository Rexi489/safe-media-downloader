$ErrorActionPreference = "Stop"

$HostDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$LauncherPath = Join-Path $HostDir "host_launcher.bat"
$ManifestOut = Join-Path $HostDir "com.safemediadownloader.host.installed.json"

$ManifestObj = @{
    name = "com.safemediadownloader.host"
    description = "Hardened Native Messaging Host for Safe Media Stream Downloader (yt-dlp + ffmpeg)"
    path = $LauncherPath
    type = "stdio"
    allowed_extensions = @("safe-media-downloader@rexi489.github.io")
}

$JsonText = $ManifestObj | ConvertTo-Json -Depth 4
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($ManifestOut, $JsonText, $Utf8NoBom)

$RegPath = "HKCU:\Software\Mozilla\NativeMessagingHosts\com.safemediadownloader.host"
if (-not (Test-Path $RegPath)) {
    New-Item -Path $RegPath -Force | Out-Null
}
Set-ItemProperty -Path $RegPath -Name "(Default)" -Value $ManifestOut

Write-Host "Registered Native Messaging Host manifest at $ManifestOut"
Write-Host "Registry key updated: $RegPath"

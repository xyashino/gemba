# SHA256SUMS covers the release assets, not this script.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$releases = 'https://github.com/xyashino/genba/releases'
$asset = 'gc-windows-x64.exe'

$baseUrl = if ($env:GENBA_RELEASE_BASE_URL) {
  $env:GENBA_RELEASE_BASE_URL.TrimEnd('/')
} elseif ($env:GENBA_VERSION) {
  "$releases/download/$($env:GENBA_VERSION)"
} else {
  "$releases/latest/download"
}

$installDir = if ($env:GENBA_INSTALL_DIR) {
  $env:GENBA_INSTALL_DIR
} elseif ($env:LOCALAPPDATA) {
  Join-Path $env:LOCALAPPDATA 'genba'
} else {
  throw 'GENBA_INSTALL_DIR or LOCALAPPDATA must be set'
}

$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("genba-install-" + [System.Guid]::NewGuid().ToString('N'))
$staged = $null

try {
  New-Item -ItemType Directory -Path $tmp -Force | Out-Null

  foreach ($name in @($asset, 'SHA256SUMS')) {
    Invoke-WebRequest -Uri "$baseUrl/$name" -OutFile (Join-Path $tmp $name) -UseBasicParsing
  }

  $pattern = "^([0-9a-fA-F]{64})\s+\*?$([regex]::Escape($asset))$"
  $sumLines = @(Get-Content -LiteralPath (Join-Path $tmp 'SHA256SUMS') | Where-Object {
    $_.Trim() -match $pattern
  })
  if ($sumLines.Count -ne 1) {
    throw "SHA256SUMS has no unique entry for $asset"
  }

  $expected = ($sumLines[0].Trim() -split '\s+')[0].ToLowerInvariant()
  $downloaded = Join-Path $tmp $asset
  $actual = (Get-FileHash -LiteralPath $downloaded -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $expected) {
    throw 'checksum mismatch, nothing installed'
  }

  New-Item -ItemType Directory -Path $installDir -Force | Out-Null
  $target = Join-Path $installDir 'gc.exe'
  $staged = Join-Path $installDir ("gc.exe.new." + [System.Guid]::NewGuid().ToString('N'))
  Copy-Item -LiteralPath $downloaded -Destination $staged -Force
  Move-Item -LiteralPath $staged -Destination $target -Force
  $staged = $null

  Write-Host "installed $target"

  $normalizedInstall = [System.IO.Path]::GetFullPath($installDir).TrimEnd('\', '/')
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $entries = @()
  if ($userPath) {
    $entries = @($userPath -split ';' | Where-Object { $_.Trim() -ne '' })
  }

  $alreadyOnPath = $false
  foreach ($entry in $entries) {
    $trimmed = $entry.Trim()
    try {
      $normalizedEntry = [System.IO.Path]::GetFullPath($trimmed).TrimEnd('\', '/')
    } catch {
      $normalizedEntry = $trimmed.TrimEnd('\', '/')
    }
    if ($normalizedEntry.Equals($normalizedInstall, [System.StringComparison]::OrdinalIgnoreCase)) {
      $alreadyOnPath = $true
      break
    }
  }

  if (-not $alreadyOnPath) {
    $newPath = ($entries + $normalizedInstall) -join ';'
    [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
    if ($env:Path) {
      $env:Path = "$env:Path;$normalizedInstall"
    } else {
      $env:Path = $normalizedInstall
    }
    Write-Host "added $normalizedInstall to user PATH; open a new terminal to use gc (or gc.exe in PowerShell)"
  }
} finally {
  if ($staged -and (Test-Path -LiteralPath $staged)) {
    Remove-Item -LiteralPath $staged -Force
  }
  if (Test-Path -LiteralPath $tmp) {
    Remove-Item -LiteralPath $tmp -Recurse -Force
  }
}

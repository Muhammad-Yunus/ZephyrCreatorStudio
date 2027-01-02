<#
.SYNOPSIS
  Zephyr Creator Studio — Windows Toolchain Validator & VS Code nRF Connect Setup
.DESCRIPTION
  1. Detects existing nRF Connect SDK & Zephyr toolchains installed via the
     "nRF Connect for VS Code" extension (C:\ncs, %USERPROFILE%\ncs, other fixed
     drives, toolchains.json, VS Code settings.json, nrfutil, env vars, env.json,
     standalone Zephyr SDK, venv, and PATH).
  2. Properly validates every executable by running --version (and skips broken
     binaries or the Windows Store Python stub).
  3. When required dependencies are missing, asks the user whether to:
       - Install via VS Code nRF Connect Extension (Recommended)
       - Provide exact existing path(s) (NCS root, toolchain bundle, or binary paths)
       - Optionally run standalone CLI installation via winget (-Standalone)
       - Skip for now
  4. Writes comprehensive timestamped logs to %USERPROFILE%\.zephyr-creator-studio\install.log
     and saves strict UTF-8 (no BOM) env.json for Zephyr Creator Studio auto-discovery.

  Exit codes:
    0 = All required dependencies validated & ready
    1 = Unexpected error (check install.log)
    2 = Missing required dependencies (-CheckOnly or user skipped)
#>
param(
  [switch]$CheckOnly,
  [switch]$NonInteractive,
  [switch]$InstallVSCodeExt,
  [switch]$Standalone,
  [switch]$VerboseLogs,
  [string]$ToolchainRoot = "",
  [string]$ZephyrVersion = "v3.7.0",
  [string]$SdkVersion = "0.16.8",
  [string]$Prefix = "$env:USERPROFILE\zephyrproject"
)

$ErrorActionPreference = "Continue"
$ConfigDir = Join-Path $env:USERPROFILE ".zephyr-creator-studio"
$LogFile   = Join-Path $ConfigDir "install.log"
$EnvJson   = Join-Path $ConfigDir "env.json"

New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null

# Rotate log if > 5 MB
if (Test-Path $LogFile) {
  $len = (Get-Item $LogFile -ErrorAction SilentlyContinue).Length
  if ($len -gt 5242880) {
    Move-Item -Force $LogFile "$LogFile.old" -ErrorAction SilentlyContinue
  }
}

function Write-Log {
  param(
    [Parameter(Mandatory = $true)][string]$Level,
    [Parameter(Mandatory = $true)][string]$Message
  )
  $ts = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  $line = "[$ts] [$Level] $Message"
  try { Add-Content -Path $LogFile -Value $line -Encoding UTF8 } catch {}
  if ($Level -eq "DEBUG" -and -not $VerboseLogs) { return }
  switch ($Level) {
    "OK"    { Write-Host $line -ForegroundColor Green }
    "WARN"  { Write-Host $line -ForegroundColor Yellow }
    "ERROR" { Write-Host $line -ForegroundColor Red }
    "DEBUG" { Write-Host $line -ForegroundColor Cyan }
    default { Write-Host $line }
  }
}

function Normalize-PathInput {
  param([string]$Raw)
  if ([string]::IsNullOrWhiteSpace($Raw)) { return "" }
  $p = $Raw.Trim()
  if (($p.StartsWith('"') -and $p.EndsWith('"')) -or ($p.StartsWith("'") -and $p.EndsWith("'"))) {
    if ($p.Length -ge 2) { $p = $p.Substring(1, $p.Length - 2) }
  }
  $p = [Environment]::ExpandEnvironmentVariables($p)
  if ($p -eq "~") { $p = $env:USERPROFILE }
  elseif ($p.StartsWith("~/") -or $p.StartsWith("~\")) {
    $p = Join-Path $env:USERPROFILE $p.Substring(2)
  }
  return $p.TrimEnd('\', '/')
}

# Strip JSONC // and /* */ comments + trailing commas outside string literals
function ConvertFrom-Jsonc {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  try {
    $raw = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
    $raw = $raw.TrimStart([char]0xFEFF)
    $sb = New-Object System.Text.StringBuilder
    $inStr = $false
    $i = 0
    $n = $raw.Length
    while ($i -lt $n) {
      $ch = $raw[$i]
      if ($inStr) {
        [void]$sb.Append($ch)
        if ($ch -eq '\' -and ($i + 1) -lt $n) {
          [void]$sb.Append($raw[$i + 1])
          $i += 2
          continue
        }
        if ($ch -eq '"') { $inStr = $false }
        $i++
      } else {
        if ($ch -eq '"') {
          $inStr = $true
          [void]$sb.Append($ch)
          $i++
        } elseif ($ch -eq '/' -and ($i + 1) -lt $n -and $raw[$i + 1] -eq '/') {
          while ($i -lt $n -and $raw[$i] -ne "`n") { $i++ }
        } elseif ($ch -eq '/' -and ($i + 1) -lt $n -and $raw[$i + 1] -eq '*') {
          $i += 2
          while (($i + 1) -lt $n -and -not ($raw[$i] -eq '*' -and $raw[$i + 1] -eq '/')) { $i++ }
          $i += 2
        } else {
          [void]$sb.Append($ch)
          $i++
        }
      }
    }
    $cleaned = [regex]::Replace($sb.ToString(), ',\s*([}\]])', '$1')
    return ($cleaned | ConvertFrom-Json)
  } catch {
    Write-Log "DEBUG" "Failed to parse JSON/JSONC file ${Path}: $($_.Exception.Message)"
    return $null
  }
}

# Infer NCS toolchain bundle root from a binary or directory path (e.g. C:\ncs\toolchains\<id>\opt\bin\Scripts\west.exe -> C:\ncs\toolchains\<id>)
function Infer-NcsBundleDir {
  param([string]$CandidatePath)
  if ([string]::IsNullOrWhiteSpace($CandidatePath)) { return $null }
  $norm = $CandidatePath -replace '/', '\'
  if ($norm -match '^(?<root>.+?)[\\/](opt[\\/](bin|zephyr-sdk)|usr[\\/](local[\\/])?bin|mingw64[\\/]bin|git[\\/](cmd|bin))([\\/]|$)') {
    $root = $Matches['root']
    if (Test-Path -LiteralPath (Join-Path $root 'opt\bin') -PathType Container) {
      return $root
    }
  }
  if ((Test-Path -LiteralPath (Join-Path $norm 'opt\bin\python.exe') -PathType Leaf) -or
      (Test-Path -LiteralPath (Join-Path $norm 'opt\bin\Scripts\west.exe') -PathType Leaf)) {
    return $norm
  }
  return $null
}

# Build scoped PATH / PYTHONHOME / PYTHONPATH values for an NCS bundle (without mutating global User env vars)
function Get-BundleEnvOverrides {
  param([string]$BundleDir)
  if (-not $BundleDir -or -not (Test-Path -LiteralPath $BundleDir -PathType Container)) { return $null }
  $pathDirs = @()
  foreach ($sd in @('opt\bin', 'opt\bin\Scripts', 'mingw64\bin', 'git\cmd', 'git\bin', 'usr\local\bin', 'usr\bin', 'opt\zephyr-sdk\arm-zephyr-eabi\bin')) {
    $d = Join-Path $BundleDir $sd
    if (Test-Path -LiteralPath $d -PathType Container) { $pathDirs += $d }
  }
  $pyHome = $null
  $pyOpt = Join-Path $BundleDir 'opt\bin'
  if (Test-Path -LiteralPath (Join-Path $pyOpt 'python.exe') -PathType Leaf) {
    $pyHome = $pyOpt
  }
  $pyPathDirs = @()
  foreach ($pd in @('opt\bin\Lib', 'opt\bin\Lib\site-packages')) {
    $d = Join-Path $BundleDir $pd
    if (Test-Path -LiteralPath $d -PathType Container) { $pyPathDirs += $d }
  }
  return [pscustomobject]@{
    BundleDir  = $BundleDir
    PathDirs   = $pathDirs
    PythonHome = $pyHome
    PythonPath = if ($pyPathDirs.Count -gt 0) { $pyPathDirs -join ';' } else { $null }
  }
}

# Execute a binary safely (with scoped NCS bundle env when applicable) and return its first line if exit code is 0
function Test-BinaryExec {
  param(
    [string]$BinPath,
    [string]$VersionFlag = "--version",
    [switch]$RequirePython3,
    [string]$BundleDir = ""
  )
  if ([string]::IsNullOrWhiteSpace($BinPath)) { return $null }
  $resolved = $BinPath
  if (-not $BinPath.Contains('\') -and -not $BinPath.Contains('/')) {
    $cmd = Get-Command $BinPath -ErrorAction SilentlyContinue
    if (-not $cmd) { return $null }
    $resolved = $cmd.Source
  }
  if (-not (Test-Path -LiteralPath $resolved -PathType Leaf)) { return $null }
  # Skip Microsoft Store zero-byte Python stub on Windows
  if ($RequirePython3 -and $resolved -match '\\Microsoft\\WindowsApps\\python') {
    Write-Log "DEBUG" "Skipping Windows Store Python stub: $resolved"
    return $null
  }

  $effectiveBundle = if ($BundleDir) { $BundleDir } else { Infer-NcsBundleDir $resolved }
  $origPath = $env:PATH
  $origPyHome = $env:PYTHONHOME
  $origPyPath = $env:PYTHONPATH
  $appliedBundleEnv = $false

  try {
    if ($effectiveBundle) {
      $ovr = Get-BundleEnvOverrides $effectiveBundle
      if ($ovr) {
        if ($ovr.PathDirs.Count -gt 0) {
          $env:PATH = ($ovr.PathDirs -join ';') + ';' + $origPath
        }
        if ($ovr.PythonHome) { $env:PYTHONHOME = $ovr.PythonHome }
        if ($ovr.PythonPath) { $env:PYTHONPATH = $ovr.PythonPath }
        $appliedBundleEnv = $true
        Write-Log "DEBUG" "Applying scoped NCS bundle env for probe ($effectiveBundle): PYTHONHOME=$($env:PYTHONHOME)"
      }
    }
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "SilentlyContinue"
    $out = & $resolved $VersionFlag 2>&1 | Out-String
    $exit = $LASTEXITCODE
    $ErrorActionPreference = $prev
    if ($exit -ne 0) {
      $errSnippet = ($out -split "`r?`n" | Where-Object { $_.Trim() -ne "" } | Select-Object -Last 1)
      if ($errSnippet) { $errSnippet = $errSnippet.Trim() }
      Write-Log "DEBUG" "Binary returned exit=${exit}: $resolved$(if ($errSnippet) { " | $errSnippet" })"
      return $null
    }
    $firstLine = ($out -split "`r?`n" | Where-Object { $_.Trim() -ne "" } | Select-Object -First 1)
    if ($firstLine) { $firstLine = $firstLine.Trim() }
    if ($firstLine -and $firstLine.Length -gt 90) { $firstLine = $firstLine.Substring(0, 90) }
    if ($RequirePython3 -and $firstLine -notmatch 'Python 3') {
      Write-Log "DEBUG" "Skipping non-Python3 binary: $resolved ($firstLine)"
      return $null
    }
    return [pscustomobject]@{
      Path      = $resolved
      Version   = if ($firstLine) { $firstLine } else { "detected" }
      BundleDir = $effectiveBundle
    }
  } catch {
    Write-Log "DEBUG" "Binary probe error (${resolved}): $($_.Exception.Message)"
    return $null
  } finally {
    if ($appliedBundleEnv) {
      $env:PATH = $origPath
      $env:PYTHONHOME = $origPyHome
      $env:PYTHONPATH = $origPyPath
    }
  }
}

# Validate ZEPHYR_BASE (also accepts NCS topdir like C:\ncs\v2.7.0)
function Resolve-ZephyrBase {
  param([string]$Raw)
  $p = Normalize-PathInput $Raw
  if (-not $p) { return $null }
  if ((Test-Path -LiteralPath (Join-Path $p "CMakeLists.txt")) -and ((Test-Path -LiteralPath (Join-Path $p "kernel")) -or (Test-Path -LiteralPath (Join-Path $p "Kconfig.zephyr")))) {
    return $p
  }
  $sub = Join-Path $p "zephyr"
  if ((Test-Path -LiteralPath (Join-Path $sub "CMakeLists.txt")) -and ((Test-Path -LiteralPath (Join-Path $sub "kernel")) -or (Test-Path -LiteralPath (Join-Path $sub "Kconfig.zephyr")))) {
    return $sub
  }
  if (Test-Path -LiteralPath (Join-Path $p "CMakeLists.txt")) {
    return $p
  }
  return $null
}

function Get-ZephyrVersionString {
  param([string]$ZephyrBase)
  $verFile = Join-Path $ZephyrBase "VERSION"
  if (-not (Test-Path -LiteralPath $verFile)) { return "detected" }
  $maj = ""; $min = ""; $pat = "0"
  foreach ($line in Get-Content -LiteralPath $verFile -ErrorAction SilentlyContinue) {
    if ($line -match '^VERSION_MAJOR\s*=\s*(\d+)') { $maj = $Matches[1] }
    elseif ($line -match '^VERSION_MINOR\s*=\s*(\d+)') { $min = $Matches[1] }
    elseif ($line -match '^PATCHLEVEL\s*=\s*(\d+)') { $pat = $Matches[1] }
  }
  if ($maj -and $min) { return "v$maj.$min.$pat" }
  return "detected"
}

# Global state
$Found = [ordered]@{
  west    = $null; cmake   = $null; ninja   = $null; dtc     = $null
  python  = $null; gcc     = $null; git     = $null; gperf   = $null
}
$FoundZephyrBase = $null
$FoundSdkDir     = $null
$FoundTcBundle   = $null
$FoundNrfutil    = $null
$FoundCode       = $null
$VscodeNrfExt    = $false
$FoundJlink      = $null
$FoundNrfjprog   = $null
$Found7z         = $null
$FoundWinget     = $null

function Set-ToolIfEmpty {
  param(
    [string]$Key,
    [string]$BinPath,
    [string]$Source,
    [switch]$RequirePython3,
    [string]$BundleDir = ""
  )
  if ($null -ne $Found[$Key]) { return $false }
  $res = Test-BinaryExec -BinPath $BinPath -RequirePython3:$RequirePython3 -BundleDir $BundleDir
  if ($res) {
    $Found[$Key] = [pscustomobject]@{ Path = $res.Path; Version = $res.Version; Source = $Source }
    if ($res.BundleDir -and -not $FoundTcBundle) {
      $script:FoundTcBundle = $res.BundleDir
    }
    Write-Log "DEBUG" "FOUND ${Key} [$Source]: $($res.Path) ($($res.Version))"
    return $true
  }
  return $false
}

function Scan-NcsBundle {
  param([string]$BundleDir, [string]$SourceLabel = "ncs-toolchain")
  if (-not (Test-Path -LiteralPath $BundleDir -PathType Container)) { return }
  Write-Log "DEBUG" "Scanning NCS toolchain bundle: $BundleDir"
  $matched = $false

  $subDirs = @("opt\bin\Scripts", "opt\bin", "git\cmd", "git\bin", "mingw64\bin", "usr\local\bin", "usr\bin", "cmake\bin", "ninja\bin", "python")
  foreach ($sd in $subDirs) {
    $dir = Join-Path $BundleDir $sd
    if (-not (Test-Path -LiteralPath $dir -PathType Container)) { continue }
    if (Set-ToolIfEmpty "west"   (Join-Path $dir "west.exe")   $SourceLabel -BundleDir $BundleDir) { $matched = $true }
    if (Set-ToolIfEmpty "cmake"  (Join-Path $dir "cmake.exe")  $SourceLabel -BundleDir $BundleDir) { $matched = $true }
    if (Set-ToolIfEmpty "ninja"  (Join-Path $dir "ninja.exe")  $SourceLabel -BundleDir $BundleDir) { $matched = $true }
    if (Set-ToolIfEmpty "dtc"    (Join-Path $dir "dtc.exe")    $SourceLabel -BundleDir $BundleDir) { $matched = $true }
    if (Set-ToolIfEmpty "python" (Join-Path $dir "python.exe") $SourceLabel -RequirePython3 -BundleDir $BundleDir) { $matched = $true }
    if (Set-ToolIfEmpty "git"    (Join-Path $dir "git.exe")    $SourceLabel -BundleDir $BundleDir) { $matched = $true }
    if (Set-ToolIfEmpty "gperf"  (Join-Path $dir "gperf.exe")  $SourceLabel -BundleDir $BundleDir) { $matched = $true }
  }

  # Embedded Zephyr SDK inside NCS bundle
  $sdkCandidates = @((Join-Path $BundleDir "opt\zephyr-sdk"), (Join-Path $BundleDir "zephyr-sdk"))
  $sdkCandidates += (Get-ChildItem -LiteralPath (Join-Path $BundleDir "opt") -Directory -Filter "zephyr-sdk-*" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName)
  $sdkCandidates += (Get-ChildItem -LiteralPath $BundleDir -Directory -Filter "zephyr-sdk-*" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName)
  foreach ($sdk in $sdkCandidates) {
    if (-not $sdk) { continue }
    $gccPath = Join-Path $sdk "arm-zephyr-eabi\bin\arm-zephyr-eabi-gcc.exe"
    if (Test-Path -LiteralPath $gccPath) {
      if (-not $FoundSdkDir) {
        $script:FoundSdkDir = [pscustomobject]@{ Path = $sdk; Source = $SourceLabel; Version = (Split-Path $sdk -Leaf) }
      }
      if (Set-ToolIfEmpty "gcc" $gccPath $SourceLabel -BundleDir $BundleDir) { $matched = $true }
    }
  }
  $directGcc = Join-Path $BundleDir "arm-zephyr-eabi\bin\arm-zephyr-eabi-gcc.exe"
  if (Test-Path -LiteralPath $directGcc) {
    if (Set-ToolIfEmpty "gcc" $directGcc $SourceLabel -BundleDir $BundleDir) { $matched = $true }
  }

  if ($matched -and -not $FoundTcBundle) {
    $script:FoundTcBundle = $BundleDir
    Write-Log "OK" "Matched nRF Connect toolchain bundle [$SourceLabel]: $BundleDir"
  }
}

function Scan-CustomRoot {
  param([string]$RawRoot, [string]$SourceLabel)
  $root = Normalize-PathInput $RawRoot
  if (-not $root -or -not (Test-Path -LiteralPath $root -PathType Container)) { return }
  Write-Log "DEBUG" "Scanning root [$SourceLabel]: $root"

  # 1) Direct ZEPHYR_BASE or NCS topdir (e.g. C:\ncs\v2.7.0)
  if (-not $FoundZephyrBase) {
    $zb = Resolve-ZephyrBase $root
    if ($zb) {
      $ver = Get-ZephyrVersionString $zb
      $script:FoundZephyrBase = [pscustomobject]@{ Path = $zb; Source = $SourceLabel; Version = $ver }
      Write-Log "OK" "Found ZEPHYR_BASE [$SourceLabel]: $zb ($ver)"
    }
  }

  # 2) Direct standalone Zephyr SDK
  $directSdkGcc = Join-Path $root "arm-zephyr-eabi\bin\arm-zephyr-eabi-gcc.exe"
  if (Test-Path -LiteralPath $directSdkGcc) {
    if (-not $FoundSdkDir) {
      $script:FoundSdkDir = [pscustomobject]@{ Path = $root; Source = $SourceLabel; Version = (Split-Path $root -Leaf) }
    }
    [void](Set-ToolIfEmpty "gcc" $directSdkGcc $SourceLabel)
  }

  # 3) Direct NCS toolchain bundle
  Scan-NcsBundle $root $SourceLabel

  # 4) toolchains/ folder with toolchains.json manifest
  $tcDir = if (Test-Path -LiteralPath (Join-Path $root "toolchains") -PathType Container) { Join-Path $root "toolchains" } else { $root }
  $manifestPath = Join-Path $tcDir "toolchains.json"
  if (Test-Path -LiteralPath $manifestPath) {
    Write-Log "DEBUG" "Reading Nordic manifest: $manifestPath"
    $manifest = ConvertFrom-Jsonc $manifestPath
    if ($manifest) {
      $regs = if ($manifest -is [System.Array]) { $manifest } else { @($manifest) }
      $defaultPaths = @()
      $otherPaths = @()
      foreach ($reg in $regs) {
        $defVer = if ($reg.default_toolchain) { $reg.default_toolchain.ncs_version } else { $null }
        foreach ($tc in $reg.toolchains) {
          $bid = $tc.identifier.bundle_id
          if (-not $bid) { continue }
          $bundlePath = Join-Path $tcDir $bid
          if (Test-Path -LiteralPath $bundlePath -PathType Container) {
            if ($defVer -and ($tc.ncs_versions -contains $defVer)) { $defaultPaths += $bundlePath }
            else { $otherPaths += $bundlePath }
          }
        }
      }
      foreach ($bp in ($defaultPaths + $otherPaths | Select-Object -Unique)) {
        Scan-NcsBundle $bp "${SourceLabel}:manifest"
      }
    }
  }
  foreach ($entry in (Get-ChildItem -LiteralPath $tcDir -Directory -ErrorAction SilentlyContinue)) {
    Scan-NcsBundle $entry.FullName $SourceLabel
  }

  # 5) Versioned NCS SDK folders (v3.x / v2.x sorted newest first)
  if (-not $FoundZephyrBase) {
    $vDirs = Get-ChildItem -LiteralPath $root -Directory -Filter "v*" -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -match '^v\d+' } |
      Sort-Object Name -Descending
    foreach ($vd in $vDirs) {
      $zb = Resolve-ZephyrBase $vd.FullName
      if ($zb) {
        $ver = Get-ZephyrVersionString $zb
        $script:FoundZephyrBase = [pscustomobject]@{ Path = $zb; Source = $SourceLabel; Version = $ver }
        Write-Log "OK" "Found nRF Connect SDK ZEPHYR_BASE [$SourceLabel]: $zb ($ver)"
        break
      }
    }
  }
}

function Check-VSCodeExtension {
  $script:FoundCode = $null
  $script:VscodeNrfExt = $false
  $candidates = @(
    "code",
    "code.cmd",
    (Join-Path $env:LOCALAPPDATA "Programs\Microsoft VS Code\bin\code.cmd"),
    "C:\Program Files\Microsoft VS Code\bin\code.cmd",
    "C:\Program Files (x86)\Microsoft VS Code\bin\code.cmd"
  )
  foreach ($c in $candidates) {
    $resolved = $c
    if (-not $c.Contains('\')) {
      $cmd = Get-Command $c -ErrorAction SilentlyContinue
      if ($cmd) { $resolved = $cmd.Source } else { continue }
    }
    if (Test-Path -LiteralPath $resolved -PathType Leaf) {
      $script:FoundCode = $resolved
      break
    }
  }
  if ($FoundCode) {
    Write-Log "INFO" "Detected VS Code CLI: $FoundCode"
    $prev = $ErrorActionPreference; $ErrorActionPreference = "SilentlyContinue"
    $extList = & $FoundCode --list-extensions 2>&1 | Out-String
    $ErrorActionPreference = $prev
    if ($extList -match '(?im)^nordic-semiconductor\.nrf-connect($|-extension-pack$)') {
      $script:VscodeNrfExt = $true
      Write-Log "OK" "Detected VS Code extension: nRF Connect for VS Code"
    } else {
      Write-Log "WARN" "VS Code is installed, but 'nordic-semiconductor.nrf-connect' extension is NOT installed."
    }
  } else {
    Write-Log "WARN" "VS Code CLI ('code') not found in PATH."
  }
}

function Install-VSCodeNrfExtension {
  if (-not $FoundCode) {
    Write-Log "WARN" "VS Code CLI ('code') is not available yet."
    if ($FoundWinget -and -not $NonInteractive -and [Environment]::UserInteractive) {
      $ans = Read-Host "Install Visual Studio Code via winget? [y/N]"
      if ($ans -match '^[Yy]$') {
        Write-Log "INFO" "Installing Microsoft.VisualStudioCode via winget..."
        & $FoundWinget install -e --id Microsoft.VisualStudioCode --accept-source-agreements --accept-package-agreements | Tee-Object -FilePath $LogFile -Append
        $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
        Check-VSCodeExtension
      }
    }
    if (-not $FoundCode) {
      Write-Log "INFO" "Download VS Code from https://code.visualstudio.com/ and ensure 'Add to PATH' is checked."
      return $false
    }
  }

  Write-Log "INFO" "Installing nRF Connect for VS Code extension pack..."
  $prev = $ErrorActionPreference; $ErrorActionPreference = "SilentlyContinue"
  & $FoundCode --install-extension nordic-semiconductor.nrf-connect-extension-pack --force 2>&1 | Tee-Object -FilePath $LogFile -Append
  $exit = $LASTEXITCODE
  if ($exit -ne 0) {
    Write-Log "WARN" "Extension pack install returned exit=$exit; trying core extension..."
    & $FoundCode --install-extension nordic-semiconductor.nrf-connect --force 2>&1 | Tee-Object -FilePath $LogFile -Append
    $exit = $LASTEXITCODE
  }
  $ErrorActionPreference = $prev
  if ($exit -ne 0) {
    Write-Log "ERROR" "Failed to install nRF Connect extension in VS Code. See $LogFile."
    return $false
  }

  $script:VscodeNrfExt = $true
  Write-Log "OK" "nRF Connect for VS Code extension installed."
  Write-Host @"

------------------------------------------------------------------------------
  Next steps inside Visual Studio Code (nRF Connect Extension):
    1. Open the nRF Connect icon on the left Activity Bar (or press Ctrl+Shift+P
       and run: "nRF Connect: Open Welcome").
    2. Click "Manage Toolchains" -> "Install Toolchain" -> select v2.7.0 (or newer).
    3. Click "Manage SDKs" -> "Install SDK" -> select nRF Connect SDK v2.7.0 (or newer).
------------------------------------------------------------------------------
"@ -ForegroundColor Cyan
  return $true
}

function Invoke-Discovery {
  Write-Log "INFO" "Running multi-layer toolchain & VS Code nRF Connect SDK discovery..."

  # Layer 1: Environment variables
  if ($env:ZEPHYR_BASE) {
    $zb = Resolve-ZephyrBase $env:ZEPHYR_BASE
    if ($zb) {
      $ver = Get-ZephyrVersionString $zb
      $script:FoundZephyrBase = [pscustomobject]@{ Path = $zb; Source = "env:ZEPHYR_BASE"; Version = $ver }
      Write-Log "OK" "Found ZEPHYR_BASE [env]: $zb ($ver)"
    } else {
      Write-Log "WARN" "ZEPHYR_BASE env var is set but invalid: $($env:ZEPHYR_BASE)"
    }
  }
  if ($env:ZEPHYR_SDK_INSTALL_DIR -and (Test-Path -LiteralPath (Join-Path $env:ZEPHYR_SDK_INSTALL_DIR "arm-zephyr-eabi\bin\arm-zephyr-eabi-gcc.exe"))) {
    $script:FoundSdkDir = [pscustomobject]@{ Path = $env:ZEPHYR_SDK_INSTALL_DIR; Source = "env:ZEPHYR_SDK_INSTALL_DIR"; Version = (Split-Path $env:ZEPHYR_SDK_INSTALL_DIR -Leaf) }
    [void](Set-ToolIfEmpty "gcc" (Join-Path $env:ZEPHYR_SDK_INSTALL_DIR "arm-zephyr-eabi\bin\arm-zephyr-eabi-gcc.exe") "env:ZEPHYR_SDK_INSTALL_DIR")
  }

  # Layer 2: Explicit -ToolchainRoot parameter
  if ($ToolchainRoot) {
    Scan-CustomRoot $ToolchainRoot "cli:-ToolchainRoot"
  }

  # Layer 3: Existing env.json
  if (Test-Path -LiteralPath $EnvJson) {
    Write-Log "DEBUG" "Checking existing config: $EnvJson"
    $saved = ConvertFrom-Jsonc $EnvJson
    if ($saved) {
      if ($saved.zephyrBase -and -not $FoundZephyrBase) {
        $zb = Resolve-ZephyrBase $saved.zephyrBase
        if ($zb) { $script:FoundZephyrBase = [pscustomobject]@{ Path = $zb; Source = "env.json"; Version = (Get-ZephyrVersionString $zb) } }
      }
      if ($saved.zephyrSdkDir -and -not $FoundSdkDir -and (Test-Path -LiteralPath (Join-Path $saved.zephyrSdkDir "arm-zephyr-eabi\bin\arm-zephyr-eabi-gcc.exe"))) {
        $script:FoundSdkDir = [pscustomobject]@{ Path = $saved.zephyrSdkDir; Source = "env.json"; Version = (Split-Path $saved.zephyrSdkDir -Leaf) }
      }
      if ($saved.toolchainBundleDir) { Scan-NcsBundle $saved.toolchainBundleDir "env.json" }
      if ($saved.westPath)   { [void](Set-ToolIfEmpty "west"   $saved.westPath   "env.json") }
      if ($saved.cmakePath)  { [void](Set-ToolIfEmpty "cmake"  $saved.cmakePath  "env.json") }
      if ($saved.ninjaPath)  { [void](Set-ToolIfEmpty "ninja"  $saved.ninjaPath  "env.json") }
      if ($saved.dtcPath)    { [void](Set-ToolIfEmpty "dtc"    $saved.dtcPath    "env.json") }
      if ($saved.pythonPath) { [void](Set-ToolIfEmpty "python" $saved.pythonPath "env.json" -RequirePython3) }
      if ($saved.gccPath)    { [void](Set-ToolIfEmpty "gcc"    $saved.gccPath    "env.json") }
      if ($saved.gitPath)    { [void](Set-ToolIfEmpty "git"    $saved.gitPath    "env.json") }
      if ($saved.gperfPath)  { [void](Set-ToolIfEmpty "gperf"  $saved.gperfPath  "env.json") }
    }
  }

  # Layer 4: VS Code settings.json (Code, Insiders, VSCodium, workspace .vscode)
  $settingsFiles = @(
    (Join-Path (Get-Location).Path ".vscode\settings.json"),
    (Join-Path $env:APPDATA "Code\User\settings.json"),
    (Join-Path $env:APPDATA "Code - Insiders\User\settings.json"),
    (Join-Path $env:APPDATA "VSCodium\User\settings.json")
  )
  foreach ($sf in $settingsFiles) {
    if (-not (Test-Path -LiteralPath $sf)) { continue }
    Write-Log "DEBUG" "Parsing VS Code settings: $sf"
    $json = ConvertFrom-Jsonc $sf
    if (-not $json) { continue }
    foreach ($key in @("nrf-connect.topdir", "nrf-connect.toolchain.path", "nrf-connect.sdkManager.home")) {
      $val = $json.PSObject.Properties[$key].Value
      if ($val -is [string] -and $val.Trim() -and $val.Trim().ToUpper() -ne "PATH") {
        Write-Log "DEBUG" "  VS Code $key = $val"
        Scan-CustomRoot $val "vscode-settings"
      }
    }
    $nuHome = $json.PSObject.Properties["nrf-connect.nrfutil.home"].Value
    if ($nuHome -is [string] -and $nuHome.Trim()) {
      $cand = Join-Path $nuHome.Trim() "bin\nrfutil.exe"
      if (-not $FoundNrfutil -and (Test-Path -LiteralPath $cand)) {
        $script:FoundNrfutil = $cand
      }
    }
  }

  # Layer 5: nrfutil CLI (discovers custom install-dir configured in VS Code / nrfutil)
  $nrfutilCands = @(
    "nrfutil.exe",
    "nrfutil",
    (Join-Path $env:USERPROFILE ".nrfutil\bin\nrfutil.exe"),
    (Join-Path $env:LOCALAPPDATA "nordic\nrfutil\bin\nrfutil.exe"),
    "C:\nordic\nrfutil.exe",
    "C:\nrfutil\nrfutil.exe"
  )
  foreach ($nc in $nrfutilCands) {
    if ($FoundNrfutil) { break }
    $res = Test-BinaryExec -BinPath $nc
    if ($res) {
      $script:FoundNrfutil = $res.Path
      Write-Log "OK" "Found nrfutil: $($res.Path) ($($res.Version))"
    }
  }
  if ($FoundNrfutil) {
    foreach ($subCmd in @("toolchain-manager", "sdk-manager")) {
      $prev = $ErrorActionPreference; $ErrorActionPreference = "SilentlyContinue"
      $out = & $FoundNrfutil $subCmd config --show 2>&1 | Out-String
      $ErrorActionPreference = $prev
      if ($out -match '(?m)^\s*install-dir\s*=\s*(.+)$') {
        $dir = $Matches[1].Trim()
        if ($dir -and (Test-Path -LiteralPath $dir -PathType Container)) {
          Write-Log "DEBUG" "nrfutil $subCmd install-dir: $dir"
          Scan-CustomRoot $dir "nrfutil-$subCmd"
        }
      }
    }
  }

  # Layer 6: Default VS Code / nRF Connect SDK directories across C:\ncs, %USERPROFILE%\ncs, and other fixed drives
  $ncsRoots = @("C:\ncs", (Join-Path $env:USERPROFILE "ncs"))
  try {
    foreach ($d in [System.IO.DriveInfo]::GetDrives()) {
      if ($d.DriveType -eq [System.IO.DriveType]::Fixed -and $d.IsReady) {
        $cand = Join-Path $d.Name "ncs"
        if ($ncsRoots -notcontains $cand) { $ncsRoots += $cand }
      }
    }
  } catch {}
  foreach ($nr in $ncsRoots) {
    if (Test-Path -LiteralPath $nr -PathType Container) {
      Scan-CustomRoot $nr "ncs-default"
    }
  }

  # Layer 7: Standalone Zephyr workspace & SDK directories
  $standaloneRoots = @((Join-Path $Prefix "zephyr"), (Join-Path $env:USERPROFILE "zephyrproject\zephyr"))
  foreach ($sr in $standaloneRoots) {
    if (-not $FoundZephyrBase) {
      $zb = Resolve-ZephyrBase $sr
      if ($zb) {
        $script:FoundZephyrBase = [pscustomobject]@{ Path = $zb; Source = "standalone-workspace"; Version = (Get-ZephyrVersionString $zb) }
        Write-Log "OK" "Found standalone ZEPHYR_BASE: $zb"
      }
    }
  }
  foreach ($base in @($env:USERPROFILE, "C:\", "C:\Program Files")) {
    if (-not (Test-Path -LiteralPath $base)) { continue }
    foreach ($sd in (Get-ChildItem -LiteralPath $base -Directory -Filter "zephyr-sdk-*" -ErrorAction SilentlyContinue)) {
      $gcc = Join-Path $sd.FullName "arm-zephyr-eabi\bin\arm-zephyr-eabi-gcc.exe"
      if (Test-Path -LiteralPath $gcc) {
        if (-not $FoundSdkDir) { $script:FoundSdkDir = [pscustomobject]@{ Path = $sd.FullName; Source = "standalone-sdk"; Version = $sd.Name } }
        [void](Set-ToolIfEmpty "gcc" $gcc "standalone-sdk")
      }
    }
  }

  # Layer 8: venv & system PATH
  foreach ($vwest in @((Join-Path $Prefix ".venv\Scripts\west.exe"), (Join-Path $env:USERPROFILE "zephyrproject\.venv\Scripts\west.exe"))) {
    [void](Set-ToolIfEmpty "west" $vwest "venv-local")
  }
  [void](Set-ToolIfEmpty "west"   "west"                    "PATH")
  [void](Set-ToolIfEmpty "cmake"  "cmake"                   "PATH")
  [void](Set-ToolIfEmpty "ninja"  "ninja"                   "PATH")
  [void](Set-ToolIfEmpty "dtc"    "dtc"                     "PATH")
  [void](Set-ToolIfEmpty "python" "python"                  "PATH" -RequirePython3)
  [void](Set-ToolIfEmpty "python" "py"                      "PATH" -RequirePython3)
  [void](Set-ToolIfEmpty "gcc"    "arm-zephyr-eabi-gcc"     "PATH")
  [void](Set-ToolIfEmpty "git"    "git"                     "PATH")
  [void](Set-ToolIfEmpty "gperf"  "gperf"                   "PATH")

  # Optional tools
  $script:FoundWinget = (Test-BinaryExec -BinPath "winget.exe" -VersionFlag "--version").Path
  $script:Found7z = (Test-BinaryExec -BinPath "7z.exe" -VersionFlag "-h").Path
  if (-not $Found7z -and (Test-Path "C:\Program Files\7-Zip\7z.exe")) { $script:Found7z = "C:\Program Files\7-Zip\7z.exe" }
  foreach ($jl in @("JLink.exe", "C:\Program Files\SEGGER\JLink\JLink.exe", "C:\Program Files (x86)\SEGGER\JLink\JLink.exe")) {
    $r = if ($jl.Contains('\')) { if (Test-Path -LiteralPath $jl) { $jl } else { $null } } else { (Get-Command $jl -ErrorAction SilentlyContinue).Source }
    if ($r) { $script:FoundJlink = $r; break }
  }
  foreach ($nj in @("nrfjprog.exe", "C:\Program Files\Nordic Semiconductor\nrf-command-line-tools\bin\nrfjprog.exe")) {
    $r = if ($nj.Contains('\')) { if (Test-Path -LiteralPath $nj) { $nj } else { $null } } else { (Get-Command $nj -ErrorAction SilentlyContinue).Source }
    if ($r) { $script:FoundNrfjprog = $r; break }
  }
}

function Get-MissingRequired {
  $miss = @()
  foreach ($k in @("west", "cmake", "ninja", "dtc", "python", "gcc")) {
    if ($null -eq $Found[$k]) { $miss += $(if ($k -eq "gcc") { "arm-zephyr-eabi-gcc" } else { $k }) }
  }
  if ($null -eq $FoundZephyrBase) { $miss += "ZEPHYR_BASE" }
  return $miss
}

function Prompt-CustomPaths {
  Write-Host "`n[?] Provide an existing nRF Connect SDK / Zephyr path." -ForegroundColor Cyan
  Write-Host "    Tip: Enter your NCS root (e.g. C:\ncs), a toolchain bundle folder,"
  Write-Host "         or leave blank to specify individual tool paths."
  $root = Normalize-PathInput (Read-Host "NCS / Toolchain root path (blank for individual prompts)")
  if ($root) {
    if (Test-Path -LiteralPath $root -PathType Container) {
      Scan-CustomRoot $root "custom"
    } else {
      Write-Log "ERROR" "Directory does not exist: $root"
    }
  }

  $toolPrompts = @(
    @{ Key = "west";   Exe = "west.exe";                 Label = "west.exe" },
    @{ Key = "cmake";  Exe = "cmake.exe";                Label = "cmake.exe" },
    @{ Key = "ninja";  Exe = "ninja.exe";                Label = "ninja.exe" },
    @{ Key = "dtc";    Exe = "dtc.exe";                  Label = "dtc.exe" },
    @{ Key = "python"; Exe = "python.exe";               Label = "python.exe (3.x)" }
  )
  foreach ($tp in $toolPrompts) {
    if ($null -ne $Found[$tp.Key]) { continue }
    $p = Normalize-PathInput (Read-Host "Path to $($tp.Label) (or folder; blank to skip)")
    if (-not $p) { continue }
    if (Test-Path -LiteralPath $p -PathType Container) { $p = Join-Path $p $tp.Exe }
    $ok = Set-ToolIfEmpty $tp.Key $p "custom" -RequirePython3:($tp.Key -eq "python")
    if (-not $ok) { Write-Log "ERROR" "Invalid executable for $($tp.Key): $p" }
  }

  if (-not $FoundZephyrBase) {
    $p = Normalize-PathInput (Read-Host "Path to ZEPHYR_BASE or NCS topdir (e.g. C:\ncs\v2.7.0)")
    if ($p) {
      $zb = Resolve-ZephyrBase $p
      if ($zb) {
        $script:FoundZephyrBase = [pscustomobject]@{ Path = $zb; Source = "custom"; Version = (Get-ZephyrVersionString $zb) }
        Write-Log "OK" "Validated ZEPHYR_BASE: $zb"
      } else {
        Write-Log "ERROR" "Invalid ZEPHYR_BASE (CMakeLists.txt not found): $p"
      }
    }
  }

  if (-not $Found["gcc"] -or -not $FoundSdkDir) {
    $p = Normalize-PathInput (Read-Host "Path to Zephyr SDK folder or arm-zephyr-eabi-gcc.exe")
    if ($p) {
      if (Test-Path -LiteralPath $p -PathType Leaf) {
        if (-not (Set-ToolIfEmpty "gcc" $p "custom")) { Write-Log "ERROR" "Invalid gcc executable: $p" }
      } elseif (Test-Path -LiteralPath (Join-Path $p "arm-zephyr-eabi\bin\arm-zephyr-eabi-gcc.exe")) {
        $script:FoundSdkDir = [pscustomobject]@{ Path = $p; Source = "custom"; Version = (Split-Path $p -Leaf) }
        [void](Set-ToolIfEmpty "gcc" (Join-Path $p "arm-zephyr-eabi\bin\arm-zephyr-eabi-gcc.exe") "custom")
      } elseif (Test-Path -LiteralPath (Join-Path $p "opt\zephyr-sdk\arm-zephyr-eabi\bin\arm-zephyr-eabi-gcc.exe")) {
        $sdk = Join-Path $p "opt\zephyr-sdk"
        $script:FoundSdkDir = [pscustomobject]@{ Path = $sdk; Source = "custom"; Version = "zephyr-sdk" }
        [void](Set-ToolIfEmpty "gcc" (Join-Path $sdk "arm-zephyr-eabi\bin\arm-zephyr-eabi-gcc.exe") "custom")
      } else {
        Write-Log "ERROR" "Could not find arm-zephyr-eabi-gcc.exe inside: $p"
      }
    }
  }
}

function Install-StandaloneCli {
  Write-Log "INFO" "Starting standalone Windows CLI installation (-Standalone)..."
  if (-not $FoundWinget) {
    Write-Log "ERROR" "winget is not available. Please install via VS Code nRF Connect Extension instead."
    return
  }
  $pkgs = @(
    @{ Key = "git";    Id = "Git.Git" },
    @{ Key = "cmake";  Id = "Kitware.CMake" },
    @{ Key = "ninja";  Id = "Ninja-build.Ninja" },
    @{ Key = "python"; Id = "Python.Python.3.12" },
    @{ Key = "dtc";    Id = "oss-winget.dtc" }
  )
  foreach ($pk in $pkgs) {
    if ($null -ne $Found[$pk.Key]) { continue }
    Write-Log "INFO" "Installing $($pk.Id) via winget..."
    & $FoundWinget install -e --id $pk.Id --accept-source-agreements --accept-package-agreements | Tee-Object -FilePath $LogFile -Append
    if ($LASTEXITCODE -ne 0) { Write-Log "WARN" "winget returned exit=$LASTEXITCODE for $($pk.Id)" }
  }
  if (-not $Found7z) {
    & $FoundWinget install -e --id 7zip.7zip --accept-source-agreements --accept-package-agreements | Tee-Object -FilePath $LogFile -Append
  }
  $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
  Invoke-Discovery

  $venvDir = Join-Path $Prefix ".venv"
  if (-not $Found["west"] -and $Found["python"]) {
    New-Item -ItemType Directory -Force -Path $Prefix | Out-Null
    & $Found["python"].Path -m venv $venvDir
    if ($LASTEXITCODE -eq 0) {
      & (Join-Path $venvDir "Scripts\pip.exe") install --upgrade pip west | Tee-Object -FilePath $LogFile -Append
      [void](Set-ToolIfEmpty "west" (Join-Path $venvDir "Scripts\west.exe") "venv")
    }
  }

  if (-not $FoundZephyrBase -and $Found["west"]) {
    New-Item -ItemType Directory -Force -Path $Prefix | Out-Null
    if (-not (Test-Path (Join-Path $Prefix ".west"))) {
      & $Found["west"].Path init --mr $ZephyrVersion $Prefix | Tee-Object -FilePath $LogFile -Append
    }
    Push-Location $Prefix
    try {
      & $Found["west"].Path update | Tee-Object -FilePath $LogFile -Append
    } finally {
      Pop-Location
    }
    $pipExe = Join-Path $venvDir "Scripts\pip.exe"
    $reqTxt = Join-Path $Prefix "zephyr\scripts\requirements.txt"
    if ((Test-Path $pipExe) -and (Test-Path $reqTxt)) {
      & $pipExe install -r $reqTxt | Tee-Object -FilePath $LogFile -Append
    }
  }

  if (-not $Found["gcc"] -and $Found7z) {
    $archive = Join-Path $env:TEMP "zephyr-sdk-${SdkVersion}_windows-x86_64_minimal.7z"
    $url = "https://github.com/zephyrproject-rtos/sdk-ng/releases/download/v$SdkVersion/zephyr-sdk-${SdkVersion}_windows-x86_64_minimal.7z"
    Write-Log "INFO" "Downloading $url ..."
    try {
      Invoke-WebRequest -Uri $url -OutFile $archive -UseBasicParsing
      & $Found7z x $archive "-o$env:USERPROFILE" -y | Tee-Object -FilePath $LogFile -Append
      if ($LASTEXITCODE -eq 0) {
        $targetSdk = Join-Path $env:USERPROFILE "zephyr-sdk-$SdkVersion"
        if (Test-Path $targetSdk) {
          Push-Location $targetSdk
          try {
            & .\setup.cmd /t arm-zephyr-eabi /c | Tee-Object -FilePath $LogFile -Append
          } finally {
            Pop-Location
          }
        }
      }
    } catch {
      Write-Log "ERROR" "Failed to download/extract Zephyr SDK: $($_.Exception.Message)"
    } finally {
      if (Test-Path $archive) { Remove-Item $archive -Force -ErrorAction SilentlyContinue }
    }
  }
  Invoke-Discovery
}

# ==============================================================================
# Main Entry
# ==============================================================================
try {
  Write-Log "INFO" "=================================================================="
  Write-Log "INFO" "Zephyr Creator Studio Windows Setup (Arch=$env:PROCESSOR_ARCHITECTURE, Target=nRF52840 ProMicro)"
  Write-Log "INFO" "Mode: CheckOnly=$CheckOnly, NonInteractive=$NonInteractive, Standalone=$Standalone"
  Write-Log "INFO" "Log file: $LogFile"
  Write-Log "INFO" "=================================================================="

  # Free disk space check (>= 10 GB)
  try {
    $rootDrive = [System.IO.Path]::GetPathRoot($env:USERPROFILE)
    $di = [System.IO.DriveInfo]::new($rootDrive)
    $freeGb = [math]::Round($di.AvailableFreeSpace / 1GB, 1)
    if ($freeGb -lt 10) {
      Write-Log "WARN" "Only $freeGb GB free on $rootDrive. Zephyr / nRF Connect SDK typically needs 10-12 GB."
    } else {
      Write-Log "OK" "Disk space check passed ($freeGb GB free on $rootDrive)."
    }
  } catch {}

  Check-VSCodeExtension
  if ($InstallVSCodeExt) {
    $ok = Install-VSCodeNrfExtension
    exit $(if ($ok) { 0 } else { 1 })
  }

  Invoke-Discovery
  $Missing = Get-MissingRequired

  if ($Missing.Count -gt 0 -and -not $CheckOnly) {
    if ($Standalone -and $NonInteractive) {
      Install-StandaloneCli
      $Missing = Get-MissingRequired
    } elseif (-not $NonInteractive -and [Environment]::UserInteractive) {
      Write-Host "`n[!] Missing required Zephyr / nRF Connect SDK dependencies: $($Missing -join ', ')" -ForegroundColor Yellow
      Write-Host "    How would you like to proceed?"
      Write-Host "      1) Install via VS Code nRF Connect Extension (Recommended)"
      Write-Host "      2) Provide exact existing path(s) (NCS root / toolchain bundle / custom binary)"
      Write-Host "      3) Standalone CLI install (winget + west + Zephyr SDK)"
      Write-Host "      4) Skip for now"
      $choice = Read-Host "Choose [1/2/3/4]"
      switch ($choice) {
        "1" {
          [void](Install-VSCodeNrfExtension)
          $doneAns = Read-Host "Press Enter once you finish installing Toolchain & SDK in VS Code to re-scan (or type 'q' to exit)"
          if ($doneAns -ne "q" -and $doneAns -ne "Q") {
            Invoke-Discovery
            $Missing = Get-MissingRequired
          }
        }
        "2" {
          Prompt-CustomPaths
          $Missing = Get-MissingRequired
        }
        "3" {
          Install-StandaloneCli
          $Missing = Get-MissingRequired
        }
        default {
          Write-Log "INFO" "User chose to skip missing dependency installation."
        }
      }
    } else {
      Write-Log "WARN" "Non-interactive session with missing deps: $($Missing -join ', '). Pass -ToolchainRoot <dir> or run interactively."
    }
  }

  # Persist strict UTF-8 WITHOUT BOM so Node.js JSON.parse() always succeeds
  if (-not $CheckOnly) {
    $bundleEnv = if ($FoundTcBundle) { Get-BundleEnvOverrides $FoundTcBundle } else { $null }
    $cfgObj = [ordered]@{
      zephyrBase               = if ($FoundZephyrBase) { $FoundZephyrBase.Path } else { "" }
      zephyrSdkDir             = if ($FoundSdkDir) { $FoundSdkDir.Path } else { "" }
      toolchainBundleDir       = if ($FoundTcBundle) { $FoundTcBundle } else { "" }
      pythonHome               = if ($bundleEnv -and $bundleEnv.PythonHome) { $bundleEnv.PythonHome } else { "" }
      pythonPathEnv            = if ($bundleEnv -and $bundleEnv.PythonPath) { $bundleEnv.PythonPath } else { "" }
      westPath                 = if ($Found["west"]) { $Found["west"].Path } else { "" }
      cmakePath                = if ($Found["cmake"]) { $Found["cmake"].Path } else { "" }
      ninjaPath                = if ($Found["ninja"]) { $Found["ninja"].Path } else { "" }
      dtcPath                  = if ($Found["dtc"]) { $Found["dtc"].Path } else { "" }
      pythonPath               = if ($Found["python"]) { $Found["python"].Path } else { "" }
      gccPath                  = if ($Found["gcc"]) { $Found["gcc"].Path } else { "" }
      gitPath                  = if ($Found["git"]) { $Found["git"].Path } else { "" }
      gperfPath                = if ($Found["gperf"]) { $Found["gperf"].Path } else { "" }
      nrfutilPath              = if ($FoundNrfutil) { $FoundNrfutil } else { "" }
      jlinkPath                = if ($FoundJlink) { $FoundJlink } else { "" }
      nrfjprogPath             = if ($FoundNrfjprog) { $FoundNrfjprog } else { "" }
      vscodeExtensionInstalled = $VscodeNrfExt
      source                   = if ($Found["west"]) { $Found["west"].Source } elseif ($FoundZephyrBase) { $FoundZephyrBase.Source } else { "none" }
      checkedAt                = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    }
    $jsonText = $cfgObj | ConvertTo-Json -Depth 3
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($EnvJson, $jsonText, $utf8NoBom)

    if ($FoundZephyrBase -and (Test-Path -LiteralPath $FoundZephyrBase.Path)) {
      [System.Environment]::SetEnvironmentVariable("ZEPHYR_BASE", $FoundZephyrBase.Path, "User")
    }
    if ($FoundSdkDir -and (Test-Path -LiteralPath $FoundSdkDir.Path)) {
      [System.Environment]::SetEnvironmentVariable("ZEPHYR_SDK_INSTALL_DIR", $FoundSdkDir.Path, "User")
    }
    Write-Log "OK" "Saved UTF-8 (no BOM) config to $EnvJson"
  }

  # Final Verification Summary
  Write-Log "INFO" "================ Final Verification Summary ================"
  foreach ($item in @(
    @{ Label = "west";                Val = $Found["west"] },
    @{ Label = "cmake";               Val = $Found["cmake"] },
    @{ Label = "ninja";               Val = $Found["ninja"] },
    @{ Label = "dtc";                 Val = $Found["dtc"] },
    @{ Label = "python";              Val = $Found["python"] },
    @{ Label = "arm-zephyr-eabi-gcc"; Val = $Found["gcc"] },
    @{ Label = "ZEPHYR_BASE";         Val = $FoundZephyrBase }
  )) {
    if ($item.Val) {
      Write-Log "OK" ("{0,-20} : {1}  [{2}]  {3}" -f $item.Label, $item.Val.Path, $item.Val.Source, $item.Val.Version)
    } else {
      Write-Log "WARN" ("{0,-20} : MISSING" -f $item.Label)
    }
  }
  Write-Log "INFO" ("{0,-20} : {1}" -f "ZEPHYR_SDK_DIR", $(if ($FoundSdkDir) { $FoundSdkDir.Path } else { "not set" }))
  Write-Log "INFO" ("{0,-20} : {1}" -f "NCS Toolchain Bundle", $(if ($FoundTcBundle) { $FoundTcBundle } else { "not used" }))
  Write-Log "INFO" ("{0,-20} : {1}" -f "git (optional)", $(if ($Found["git"]) { $Found["git"].Path } else { "missing" }))
  Write-Log "INFO" ("{0,-20} : {1}" -f "gperf (optional)", $(if ($Found["gperf"]) { $Found["gperf"].Path } else { "missing" }))
  Write-Log "INFO" ("{0,-20} : {1}" -f "nrfutil (optional)", $(if ($FoundNrfutil) { $FoundNrfutil } else { "missing" }))
  Write-Log "INFO" ("{0,-20} : {1}" -f "VS Code nRF Ext", $(if ($VscodeNrfExt) { "installed" } else { "not detected" }))
  Write-Log "INFO" ("{0,-20} : {1}" -f "JLink.exe (optional)", $(if ($FoundJlink) { $FoundJlink } else { "missing" }))
  Write-Log "INFO" ("{0,-20} : {1}" -f "nrfjprog (optional)", $(if ($FoundNrfjprog) { $FoundNrfjprog } else { "missing" }))
  Write-Log "INFO" ("{0,-20} : {1}" -f "Log file", $LogFile)

  if ($Missing.Count -eq 0) {
    Write-Log "OK" "All required Zephyr / nRF Connect SDK dependencies are verified and ready."
    exit 0
  } else {
    Write-Log "WARN" "Still missing required dependencies: $($Missing -join ', ')"
    Write-Log "INFO" "Recommended fix: Install 'nRF Connect for VS Code Extension Pack' in VS Code, install Toolchain + SDK, then re-run this script."
    exit 2
  }
} catch {
  Write-Log "ERROR" "Unhandled error: $($_.Exception.Message) at line $($_.InvocationInfo.ScriptLineNumber). Check $LogFile."
  exit 1
}

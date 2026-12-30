<#
.SYNOPSIS
  Zephyr Creator Studio — Windows Toolchain Verification & Setup Script
.DESCRIPTION
  Checks Python, Git, CMake, Ninja, dtc, 7-Zip, west, ZEPHYR_BASE, and Zephyr SDK.
  Prompts interactively to auto-install, supply an existing custom path, or skip.
  Writes structured logs and saves validated paths to %USERPROFILE%\.zephyr-creator-studio\env.json
#>
param(
  [switch]$CheckOnly,
  [switch]$NonInteractive,
  [string]$ZephyrVersion = "v3.7.0",
  [string]$SdkVersion = "0.16.8",
  [string]$Prefix = "$env:USERPROFILE\zephyrproject"
)

$ErrorActionPreference = "Stop"
$ConfigDir = "$env:USERPROFILE\.zephyr-creator-studio"
$LogFile = "$ConfigDir\install.log"
$EnvJson = "$ConfigDir\env.json"

New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null

function Write-Log {
  param([string]$Level, [string]$Message)
  $ts = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  $line = "[$ts] [$Level] $Message"
  Add-Content -Path $LogFile -Value $line
  switch ($Level) {
    "OK"    { Write-Host $line -ForegroundColor Green }
    "WARN"  { Write-Host $line -ForegroundColor Yellow }
    "ERROR" { Write-Host $line -ForegroundColor Red }
    default { Write-Host $line }
  }
}

function Prompt-Missing {
  param([string]$Label, [string]$InstallDesc)
  if ($CheckOnly) { return "skip" }
  if ($NonInteractive) { return "install" }
  Write-Host "`n[?] Missing required dependency: $Label" -ForegroundColor Cyan
  Write-Host "    1) Auto-install ($InstallDesc)"
  Write-Host "    2) Provide existing custom installation path"
  Write-Host "    3) Skip for now"
  $choice = Read-Host "Choose [1/2/3]"
  switch ($choice) {
    "1" { return "install" }
    "2" { return "custom" }
    default { return "skip" }
  }
}

function Find-Binary {
  param([string]$Name)
  $cmd = Get-Command $Name -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}

Write-Log "INFO" "Zephyr Creator Studio Windows Setup starting (Target=nRF52840 ProMicro)"
Write-Log "INFO" "Log file: $LogFile"

# Free disk space check (>= 10 GB)
$drive = (Get-Item $env:USERPROFILE).PSDrive
$freeGb = [math]::Round($drive.Free / 1GB, 1)
if ($freeGb -lt 10) {
  Write-Log "WARN" "Only $freeGb GB free on $($drive.Name):. Zephyr + SDK typically needs 10-12 GB."
} else {
  Write-Log "OK" "Disk space check passed ($freeGb GB free)."
}

$Winget = Find-Binary "winget"
if ($Winget) { Write-Log "OK" "Detected winget: $Winget" } else { Write-Log "WARN" "winget not found — custom paths or manual install may be required." }

$Tools = @(
  @{ Name = "git";     WingetId = "Git.Git" },
  @{ Name = "cmake";   WingetId = "Kitware.CMake" },
  @{ Name = "ninja";   WingetId = "Ninja-build.Ninja" },
  @{ Name = "python";  WingetId = "Python.Python.3.12" },
  @{ Name = "dtc";     WingetId = "oss-winget.dtc" },
  @{ Name = "7z";      WingetId = "7zip.7zip" }
)

$FoundPaths = @{}

foreach ($t in $Tools) {
  $path = Find-Binary $t.Name
  if ($path) {
    $FoundPaths[$t.Name] = $path
    Write-Log "OK" "Found $($t.Name): $path"
  } else {
    Write-Log "WARN" "Missing tool: $($t.Name)"
    $action = Prompt-Missing $t.Name "winget install $($t.WingetId)"
    if ($action -eq "install" -and $Winget) {
      Write-Log "INFO" "Installing $($t.WingetId) via winget..."
      & $Winget install -e --id $t.WingetId --accept-source-agreements --accept-package-agreements | Tee-Object -FilePath $LogFile -Append
      $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
      $FoundPaths[$t.Name] = Find-Binary $t.Name
    } elseif ($action -eq "custom") {
      $custom = Read-Host "Enter full path to $($t.Name).exe"
      if (Test-Path $custom) {
        $FoundPaths[$t.Name] = $custom
        Write-Log "OK" "Validated custom $($t.Name): $custom"
      } else {
        Write-Log "ERROR" "File not found: $custom"
      }
    }
  }
}

# Check / Install west inside venv
$VenvDir = "$Prefix\.venv"
$WestBin = Find-Binary "west"
if (-not $WestBin -and (Test-Path "$VenvDir\Scripts\west.exe")) {
  $WestBin = "$VenvDir\Scripts\west.exe"
}
if ($WestBin) {
  Write-Log "OK" "Found west: $WestBin"
} else {
  $action = Prompt-Missing "west (Zephyr meta-tool)" "pip install west in $VenvDir"
  if ($action -eq "install" -and $FoundPaths["python"]) {
    New-Item -ItemType Directory -Force -Path $Prefix | Out-Null
    & $FoundPaths["python"] -m venv $VenvDir
    & "$VenvDir\Scripts\pip.exe" install --upgrade pip west | Tee-Object -FilePath $LogFile -Append
    $WestBin = "$VenvDir\Scripts\west.exe"
    Write-Log "OK" "Installed west into $VenvDir"
  } elseif ($action -eq "custom") {
    $custom = Read-Host "Enter full path to west.exe"
    if (Test-Path $custom) {
      $WestBin = $custom
      Write-Log "OK" "Validated custom west: $custom"
    }
  }
}

# Check / Init ZEPHYR_BASE
$ZephyrBase = if ($env:ZEPHYR_BASE) { $env:ZEPHYR_BASE } else { "$Prefix\zephyr" }
if (Test-Path "$ZephyrBase\CMakeLists.txt") {
  Write-Log "OK" "Found ZEPHYR_BASE: $ZephyrBase"
} else {
  $action = Prompt-Missing "Zephyr RTOS source ($ZephyrVersion)" "west init & west update"
  if ($action -eq "install" -and $WestBin) {
    New-Item -ItemType Directory -Force -Path $Prefix | Out-Null
    if (-not (Test-Path "$Prefix\.west")) {
      & $WestBin init --mr $ZephyrVersion $Prefix | Tee-Object -FilePath $LogFile -Append
    }
    Push-Location $Prefix
    & $WestBin update | Tee-Object -FilePath $LogFile -Append
    Pop-Location
    if (Test-Path "$VenvDir\Scripts\pip.exe") {
      & "$VenvDir\Scripts\pip.exe" install -r "$Prefix\zephyr\scripts\requirements.txt" | Tee-Object -FilePath $LogFile -Append
    }
    $ZephyrBase = "$Prefix\zephyr"
    Write-Log "OK" "Initialized ZEPHYR_BASE: $ZephyrBase"
  } elseif ($action -eq "custom") {
    $custom = Read-Host "Enter path to existing zephyr folder (contains CMakeLists.txt)"
    if (Test-Path "$custom\CMakeLists.txt") {
      $ZephyrBase = $custom
      Write-Log "OK" "Validated ZEPHYR_BASE: $ZephyrBase"
    } else {
      Write-Log "ERROR" "Invalid ZEPHYR_BASE path: $custom"
    }
  }
}

# Check / Install Zephyr SDK
$SdkDir = if ($env:ZEPHYR_SDK_INSTALL_DIR) { $env:ZEPHYR_SDK_INSTALL_DIR } else { "$env:USERPROFILE\zephyr-sdk-$SdkVersion" }
$GccExe = "$SdkDir\arm-zephyr-eabi\bin\arm-zephyr-eabi-gcc.exe"
if (Test-Path $GccExe) {
  Write-Log "OK" "Found Zephyr SDK: $SdkDir"
} else {
  $action = Prompt-Missing "Zephyr SDK v$SdkVersion (arm-zephyr-eabi-gcc)" "download official Windows minimal SDK"
  if ($action -eq "install" -and $FoundPaths["7z"]) {
    $archive = "$env:TEMP\zephyr-sdk-${SdkVersion}_windows-x86_64_minimal.7z"
    $url = "https://github.com/zephyrproject-rtos/sdk-ng/releases/download/v$SdkVersion/zephyr-sdk-${SdkVersion}_windows-x86_64_minimal.7z"
    Write-Log "INFO" "Downloading $url ..."
    Invoke-WebRequest -Uri $url -OutFile $archive
    & $FoundPaths["7z"] x $archive "-o$env:USERPROFILE" -y | Tee-Object -FilePath $LogFile -Append
    Remove-Item $archive -Force
    Push-Location $SdkDir
    & .\setup.cmd /t arm-zephyr-eabi /c | Tee-Object -FilePath $LogFile -Append
    Pop-Location
    Write-Log "OK" "Zephyr SDK installed at $SdkDir"
  } elseif ($action -eq "custom") {
    $custom = Read-Host "Enter path to existing zephyr-sdk folder"
    if (Test-Path "$custom\arm-zephyr-eabi\bin\arm-zephyr-eabi-gcc.exe") {
      $SdkDir = $custom
      $GccExe = "$SdkDir\arm-zephyr-eabi\bin\arm-zephyr-eabi-gcc.exe"
      Write-Log "OK" "Validated Zephyr SDK: $SdkDir"
    } else {
      Write-Log "ERROR" "Invalid SDK path: $custom"
    }
  }
}

if (-not $CheckOnly) {
  $config = [ordered]@{
    zephyrBase   = $ZephyrBase
    zephyrSdkDir = $SdkDir
    westPath     = $WestBin
    cmakePath    = $FoundPaths["cmake"]
    ninjaPath    = $FoundPaths["ninja"]
    dtcPath      = $FoundPaths["dtc"]
    pythonPath   = $FoundPaths["python"]
    gccPath      = $GccExe
  } | ConvertTo-Json -Depth 3
  Set-Content -Path $EnvJson -Value $config -Encoding UTF8
  [System.Environment]::SetEnvironmentVariable("ZEPHYR_BASE", $ZephyrBase, "User")
  [System.Environment]::SetEnvironmentVariable("ZEPHYR_SDK_INSTALL_DIR", $SdkDir, "User")
  Write-Log "OK" "Saved config to $EnvJson and set User environment variables."
}

Write-Log "INFO" "================ Final Verification Summary ================"
Write-Log "INFO" "west   : $WestBin"
Write-Log "INFO" "ZEPHYR : $ZephyrBase"
Write-Log "INFO" "SDK    : $SdkDir"
Write-Log "INFO" "Log    : $LogFile"
Write-Log "OK" "Windows setup script finished."

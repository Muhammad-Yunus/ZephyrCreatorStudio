#!/usr/bin/env bash
# ==============================================================================
# Zephyr Creator Studio — Linux / macOS Toolchain Setup & Validator
# Checks, validates custom paths, or installs Zephyr RTOS, west, and SDK.
# Logs every step with timestamps to ~/.zephyr-creator-studio/install.log
# ==============================================================================
set -Eeuo pipefail

ZEPHYR_VERSION="v3.7.0"
SDK_VERSION="0.16.8"
INSTALL_PREFIX="${HOME}/zephyrproject"
CONFIG_DIR="${HOME}/.zephyr-creator-studio"
LOG_FILE="${CONFIG_DIR}/install.log"
ENV_JSON="${CONFIG_DIR}/env.json"
ENV_SH="${CONFIG_DIR}/env.sh"
CHECK_ONLY=0
NON_INTERACTIVE=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --check-only) CHECK_ONLY=1; shift ;;
    --non-interactive) NON_INTERACTIVE=1; shift ;;
    --zephyr-version) ZEPHYR_VERSION="$2"; shift 2 ;;
    --sdk-version) SDK_VERSION="$2"; shift 2 ;;
    --prefix) INSTALL_PREFIX="$2"; shift 2 ;;
    -h|--help)
      echo "Usage: $0 [--check-only] [--non-interactive] [--zephyr-version v3.7.0] [--sdk-version 0.16.8] [--prefix ~/zephyrproject]"
      exit 0 ;;
    *) echo "Unknown argument: $1"; exit 1 ;;
  esac
done

mkdir -p "${CONFIG_DIR}"
touch "${LOG_FILE}"

log() {
  local level="$1"; shift
  local ts
  ts="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  local msg="[${ts}] [${level}] $*"
  echo "${msg}" >> "${LOG_FILE}"
  case "${level}" in
    OK)    printf '\033[0;32m%s\033[0m\n' "${msg}" ;;
    WARN)  printf '\033[0;33m%s\033[0m\n' "${msg}" ;;
    ERROR) printf '\033[0;31m%s\033[0m\n' "${msg}" >&2 ;;
    *)     printf '%s\n' "${msg}" ;;
  esac
}

trap 'log ERROR "Setup aborted unexpectedly on line ${LINENO}. Inspect ${LOG_FILE} for details."' ERR

OS="$(uname -s)"
ARCH="$(uname -m)"
log INFO "Zephyr Creator Studio Setup starting (OS=${OS}, ARCH=${ARCH}, Target=nRF52840 ProMicro)"
log INFO "Log file: ${LOG_FILE}"

# Detect package manager
PKG_MGR=""
if command -v apt-get >/dev/null 2>&1; then PKG_MGR="apt"
elif command -v dnf >/dev/null 2>&1; then PKG_MGR="dnf"
elif command -v pacman >/dev/null 2>&1; then PKG_MGR="pacman"
elif command -v zypper >/dev/null 2>&1; then PKG_MGR="zypper"
elif command -v brew >/dev/null 2>&1; then PKG_MGR="brew"
fi
log INFO "Detected package manager: ${PKG_MGR:-none}"

# Check free disk space (>= 8 GB recommended)
FREE_KB="$(df -Pk "${HOME}" | awk 'NR==2 {print $4}')"
FREE_GB="$(( FREE_KB / 1024 / 1024 ))"
if (( FREE_GB < 8 )); then
  log WARN "Only ${FREE_GB} GB free in ${HOME}. Zephyr + SDK typically requires 8-12 GB."
else
  log OK "Disk space check passed (${FREE_GB} GB free)."
fi

prompt_missing() {
  local label="$1"
  local default_install_desc="$2"
  local out_var="$3"

  if (( CHECK_ONLY == 1 )); then
    eval "${out_var}='skip'"
    return
  fi
  if (( NON_INTERACTIVE == 1 )); then
    eval "${out_var}='install'"
    return
  fi

  printf '\n[?] Missing required dependency: %s\n' "${label}"
  printf '    1) Auto-install (%s)\n' "${default_install_desc}"
  printf '    2) Provide existing custom installation path\n'
  printf '    3) Skip for now\n'
  read -r -p "Choose [1/2/3]: " choice
  case "${choice}" in
    1) eval "${out_var}='install'" ;;
    2) eval "${out_var}='custom'" ;;
    *) eval "${out_var}='skip'" ;;
  esac
}

install_system_packages() {
  log INFO "Installing build prerequisites using ${PKG_MGR:-unknown}..."
  case "${PKG_MGR}" in
    apt)
      sudo apt-get update -y >> "${LOG_FILE}" 2>&1
      sudo apt-get install -y --no-install-recommends \
        git cmake ninja-build gperf ccache dfu-util device-tree-compiler wget curl \
        python3 python3-dev python3-pip python3-venv xz-utils file make gcc libsdl2-dev >> "${LOG_FILE}" 2>&1
      ;;
    dnf)
      sudo dnf install -y git cmake ninja-build gperf ccache dfu-util dtc wget curl \
        python3 python3-pip xz file make gcc >> "${LOG_FILE}" 2>&1
      ;;
    pacman)
      sudo pacman -Sy --noconfirm git cmake ninja gperf ccache dfu-util dtc wget curl \
        python python-pip xz file make gcc >> "${LOG_FILE}" 2>&1
      ;;
    zypper)
      sudo zypper --non-interactive install git cmake ninja gperf ccache dfu-util dtc wget curl \
        python3 python3-pip xz file make gcc >> "${LOG_FILE}" 2>&1
      ;;
    brew)
      brew install cmake ninja gperf python3 ccache dtc wget xz dfu-util >> "${LOG_FILE}" 2>&1
      ;;
    *)
      log ERROR "No supported package manager detected. Install git, cmake, ninja, dtc, python3, gperf manually."
      return 1
      ;;
  esac
  log OK "System packages installed."
}

# Check core CLI binaries
NEED_SYS_PKGS=0
for tool in git cmake ninja dtc python3 gperf wget xz; do
  if command -v "${tool}" >/dev/null 2>&1; then
    ver="$("${tool}" --version 2>&1 | head -n1 || true)"
    log OK "Found ${tool}: ${ver}"
  else
    log WARN "Missing CLI tool: ${tool}"
    NEED_SYS_PKGS=1
  fi
done

if (( NEED_SYS_PKGS == 1 )); then
  action=""
  prompt_missing "System build tools (cmake/ninja/dtc/python3/gperf)" "${PKG_MGR:-system package manager}" action
  if [[ "${action}" == "install" ]]; then
    install_system_packages
  elif [[ "${action}" == "custom" ]]; then
    read -r -p "Enter directory containing cmake/ninja/dtc binaries: " custom_bin
    if [[ -d "${custom_bin}" ]]; then
      export PATH="${custom_bin}:${PATH}"
      log OK "Prepended ${custom_bin} to PATH for this session."
    else
      log ERROR "Directory does not exist: ${custom_bin}"
    fi
  fi
fi

# Check / Install Python venv + west
VENV_DIR="${INSTALL_PREFIX}/.venv"
WEST_BIN=""
if command -v west >/dev/null 2>&1; then
  WEST_BIN="$(command -v west)"
  log OK "Found west: $("${WEST_BIN}" --version)"
elif [[ -x "${VENV_DIR}/bin/west" ]]; then
  WEST_BIN="${VENV_DIR}/bin/west"
  log OK "Found west in venv: ${WEST_BIN}"
else
  action=""
  prompt_missing "west (Zephyr meta-tool)" "pip install west in ${VENV_DIR}" action
  if [[ "${action}" == "install" ]]; then
    mkdir -p "${INSTALL_PREFIX}"
    python3 -m venv "${VENV_DIR}" >> "${LOG_FILE}" 2>&1
    "${VENV_DIR}/bin/pip" install --upgrade pip west >> "${LOG_FILE}" 2>&1
    WEST_BIN="${VENV_DIR}/bin/west"
    log OK "Installed west into ${VENV_DIR}"
  elif [[ "${action}" == "custom" ]]; then
    read -r -p "Enter full path to west executable: " custom_west
    if [[ -x "${custom_west}" ]]; then
      WEST_BIN="${custom_west}"
      log OK "Using custom west: ${WEST_BIN}"
    else
      log ERROR "Executable not found: ${custom_west}"
    fi
  fi
fi

# Check / Initialize ZEPHYR_BASE workspace
ZEPHYR_BASE_PATH="${ZEPHYR_BASE:-${INSTALL_PREFIX}/zephyr}"
if [[ -f "${ZEPHYR_BASE_PATH}/CMakeLists.txt" ]]; then
  log OK "Found ZEPHYR_BASE: ${ZEPHYR_BASE_PATH}"
else
  action=""
  prompt_missing "Zephyr RTOS source (${ZEPHYR_VERSION})" "west init & west update in ${INSTALL_PREFIX}" action
  if [[ "${action}" == "install" && -n "${WEST_BIN}" ]]; then
    mkdir -p "${INSTALL_PREFIX}"
    if [[ ! -d "${INSTALL_PREFIX}/.west" ]]; then
      log INFO "Running west init --mr ${ZEPHYR_VERSION} ${INSTALL_PREFIX} (this may take several minutes)..."
      "${WEST_BIN}" init --mr "${ZEPHYR_VERSION}" "${INSTALL_PREFIX}" >> "${LOG_FILE}" 2>&1
    fi
    log INFO "Running west update..."
    (cd "${INSTALL_PREFIX}" && "${WEST_BIN}" update >> "${LOG_FILE}" 2>&1)
    log INFO "Installing Zephyr Python requirements..."
    "${VENV_DIR}/bin/pip" install -r "${INSTALL_PREFIX}/zephyr/scripts/requirements.txt" >> "${LOG_FILE}" 2>&1 || true
    ZEPHYR_BASE_PATH="${INSTALL_PREFIX}/zephyr"
    log OK "Zephyr RTOS initialized at ${ZEPHYR_BASE_PATH}"
  elif [[ "${action}" == "custom" ]]; then
    read -r -p "Enter path to existing zephyr directory (containing CMakeLists.txt): " custom_zb
    if [[ -f "${custom_zb}/CMakeLists.txt" ]]; then
      ZEPHYR_BASE_PATH="${custom_zb}"
      log OK "Validated ZEPHYR_BASE: ${ZEPHYR_BASE_PATH}"
    else
      log ERROR "Invalid ZEPHYR_BASE (missing CMakeLists.txt): ${custom_zb}"
    fi
  fi
fi

# Check / Install Zephyr SDK (arm-zephyr-eabi toolchain)
SDK_DIR="${ZEPHYR_SDK_INSTALL_DIR:-${HOME}/zephyr-sdk-${SDK_VERSION}}"
GCC_BIN="${SDK_DIR}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc"
if [[ -x "${GCC_BIN}" ]]; then
  log OK "Found Zephyr SDK: ${SDK_DIR} ($("${GCC_BIN}" --version | head -n1))"
elif command -v arm-zephyr-eabi-gcc >/dev/null 2>&1; then
  GCC_BIN="$(command -v arm-zephyr-eabi-gcc)"
  SDK_DIR="$(cd "$(dirname "${GCC_BIN}")/../.." && pwd)"
  log OK "Found arm-zephyr-eabi-gcc in PATH: ${GCC_BIN}"
else
  action=""
  prompt_missing "Zephyr SDK v${SDK_VERSION} (arm-zephyr-eabi-gcc)" "download official minimal SDK from GitHub" action
  if [[ "${action}" == "install" ]]; then
    OS_TAG="linux"
    [[ "${OS}" == "Darwin" ]] && OS_TAG="macos"
    ARCH_TAG="x86_64"
    [[ "${ARCH}" == "arm64" || "${ARCH}" == "aarch64" ]] && ARCH_TAG="aarch64"
    SDK_TAR="zephyr-sdk-${SDK_VERSION}_${OS_TAG}-${ARCH_TAG}_minimal.tar.xz"
    SDK_URL="https://github.com/zephyrproject-rtos/sdk-ng/releases/download/v${SDK_VERSION}/${SDK_TAR}"
    log INFO "Downloading ${SDK_URL}..."
    wget -q --show-progress -O "/tmp/${SDK_TAR}" "${SDK_URL}"
    tar -xf "/tmp/${SDK_TAR}" -C "${HOME}"
    rm -f "/tmp/${SDK_TAR}"
    (cd "${SDK_DIR}" && ./setup.sh -t arm-zephyr-eabi -h -c >> "${LOG_FILE}" 2>&1)
    GCC_BIN="${SDK_DIR}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc"
    log OK "Zephyr SDK installed to ${SDK_DIR}"
  elif [[ "${action}" == "custom" ]]; then
    read -r -p "Enter path to existing zephyr-sdk directory: " custom_sdk
    if [[ -x "${custom_sdk}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc" ]]; then
      SDK_DIR="${custom_sdk}"
      GCC_BIN="${SDK_DIR}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc"
      log OK "Validated Zephyr SDK: ${SDK_DIR}"
    else
      log ERROR "Invalid SDK directory (missing arm-zephyr-eabi-gcc): ${custom_sdk}"
    fi
  fi
fi

# Persist validated paths for Zephyr Creator Studio backend auto-discovery
if (( CHECK_ONLY == 0 )); then
  cat > "${ENV_JSON}" <<EOF
{
  "zephyrBase": "${ZEPHYR_BASE_PATH}",
  "zephyrSdkDir": "${SDK_DIR}",
  "westPath": "${WEST_BIN}",
  "cmakePath": "$(command -v cmake || echo '')",
  "ninjaPath": "$(command -v ninja || echo '')",
  "dtcPath": "$(command -v dtc || echo '')",
  "pythonPath": "$(command -v python3 || echo '')",
  "gccPath": "${GCC_BIN}"
}
EOF
  cat > "${ENV_SH}" <<EOF
export ZEPHYR_BASE="${ZEPHYR_BASE_PATH}"
export ZEPHYR_SDK_INSTALL_DIR="${SDK_DIR}"
[[ -d "${VENV_DIR}/bin" ]] && export PATH="${VENV_DIR}/bin:\${PATH}"
EOF
  log OK "Saved environment config to ${ENV_JSON} and ${ENV_SH}"
fi

log INFO "================ Final Verification Summary ================"
log INFO "west   : ${WEST_BIN:-MISSING}"
log INFO "cmake  : $(command -v cmake || echo 'MISSING')"
log INFO "ninja  : $(command -v ninja || echo 'MISSING')"
log INFO "dtc    : $(command -v dtc || echo 'MISSING')"
log INFO "ZEPHYR : ${ZEPHYR_BASE_PATH}"
log INFO "SDK    : ${SDK_DIR}"
log INFO "Log    : ${LOG_FILE}"
log OK "Setup script finished."

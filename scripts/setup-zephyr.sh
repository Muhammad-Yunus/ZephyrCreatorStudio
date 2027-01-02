#!/usr/bin/env bash
# ==============================================================================
# Zephyr Creator Studio — Linux / macOS Toolchain Validator & VS Code Setup
#
# Key capabilities:
#   1. Detects existing nRF Connect SDK & Zephyr toolchains installed via the
#      "nRF Connect for VS Code" extension (~/ncs, /opt/nordic/ncs, toolchains.json,
#      VS Code settings.json, nrfutil, custom paths, env vars, venv, PATH).
#   2. Validates every required dependency by actually executing --version checks
#      (never trusts broken symlinks or missing files).
#   3. When dependencies are missing, prompts the user to:
#        - Install via VS Code extension (nordic-semiconductor.nrf-connect-extension-pack)
#        - Provide exact existing path(s) (NCS root, toolchain bundle, or individual paths)
#        - Optionally run standalone CLI installation (--standalone)
#        - Skip for now
#   4. Writes comprehensive timestamped logs to ~/.zephyr-creator-studio/install.log
#      and persists validated paths as strict JSON in ~/.zephyr-creator-studio/env.json.
#
# Exit codes:
#   0 = All required dependencies validated & ready
#   1 = Unexpected error (check install.log)
#   2 = Missing required dependencies (--check-only or user skipped)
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
VERBOSE=0
STANDALONE_MODE=0
INSTALL_VSCODE_EXT_ONLY=0
CUSTOM_ROOT_ARG=""

# Validated results (Bash 3.2 compatible — no associative arrays)
FOUND_WEST="";        SRC_WEST="";        VER_WEST=""
FOUND_CMAKE="";       SRC_CMAKE="";       VER_CMAKE=""
FOUND_NINJA="";       SRC_NINJA="";       VER_NINJA=""
FOUND_DTC="";         SRC_DTC="";         VER_DTC=""
FOUND_PYTHON="";      SRC_PYTHON="";      VER_PYTHON=""
FOUND_GCC="";         SRC_GCC="";         VER_GCC=""
FOUND_GIT="";         SRC_GIT="";         VER_GIT=""
FOUND_GPERF="";       SRC_GPERF="";       VER_GPERF=""
FOUND_ZEPHYR_BASE=""; SRC_ZEPHYR_BASE=""; VER_ZEPHYR_BASE=""
FOUND_SDK_DIR="";     SRC_SDK_DIR="";     VER_SDK_DIR=""
FOUND_TC_BUNDLE=""
FOUND_NRFUTIL="";     VER_NRFUTIL=""
FOUND_CODE="";        VSCODE_NRF_EXT=0
FOUND_JLINK="";       FOUND_NRFJPROG="";  FOUND_DFU=""

usage() {
  cat <<'EOF'
Usage: setup-zephyr.sh [options]

Options:
  --check-only             Only detect & validate; exit 0 if ready, 2 if missing
  --non-interactive        Never prompt for input (auto-detect & save; with --standalone installs CLI tools)
  --install-vscode-ext     Ensure the nRF Connect VS Code extension is installed
  --toolchain-root <dir>   Scan an additional custom NCS / toolchain directory first
  --prefix <dir>           Prefix for standalone venv/workspace (default: ~/zephyrproject)
  --zephyr-version <ref>   Zephyr tag for --standalone mode (default: v3.7.0)
  --sdk-version <ver>      Zephyr SDK version for --standalone mode (default: 0.16.8)
  --standalone             Allow direct CLI installation (apt/dnf/west/SDK tarball) without VS Code
  --verbose                Print detailed probe traces to terminal (always written to install.log)
  -h, --help               Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --check-only) CHECK_ONLY=1; shift ;;
    --non-interactive) NON_INTERACTIVE=1; shift ;;
    --install-vscode-ext) INSTALL_VSCODE_EXT_ONLY=1; shift ;;
    --standalone) STANDALONE_MODE=1; shift ;;
    --verbose) VERBOSE=1; shift ;;
    --toolchain-root)
      [[ $# -ge 2 ]] || { echo "Error: --toolchain-root requires a directory argument" >&2; exit 1; }
      CUSTOM_ROOT_ARG="$2"; shift 2 ;;
    --zephyr-version)
      [[ $# -ge 2 ]] || { echo "Error: --zephyr-version requires a version argument" >&2; exit 1; }
      ZEPHYR_VERSION="$2"; shift 2 ;;
    --sdk-version)
      [[ $# -ge 2 ]] || { echo "Error: --sdk-version requires a version argument" >&2; exit 1; }
      SDK_VERSION="$2"; shift 2 ;;
    --prefix)
      [[ $# -ge 2 ]] || { echo "Error: --prefix requires a directory argument" >&2; exit 1; }
      INSTALL_PREFIX="$2"; shift 2 ;;
    -h|--help)
      usage; exit 0 ;;
    *)
      echo "Unknown argument: $1" >&2
      usage >&2
      exit 1 ;;
  esac
done

mkdir -p "${CONFIG_DIR}"
touch "${LOG_FILE}"

# Keep log readable if it grows > 5 MB
if [[ -f "${LOG_FILE}" ]]; then
  LOG_SIZE="$(wc -c < "${LOG_FILE}" 2>/dev/null || echo 0)"
  if [[ "${LOG_SIZE}" -gt 5242880 ]]; then
    mv -f "${LOG_FILE}" "${LOG_FILE}.old"
    touch "${LOG_FILE}"
  fi
fi

log() {
  local level="$1"; shift
  local ts
  ts="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  local msg="[${ts}] [${level}] $*"
  printf '%s\n' "${msg}" >> "${LOG_FILE}"
  if [[ "${level}" == "DEBUG" && "${VERBOSE}" -eq 0 ]]; then
    return 0
  fi
  case "${level}" in
    OK)    printf '\033[0;32m%s\033[0m\n' "${msg}" ;;
    WARN)  printf '\033[0;33m%s\033[0m\n' "${msg}" ;;
    ERROR) printf '\033[0;31m%s\033[0m\n' "${msg}" >&2 ;;
    DEBUG) printf '\033[0;36m%s\033[0m\n' "${msg}" ;;
    *)     printf '%s\n' "${msg}" ;;
  esac
}

on_err() {
  local code=$?
  local line="${1:-?}"
  log ERROR "Setup aborted unexpectedly (exit=${code}, line=${line}). Inspect ${LOG_FILE} for details."
  exit "${code}"
}
trap 'on_err ${LINENO}' ERR
trap 'log WARN "Interrupted by user (SIGINT/SIGTERM). Partial log saved to ${LOG_FILE}."; exit 130' INT TERM

OS="$(uname -s)"
ARCH="$(uname -m)"
IS_TTY=0
[[ -t 0 && -t 1 ]] && IS_TTY=1

log INFO "=================================================================="
log INFO "Zephyr Creator Studio Setup starting (OS=${OS}, ARCH=${ARCH}, Target=nRF52840 ProMicro)"
log INFO "Mode: check_only=${CHECK_ONLY}, non_interactive=${NON_INTERACTIVE}, standalone=${STANDALONE_MODE}, tty=${IS_TTY}"
log INFO "Log file: ${LOG_FILE}"
log INFO "=================================================================="

# Trim surrounding quotes/whitespace and expand leading ~
normalize_path() {
  local p="${1:-}"
  p="${p#"${p%%[![:space:]]*}"}"
  p="${p%"${p##*[![:space:]]}"}"
  if [[ "${p}" == \"*\" && "${#p}" -ge 2 ]]; then p="${p:1:${#p}-2}"; fi
  if [[ "${p}" == \'*\' && "${#p}" -ge 2 ]]; then p="${p:1:${#p}-2}"; fi
  case "${p}" in
    "~") p="${HOME}" ;;
    "~/"*) p="${HOME}/${p#\~/}" ;;
  esac
  # Strip trailing slash unless root "/"
  if [[ "${p}" != "/" ]]; then
    p="${p%/}"
  fi
  printf '%s' "${p}"
}

# JSON helper (uses python3 if available, safe fallback otherwise)
json_escape() {
  local s="${1:-}"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//$'\n'/\\n}"
  s="${s//$'\r'/\\r}"
  s="${s//$'\t'/\\t}"
  printf '%s' "${s}"
}

# Read a JSON key safely using python3 (supports JSONC // comments and trailing commas in VS Code settings.json)
parse_json_paths() {
  local file="$1"
  local mode="$2" # "vscode" | "envjson" | "toolchains"
  if ! command -v python3 >/dev/null 2>&1 || [[ ! -f "${file}" ]]; then
    return 0
  fi
  python3 - "$file" "$mode" 2>>"${LOG_FILE}" <<'PY' || true
import json, os, re, sys

path, mode = sys.argv[1], sys.argv[2]
try:
    with open(path, 'r', encoding='utf-8-sig') as f:
        raw = f.read()
except Exception:
    sys.exit(0)

# Strip JSONC // and /* */ comments outside string literals, plus trailing commas
def strip_jsonc(text):
    out = []
    i, n = 0, len(text)
    in_str = False
    while i < n:
        ch = text[i]
        if in_str:
            out.append(ch)
            if ch == '\\' and i + 1 < n:
                out.append(text[i + 1])
                i += 2
                continue
            if ch == '"':
                in_str = False
            i += 1
        else:
            if ch == '"':
                in_str = True
                out.append(ch)
                i += 1
            elif ch == '/' and i + 1 < n and text[i + 1] == '/':
                while i < n and text[i] != '\n':
                    i += 1
            elif ch == '/' and i + 1 < n and text[i + 1] == '*':
                i += 2
                while i + 1 < n and not (text[i] == '*' and text[i + 1] == '/'):
                    i += 1
                i += 2
            else:
                out.append(ch)
                i += 1
    cleaned = ''.join(out)
    cleaned = re.sub(r',\s*([}\]])', r'\1', cleaned)
    return cleaned

try:
    data = json.loads(strip_jsonc(raw))
except Exception:
    sys.exit(0)

def expand(p):
    if not isinstance(p, str):
        return ''
    p = p.strip()
    if not p or p.upper() == 'PATH':
        return ''
    p = p.replace('${env:HOME}', os.path.expanduser('~')).replace('${userHome}', os.path.expanduser('~'))
    return os.path.expanduser(p)

if mode == 'vscode' and isinstance(data, dict):
    for key in ('nrf-connect.topdir', 'nrf-connect.toolchain.path', 'nrf-connect.sdkManager.home', 'nrf-connect.nrfutil.home'):
        val = expand(data.get(key))
        if val:
            print(f"{key}={val}")
    # Also check legacy nrf-connect.sdkManager array/object forms
    topdirs = data.get('nrf-connect.applications')
    if isinstance(topdirs, list):
        for item in topdirs:
            if isinstance(item, str):
                val = expand(item)
                if val:
                    print(f"app={val}")
elif mode == 'envjson' and isinstance(data, dict):
    for key in ('zephyrBase', 'zephyrSdkDir', 'westPath', 'cmakePath', 'ninjaPath', 'dtcPath', 'pythonPath', 'gccPath', 'gitPath', 'gperfPath', 'toolchainBundleDir', 'nrfutilPath'):
        val = expand(data.get(key))
        if val:
            print(f"{key}={val}")
elif mode == 'toolchains':
    # Nordic toolchains.json is either a list of registries or a single dict
    entries = data if isinstance(data, list) else [data] if isinstance(data, dict) else []
    base = os.path.dirname(path)
    default_ids = []
    other_ids = []
    for reg in entries:
        if not isinstance(reg, dict):
            continue
        def_ver = None
        dt = reg.get('default_toolchain')
        if isinstance(dt, dict):
            def_ver = dt.get('ncs_version')
        for tc in reg.get('toolchains', []) or []:
            if not isinstance(tc, dict):
                continue
            bid = (tc.get('identifier') or {}).get('bundle_id')
            vers = tc.get('ncs_versions') or []
            if not bid:
                continue
            full = os.path.join(base, str(bid))
            if os.path.isdir(full):
                if def_ver and def_ver in vers:
                    default_ids.append(full)
                else:
                    other_ids.append(full)
    seen = set()
    for p in default_ids + other_ids:
        if p not in seen:
            seen.add(p)
            print(p)
PY
}

# Detect package manager
PKG_MGR=""
if command -v apt-get >/dev/null 2>&1; then PKG_MGR="apt"
elif command -v dnf >/dev/null 2>&1; then PKG_MGR="dnf"
elif command -v pacman >/dev/null 2>&1; then PKG_MGR="pacman"
elif command -v zypper >/dev/null 2>&1; then PKG_MGR="zypper"
elif command -v brew >/dev/null 2>&1; then PKG_MGR="brew"
fi
log INFO "Detected package manager: ${PKG_MGR:-none}"

# Disk space check (>= 8 GB recommended)
FREE_KB="$(df -Pk "${HOME}" 2>/dev/null | awk 'NR==2 {print $4}' || echo 0)"
if [[ "${FREE_KB}" =~ ^[0-9]+$ ]] && [[ "${FREE_KB}" -gt 0 ]]; then
  FREE_GB="$(( FREE_KB / 1024 / 1024 ))"
  if (( FREE_GB < 8 )); then
    log WARN "Only ${FREE_GB} GB free in ${HOME}. Zephyr / nRF Connect SDK typically requires 8-12 GB."
  else
    log OK "Disk space check passed (${FREE_GB} GB free)."
  fi
fi

# Infer NCS toolchain bundle root from a binary path (e.g. ~/ncs/toolchains/<id>/usr/local/bin/west)
infer_ncs_bundle_dir() {
  local p="${1:-}"
  local root=""
  case "${p}" in
    */usr/local/bin/*) root="${p%%/usr/local/bin/*}" ;;
    */opt/bin/Scripts/*) root="${p%%/opt/bin/Scripts/*}" ;;
    */opt/bin/*) root="${p%%/opt/bin/*}" ;;
    */usr/bin/*) root="${p%%/usr/bin/*}" ;;
    */opt/zephyr-sdk/*) root="${p%%/opt/zephyr-sdk/*}" ;;
  esac
  if [[ -n "${root}" && ( -d "${root}/opt/bin" || -d "${root}/usr/local/bin" ) ]]; then
    printf '%s' "${root}"
    return 0
  fi
  return 1
}

# Build scoped bundle env args (PATH, PYTHONHOME, PYTHONPATH) for probing NCS binaries
# Usage: run_in_bundle_env <bundle_dir> <bin> <flag>
run_in_bundle_env() {
  local bdir="$1" bin="$2" flag="$3"
  local extra_path="" py_home="" py_path="" sd
  for sd in "usr/local/bin" "opt/bin" "opt/bin/Scripts" "usr/bin" "bin" "opt/zephyr-sdk/arm-zephyr-eabi/bin"; do
    [[ -d "${bdir}/${sd}" ]] && extra_path="${extra_path:+${extra_path}:}${bdir}/${sd}"
  done
  if [[ -x "${bdir}/opt/bin/python3" || -x "${bdir}/opt/bin/python" ]]; then
    py_home="${bdir}/opt/bin"
  fi
  for sd in "opt/bin/Lib" "opt/bin/Lib/site-packages"; do
    [[ -d "${bdir}/${sd}" ]] && py_path="${py_path:+${py_path}:}${bdir}/${sd}"
  done
  local sp
  for sp in "${bdir}"/usr/local/lib/python*/site-packages "${bdir}"/usr/lib/python*/site-packages "${bdir}"/usr/lib/python*/dist-packages; do
    [[ -d "${sp}" ]] && py_path="${py_path:+${py_path}:}${sp}"
  done
  env \
    PATH="${extra_path:+${extra_path}:}${PATH}" \
    ${py_home:+PYTHONHOME="${py_home}"} \
    ${py_path:+PYTHONPATH="${py_path}${PYTHONPATH:+:${PYTHONPATH}}"} \
    "${bin}" "${flag}" 2>&1
}

# Verify a binary actually executes with --version (captures first line)
# Usage: try_exec_bin <path> <ver_flag> [bundle_dir] -> prints version string on stdout, returns 0 on success
try_exec_bin() {
  local bin="$1"
  local flag="${2:---version}"
  local bdir="${3:-}"
  if [[ -z "${bin}" || ! -f "${bin}" || ! -x "${bin}" ]]; then
    return 1
  fi
  if [[ -z "${bdir}" ]]; then
    bdir="$(infer_ncs_bundle_dir "${bin}" || true)"
  fi
  local out=""
  if [[ -n "${bdir}" ]]; then
    if out="$(run_in_bundle_env "${bdir}" "${bin}" "${flag}")"; then
      printf '%s' "${out}" | head -n1 | tr -d '\r' | cut -c1-90
      return 0
    fi
  elif out="$("${bin}" "${flag}" 2>&1)"; then
    printf '%s' "${out}" | head -n1 | tr -d '\r' | cut -c1-90
    return 0
  fi
  local err_line
  err_line="$(printf '%s' "${out}" | grep -v '^[[:space:]]*$' | tail -n1 | tr -d '\r' | cut -c1-120 || true)"
  [[ -n "${err_line}" ]] && log DEBUG "Probe failed for ${bin}: ${err_line}"
  return 1
}

# Validate a ZEPHYR_BASE directory (also accepts NCS topdir like ~/ncs/v2.7.0)
resolve_zephyr_base() {
  local raw
  raw="$(normalize_path "$1")"
  [[ -z "${raw}" ]] && return 1
  local candidate=""
  if [[ -f "${raw}/CMakeLists.txt" && ( -d "${raw}/kernel" || -f "${raw}/Kconfig.zephyr" ) ]]; then
    candidate="${raw}"
  elif [[ -f "${raw}/zephyr/CMakeLists.txt" && ( -d "${raw}/zephyr/kernel" || -f "${raw}/zephyr/Kconfig.zephyr" ) ]]; then
    candidate="${raw}/zephyr"
  elif [[ -f "${raw}/CMakeLists.txt" ]]; then
    candidate="${raw}"
  fi
  if [[ -n "${candidate}" ]]; then
    printf '%s' "${candidate}"
    return 0
  fi
  return 1
}

read_zephyr_version() {
  local zb="$1"
  if [[ -f "${zb}/VERSION" ]]; then
    local maj min pat
    maj="$(grep -E '^VERSION_MAJOR' "${zb}/VERSION" | head -n1 | awk -F= '{gsub(/[[:space:]]/,"",$2); print $2}' || true)"
    min="$(grep -E '^VERSION_MINOR' "${zb}/VERSION" | head -n1 | awk -F= '{gsub(/[[:space:]]/,"",$2); print $2}' || true)"
    pat="$(grep -E '^PATCHLEVEL' "${zb}/VERSION" | head -n1 | awk -F= '{gsub(/[[:space:]]/,"",$2); print $2}' || true)"
    if [[ -n "${maj}" && -n "${min}" ]]; then
      printf 'v%s.%s.%s' "${maj}" "${min}" "${pat:-0}"
      return 0
    fi
  fi
  printf 'detected'
}

set_tool_if_empty() {
  local tool="$1" bin="$2" src="$3" flag="${4:---version}" bdir="${5:-}"
  local cur=""
  case "${tool}" in
    west) cur="${FOUND_WEST}" ;;
    cmake) cur="${FOUND_CMAKE}" ;;
    ninja) cur="${FOUND_NINJA}" ;;
    dtc) cur="${FOUND_DTC}" ;;
    python3) cur="${FOUND_PYTHON}" ;;
    gcc) cur="${FOUND_GCC}" ;;
    git) cur="${FOUND_GIT}" ;;
    gperf) cur="${FOUND_GPERF}" ;;
  esac
  [[ -n "${cur}" ]] && return 0

  # Allow bare command names from PATH
  local resolved="${bin}"
  if [[ "${bin}" != */* ]]; then
    resolved="$(command -v "${bin}" 2>/dev/null || true)"
  fi
  [[ -z "${resolved}" ]] && return 0

  local ver=""
  if ver="$(try_exec_bin "${resolved}" "${flag}" "${bdir}")"; then
    # Extra sanity check: python3 must be Python 3.x
    if [[ "${tool}" == "python3" && "${ver}" != *"Python 3"* ]]; then
      log DEBUG "Ignoring non-Python3 binary: ${resolved} (${ver})"
      return 0
    fi
    if [[ -z "${FOUND_TC_BUNDLE}" ]]; then
      local inferred=""
      inferred="$( [[ -n "${bdir}" ]] && printf '%s' "${bdir}" || infer_ncs_bundle_dir "${resolved}" || true )"
      [[ -n "${inferred}" ]] && FOUND_TC_BUNDLE="${inferred}"
    fi
    log DEBUG "FOUND ${tool} [${src}]: ${resolved} (${ver})"
    case "${tool}" in
      west)    FOUND_WEST="${resolved}";    SRC_WEST="${src}";    VER_WEST="${ver}" ;;
      cmake)   FOUND_CMAKE="${resolved}";   SRC_CMAKE="${src}";   VER_CMAKE="${ver}" ;;
      ninja)   FOUND_NINJA="${resolved}";   SRC_NINJA="${src}";   VER_NINJA="${ver}" ;;
      dtc)     FOUND_DTC="${resolved}";     SRC_DTC="${src}";     VER_DTC="${ver}" ;;
      python3) FOUND_PYTHON="${resolved}";  SRC_PYTHON="${src}";  VER_PYTHON="${ver}" ;;
      gcc)     FOUND_GCC="${resolved}";     SRC_GCC="${src}";     VER_GCC="${ver}" ;;
      git)     FOUND_GIT="${resolved}";     SRC_GIT="${src}";     VER_GIT="${ver}" ;;
      gperf)   FOUND_GPERF="${resolved}";   SRC_GPERF="${src}";   VER_GPERF="${ver}" ;;
    esac
    return 0
  else
    log DEBUG "MISS/UNUSABLE ${tool} [${src}]: ${bin}"
    return 1
  fi
}

# Scan a single NCS toolchain bundle directory (handles all NCS v2.x & v3.x layouts on Linux/macOS)
scan_ncs_bundle() {
  local tc="$1"
  local src_label="${2:-ncs-toolchain}"
  [[ -d "${tc}" ]] || return 0
  log DEBUG "Scanning NCS toolchain bundle: ${tc}"
  local matched=0

  # west, cmake, ninja, dtc, python3, git, gperf across NCS bundle bin layouts
  local subdirs=("usr/local/bin" "opt/bin" "opt/bin/Scripts" "usr/bin" "bin")
  local sd
  for sd in "${subdirs[@]}"; do
    [[ -d "${tc}/${sd}" ]] || continue
    if set_tool_if_empty west    "${tc}/${sd}/west"    "${src_label}" "--version" "${tc}"; then matched=1; fi
    if set_tool_if_empty cmake   "${tc}/${sd}/cmake"   "${src_label}" "--version" "${tc}"; then matched=1; fi
    if set_tool_if_empty ninja   "${tc}/${sd}/ninja"   "${src_label}" "--version" "${tc}"; then matched=1; fi
    if set_tool_if_empty dtc     "${tc}/${sd}/dtc"     "${src_label}" "--version" "${tc}"; then matched=1; fi
    if set_tool_if_empty python3 "${tc}/${sd}/python3" "${src_label}" "--version" "${tc}"; then matched=1; fi
    if set_tool_if_empty python3 "${tc}/${sd}/python"  "${src_label}" "--version" "${tc}"; then matched=1; fi
    if set_tool_if_empty git     "${tc}/${sd}/git"     "${src_label}" "--version" "${tc}"; then matched=1; fi
    if set_tool_if_empty gperf   "${tc}/${sd}/gperf"   "${src_label}" "--version" "${tc}"; then matched=1; fi
  done

  # Embedded Zephyr SDK inside NCS bundle
  local sdk_candidates=("${tc}/opt/zephyr-sdk" "${tc}/zephyr-sdk")
  local d
  for d in "${tc}"/opt/zephyr-sdk-* "${tc}"/zephyr-sdk-*; do
    [[ -d "${d}" ]] && sdk_candidates+=("${d}")
  done
  for d in "${sdk_candidates[@]}"; do
    if [[ -x "${d}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc" ]]; then
      if [[ -z "${FOUND_SDK_DIR}" ]]; then
        FOUND_SDK_DIR="${d}"
        SRC_SDK_DIR="${src_label}"
        VER_SDK_DIR="$(basename "${d}")"
      fi
      set_tool_if_empty gcc "${d}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc" "${src_label}" "--version" "${tc}" || true
      matched=1
    fi
  done
  # Fallback direct arm-zephyr-eabi inside bundle
  if [[ -x "${tc}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc" ]]; then
    set_tool_if_empty gcc "${tc}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc" "${src_label}" "--version" "${tc}" || true
    matched=1
  fi

  if (( matched == 1 )) && [[ -z "${FOUND_TC_BUNDLE}" ]]; then
    FOUND_TC_BUNDLE="${tc}"
    log OK "Matched nRF Connect toolchain bundle [${src_label}]: ${tc}"
  fi
}

# Scan a directory that may be an NCS root, a toolchains/ dir, a bundle dir, or an SDK dir
scan_custom_root() {
  local raw="$1"
  local label="$2"
  local root
  root="$(normalize_path "${raw}")"
  [[ -d "${root}" ]] || return 0
  log DEBUG "Scanning root [${label}]: ${root}"

  # 1) Direct ZEPHYR_BASE or NCS topdir (e.g., ~/ncs/v2.7.0)
  if [[ -z "${FOUND_ZEPHYR_BASE}" ]]; then
    local zb=""
    if zb="$(resolve_zephyr_base "${root}")"; then
      FOUND_ZEPHYR_BASE="${zb}"
      SRC_ZEPHYR_BASE="${label}"
      VER_ZEPHYR_BASE="$(read_zephyr_version "${zb}")"
      log OK "Found ZEPHYR_BASE [${label}]: ${zb} (${VER_ZEPHYR_BASE})"
    fi
  fi

  # 2) Direct standalone Zephyr SDK
  if [[ -x "${root}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc" ]]; then
    [[ -z "${FOUND_SDK_DIR}" ]] && { FOUND_SDK_DIR="${root}"; SRC_SDK_DIR="${label}"; VER_SDK_DIR="$(basename "${root}")"; }
    set_tool_if_empty gcc "${root}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc" "${label}" || true
  fi

  # 3) Direct NCS toolchain bundle
  scan_ncs_bundle "${root}" "${label}"

  # 4) toolchains/ directory with toolchains.json
  local tc_dir="${root}"
  [[ -d "${root}/toolchains" ]] && tc_dir="${root}/toolchains"
  if [[ -d "${tc_dir}" ]]; then
    if [[ -f "${tc_dir}/toolchains.json" ]]; then
      log DEBUG "Reading Nordic manifest: ${tc_dir}/toolchains.json"
      while IFS= read -r bundle; do
        [[ -n "${bundle}" ]] && scan_ncs_bundle "${bundle}" "${label}:manifest"
      done < <(parse_json_paths "${tc_dir}/toolchains.json" "toolchains")
    fi
    local entry
    for entry in "${tc_dir}"/*; do
      [[ -d "${entry}" ]] && scan_ncs_bundle "${entry}" "${label}"
    done
  fi

  # 5) Versioned NCS SDK folders inside root (v3.x / v2.x sorted newest first)
  if [[ -z "${FOUND_ZEPHYR_BASE}" ]]; then
    local vdir
    while IFS= read -r vdir; do
      [[ -z "${vdir}" || ! -d "${vdir}" ]] && continue
      local zb=""
      if zb="$(resolve_zephyr_base "${vdir}")"; then
        FOUND_ZEPHYR_BASE="${zb}"
        SRC_ZEPHYR_BASE="${label}"
        VER_ZEPHYR_BASE="$(read_zephyr_version "${zb}")"
        log OK "Found nRF Connect SDK ZEPHYR_BASE [${label}]: ${zb} (${VER_ZEPHYR_BASE})"
        break
      fi
    done < <(ls -1dr "${root}"/v[0-9]* 2>/dev/null || true)
  fi
}

# Check VS Code CLI & nRF Connect extension status
check_vscode_extension() {
  FOUND_CODE=""
  VSCODE_NRF_EXT=0
  local code_candidates=("code" "/usr/bin/code" "/usr/local/bin/code" "/snap/bin/code" "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code")
  local c
  for c in "${code_candidates[@]}"; do
    local resolved="${c}"
    [[ "${c}" != */* ]] && resolved="$(command -v "${c}" 2>/dev/null || true)"
    if [[ -n "${resolved}" && -x "${resolved}" ]]; then
      FOUND_CODE="${resolved}"
      break
    fi
  done
  if [[ -n "${FOUND_CODE}" ]]; then
    log INFO "Detected VS Code CLI: ${FOUND_CODE}"
    local ext_list
    ext_list="$("${FOUND_CODE}" --list-extensions 2>/dev/null || true)"
    if printf '%s\n' "${ext_list}" | grep -iqE '^nordic-semiconductor\.nrf-connect($|-extension-pack$)'; then
      VSCODE_NRF_EXT=1
      log OK "Detected VS Code extension: nRF Connect for VS Code"
    else
      log WARN "VS Code is installed, but 'nordic-semiconductor.nrf-connect' extension is NOT installed."
    fi
  else
    log WARN "VS Code CLI ('code') not found in PATH."
  fi
}

# Install nRF Connect extension in VS Code
install_vscode_nrf_extension() {
  if [[ -z "${FOUND_CODE}" ]]; then
    log WARN "VS Code CLI ('code') is not available yet."
    log INFO "Install VS Code from https://code.visualstudio.com/ (or enable 'Shell Command: Install code command in PATH')."
    if [[ "${PKG_MGR}" == "brew" && "${NON_INTERACTIVE}" -eq 0 && "${IS_TTY}" -eq 1 ]]; then
      read -r -p "Attempt to install Visual Studio Code via Homebrew cask? [y/N]: " ans
      if [[ "${ans}" =~ ^[Yy]$ ]]; then
        brew install --cask visual-studio-code >> "${LOG_FILE}" 2>&1 || log ERROR "Homebrew VS Code install failed."
        check_vscode_extension
      fi
    fi
    [[ -z "${FOUND_CODE}" ]] && return 1
  fi

  log INFO "Installing nRF Connect for VS Code extension pack..."
  if "${FOUND_CODE}" --install-extension nordic-semiconductor.nrf-connect-extension-pack --force >> "${LOG_FILE}" 2>&1; then
    VSCODE_NRF_EXT=1
    log OK "Installed 'nordic-semiconductor.nrf-connect-extension-pack' in VS Code."
  elif "${FOUND_CODE}" --install-extension nordic-semiconductor.nrf-connect --force >> "${LOG_FILE}" 2>&1; then
    VSCODE_NRF_EXT=1
    log OK "Installed 'nordic-semiconductor.nrf-connect' in VS Code."
  else
    log ERROR "Failed to install nRF Connect extension via VS Code CLI. See ${LOG_FILE}."
    return 1
  fi

  cat <<'EOF'

------------------------------------------------------------------------------
  Next steps inside Visual Studio Code (nRF Connect Extension):
    1. Open the nRF Connect icon on the left Activity Bar (or run Command Palette:
       "nRF Connect: Open Welcome").
    2. Click "Manage Toolchains" -> "Install Toolchain" -> select v2.7.0 (or newer).
    3. Click "Manage SDKs" -> "Install SDK" -> select nRF Connect SDK v2.7.0 (or newer).
------------------------------------------------------------------------------
EOF
  return 0
}

# Full multi-layer discovery routine (can be re-run after VS Code installation)
run_discovery() {
  log INFO "Running multi-layer toolchain & VS Code nRF Connect SDK discovery..."

  # Layer 1: Environment variables
  if [[ -n "${ZEPHYR_BASE:-}" ]]; then
    local zb=""
    if zb="$(resolve_zephyr_base "${ZEPHYR_BASE}")"; then
      FOUND_ZEPHYR_BASE="${zb}"; SRC_ZEPHYR_BASE="env:ZEPHYR_BASE"; VER_ZEPHYR_BASE="$(read_zephyr_version "${zb}")"
      log OK "Found ZEPHYR_BASE [env]: ${zb} (${VER_ZEPHYR_BASE})"
    else
      log WARN "ZEPHYR_BASE env var is set but invalid: ${ZEPHYR_BASE}"
    fi
  fi
  if [[ -n "${ZEPHYR_SDK_INSTALL_DIR:-}" && -d "${ZEPHYR_SDK_INSTALL_DIR}" ]]; then
    if [[ -x "${ZEPHYR_SDK_INSTALL_DIR}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc" ]]; then
      FOUND_SDK_DIR="${ZEPHYR_SDK_INSTALL_DIR}"; SRC_SDK_DIR="env:ZEPHYR_SDK_INSTALL_DIR"; VER_SDK_DIR="$(basename "${ZEPHYR_SDK_INSTALL_DIR}")"
      set_tool_if_empty gcc "${ZEPHYR_SDK_INSTALL_DIR}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc" "env:ZEPHYR_SDK_INSTALL_DIR" || true
    fi
  fi

  # Layer 2: Explicit --toolchain-root argument
  if [[ -n "${CUSTOM_ROOT_ARG}" ]]; then
    scan_custom_root "${CUSTOM_ROOT_ARG}" "cli:--toolchain-root"
  fi

  # Layer 3: Existing ~/.zephyr-creator-studio/env.json
  if [[ -f "${ENV_JSON}" ]]; then
    log DEBUG "Checking existing config: ${ENV_JSON}"
    while IFS='=' read -r k v; do
      [[ -z "${k}" || -z "${v}" ]] && continue
      case "${k}" in
        zephyrBase)
          if [[ -z "${FOUND_ZEPHYR_BASE}" ]]; then
            local zb=""
            zb="$(resolve_zephyr_base "${v}" || true)"
            [[ -n "${zb}" ]] && { FOUND_ZEPHYR_BASE="${zb}"; SRC_ZEPHYR_BASE="env.json"; VER_ZEPHYR_BASE="$(read_zephyr_version "${zb}")"; }
          fi ;;
        zephyrSdkDir)
          if [[ -z "${FOUND_SDK_DIR}" && -d "${v}" && -x "${v}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc" ]]; then
            FOUND_SDK_DIR="${v}"; SRC_SDK_DIR="env.json"; VER_SDK_DIR="$(basename "${v}")"
          fi ;;
        toolchainBundleDir) scan_ncs_bundle "${v}" "env.json" ;;
        westPath)   set_tool_if_empty west    "${v}" "env.json" || true ;;
        cmakePath)  set_tool_if_empty cmake   "${v}" "env.json" || true ;;
        ninjaPath)  set_tool_if_empty ninja   "${v}" "env.json" || true ;;
        dtcPath)    set_tool_if_empty dtc     "${v}" "env.json" || true ;;
        pythonPath) set_tool_if_empty python3 "${v}" "env.json" || true ;;
        gccPath)    set_tool_if_empty gcc     "${v}" "env.json" || true ;;
        gitPath)    set_tool_if_empty git     "${v}" "env.json" || true ;;
        gperfPath)  set_tool_if_empty gperf   "${v}" "env.json" || true ;;
      esac
    done < <(parse_json_paths "${ENV_JSON}" "envjson")
  fi

  # Layer 4: VS Code settings.json (Code, Insiders, VSCodium, VS Code Server, workspace .vscode)
  local vscode_settings=(
    "${PWD}/.vscode/settings.json"
    "${HOME}/.config/Code/User/settings.json"
    "${HOME}/.config/Code - Insiders/User/settings.json"
    "${HOME}/.config/VSCodium/User/settings.json"
    "${HOME}/.vscode-server/data/Machine/settings.json"
    "${HOME}/Library/Application Support/Code/User/settings.json"
    "${HOME}/Library/Application Support/Code - Insiders/User/settings.json"
    "${HOME}/Library/Application Support/VSCodium/User/settings.json"
  )
  local extra_roots=()
  local sf
  for sf in "${vscode_settings[@]}"; do
    [[ -f "${sf}" ]] || continue
    log DEBUG "Parsing VS Code settings: ${sf}"
    while IFS='=' read -r k v; do
      [[ -z "${k}" || -z "${v}" ]] && continue
      log DEBUG "  VS Code ${k} = ${v}"
      case "${k}" in
        nrf-connect.topdir)         extra_roots+=("${v}") ;;
        nrf-connect.toolchain.path) extra_roots+=("${v}") ;;
        nrf-connect.sdkManager.home) extra_roots+=("${v}") ;;
        nrf-connect.nrfutil.home)
          if [[ -x "${v}/bin/nrfutil" && -z "${FOUND_NRFUTIL}" ]]; then
            FOUND_NRFUTIL="${v}/bin/nrfutil"
          fi ;;
      esac
    done < <(parse_json_paths "${sf}" "vscode")
  done

  if (( ${#extra_roots[@]} > 0 )); then
    local er
    for er in "${extra_roots[@]}"; do
      scan_custom_root "${er}" "vscode-settings"
    done
  fi

  # Layer 5: nrfutil CLI (discovers custom toolchain-manager / sdk-manager install dirs)
  local nrfutil_candidates=("nrfutil" "${HOME}/.nrfutil/bin/nrfutil" "${HOME}/.local/bin/nrfutil" "/usr/local/bin/nrfutil" "/opt/nordic/nrfutil/bin/nrfutil")
  local nc
  for nc in "${nrfutil_candidates[@]}"; do
    [[ -n "${FOUND_NRFUTIL}" ]] && break
    local resolved="${nc}"
    [[ "${nc}" != */* ]] && resolved="$(command -v "${nc}" 2>/dev/null || true)"
    if [[ -n "${resolved}" && -x "${resolved}" ]]; then
      local nver=""
      if nver="$(try_exec_bin "${resolved}" "--version")"; then
        FOUND_NRFUTIL="${resolved}"
        VER_NRFUTIL="${nver}"
        log OK "Found nrfutil: ${resolved} (${nver})"
      fi
    fi
  done
  if [[ -n "${FOUND_NRFUTIL}" ]]; then
    local mgr_out=""
    mgr_out="$("${FOUND_NRFUTIL}" toolchain-manager config --show 2>/dev/null || true)"
    local tm_dir=""
    tm_dir="$(printf '%s\n' "${mgr_out}" | sed -n 's/^[[:space:]]*install-dir[[:space:]]*=[[:space:]]*//p' | head -n1 || true)"
    if [[ -n "${tm_dir}" && -d "${tm_dir}" ]]; then
      log DEBUG "nrfutil toolchain-manager install-dir: ${tm_dir}"
      scan_custom_root "${tm_dir}" "nrfutil-config"
    fi
    local sm_out=""
    sm_out="$("${FOUND_NRFUTIL}" sdk-manager config --show 2>/dev/null || true)"
    local sm_dir=""
    sm_dir="$(printf '%s\n' "${sm_out}" | sed -n 's/^[[:space:]]*install-dir[[:space:]]*=[[:space:]]*//p' | head -n1 || true)"
    if [[ -n "${sm_dir}" && -d "${sm_dir}" ]]; then
      log DEBUG "nrfutil sdk-manager install-dir: ${sm_dir}"
      scan_custom_root "${sm_dir}" "nrfutil-sdk-config"
    fi
  fi

  # Layer 6: Default VS Code / nRF Connect SDK directories on Linux & macOS
  local ncs_roots=(
    "${HOME}/ncs"
    "/opt/nordic/ncs"
    "/opt/ncs"
    "/usr/local/ncs"
  )
  local nr
  for nr in "${ncs_roots[@]}"; do
    [[ -d "${nr}" ]] && scan_custom_root "${nr}" "ncs-default"
  done

  # Layer 7: Standalone Zephyr workspace, venv, and SDK directories
  for zroot in "${INSTALL_PREFIX}/zephyr" "${HOME}/zephyrproject/zephyr" "/opt/zephyrproject/zephyr"; do
    if [[ -z "${FOUND_ZEPHYR_BASE}" ]]; then
      local zb=""
      zb="$(resolve_zephyr_base "${zroot}" || true)"
      if [[ -n "${zb}" ]]; then
        FOUND_ZEPHYR_BASE="${zb}"; SRC_ZEPHYR_BASE="standalone-workspace"; VER_ZEPHYR_BASE="$(read_zephyr_version "${zb}")"
        log OK "Found standalone ZEPHYR_BASE: ${zb} (${VER_ZEPHYR_BASE})"
      fi
    fi
  done

  local sdir
  for sdir in "${HOME}"/zephyr-sdk-* /opt/zephyr-sdk-* /usr/local/zephyr-sdk-*; do
    [[ -d "${sdir}" ]] || continue
    if [[ -x "${sdir}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc" ]]; then
      [[ -z "${FOUND_SDK_DIR}" ]] && { FOUND_SDK_DIR="${sdir}"; SRC_SDK_DIR="standalone-sdk"; VER_SDK_DIR="$(basename "${sdir}")"; }
      set_tool_if_empty gcc "${sdir}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc" "standalone-sdk" || true
    fi
  done

  # Layer 8: venv, ~/.local/bin, and system PATH
  for vwest in "${INSTALL_PREFIX}/.venv/bin/west" "${HOME}/zephyrproject/.venv/bin/west" "${HOME}/.local/bin/west"; do
    set_tool_if_empty west "${vwest}" "venv-local" || true
  done
  set_tool_if_empty west    "west"                 "PATH" || true
  set_tool_if_empty cmake   "cmake"                "PATH" || true
  set_tool_if_empty ninja   "ninja"                "PATH" || true
  set_tool_if_empty dtc     "dtc"                  "PATH" || true
  set_tool_if_empty python3 "python3"              "PATH" || true
  set_tool_if_empty gcc     "arm-zephyr-eabi-gcc"  "PATH" || true
  set_tool_if_empty git     "git"                  "PATH" || true
  set_tool_if_empty gperf   "gperf"                "PATH" || true

  # Optional hardware/flashing helpers
  local jlink_c
  for jlink_c in "JLinkExe" "/opt/SEGGER/JLink/JLinkExe" "/usr/bin/JLinkExe" "/usr/local/bin/JLinkExe" "/Applications/SEGGER/JLink/JLinkExe"; do
    local jr="${jlink_c}"
    [[ "${jlink_c}" != */* ]] && jr="$(command -v "${jlink_c}" 2>/dev/null || true)"
    if [[ -n "${jr}" && -x "${jr}" ]]; then FOUND_JLINK="${jr}"; break; fi
  done
  for nrfj_c in "nrfjprog" "/usr/local/bin/nrfjprog" "/opt/nrf-command-line-tools/bin/nrfjprog"; do
    local njr="${nrfj_c}"
    [[ "${nrfj_c}" != */* ]] && njr="$(command -v "${nrfj_c}" 2>/dev/null || true)"
    if [[ -n "${njr}" && -x "${njr}" ]]; then FOUND_NRFJPROG="${njr}"; break; fi
  done
  FOUND_DFU="$(command -v dfu-util 2>/dev/null || true)"
}

list_missing_required() {
  local miss=()
  [[ -z "${FOUND_WEST}" ]]        && miss+=("west")
  [[ -z "${FOUND_CMAKE}" ]]       && miss+=("cmake")
  [[ -z "${FOUND_NINJA}" ]]       && miss+=("ninja")
  [[ -z "${FOUND_DTC}" ]]         && miss+=("dtc")
  [[ -z "${FOUND_PYTHON}" ]]      && miss+=("python3")
  [[ -z "${FOUND_GCC}" ]]         && miss+=("arm-zephyr-eabi-gcc")
  [[ -z "${FOUND_ZEPHYR_BASE}" ]] && miss+=("ZEPHYR_BASE")
  printf '%s' "${miss[*]:-}"
}

prompt_custom_paths() {
  printf '\n[?] Provide an existing nRF Connect SDK / Zephyr path.\n'
  printf '    Tip: You can enter your NCS root (e.g. ~/ncs), a toolchain bundle folder,\n'
  printf '         or press Enter to specify individual tool paths.\n'
  read -r -p "NCS / Toolchain root path (blank for individual prompts): " custom_root
  custom_root="$(normalize_path "${custom_root}")"
  if [[ -n "${custom_root}" ]]; then
    if [[ -d "${custom_root}" ]]; then
      scan_custom_root "${custom_root}" "custom"
      log INFO "Scanned custom root: ${custom_root}"
    else
      log ERROR "Directory does not exist: ${custom_root}"
    fi
  fi

  if [[ -z "${FOUND_WEST}" ]]; then
    read -r -p "Path to west executable (or blank to skip): " p
    p="$(normalize_path "${p}")"
    [[ -n "${p}" ]] && { [[ -d "${p}" ]] && p="${p}/west"; set_tool_if_empty west "${p}" "custom" || log ERROR "Invalid west executable: ${p}"; }
  fi
  if [[ -z "${FOUND_CMAKE}" ]]; then
    read -r -p "Path to cmake executable (or blank to skip): " p
    p="$(normalize_path "${p}")"
    [[ -n "${p}" ]] && { [[ -d "${p}" ]] && p="${p}/cmake"; set_tool_if_empty cmake "${p}" "custom" || log ERROR "Invalid cmake executable: ${p}"; }
  fi
  if [[ -z "${FOUND_NINJA}" ]]; then
    read -r -p "Path to ninja executable (or blank to skip): " p
    p="$(normalize_path "${p}")"
    [[ -n "${p}" ]] && { [[ -d "${p}" ]] && p="${p}/ninja"; set_tool_if_empty ninja "${p}" "custom" || log ERROR "Invalid ninja executable: ${p}"; }
  fi
  if [[ -z "${FOUND_DTC}" ]]; then
    read -r -p "Path to dtc executable (or blank to skip): " p
    p="$(normalize_path "${p}")"
    [[ -n "${p}" ]] && { [[ -d "${p}" ]] && p="${p}/dtc"; set_tool_if_empty dtc "${p}" "custom" || log ERROR "Invalid dtc executable: ${p}"; }
  fi
  if [[ -z "${FOUND_PYTHON}" ]]; then
    read -r -p "Path to python3 executable (or blank to skip): " p
    p="$(normalize_path "${p}")"
    [[ -n "${p}" ]] && { [[ -d "${p}" ]] && p="${p}/python3"; set_tool_if_empty python3 "${p}" "custom" || log ERROR "Invalid python3 executable: ${p}"; }
  fi
  if [[ -z "${FOUND_ZEPHYR_BASE}" ]]; then
    read -r -p "Path to ZEPHYR_BASE or NCS topdir (e.g. ~/ncs/v2.7.0 or .../zephyr): " p
    p="$(normalize_path "${p}")"
    if [[ -n "${p}" ]]; then
      local zb=""
      if zb="$(resolve_zephyr_base "${p}")"; then
        FOUND_ZEPHYR_BASE="${zb}"; SRC_ZEPHYR_BASE="custom"; VER_ZEPHYR_BASE="$(read_zephyr_version "${zb}")"
        log OK "Validated ZEPHYR_BASE: ${zb} (${VER_ZEPHYR_BASE})"
      else
        log ERROR "Invalid ZEPHYR_BASE (CMakeLists.txt not found): ${p}"
      fi
    fi
  fi
  if [[ -z "${FOUND_GCC}" || -z "${FOUND_SDK_DIR}" ]]; then
    read -r -p "Path to Zephyr SDK folder or arm-zephyr-eabi-gcc binary: " p
    p="$(normalize_path "${p}")"
    if [[ -n "${p}" ]]; then
      if [[ -x "${p}" && -f "${p}" ]]; then
        set_tool_if_empty gcc "${p}" "custom" || log ERROR "Invalid gcc executable: ${p}"
      elif [[ -x "${p}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc" ]]; then
        FOUND_SDK_DIR="${p}"; SRC_SDK_DIR="custom"; VER_SDK_DIR="$(basename "${p}")"
        set_tool_if_empty gcc "${p}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc" "custom" || true
        log OK "Validated Zephyr SDK: ${p}"
      elif [[ -x "${p}/opt/zephyr-sdk/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc" ]]; then
        FOUND_SDK_DIR="${p}/opt/zephyr-sdk"; SRC_SDK_DIR="custom"; VER_SDK_DIR="zephyr-sdk"
        set_tool_if_empty gcc "${p}/opt/zephyr-sdk/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc" "custom" || true
        log OK "Validated NCS bundled SDK: ${FOUND_SDK_DIR}"
      else
        log ERROR "Could not find arm-zephyr-eabi-gcc inside: ${p}"
      fi
    fi
  fi
}

install_standalone_cli() {
  log INFO "Starting standalone CLI toolchain installation (--standalone)..."
  # System prerequisites
  local need_sys=0
  for t in git cmake ninja dtc python3 gperf xz; do
    command -v "${t}" >/dev/null 2>&1 || need_sys=1
  done
  if ! command -v wget >/dev/null 2>&1 && ! command -v curl >/dev/null 2>&1; then
    need_sys=1
  fi
  if (( need_sys == 1 )); then
    case "${PKG_MGR}" in
      apt)
        sudo apt-get update -y >> "${LOG_FILE}" 2>&1
        sudo apt-get install -y --no-install-recommends \
          git cmake ninja-build gperf ccache dfu-util device-tree-compiler wget curl \
          python3 python3-dev python3-pip python3-venv xz-utils file make gcc libsdl2-dev >> "${LOG_FILE}" 2>&1 ;;
      dnf)
        sudo dnf install -y git cmake ninja-build gperf ccache dfu-util dtc wget curl \
          python3 python3-pip xz file make gcc >> "${LOG_FILE}" 2>&1 ;;
      pacman)
        sudo pacman -Sy --noconfirm git cmake ninja gperf ccache dfu-util dtc wget curl \
          python python-pip xz file make gcc >> "${LOG_FILE}" 2>&1 ;;
      zypper)
        sudo zypper --non-interactive install git cmake ninja gperf ccache dfu-util dtc wget curl \
          python3 python3-pip xz file make gcc >> "${LOG_FILE}" 2>&1 ;;
      brew)
        brew install cmake ninja gperf python3 ccache dtc wget xz dfu-util >> "${LOG_FILE}" 2>&1 ;;
      *)
        log ERROR "No supported package manager found. Please install via VS Code nRF Connect extension instead."
        return 1 ;;
    esac
    log OK "System prerequisites installed via ${PKG_MGR}."
  fi

  local venv_dir="${INSTALL_PREFIX}/.venv"
  if [[ -z "${FOUND_WEST}" ]]; then
    mkdir -p "${INSTALL_PREFIX}"
    if ! python3 -m venv --help >/dev/null 2>&1; then
      log ERROR "python3-venv module is unavailable. Install python3-venv and retry."
      return 1
    fi
    python3 -m venv "${venv_dir}" >> "${LOG_FILE}" 2>&1
    "${venv_dir}/bin/pip" install --upgrade pip west >> "${LOG_FILE}" 2>&1
    set_tool_if_empty west "${venv_dir}/bin/west" "venv" || true
  fi

  if [[ -z "${FOUND_ZEPHYR_BASE}" && -n "${FOUND_WEST}" ]]; then
    mkdir -p "${INSTALL_PREFIX}"
    if [[ ! -d "${INSTALL_PREFIX}/.west" ]]; then
      log INFO "Running west init --mr ${ZEPHYR_VERSION} ${INSTALL_PREFIX}..."
      "${FOUND_WEST}" init --mr "${ZEPHYR_VERSION}" "${INSTALL_PREFIX}" >> "${LOG_FILE}" 2>&1
    fi
    log INFO "Running west update..."
    (cd "${INSTALL_PREFIX}" && "${FOUND_WEST}" update >> "${LOG_FILE}" 2>&1)
    if [[ -x "${venv_dir}/bin/pip" && -f "${INSTALL_PREFIX}/zephyr/scripts/requirements.txt" ]]; then
      "${venv_dir}/bin/pip" install -r "${INSTALL_PREFIX}/zephyr/scripts/requirements.txt" >> "${LOG_FILE}" 2>&1 || \
        log WARN "Some optional Zephyr Python requirements failed; check ${LOG_FILE}."
    fi
    FOUND_ZEPHYR_BASE="${INSTALL_PREFIX}/zephyr"
    SRC_ZEPHYR_BASE="standalone-install"
    VER_ZEPHYR_BASE="$(read_zephyr_version "${FOUND_ZEPHYR_BASE}")"
  fi

  if [[ -z "${FOUND_GCC}" ]]; then
    local os_tag="linux" arch_tag="x86_64"
    [[ "${OS}" == "Darwin" ]] && os_tag="macos"
    [[ "${ARCH}" == "arm64" || "${ARCH}" == "aarch64" ]] && arch_tag="aarch64"
    local sdk_tar="zephyr-sdk-${SDK_VERSION}_${os_tag}-${arch_tag}_minimal.tar.xz"
    local sdk_url="https://github.com/zephyrproject-rtos/sdk-ng/releases/download/v${SDK_VERSION}/${sdk_tar}"
    local tmp_tar="/tmp/${sdk_tar}"
    log INFO "Downloading ${sdk_url}..."
    if command -v curl >/dev/null 2>&1; then
      curl -fL --retry 3 -o "${tmp_tar}" "${sdk_url}" >> "${LOG_FILE}" 2>&1
    else
      wget -q --show-progress -O "${tmp_tar}" "${sdk_url}"
    fi
    tar -xf "${tmp_tar}" -C "${HOME}"
    rm -f "${tmp_tar}"
    local target_sdk="${HOME}/zephyr-sdk-${SDK_VERSION}"
    (cd "${target_sdk}" && ./setup.sh -t arm-zephyr-eabi -h -c >> "${LOG_FILE}" 2>&1)
    FOUND_SDK_DIR="${target_sdk}"; SRC_SDK_DIR="standalone-install"; VER_SDK_DIR="zephyr-sdk-${SDK_VERSION}"
    set_tool_if_empty gcc "${target_sdk}/arm-zephyr-eabi/bin/arm-zephyr-eabi-gcc" "standalone-install" || true
  fi
  run_discovery
}

# Run initial detection
check_vscode_extension
if (( INSTALL_VSCODE_EXT_ONLY == 1 )); then
  install_vscode_nrf_extension
  exit $?
fi

run_discovery
MISSING="$(list_missing_required)"

# Interactive prompt if anything required is missing
if [[ -n "${MISSING}" && "${CHECK_ONLY}" -eq 0 ]]; then
  if (( STANDALONE_MODE == 1 && NON_INTERACTIVE == 1 )); then
    install_standalone_cli
    MISSING="$(list_missing_required)"
  elif (( NON_INTERACTIVE == 0 && IS_TTY == 1 )); then
    printf '\n[!] Missing required Zephyr / nRF Connect SDK dependencies: %s\n' "${MISSING}"
    printf '    How would you like to proceed?\n'
    printf '      1) Install via VS Code nRF Connect Extension (Recommended)\n'
    printf '      2) Provide exact existing path(s) (NCS root / toolchain bundle / custom binary)\n'
    printf '      3) Standalone CLI install (apt/dnf/brew + west + Zephyr SDK)\n'
    printf '      4) Skip for now\n'
    read -r -p "Choose [1/2/3/4]: " choice
    case "${choice}" in
      1)
        install_vscode_nrf_extension || true
        read -r -p "Press Enter once you finish installing Toolchain & SDK in VS Code to re-scan (or type 'q' to exit): " done_ans
        if [[ "${done_ans}" != "q" && "${done_ans}" != "Q" ]]; then
          run_discovery
          MISSING="$(list_missing_required)"
        fi ;;
      2)
        prompt_custom_paths
        MISSING="$(list_missing_required)" ;;
      3)
        install_standalone_cli
        MISSING="$(list_missing_required)" ;;
      *)
        log INFO "User chose to skip missing dependency installation." ;;
    esac
  else
    log WARN "Non-interactive/non-TTY session with missing deps: ${MISSING}. Re-run interactively or pass --toolchain-root <dir>."
  fi
fi

# Persist validated paths to env.json & env.sh (strict JSON escaping, never breaks on quotes/spaces)
if (( CHECK_ONLY == 0 )); then
  NOW_UTC="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  SAVED_PY_HOME=""
  SAVED_PY_PATH=""
  if [[ -n "${FOUND_TC_BUNDLE}" ]]; then
    if [[ -x "${FOUND_TC_BUNDLE}/opt/bin/python3" || -x "${FOUND_TC_BUNDLE}/opt/bin/python" ]]; then
      SAVED_PY_HOME="${FOUND_TC_BUNDLE}/opt/bin"
    fi
    for sd in "opt/bin/Lib" "opt/bin/Lib/site-packages"; do
      [[ -d "${FOUND_TC_BUNDLE}/${sd}" ]] && SAVED_PY_PATH="${SAVED_PY_PATH:+${SAVED_PY_PATH}:}${FOUND_TC_BUNDLE}/${sd}"
    done
    for sp in "${FOUND_TC_BUNDLE}"/usr/local/lib/python*/site-packages "${FOUND_TC_BUNDLE}"/usr/lib/python*/site-packages "${FOUND_TC_BUNDLE}"/usr/lib/python*/dist-packages; do
      [[ -d "${sp}" ]] && SAVED_PY_PATH="${SAVED_PY_PATH:+${SAVED_PY_PATH}:}${sp}"
    done
  fi
  cat > "${ENV_JSON}" <<EOF
{
  "zephyrBase": "$(json_escape "${FOUND_ZEPHYR_BASE}")",
  "zephyrSdkDir": "$(json_escape "${FOUND_SDK_DIR}")",
  "toolchainBundleDir": "$(json_escape "${FOUND_TC_BUNDLE}")",
  "pythonHome": "$(json_escape "${SAVED_PY_HOME}")",
  "pythonPathEnv": "$(json_escape "${SAVED_PY_PATH}")",
  "westPath": "$(json_escape "${FOUND_WEST}")",
  "cmakePath": "$(json_escape "${FOUND_CMAKE}")",
  "ninjaPath": "$(json_escape "${FOUND_NINJA}")",
  "dtcPath": "$(json_escape "${FOUND_DTC}")",
  "pythonPath": "$(json_escape "${FOUND_PYTHON}")",
  "gccPath": "$(json_escape "${FOUND_GCC}")",
  "gitPath": "$(json_escape "${FOUND_GIT}")",
  "gperfPath": "$(json_escape "${FOUND_GPERF}")",
  "nrfutilPath": "$(json_escape "${FOUND_NRFUTIL}")",
  "jlinkPath": "$(json_escape "${FOUND_JLINK}")",
  "nrfjprogPath": "$(json_escape "${FOUND_NRFJPROG}")",
  "vscodeExtensionInstalled": $( (( VSCODE_NRF_EXT == 1 )) && echo "true" || echo "false" ),
  "source": "$(json_escape "${SRC_WEST:-${SRC_ZEPHYR_BASE:-none}}")",
  "checkedAt": "${NOW_UTC}"
}
EOF

  {
    echo "# Generated by Zephyr Creator Studio setup-zephyr.sh at ${NOW_UTC}"
    [[ -n "${FOUND_ZEPHYR_BASE}" ]] && printf 'export ZEPHYR_BASE=%q\n' "${FOUND_ZEPHYR_BASE}"
    [[ -n "${FOUND_SDK_DIR}" ]]     && printf 'export ZEPHYR_SDK_INSTALL_DIR=%q\n' "${FOUND_SDK_DIR}"
    [[ -n "${SAVED_PY_HOME}" ]]     && printf 'export PYTHONHOME=%q\n' "${SAVED_PY_HOME}"
    [[ -n "${SAVED_PY_PATH}" ]]     && printf 'export PYTHONPATH=%q:"${PYTHONPATH:-}"\n' "${SAVED_PY_PATH}"
    if [[ -n "${FOUND_TC_BUNDLE}" ]]; then
      for sd in "usr/local/bin" "opt/bin" "opt/bin/Scripts" "usr/bin" "opt/zephyr-sdk/arm-zephyr-eabi/bin"; do
        [[ -d "${FOUND_TC_BUNDLE}/${sd}" ]] && printf 'export PATH=%q:"${PATH}"\n' "${FOUND_TC_BUNDLE}/${sd}"
      done
    fi
    [[ -d "${INSTALL_PREFIX}/.venv/bin" ]] && printf 'export PATH=%q:"${PATH}"\n' "${INSTALL_PREFIX}/.venv/bin"
  } > "${ENV_SH}"
  chmod 600 "${ENV_JSON}" "${ENV_SH}" 2>/dev/null || true
  log OK "Saved validated environment config to ${ENV_JSON} and ${ENV_SH}"
fi

# Final Verification Summary
print_row() {
  local label="$1" val="$2" src="$3" ver="$4"
  if [[ -n "${val}" ]]; then
    log OK   "$(printf '%-20s : %s  [%s]  %s' "${label}" "${val}" "${src:-ok}" "${ver}")"
  else
    log WARN "$(printf '%-20s : MISSING' "${label}")"
  fi
}

log INFO "================ Final Verification Summary ================"
print_row "west"                 "${FOUND_WEST}"        "${SRC_WEST}"        "${VER_WEST}"
print_row "cmake"                "${FOUND_CMAKE}"       "${SRC_CMAKE}"       "${VER_CMAKE}"
print_row "ninja"                "${FOUND_NINJA}"       "${SRC_NINJA}"       "${VER_NINJA}"
print_row "dtc"                  "${FOUND_DTC}"         "${SRC_DTC}"         "${VER_DTC}"
print_row "python3"              "${FOUND_PYTHON}"      "${SRC_PYTHON}"      "${VER_PYTHON}"
print_row "arm-zephyr-eabi-gcc"  "${FOUND_GCC}"         "${SRC_GCC}"         "${VER_GCC}"
print_row "ZEPHYR_BASE"          "${FOUND_ZEPHYR_BASE}" "${SRC_ZEPHYR_BASE}" "${VER_ZEPHYR_BASE}"
log INFO "$(printf '%-20s : %s' "ZEPHYR_SDK_DIR" "${FOUND_SDK_DIR:-not set}")"
log INFO "$(printf '%-20s : %s' "NCS Toolchain Bundle" "${FOUND_TC_BUNDLE:-not used}")"
log INFO "$(printf '%-20s : %s' "git (optional)" "${FOUND_GIT:-missing}")"
log INFO "$(printf '%-20s : %s' "gperf (optional)" "${FOUND_GPERF:-missing}")"
log INFO "$(printf '%-20s : %s' "nrfutil (optional)" "${FOUND_NRFUTIL:-missing}")"
log INFO "$(printf '%-20s : %s' "VS Code nRF Ext" "$( (( VSCODE_NRF_EXT == 1 )) && echo 'installed' || echo 'not detected' )")"
log INFO "$(printf '%-20s : %s' "JLinkExe (optional)" "${FOUND_JLINK:-missing}")"
log INFO "$(printf '%-20s : %s' "nrfjprog (optional)" "${FOUND_NRFJPROG:-missing}")"
log INFO "$(printf '%-20s : %s' "dfu-util (optional)" "${FOUND_DFU:-missing}")"
log INFO "Log file             : ${LOG_FILE}"

if [[ -z "${MISSING}" ]]; then
  log OK "All required Zephyr / nRF Connect SDK dependencies are verified and ready."
  exit 0
else
  log WARN "Still missing required dependencies: ${MISSING}"
  log INFO "Recommended fix: Install 'nRF Connect for VS Code Extension Pack' in VS Code, install Toolchain + SDK, then re-run this script."
  exit 2
fi

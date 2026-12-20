#!/usr/bin/env bash
set -euo pipefail

# JoySing Headless Linux Installer (Debian / Ubuntu / Raspberry Pi OS)
# Installs joysing-headless, mpv/ffmpeg/yt-dlp, systemd unit, and /var/lib/joysing.

REPO="${JOYSING_REPO:-}"
VERSION="${JOYSING_VERSION:-latest}"
INSTALL_BIN="/var/lib/joysing/bin/joysing-headless"
SERVICE_FILE="/etc/systemd/system/joysing-headless.service"
ENV_FILE="/etc/default/joysing-headless"
DATA_DIR="/var/lib/joysing"
USER_NAME="joysing"

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Please run as root (e.g. sudo bash $0)." >&2
  exit 1
fi

ARCH="$(uname -m)"
case "${ARCH}" in
  x86_64 | amd64)
    TARGET_ARCH="x86_64"
    ;;
  aarch64 | arm64)
    TARGET_ARCH="aarch64"
    ;;
  *)
    echo "Unsupported architecture: ${ARCH}. Supported: x86_64, aarch64." >&2
    exit 1
    ;;
esac

echo "[1/5] Installing runtime dependencies (mpv, ffmpeg, yt-dlp, curl)..."
if command -v apt-get >/dev/null 2>&1; then
  apt-get update
  apt-get install -y mpv ffmpeg curl ca-certificates
  if ! command -v yt-dlp >/dev/null 2>&1; then
    apt-get install -y yt-dlp || true
  fi
fi

if ! command -v yt-dlp >/dev/null 2>&1; then
  echo "Downloading latest yt-dlp binary for ${TARGET_ARCH}..."
  if [[ "${TARGET_ARCH}" == "aarch64" ]]; then
    YTDLP_ASSET="yt-dlp_linux_aarch64"
  else
    YTDLP_ASSET="yt-dlp_linux"
  fi
  curl -fsSL "https://github.com/yt-dlp/yt-dlp/releases/latest/download/${YTDLP_ASSET}" -o /usr/local/bin/yt-dlp
  chmod 0755 /usr/local/bin/yt-dlp
fi

echo "[2/5] Checking mpv rubberband filter support..."
if mpv --af=help 2>/dev/null | grep -qi rubberband || ffmpeg -hide_banner -filters 2>/dev/null | grep -qi rubberband; then
  echo "  -> rubberband filter detected."
else
  echo "  -> WARNING: rubberband filter not detected in mpv/ffmpeg; key shifting may not work." >&2
fi

echo "[3/5] Installing joysing-headless binary..."
mkdir -p "$(dirname "${INSTALL_BIN}")"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOCAL_BIN="${SCRIPT_DIR}/../src-tauri/target/release/joysing-headless"
if [[ -f "${SCRIPT_DIR}/joysing-headless" ]]; then
  install -m 0755 "${SCRIPT_DIR}/joysing-headless" "${INSTALL_BIN}"
elif [[ -f "${LOCAL_BIN}" ]]; then
  install -m 0755 "${LOCAL_BIN}" "${INSTALL_BIN}"
elif [[ -n "${REPO}" ]]; then
  TARBALL="joysing-headless-linux-${TARGET_ARCH}.tar.gz"
  if [[ "${VERSION}" == "latest" ]]; then
    URL="https://github.com/${REPO}/releases/latest/download/${TARBALL}"
  else
    URL="https://github.com/${REPO}/releases/download/${VERSION}/${TARBALL}"
  fi
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "${TMP_DIR}"' EXIT
  echo "  -> Downloading ${URL}..."
  curl -fsSL "${URL}" -o "${TMP_DIR}/${TARBALL}"
  tar -xzf "${TMP_DIR}/${TARBALL}" -C "${TMP_DIR}"
  install -m 0755 "${TMP_DIR}/joysing-headless" "${INSTALL_BIN}"
else
  echo "No local joysing-headless binary found and JOYSING_REPO is not set." >&2
  echo "Build with: cargo build --manifest-path src-tauri/Cargo.toml --release --no-default-features --bin joysing-headless" >&2
  exit 1
fi

echo "[4/5] Configuring user (${USER_NAME}), groups (video, render, audio), and data directory..."
if ! id -u "${USER_NAME}" >/dev/null 2>&1; then
  useradd --system --no-create-home --shell /usr/sbin/nologin "${USER_NAME}"
fi
for grp in video render audio; do
  if getent group "${grp}" >/dev/null 2>&1; then
    usermod -aG "${grp}" "${USER_NAME}"
  fi
done
mkdir -p "${DATA_DIR}/media" "${DATA_DIR}/bin"
chown -R "${USER_NAME}:${USER_NAME}" "${DATA_DIR}"

PORT="8080"
if command -v ss >/dev/null 2>&1 && ss -ltn | grep -q ':8080 '; then
  PORT="8090"
  echo "  -> Port 8080 is already in use (e.g. by Pi-hole); defaulting JoySing to port ${PORT}."
fi

if [[ ! -f "${ENV_FILE}" ]]; then
  cat >"${ENV_FILE}" <<EOF
# Optional JoySing Headless overrides
JOYSING_PORT=${PORT}
JOYSING_DATA_DIR=${DATA_DIR}
# JOYSING_MEDIA_DIR=/mnt/media/karaoke
# JOYSING_DRM_CONNECTOR=HDMI-A-1
# JOYSING_AUDIO_DEVICE=alsa/hdmi:CARD=vc4hdmi0,DEV=0
# JOYSING_MPV_VO=auto
# JOYSING_ALLOW_POWER_CONTROL=false
# JOYSING_ALLOW_SELF_UPDATE=true
# JOYSING_REPO=candlectj/JoySingKTV
EOF
fi

echo "[5/5] Installing and enabling systemd service..."
if [[ -f "${SCRIPT_DIR}/joysing-headless.service" ]]; then
  install -m 0644 "${SCRIPT_DIR}/joysing-headless.service" "${SERVICE_FILE}"
elif [[ -f "${SCRIPT_DIR}/../deploy/joysing-headless.service" ]]; then
  install -m 0644 "${SCRIPT_DIR}/../deploy/joysing-headless.service" "${SERVICE_FILE}"
else
  cat >"${SERVICE_FILE}" <<EOF
[Unit]
Description=JoySing Karaoke Server (Headless HDMI/DRM)
After=network-online.target sound.target
Wants=network-online.target

[Service]
Type=simple
User=${USER_NAME}
Group=${USER_NAME}
SupplementaryGroups=video render audio
Environment=RUST_LOG=info
Environment=JOYSING_DATA_DIR=${DATA_DIR}
Environment=JOYSING_BIND=0.0.0.0
EnvironmentFile=-${ENV_FILE}
ExecStart=${INSTALL_BIN}
Restart=on-failure
RestartSec=3
TimeoutStopSec=10

[Install]
WantedBy=multi-user.target
EOF
fi

systemctl daemon-reload
systemctl enable --now joysing-headless.service

LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || echo '127.0.0.1')"
echo ""
echo "JoySing Headless installed and running!"
echo "  Mobile Queue: http://${LAN_IP}:${PORT}/"
echo "  Control UI:   http://${LAN_IP}:${PORT}/desktop"
echo "  Admin UI:     http://${LAN_IP}:${PORT}/admin"
echo "  Config file:  ${ENV_FILE}"
echo "  Logs:         sudo journalctl -u joysing-headless -f"

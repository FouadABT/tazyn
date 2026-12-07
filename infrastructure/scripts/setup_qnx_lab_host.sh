#!/usr/bin/env bash
# Prepare an Ubuntu 24.04 x86_64 host (native or WSL2) to run the QNX 8.0 QEMU quick-start image.
#
# Run as root:   sudo bash infrastructure/scripts/setup_qnx_lab_host.sh
#   WSL2:        wsl -d Ubuntu-24.04 -u root -- bash /mnt/c/<path>/infrastructure/scripts/setup_qnx_lab_host.sh
#
# Source: https://www.qnx.com/developers/docs/qnxeverywhere/com.qnx.doc.target_images/topic/qsti_qemu/getting_started.html
# (page dated 2026-09-24). Deliberate differences from that page, all graphics-only:
#   * no LunarG Vulkan SDK repo, no kisak-mesa PPA, no `apt upgrade`, no virglrenderer 1.1.1 source build:
#     the page states the default run (720p, no Vulkan) works without them. Ubuntu's libvirglrenderer-dev is used.
#   * `sphinx` (docs only) omitted; libslirp-dev added (QEMU user-mode networking fallback).
#   * libvirt-daemon-system added to provide the `virbr0` bridge the page assumes exists.
# This script does NOT install QNX SDP, QNX Software Center, licences or target images: those require a myQNX
# account and licence acceptance by a person (see docs/qnx/QNX_SETUP.md).
# Idempotent: re-running skips finished steps.
set -euo pipefail

QEMU_VERSION="${QEMU_VERSION:-10.1.2}"
SRC_DIR=/opt/src
export DEBIAN_FRONTEND=noninteractive

[ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 2; }
. /etc/os-release
[ "${ID}" = ubuntu ] || { echo "Ubuntu required (found ${ID})" >&2; exit 3; }

echo "== apt packages"
apt-get update -qq
apt-get install -y -qq \
  build-essential cmake ninja-build git wget xz-utils pkg-config python3-full python3-pip python3-venv pipx \
  bison flex libepoxy-dev meson \
  libcairo2-dev libgif-dev libglib2.0-dev libjpeg8-dev libpango1.0-dev libpixman-1-dev libsdl2-dev \
  libvirglrenderer-dev libslirp-dev \
  libvirt-daemon-system bridge-utils iproute2 netcat-openbsd openssh-client

echo "== QEMU ${QEMU_VERSION} (from source, official configure flags)"
if command -v qemu-system-x86_64 >/dev/null && qemu-system-x86_64 --version | grep -q "version ${QEMU_VERSION}"; then
  echo "already installed: $(qemu-system-x86_64 --version | head -1)"
else
  mkdir -p "${SRC_DIR}" && cd "${SRC_DIR}"
  [ -f "qemu-${QEMU_VERSION}.tar.xz" ] || wget -q "https://download.qemu.org/qemu-${QEMU_VERSION}.tar.xz"
  sha256sum "qemu-${QEMU_VERSION}.tar.xz"
  rm -rf "qemu-${QEMU_VERSION}" && tar xJf "qemu-${QEMU_VERSION}.tar.xz"
  cd "qemu-${QEMU_VERSION}"
  ./configure --target-list=x86_64-softmmu --enable-kvm --enable-opengl --enable-sdl --enable-virglrenderer \
    --enable-slirp
  make -j"$(nproc)"
  make install
fi

echo "== QEMU bridge helper ACL (as on the official page)"
mkdir -p /etc/qemu /usr/local/etc/qemu
grep -qx "allow virbr0" /etc/qemu/bridge.conf 2>/dev/null || echo "allow virbr0" >> /etc/qemu/bridge.conf
[ -e /usr/local/etc/qemu/bridge.conf ] || ln -s /etc/qemu/bridge.conf /usr/local/etc/qemu/bridge.conf

echo "== libvirt default network (virbr0)"
if [ -d /run/systemd/system ]; then
  systemctl enable --now libvirtd >/dev/null 2>&1 || true
  virsh net-autostart default >/dev/null 2>&1 || true
  virsh net-start default >/dev/null 2>&1 || true
else
  echo "systemd not running: enable it (WSL: [boot] systemd=true in /etc/wsl.conf, then wsl --shutdown) and re-run"
fi

echo "== summary"
qemu-system-x86_64 --version | head -1
ls -l /dev/kvm 2>/dev/null || echo "WARN /dev/kvm missing: the VM will be very slow"
ip -brief addr show virbr0 2>/dev/null || echo "WARN virbr0 not up yet"
cat /etc/qemu/bridge.conf
echo "Next (manual, needs your myQNX account): docs/qnx/QNX_SETUP.md section 3."

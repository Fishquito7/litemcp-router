#!/usr/bin/env bash
# LiteMCP-Router Linux Multi-Tenant Profile Sandbox Setup Script
# Run once on your Ubuntu/Debian/CentOS Linux server before starting PM2.
set -euo pipefail

echo "=== LiteMCP-Router Linux Profile Sandbox Setup ==="

# 1. Install Bubblewrap (bwrap) for OS-level mount + PID namespace isolation per user profile
if command -v apt-get >/dev/null 2>&1; then
  sudo apt-get update -y
  sudo apt-get install -y bubblewrap python3 python3-venv
elif command -v dnf >/dev/null 2>&1; then
  sudo dnf install -y bubblewrap python3
elif command -v yum >/dev/null 2>&1; then
  sudo yum install -y bubblewrap python3
else
  echo "[WARN] Unknown package manager. Please install 'bubblewrap' manually for namespace isolation."
fi

# 2. Verify bwrap availability
if command -v bwrap >/dev/null 2>&1; then
  echo "[OK] Bubblewrap detected at: $(which bwrap)"
  bwrap --ro-bind /usr /usr --ro-bind /bin /bin --ro-bind /lib /lib --tmpfs /tmp --unshare-pid -- true 2>/dev/null \
    && echo "[OK] Unprivileged bwrap namespace test PASSED!" \
    || echo "[WARN] Kernel may disable unprivileged user namespaces (check sysctl kernel.unprivileged_userns_clone=1); LiteMCP-Router will gracefully fall back to Profile workspace + env isolation."
fi

# 3. Prepare data/profiles directory with strict permissions (0700)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "${SCRIPT_DIR}/data/profiles"
chmod 700 "${SCRIPT_DIR}/data" "${SCRIPT_DIR}/data/profiles"

echo ""
echo "[DONE] Linux Profile sandbox directories ready at: ${SCRIPT_DIR}/data/profiles"
echo "Recommended .env flags on Linux:"
echo "  ENABLE_LINUX_BWRAP=auto"
echo "  ALLOW_HOST_STDIO_PATHS=false"

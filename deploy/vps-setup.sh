#!/usr/bin/env bash
set -euo pipefail

# One-shot Ubuntu/Debian VPS setup for BOVIC Premier Cleaning & Property Solutions
# Usage (as root on Contabo VPS):
#   curl -fsSL https://raw.githubusercontent.com/bovicpremier/boviccleaning/main/deploy/vps-setup.sh | bash

APP_DIR="/opt/boviccleaning"
REPO_URL="https://github.com/bovicpremier/boviccleaning.git"

echo "==> [1/6] Installing base packages, Node.js 22 LTS, PM2, and Caddy..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl gnupg git ufw debian-keyring debian-archive-keyring apt-transport-https

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if ! command -v pm2 >/dev/null 2>&1; then
  npm install -g pm2
fi

if ! command -v caddy >/dev/null 2>&1; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  apt-get update -y
  apt-get install -y caddy
fi

echo "==> [2/6] Configuring firewall (SSH, HTTP, HTTPS)..."
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo "==> [3/6] Cloning / updating repository in ${APP_DIR}..."
if [ -d "${APP_DIR}/.git" ]; then
  git -C "${APP_DIR}" fetch origin main
  git -C "${APP_DIR}" reset --hard origin/main
else
  git clone --branch main "${REPO_URL}" "${APP_DIR}"
fi

echo "==> [4/6] Installing backend dependencies..."
cd "${APP_DIR}/backend"
npm ci --omit=dev

if [ ! -f "${APP_DIR}/backend/.env" ]; then
  cp "${APP_DIR}/backend/.env.example" "${APP_DIR}/backend/.env"
  JWT_HEX="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
  sed -i "s|^BASE_URL=.*|BASE_URL=https://boviccleaning.com|" "${APP_DIR}/backend/.env"
  sed -i "s|^JWT_SECRET=.*|JWT_SECRET=${JWT_HEX}|" "${APP_DIR}/backend/.env"
  sed -i "s|^TRUST_PROXY=.*|TRUST_PROXY=1|" "${APP_DIR}/backend/.env"
  sed -i "s|^NODE_ENV=.*|NODE_ENV=production|" "${APP_DIR}/backend/.env"
  chmod 600 "${APP_DIR}/backend/.env"
  echo "    Created ${APP_DIR}/backend/.env (add your Turso, Stripe, and Email keys there)."
fi

echo "==> [5/6] Starting Node server with PM2..."
if pm2 describe bovic >/dev/null 2>&1; then
  pm2 restart bovic --update-env
else
  pm2 start "${APP_DIR}/backend/server.js" --name bovic --cwd "${APP_DIR}/backend"
fi
pm2 startup systemd -u root --hp /root >/dev/null 2>&1 || true
pm2 save

echo "==> [6/6] Configuring Caddy reverse proxy..."
cp "${APP_DIR}/deploy/Caddyfile" /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile
systemctl enable caddy
systemctl reload caddy || systemctl restart caddy

sleep 2
echo ""
echo "============================================================"
echo " Health check:"
curl -fsS http://127.0.0.1:3000/api/health && echo ""
echo "------------------------------------------------------------"
echo " Live right now via IP:  http://212.56.41.135"
echo " Domain (after DNS):     https://boviccleaning.com"
echo " Edit secrets:           nano ${APP_DIR}/backend/.env"
echo " Restart after .env:     pm2 restart bovic --update-env"
echo " Future deploys:         bash ${APP_DIR}/deploy/vps-update.sh"
echo "============================================================"

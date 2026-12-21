#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/opt/boviccleaning"
git -C "${APP_DIR}" pull --ff-only origin main
cd "${APP_DIR}/backend"
npm ci --omit=dev
pm2 restart bovic --update-env
curl -fsS http://127.0.0.1:3000/api/health && echo ""

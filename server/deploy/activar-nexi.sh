#!/usr/bin/env bash
# Activa la IA de NEXI: instala Ollama si falta, descarga el modelo y reinicia la API.
# Uso:  cd /opt/spiderfinance && git pull && sudo bash server/deploy/activar-nexi.sh
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Ejecútalo con sudo." >&2; exit 1; }
MODEL=llama3.2:3b

if ! command -v ollama >/dev/null; then
  command -v curl >/dev/null || { apt-get update -qq; apt-get install -y -qq curl; }
  curl -fsSL https://ollama.com/install.sh | sh
fi
systemctl enable -q --now ollama
echo "Descargando el modelo $MODEL (la primera vez tarda)..."
ollama pull "$MODEL"
systemctl restart spiderfinance-api
for _ in $(seq 1 20); do curl -fsS http://127.0.0.1:3000/api/salud >/dev/null 2>&1 && break; sleep 1; done
curl -fsS http://127.0.0.1:3000/api/salud >/dev/null || { echo "La API no arrancó: journalctl -u spiderfinance-api -n 30" >&2; exit 1; }
echo "Listo. Abre NEXI en el celular y entra con tu cuenta de SpiderFinance."

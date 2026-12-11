#!/usr/bin/env bash
# Copia de seguridad diaria de la base. Programar con:  crontab -e
#   30 3 * * * /opt/spiderfinance/server/deploy/backup.sh
# Guarda 14 días. Copia la carpeta de backups a OTRO equipo o a la nube: si el disco del laptop falla, se pierde todo.
set -euo pipefail
DIR=/var/backups/spiderfinance
mkdir -p "$DIR"
pg_dump --format=custom spiderfinance > "$DIR/spiderfinance-$(date +%F).dump"
find "$DIR" -name '*.dump' -mtime +14 -delete

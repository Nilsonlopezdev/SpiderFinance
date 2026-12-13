#!/usr/bin/env bash
# Copia de seguridad diaria de la base. Guarda 14 días.
# Copia la carpeta de backups a OTRO equipo o a la nube: si el disco del laptop falla, se pierde todo.
#
# Preparación (una sola vez):
#   sudo mkdir -p /var/backups/spiderfinance
#   sudo chown postgres:postgres /var/backups/spiderfinance
#   sudo chmod 755 /var/backups/spiderfinance      # el panel lee esta carpeta para mostrar la última copia
#   sudo chmod +x /opt/spiderfinance/server/deploy/backup.sh
# Probar:      sudo -u postgres /opt/spiderfinance/server/deploy/backup.sh && ls -lh /var/backups/spiderfinance
# Programar:   sudo crontab -u postgres -e   y agregar la línea:
#   30 3 * * * /opt/spiderfinance/server/deploy/backup.sh
set -euo pipefail
DIR=${BACKUP_DIR:-/var/backups/spiderfinance}
mkdir -p "$DIR"
pg_dump --format=custom spiderfinance > "$DIR/spiderfinance-$(date +%F).dump"
find "$DIR" -name '*.dump' -mtime +14 -delete

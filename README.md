# SpiderFinance — Finanzas personales

Aplicación de escritorio (Windows) con interfaz oscura para llevar ingresos, obligaciones,
historial, rachas, proyección y objetivos de ahorro. Todo se guarda en tu equipo.

## Usar la aplicación (sin instalar Python)

1. Ve a **Releases** en este repositorio y descarga `SpiderFinance-Setup.exe`.
2. Ejecútalo: instala SpiderFinance en `C:\Program Files (x86)\SpiderFinance` y crea los accesos directos. También hay un `SpiderFinance-Portable.zip` que se usa sin instalar.

Tus datos se guardan en `%APPDATA%\SpiderFinance` (base de datos y ajustes), por lo que
actualizar la aplicación no borra nada.

> Windows Defender o SmartScreen pueden advertir sobre programas sin firma digital.
> Es una advertencia habitual en aplicaciones nuevas hechas con PyInstaller.

## Versión para celular

La carpeta `movil/` es la app móvil (HTML/JS). Se publica sola en GitHub Pages y se empaqueta para
Android e iOS con Capacitor.

- **Modo local** (`movil/config.js` con `API_URL` vacío): sin cuentas, los datos quedan en el teléfono.
- **Modo cuentas** (`API_URL` con la dirección de tu servidor): registro e inicio de sesión con correo o Google,
  datos sincronizados con el servidor, borrar todos los registros y eliminar la cuenta (con doble confirmación).
  Funciona sin internet y sincroniza al volver la conexión.

Archivos: `core.js` (cálculos, sin pantalla), `cuenta.js` (sesión y API), `app.js` (pantallas), `privacidad.html`.

## Servidor (cuentas y sincronización)

Está en `server/` (Node.js + Express + PostgreSQL). Probarlo en tu PC sin PostgreSQL:

```
cd server
npm install
npm run dev:memoria          # API de prueba en http://localhost:3000 (se borra al detenerla)
```

En otra terminal sirve la app (`cd movil && python -m http.server 8080`), pon
`API_URL: "http://localhost:3000"` en `movil/config.js` y abre http://localhost:8080.

### Instalarlo en el laptop (Ubuntu)

```
sudo apt install postgresql
sudo -u postgres createuser --pwprompt spiderfinance
sudo -u postgres createdb -O spiderfinance spiderfinance

sudo useradd --system --create-home spiderfinance
sudo mkdir -p /opt/spiderfinance && sudo chown $USER /opt/spiderfinance
git clone https://github.com/Nilsonlopezdev/SpiderFinance /opt/spiderfinance
cd /opt/spiderfinance/server && npm ci --omit=dev
cp .env.example .env && nano .env          # DATABASE_URL, JWT_SECRET (openssl rand -base64 48), etc.
sudo cp deploy/spiderfinance-api.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now spiderfinance-api
curl http://127.0.0.1:3000/api/salud       # debe responder {"ok":true}
```

La API escucha solo en `127.0.0.1`. Para publicarla usa **Cloudflare Tunnel** hacia `http://localhost:3000`
(HTTPS gratis, sin abrir puertos) y copias de seguridad con `deploy/backup.sh`.

### Correo del panel y copias

- **Correo:** crea un Gmail solo para la app, activa la verificación en dos pasos y genera una *contraseña de aplicación*.
  En `/opt/spiderfinance/server/.env`: `SMTP_URL=smtps://TU_CORREO%40gmail.com:CONTRASENA_APP@smtp.gmail.com:465` y `MAIL_FROM="SpiderFinance <TU_CORREO@gmail.com>"`.
  Reinicia con `sudo systemctl restart spiderfinance-api`. Sin esto el panel no puede enviar correos.
- **Copias:** pasos en el encabezado de `server/deploy/backup.sh` (carpeta `/var/backups/spiderfinance`, o `BACKUP_DIR`).
- **Panel:** Resumen, Usuarios (filtros), Correo (uno, varios o todos, con plantillas), Plantillas, Buzón de sugerencias, Top del minijuego y Servidor.
- **Confirmar correo:** al registrarse con correo, el servidor manda un código de 6 dígitos (vale 15 min, 5 intentos) y la cuenta no entra hasta confirmarlo; así una dirección inventada no puede registrarse. Se apaga con `VERIFICAR_CORREO=0` en `.env` y solo aplica si el envío de correo está configurado. Las cuentas sin confirmar se borran a los 3 días. Google/Apple no lo necesitan.
- **Tutorial guiado:** recorrido por la app (`movil/tour.js`) que se abre la primera vez y se repite desde Configuración → Ver tutorial.
- **Etapas del mes (v3.4):** cada persona elige al entrar si organiza su mes completo o en dos etapas (p. ej. días 1–15 y 16–fin). Ingresos, gastos y descuentos de ahorro llevan su día y cuentan en su etapa; al cerrar una, el sobrante se puede pasar a la siguiente como ingreso "Sobrante de la etapa anterior". Cambiar la división borra el mes actual (con aviso y confirmación, sin respaldo). Lógica en `movil/core.js`. Pendiente: notificaciones y semanal/diario.
- **Minijuego Trivia Friki:** 10 categorías (Spider-Verse, Anime, Gamer, Memes, Motor, Cine y series, Fútbol variado, Ligas del mundo, Fútbol colombiano, Informática) × 3 niveles (Facilito, Le sabes, Profesional). Las preguntas no se repiten por usuario; con cuenta, el servidor guarda en PostgreSQL solo los ids de las preguntas ya vistas (`trivia_vistas`) y reparte ids por lotes; la app los pide y devuelve las respondidas (`/api/trivia/*`). Sin cuenta, el avance queda en el teléfono. El banco vive en Postgres (`trivia_preguntas`) y se administra desde el panel (sección Preguntas: carga masiva con líneas `cat|nivel|pregunta|correcta|mala1|mala2|mala3|dato`); la app descarga solo lo nuevo y guarda una copia. `movil/trivia/preguntas.js` es el banco inicial: se copia a la base la primera vez y sirve de respaldo sin conexión. El panel muestra el Top por categoría ("El más otaku", "El más friki"…).

### Google

En Google Cloud Console (un solo proyecto) crea estos IDs de cliente OAuth:

- **Aplicación web:** su ID va en `GOOGLE_CLIENT_ID` de `movil/config.js` y en `GOOGLE_CLIENT_IDS` del `.env` del servidor.
  En *Orígenes autorizados de JavaScript* pon tu GitHub Pages (`https://nilsonlopezdev.github.io`).
- **Android:** paquete `com.nilsonlopez.spiderfinance` y el SHA-1 de la llave con que firmas. Crea uno por cada llave
  (la de depuración, la de `spiderfinance.jks` y, si usas Play, la de *Firma de apps* de Play Console).
  Su ID no se pone en ningún archivo: solo identifica la app ante Google.

En la app instalada se usa el plugin `@capgo/capacitor-social-login` (se instala con `npm install` y `npx cap sync`).
Si la pantalla de consentimiento está en modo *Pruebas*, agrega tu cuenta en *Usuarios de prueba*.
SHA-1 del APK firmado: `keytool -printcert -jarfile android/app/release/app-release.apk`.

## Pruebas

```
python -m pytest -q tests                 # escritorio
node --test tests/js/*.test.js            # lógica móvil
cd server && npm test                     # servidor (usa PostgreSQL en memoria)
```

GitHub las ejecuta solas en cada push (pestaña **Actions → Pruebas**).

## Tiendas (Android e iOS)

Requiere Node.js 24 o superior.

```
npm install
npx cap add android        # crea la carpeta android/ (una sola vez)
npx cap add ios            # solo en un Mac con Xcode
npx cap sync               # después de cada cambio en movil/
npx cap open android       # abre Android Studio → Build → Generate Signed App Bundle (.aab)
```

### APK desde GitHub (sin Android Studio)

El flujo **Generar APK de Android** (`.github/workflows/apk-android.yml`) arma el APK solo cada vez que cambia `movil/` en `main`,
o a mano en **Actions → Generar APK de Android → Run workflow**. El APK queda en **Artifacts** al final de la ejecución
(30 días; solo lo baja quien tenga acceso al repositorio).

Para que lo firme con tu llave (así el inicio de sesión con Google sigue funcionando y se instala encima del anterior), agrega estos
cuatro secretos en **Settings → Secrets and variables → Actions**:

| Secreto | Valor |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | tu `spiderfinance.jks` en base64: `base64 -w0 spiderfinance.jks` (Linux) o `[Convert]::ToBase64String([IO.File]::ReadAllBytes("spiderfinance.jks"))` (PowerShell) |
| `ANDROID_KEYSTORE_PASSWORD` | contraseña del keystore |
| `ANDROID_KEY_ALIAS` | alias de la llave |
| `ANDROID_KEY_PASSWORD` | contraseña de la llave |

Sin los secretos genera un APK de depuración (solo para probar).

## Ejecutar desde el código

Requiere Python 3.10 o superior.

```
py -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
python main.py
```

Los datos se guardan siempre en `%APPDATA%\SpiderFinance`, fuera de la carpeta del programa. Si venías de una versión anterior, tu `data/telarana.db` se copia solo la primera vez.

## Publicar una nueva versión

1. Sube el número en `telarana/__init__.py`.
2. Crea y sube una etiqueta: `git tag v1.0.0 && git push origin v1.0.0`.
3. GitHub compila la app en Windows (pestaña **Actions**) y adjunta el `.zip` a **Releases**.

También puedes lanzar la compilación a mano desde **Actions → Compilar SpiderFinance para Windows → Run workflow**.

## Funciones

- Inicio con anillo de estado, racha en días, alertas y accesos rápidos.
- Ingresos y obligaciones (recurrentes y puntuales), con formularios dentro de la página.
- Historial con gráfica de 12 meses, Rachas, Proyección y Objetivos de ahorro.
- Configuración: umbral de alerta, símbolo de moneda, animaciones y barra lateral.

## Seguridad (resumen)

- Contraseñas con bcrypt; sesiones con token corto + refresh rotativo guardado solo como hash.
- Límites de intentos por IP, por cuenta y globales; respuestas de la API con `Cache-Control: no-store`.
- Entradas validadas en la app y en el servidor (longitudes, tipos, forma del JSON, claves peligrosas).
- El panel en vivo usa un ticket de un solo uso (30 s); el token de sesión no viaja en la URL.
- La app móvil tiene una política CSP que solo permite sus propios archivos y tu servidor.
- En la laptop: `sudo chmod 600 /opt/spiderfinance/server/.env` y vuelve a copiar `deploy/spiderfinance-api.service` si lo cambias.

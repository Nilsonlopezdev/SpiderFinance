-- Esquema de SpiderFinance. Se aplica solo al iniciar el servidor (es seguro repetirlo).

CREATE TABLE IF NOT EXISTS usuarios (
  id             BIGSERIAL PRIMARY KEY,
  email          TEXT NOT NULL UNIQUE,          -- siempre en minúsculas
  nombre         TEXT NOT NULL DEFAULT '',
  password_hash  TEXT,                          -- NULL si la cuenta solo usa Google o Apple
  google_sub     TEXT UNIQUE,                   -- id de la cuenta de Google
  apple_sub      TEXT UNIQUE,                   -- id de la cuenta de Apple
  creado_en      TIMESTAMPTZ NOT NULL DEFAULT now(),
  ultimo_acceso  TIMESTAMPTZ,
  bloqueado      BOOLEAN NOT NULL DEFAULT false
);

-- Sesiones abiertas: una por dispositivo. Guardamos el hash del token, nunca el token.
CREATE TABLE IF NOT EXISTS sesiones (
  id          BIGSERIAL PRIMARY KEY,
  usuario_id  BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  expira_en   TIMESTAMPTZ NOT NULL,
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Los datos financieros de cada usuario: un documento JSON con número de versión.
CREATE TABLE IF NOT EXISTS datos_financieros (
  usuario_id      BIGINT PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  datos           JSONB NOT NULL,
  version         INTEGER NOT NULL,
  actualizado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Eventos de uso (abrir la app, pantallas visitadas, inicios de sesión, guardados).
-- Se borran solos a los 180 días.
CREATE TABLE IF NOT EXISTS eventos (
  id          BIGSERIAL PRIMARY KEY,
  usuario_id  BIGINT REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo        TEXT NOT NULL,
  detalle     TEXT NOT NULL DEFAULT '',
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Avisos que el administrador publica y la app muestra en Inicio.
CREATE TABLE IF NOT EXISTS avisos (
  id         BIGSERIAL PRIMARY KEY,
  titulo     TEXT NOT NULL,
  mensaje    TEXT NOT NULL,
  activo     BOOLEAN NOT NULL DEFAULT true,
  creado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sesiones_usuario_idx ON sesiones(usuario_id);
CREATE INDEX IF NOT EXISTS eventos_fecha_idx ON eventos(creado_en);
CREATE INDEX IF NOT EXISTS eventos_usuario_idx ON eventos(usuario_id);

-- Presencia: se actualiza con un latido mientras la app está abierta y se borra al salir o cerrar sesión.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS ultimo_visto TIMESTAMPTZ;

-- Plantillas de correo del panel. Las que tienen "clave" las usa el servidor (bloqueo, eliminación).
CREATE TABLE IF NOT EXISTS plantillas (
  id         BIGSERIAL PRIMARY KEY,
  clave      TEXT UNIQUE,
  nombre     TEXT NOT NULL,
  asunto     TEXT NOT NULL,
  mensaje    TEXT NOT NULL,
  creado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Buzón: sugerencias y problemas que envían los usuarios desde la app.
CREATE TABLE IF NOT EXISTS sugerencias (
  id          BIGSERIAL PRIMARY KEY,
  usuario_id  BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo        TEXT NOT NULL,
  mensaje     TEXT NOT NULL,
  estado      TEXT NOT NULL DEFAULT 'nueva',
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sugerencias_estado_idx ON sugerencias(estado, creado_en);

-- Códigos para recuperar la contraseña: uno por usuario, guardamos solo el hash, dura 15 minutos y se anulan tras 5 intentos.
CREATE TABLE IF NOT EXISTS recuperaciones (
  usuario_id   BIGINT PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  codigo_hash  TEXT NOT NULL,
  expira_en    TIMESTAMPTZ NOT NULL,
  intentos     INT NOT NULL DEFAULT 0,
  creado_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Trivia Friki: preguntas que ya vio cada usuario (una fila por pregunta; nunca se le vuelve a dar).
CREATE TABLE IF NOT EXISTS trivia_vistas (
  usuario_id   BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  pregunta_id  TEXT NOT NULL,
  cat          TEXT NOT NULL,
  lvl          TEXT NOT NULL,
  acierto      BOOLEAN NOT NULL,
  creado_en    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (usuario_id, pregunta_id)
);
-- Aciertos acumulados por categoría (alimentan el Top; no se borran al reiniciar un nivel).
CREATE TABLE IF NOT EXISTS trivia_totales (
  usuario_id  BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  cat         TEXT NOT NULL,
  ok          INTEGER NOT NULL DEFAULT 0,
  n           INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (usuario_id, cat)
);

-- Banco de preguntas de la trivia (se administra desde el panel; la primera vez se llena con el banco incluido en la app).
CREATE TABLE IF NOT EXISTS trivia_preguntas (
  id        TEXT PRIMARY KEY,
  cat       TEXT NOT NULL,
  lvl       TEXT NOT NULL,
  q         TEXT NOT NULL,
  correcta  TEXT NOT NULL,
  m1        TEXT NOT NULL,
  m2        TEXT NOT NULL,
  m3        TEXT NOT NULL,
  dato      TEXT NOT NULL DEFAULT '',
  activa    BOOLEAN NOT NULL DEFAULT true,
  rev       BIGINT NOT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Confirmación del correo al registrarse: las cuentas existentes quedan confirmadas; las nuevas por correo empiezan sin confirmar.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS verificado BOOLEAN NOT NULL DEFAULT true;
CREATE TABLE IF NOT EXISTS verificaciones (
  usuario_id   BIGINT PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  codigo_hash  TEXT NOT NULL,
  expira_en    TIMESTAMPTZ NOT NULL,
  intentos     INT NOT NULL DEFAULT 0,
  creado_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Paquetes de imágenes de estado de cada persona (las 3 imágenes van incrustadas). Solo las ve su dueño.
CREATE TABLE IF NOT EXISTS paquetes (
  id          BIGSERIAL PRIMARY KEY,
  usuario_id  BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nombre      TEXT NOT NULL,
  color       TEXT NOT NULL,
  img         TEXT NOT NULL,
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS paquetes_usuario_idx ON paquetes(usuario_id);

-- Paquetes de imágenes para TODOS: los administra el panel y a cada persona le aparecen al abrir la app.
CREATE TABLE IF NOT EXISTS paquetes_globales (
  id         BIGSERIAL PRIMARY KEY,
  nombre     TEXT NOT NULL,
  color      TEXT NOT NULL,
  img        TEXT NOT NULL,
  activo     BOOLEAN NOT NULL DEFAULT true,
  creado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Gengario (agenda personal): un documento JSON por usuario, con número de versión.
CREATE TABLE IF NOT EXISTS agendas (
  usuario_id      BIGINT PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  datos           JSONB NOT NULL,
  version         INTEGER NOT NULL,
  actualizado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Deadprice: un documento JSON por usuario, con número de versión.
CREATE TABLE IF NOT EXISTS deadprices (
  usuario_id      BIGINT PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  datos           JSONB NOT NULL,
  version         INTEGER NOT NULL,
  actualizado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);

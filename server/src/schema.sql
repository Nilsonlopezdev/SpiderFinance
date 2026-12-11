-- Esquema de SpiderFinance. Se aplica solo al iniciar el servidor (es seguro repetirlo).

CREATE TABLE IF NOT EXISTS usuarios (
  id             BIGSERIAL PRIMARY KEY,
  email          TEXT NOT NULL UNIQUE,          -- siempre en minúsculas
  nombre         TEXT NOT NULL DEFAULT '',
  password_hash  TEXT,                          -- NULL si la cuenta solo usa Google o Apple
  google_sub     TEXT UNIQUE,                   -- id de la cuenta de Google
  apple_sub      TEXT UNIQUE,                   -- id de la cuenta de Apple
  creado_en      TIMESTAMPTZ NOT NULL DEFAULT now(),
  ultimo_acceso  TIMESTAMPTZ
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

CREATE INDEX IF NOT EXISTS sesiones_usuario_idx ON sesiones(usuario_id);

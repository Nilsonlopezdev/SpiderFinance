"""Cada prueba usa una base de datos nueva y vacía en una carpeta temporal.
Nunca toca tus datos reales de %APPDATA%."""
import os
import sys
import tempfile
from pathlib import Path

# Antes de importar la app: que crea que APPDATA es una carpeta temporal.
os.environ["APPDATA"] = tempfile.mkdtemp(prefix="spiderfinance-tests-")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402

from telarana import database  # noqa: E402


@pytest.fixture
def db(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", tmp_path / "prueba.db")
    database.init_db()
    return database

"""Pruebas de la base de datos de escritorio. Ejecuta:  python -m pytest"""


def total(db, month):
    return db.get_month_data(month)["obligations"]


def conceptos(db, month):
    return [(r["concept"], r["amount"]) for r in db.get_month_data(month)["recurring"]]


# ---------- recurrentes sin duración ----------

def test_recurrente_cuenta_desde_su_inicio(db):
    db.add_recurring("obligation", "Internet", 100, "2027-01")
    assert total(db, "2026-12") == 0
    assert total(db, "2027-01") == 100
    assert total(db, "2030-06") == 100


def test_editar_recurrente_aplica_desde_el_mes_indicado(db):
    db.add_recurring("obligation", "Internet", 100, "2027-01")
    db.edit_recurring("obligation", 1, "Internet fibra", 150, "2027-04")
    assert conceptos(db, "2027-03") == [("Internet", 100)]
    assert conceptos(db, "2027-04") == [("Internet fibra", 150)]


def test_desactivar_recurrente(db):
    db.add_recurring("obligation", "Gym", 80, "2027-01")
    db.deactivate_recurring("obligation", 1, "2027-05")
    assert total(db, "2027-04") == 80
    assert total(db, "2027-05") == 0


# ---------- recurrentes CON duración (el error que se corrigió) ----------

def test_duracion_termina_en_el_mes_correcto(db):
    db.add_recurring("obligation", "Arriendo", 1000, "2027-01", 6)  # enero a junio
    assert total(db, "2027-06") == 1000
    assert total(db, "2027-07") == 0


def test_editar_con_duracion_no_duplica(db):
    db.add_recurring("obligation", "Arriendo", 1000, "2027-01", 6)
    db.edit_recurring("obligation", 1, "Arriendo", 1200, "2027-03")
    assert total(db, "2027-02") == 1000
    assert total(db, "2027-03") == 1200          # antes daba 2200
    assert total(db, "2027-06") == 1200
    assert total(db, "2027-07") == 0             # respeta la fecha final


def test_desactivar_con_duracion_si_desactiva(db):
    db.add_recurring("obligation", "Arriendo", 1000, "2027-01", 6)
    db.deactivate_recurring("obligation", 1, "2027-05")
    assert total(db, "2027-04") == 1000
    assert total(db, "2027-05") == 0             # antes seguía sumando


def test_editar_y_luego_desactivar(db):
    db.add_recurring("obligation", "Arriendo", 1000, "2027-01", 6)
    db.edit_recurring("obligation", 1, "Arriendo", 1200, "2027-03")
    db.deactivate_recurring("obligation", 1, "2027-05")
    assert total(db, "2027-04") == 1200
    assert total(db, "2027-05") == 0


def test_editar_dos_veces_el_mismo_mes_deja_el_ultimo_valor(db):
    db.add_recurring("income", "Salario", 2000, "2027-01")
    db.edit_recurring("income", 1, "Salario", 2100, "2027-02")
    db.edit_recurring("income", 1, "Salario", 2200, "2027-02")
    assert db.get_month_data("2027-02")["income"] == 2200


def test_editar_despues_de_terminar_no_hace_nada(db):
    db.add_recurring("obligation", "Curso", 300, "2027-01", 2)
    assert db.edit_recurring("obligation", 1, "Curso", 999, "2027-05") is False
    assert total(db, "2027-05") == 0


# ---------- movimientos del mes, objetivos y borrado total ----------

def test_movimientos_puntuales(db):
    db.add_monthly("income", "2027-01", "Bono", 500, "2027-01-15")
    db.add_monthly("obligation", "2027-01", "Regalo", 200, "2027-01-20")
    d = db.get_month_data("2027-01")
    assert (d["income"], d["obligations"], d["result"]) == (500, 200, 300)
    db.delete_monthly("obligation", 1)
    assert total(db, "2027-01") == 0


def test_objetivos(db):
    db.add_goal("Moto", 5000)
    db.add_goal_contribution(1, 1500)
    assert db.list_goals()[0]["saved"] == 1500
    db.delete_goal(1)
    assert db.list_goals() == []


def test_borrar_todos_los_registros(db):
    db.add_recurring("income", "Salario", 2000, "2027-01")
    db.add_recurring("obligation", "Arriendo", 1000, "2027-01", 6)
    db.add_monthly("income", "2027-01", "Bono", 500, "2027-01-15")
    db.add_goal("Moto", 5000)
    db.delete_all_records()
    d = db.get_month_data("2027-01")
    assert d["income"] == d["obligations"] == 0
    assert db.list_goals() == []

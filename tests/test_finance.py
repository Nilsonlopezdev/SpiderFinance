from telarana import finance


def test_estado():
    assert finance.status(10) == "POSITIVO"
    assert finance.status(-10) == "NEGATIVO"
    assert finance.status(0) == "NEUTRO"


def test_porcentaje_comprometido():
    assert finance.committed_ratio({"income": 1000, "obligations": 750}) == 0.75
    assert finance.committed_ratio({"income": 1000, "obligations": 5000}) == 1.0
    assert finance.committed_ratio({"income": 0, "obligations": 10}) == 1.0
    assert finance.committed_ratio({"income": 0, "obligations": 0}) == 0.0


def test_alertas():
    assert finance.alerts({"result": -1, "income": 10, "obligations": 11}, 1.0)
    assert finance.alerts({"result": 500, "income": 1000, "obligations": 500}, 0.5) == []

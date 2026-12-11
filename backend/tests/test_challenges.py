"""Primeros pasos: qué se ofrece y cuándo, en un negocio. Los horarios son de la
Argentina (UTC−3); `now` va en UTC sin zona, como las columnas."""
from datetime import date, datetime, timedelta
from decimal import Decimal as D

import pytest

from app.models.business import Sale
from app.models.challenge import ChallengePush
from app.models.device_token import DeviceToken
from app.models.tenant import Tenant
from app.models.user import User, UserRole
from app.services import challenges as ch

TODAY = date(2026, 12, 10)  # jueves: no es día de ajustar el stock


def ar(hour: int, minute: int = 0, day: date = TODAY) -> datetime:
    """Una hora de Buenos Aires de ese día, en UTC."""
    return datetime(day.year, day.month, day.day, hour, minute) + timedelta(hours=3)


async def _shop(db, *, phone=True, token=True, role=UserRole.admin):
    db.add(Tenant(id=1, name="Rotisería", kind="business"))
    user = User(id=1, tenant_id=1, firebase_uid="u1", email="a@a.com", display_name="Ana", role=role,
                whatsapp_phone="+5493510000000" if phone else None)
    db.add(user)
    if token:
        db.add(DeviceToken(tenant_id=1, user_id=1, token="t1", platform="web"))
    await db.flush()
    return user


def _sale(db, when: datetime, *, day: date = TODAY, kind="ticket", source="app"):
    db.add(Sale(tenant_id=1, user_id=1, sale_date=day, kind=kind, total=D(1000), source=source, created_at=when))


async def _next(db, user, now):
    return await ch.next_step(db, user, "business", now=now)


async def test_nothing_before_the_first_sale(db):
    user = await _shop(db, token=False)
    assert (await _next(db, user, ar(11)))["step"] is None


async def test_push_comes_first_and_celebrates_when_done(db):
    user = await _shop(db, token=False, phone=False)
    _sale(db, ar(9, 30))
    out = await _next(db, user, ar(9, 45))
    assert out["step"]["key"] == "avisos" and out["step"]["action"] == "push"

    db.add(DeviceToken(tenant_id=1, user_id=1, token="t1", platform="web"))
    await db.flush()
    out = await _next(db, user, ar(9, 50))
    assert out["celebrate"] == [{"key": "avisos", "title": "Activá los avisos"}]
    assert out["step"]["key"] == "whatsapp"


async def test_sold_something_after_an_hour_idle(db):
    user = await _shop(db)
    _sale(db, ar(9, 30), source="whatsapp")
    assert (await _next(db, user, ar(10)))["step"] is None or (await _next(db, user, ar(10)))["step"]["kind"] == "challenge"
    out = await _next(db, user, ar(10, 45))
    assert out["step"]["key"] == "vendiste" and out["step"]["href"] == "/ventas?nueva=1"

    # Cargó una venta después de que se le ofreció: aprendida, no vuelve.
    _sale(db, ar(10, 50))
    await db.flush()
    out = await _next(db, user, ar(12, 30))
    assert {"key": "vendiste", "title": "¿Vendiste algo?"} in out["celebrate"]
    assert out["step"] is None or out["step"]["key"] != "vendiste"


async def test_close_after_three_idle_hours(db):
    user = await _shop(db)
    _sale(db, ar(10), source="whatsapp")
    out = await _next(db, user, ar(13, 5))
    assert out["step"]["key"] == "cierre"
    assert out["step"]["title"] == "¿Terminaste el día?"
    assert out["step"]["href"] == "/ventas?cerrar=1"


async def test_close_after_hours_and_not_once_closed(db):
    user = await _shop(db)
    _sale(db, ar(19, 30), source="whatsapp")
    assert (await _next(db, user, ar(20, 15)))["step"]["key"] == "cierre"
    _sale(db, ar(20, 20), kind="cierre")
    await db.flush()
    out = await _next(db, user, ar(20, 30))
    assert {"key": "cierre", "title": "¿Terminaste el día?"} in out["celebrate"]
    assert out["step"] is None or out["step"]["key"] != "cierre"


async def test_morning_offers_yesterdays_close(db):
    user = await _shop(db)
    yesterday = TODAY - timedelta(days=1)
    _sale(db, ar(12, day=yesterday), day=yesterday, source="whatsapp")
    out = await _next(db, user, ar(8, 40))
    assert out["step"]["title"] == "¿Cerramos ayer?"
    assert out["step"]["href"] == f"/ventas?cerrar=1&dia={yesterday.isoformat()}"


async def test_owner_challenges_come_by_day(db):
    user = await _shop(db)
    _sale(db, ar(9), source="whatsapp")
    _sale(db, ar(9, 5), kind="cierre")
    # Día 0: avisos y WhatsApp ya hechos; nada más todavía.
    assert (await _next(db, user, ar(9, 10)))["step"] is None
    # Al día siguiente aparece el primer producto.
    tomorrow = TODAY + timedelta(days=1)
    _sale(db, ar(9, day=tomorrow), day=tomorrow)
    out = await _next(db, user, ar(9, 10, day=tomorrow))
    assert out["step"]["key"] == "producto"


async def test_employee_only_sees_sales_steps(db):
    user = await _shop(db, role=UserRole.employee)
    _sale(db, ar(9), source="whatsapp")
    _sale(db, ar(9, 5), kind="cierre")
    tomorrow = TODAY + timedelta(days=3)
    _sale(db, ar(9, day=tomorrow), day=tomorrow)
    assert (await _next(db, user, ar(9, 10, day=tomorrow)))["step"] is None


async def test_later_and_no(db):
    user = await _shop(db, token=False)
    _sale(db, ar(9))
    _sale(db, ar(9, 5), kind="cierre")  # sin cierre pendiente, que si no gana la rutina
    assert (await _next(db, user, ar(9, 10)))["step"]["key"] == "avisos"
    await ch.snooze(db, user, "business", "avisos", now=ar(9, 10))
    step = (await _next(db, user, ar(9, 20)))["step"]
    assert step is None or step["key"] != "avisos"
    # 20 horas después vuelve.
    assert (await _next(db, user, ar(8, 30, day=TODAY + timedelta(days=1))))["step"]["key"] == "avisos"
    await ch.dismiss(db, user, "business", "avisos")
    step = (await _next(db, user, ar(8, 35, day=TODAY + timedelta(days=1))))["step"]
    assert step is None or step["key"] != "avisos"


async def test_hours_come_from_the_sales(db):
    user = await _shop(db)
    for i in range(45):  # vende de 13 a 23
        _sale(db, ar(13 + (i % 10), day=TODAY - timedelta(days=1 + i % 20)), day=TODAY - timedelta(days=1 + i % 20),
              source="whatsapp")
    _sale(db, ar(13), source="whatsapp")
    await db.flush()
    # 14:30: con el horario fijo (desde las 8) ya pediría; abriendo a las 13 todavía no.
    out = await _next(db, user, ar(13, 30))
    assert out["step"] is None or out["step"]["key"] not in ("vendiste", "cierre")


async def test_push_caps(db, monkeypatch):
    sent = []

    async def fake_send(db, user_ids, *, title, body, path):
        sent.append((title, path))
        return 1
    from app.services import push
    monkeypatch.setattr(push, "send_to_users", fake_send)

    user = await _shop(db)
    _sale(db, ar(9), source="whatsapp")
    assert await ch.push_for_user(db, user, "business", now=ar(10, 15)) == "vendiste"
    # La misma rutina no repite antes de una hora.
    assert await ch.push_for_user(db, user, "business", now=ar(10, 45)) is None
    assert await ch.push_for_user(db, user, "business", now=ar(11, 20)) == "vendiste"
    assert await ch.push_for_user(db, user, "business", now=ar(12, 20)) == "cierre"
    # Tres por día como mucho.
    assert await ch.push_for_user(db, user, "business", now=ar(13, 30)) is None
    assert len(sent) == 3 and sent[0][1] == "/ventas?nueva=1"


async def test_no_pushes_at_night(db, monkeypatch):
    from app.services import push

    async def fake_send(*a, **k):
        return 1
    monkeypatch.setattr(push, "send_to_users", fake_send)
    user = await _shop(db)
    _sale(db, ar(19), source="whatsapp")
    assert await ch.push_for_user(db, user, "business", now=ar(23, 30)) is None


async def test_reset_brings_back_what_was_dismissed(db):
    user = await _shop(db, token=False)
    _sale(db, ar(9), source="whatsapp")
    _sale(db, ar(9, 5), kind="cierre")
    await ch.dismiss(db, user, "business", "avisos")
    assert (await _next(db, user, ar(9, 10)))["step"] is None
    await ch.reset(db, user)
    assert (await _next(db, user, ar(9, 10)))["step"]["key"] == "avisos"


async def test_skip_on_a_device_without_push(db):
    user = await _shop(db, token=False, phone=False)
    _sale(db, ar(9))
    _sale(db, ar(9, 5), kind="cierre")
    out = await ch.next_step(db, user, "business", now=ar(9, 10), skip={"avisos"})
    assert out["step"]["key"] == "whatsapp"


async def test_whatsapp_sale_without_the_bot_number_copies_the_example(db):
    user = await _shop(db)
    _sale(db, ar(9))
    _sale(db, ar(9, 5), kind="cierre")
    step = (await _next(db, user, ar(9, 10)))["step"]
    assert step["key"] == "venta_whatsapp"
    assert step["action"] == "copy" and step["cta"] == "Copiar el ejemplo"


async def test_a_push_that_did_not_go_out_does_not_count_as_offered(db, monkeypatch):
    from sqlalchemy import select
    from app.models.challenge import ChallengeState
    from app.services import push

    async def nothing_sent(*a, **k):
        return 0
    monkeypatch.setattr(push, "send_to_users", nothing_sent)
    user = await _shop(db)
    _sale(db, ar(9), source="whatsapp")
    assert await ch.push_for_user(db, user, "business", now=ar(10, 15)) is None
    st = await db.scalar(select(ChallengeState).where(ChallengeState.key == "vendiste"))
    assert st is None or st.first_offered_at is None
    # Una venta cargada sin haber visto la rutina no la da por aprendida.
    _sale(db, ar(10, 30))
    await db.flush()
    out = await _next(db, user, ar(11, 45))
    assert out["celebrate"] == [] and out["step"]["key"] == "vendiste"

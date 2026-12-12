"""Varios espacios con un mismo login (core/spaces.py): cada pedido ve sólo la
fila del espacio elegido, nunca la de otro, y las demás personas no cambian."""
from sqlalchemy import select

from app.core import spaces
from app.models.tenant import Tenant
from app.models.user import User


async def _person(db):
    db.add_all([Tenant(id=1, name="Casa Gómez"), Tenant(id=2, name="Rotisería", kind="business"),
                Tenant(id=3, name="Otro hogar")])
    db.add_all([
        User(id=1, tenant_id=1, firebase_uid="ana", email="ana@a.com", space_default=True),
        User(id=2, tenant_id=2, firebase_uid="ana", email="ana@a.com", space_default=False),
        User(id=3, tenant_id=3, firebase_uid="beto", email="b@b.com"),
    ])
    await db.flush()
    db.expunge_all()


async def _me(db, uid="ana"):
    return await db.scalar(select(User).where(User.firebase_uid == uid))


async def test_each_request_sees_only_the_chosen_space(db):
    await _person(db)
    token = spaces.use("ana", 2)
    try:
        me = await _me(db)
        assert me.id == 2 and me.tenant_id == 2
        # Ninguna consulta encuentra la otra fila de la misma persona.
        assert await db.get(User, 1) is None
        rows = (await db.scalars(select(User).where(User.email == "ana@a.com"))).all()
        assert [u.id for u in rows] == [2]
        # Las demás personas se ven igual.
        assert (await _me(db, "beto")).id == 3
    finally:
        spaces.reset(token)
    db.expunge_all()


async def test_without_a_choice_it_is_the_default_space(db):
    await _person(db)
    token = spaces.use("ana", None)
    try:
        assert (await _me(db)).id == 1
    finally:
        spaces.reset(token)


async def test_a_space_that_is_not_yours_finds_nothing(db):
    await _person(db)
    token = spaces.use("ana", 3)  # el hogar de Beto
    try:
        assert await _me(db) is None
        assert (await _me(db, "beto")).id == 3
    finally:
        spaces.reset(token)


async def test_the_header_is_read_as_a_tenant_id(db):
    await _person(db)
    token = spaces.set_request("ana", " 2 ")
    try:
        assert (await _me(db)).id == 2
    finally:
        spaces.reset(token)
    token = spaces.set_request("ana", "basura")
    try:
        assert (await _me(db)).id == 1
    finally:
        spaces.reset(token)


# ------------------------------------------------------- crear y sumarse ---

import pytest  # noqa: E402
from fastapi import HTTPException  # noqa: E402

from app.services import spaces as spaces_service  # noqa: E402


async def _ana(db):
    db.add(Tenant(id=1, name="Casa Gómez", code="CASA0001"))
    db.add(Tenant(id=9, name="Kiosco de Beto", code="KIOSCO01", kind="business"))
    me = User(id=1, tenant_id=1, firebase_uid="ana", email="ana@a.com", first_name="Ana", alias="anita",
              whatsapp_phone="+5493510000000")
    db.add(me)
    await db.flush()
    return me


async def test_a_new_space_copies_the_person_not_the_alias(db, monkeypatch):
    monkeypatch.setattr(spaces_service.settings, "BUSINESS_SIGNUP_ENABLED", True)
    me = await _ana(db)
    row = await spaces_service.create_space(db, me, kind="business", name="Rotisería")
    assert row.role.value == "admin" and not row.space_default and row.alias is None
    assert row.first_name == "Ana" and row.whatsapp_phone == "+5493510000000" and not row.whatsapp_gate_pending
    listed = await spaces_service.list_spaces(db, "ana")
    assert [(s.name, s.kind, s.default) for s in listed] == [
        ("Casa Gómez", "household", True), ("Rotisería", "business", False)]


async def test_joining_a_business_is_as_employee_and_counts(db, monkeypatch):
    monkeypatch.setattr(spaces_service.settings, "BUSINESS_SIGNUP_ENABLED", True)
    me = await _ana(db)
    row = await spaces_service.join_space(db, me, code="kiosco01")
    assert row.tenant_id == 9 and row.role.value == "employee"
    with pytest.raises(HTTPException) as e:
        await spaces_service.join_space(db, me, code="KIOSCO01")
    assert e.value.status_code == 409
    await spaces_service.create_space(db, me, kind="household", name="Casa de la costa")
    # Tres espacios: el que se sumó con código también cuenta.
    with pytest.raises(HTTPException) as e:
        await spaces_service.create_space(db, me, kind="household", name="Otro")
    assert e.value.status_code == 409


async def test_a_wrong_code_is_404(db):
    me = await _ana(db)
    with pytest.raises(HTTPException) as e:
        await spaces_service.join_space(db, me, code="NOEXISTE")
    assert e.value.status_code == 404


async def test_deleting_one_space_keeps_the_login_and_moves_the_default(db, monkeypatch):
    from app.services import account_closure

    monkeypatch.setattr(spaces_service.settings, "BUSINESS_SIGNUP_ENABLED", True)
    me = await _ana(db)
    other = await spaces_service.create_space(db, me, kind="business", name="Rotisería")
    assert await account_closure.delete_account(db, me) is None  # el login sigue
    assert other.space_default
    # Borrar el último sí devuelve el uid, para borrar el usuario de Google.
    assert await account_closure.delete_account(db, other) == "ana"


async def test_deleting_everything_takes_every_space_and_the_login(db, monkeypatch):
    from app.core.config import settings
    from app.services import account_closure
    monkeypatch.setattr(settings, "BUSINESS_SIGNUP_ENABLED", True)
    me = await _ana(db)
    await spaces_service.create_space(db, me, kind="business", name="Rotisería")
    assert await account_closure.delete_everything(db, me) == "ana"
    left = (await db.scalars(select(User).where(User.firebase_uid == "ana")
                             .execution_options(**{spaces.ALL_SPACES: True}))).all()
    assert left == []


async def test_pausing_is_for_the_person_in_every_space(db, monkeypatch):
    from app.core.config import settings
    from app.services import account_closure
    monkeypatch.setattr(settings, "BUSINESS_SIGNUP_ENABLED", True)
    me = await _ana(db)
    other = await spaces_service.create_space(db, me, kind="business", name="Rotisería")
    await account_closure.pause(db, me)
    assert me.paused_at is not None and other.paused_at is not None
    await account_closure.unpause(db, other)
    assert me.paused_at is None and other.paused_at is None

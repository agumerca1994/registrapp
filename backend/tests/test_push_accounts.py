"""Un celular con varias cuentas abiertas recibe los avisos de cada una, y el
aviso dice de qué cuenta es (frontend lib/accounts.ts)."""
from types import SimpleNamespace

from sqlalchemy import select

from app.models.device_token import DeviceToken
from app.models.tenant import Tenant
from app.models.user import User
from app.services import push


async def _two(db):
    db.add_all([Tenant(id=1, name="Casa Gómez"), Tenant(id=2, name="Rotisería", kind="business")])
    db.add_all([
        User(id=1, tenant_id=1, firebase_uid="casa", email="a@a.com"),
        User(id=2, tenant_id=2, firebase_uid="local", email="b@b.com"),
    ])
    await db.flush()


async def _owners(db, token="tok-123456"):
    rows = await db.scalars(select(DeviceToken.user_id).where(DeviceToken.token == token))
    return sorted(rows.all())


async def test_the_same_device_belongs_to_every_open_account(db):
    await _two(db)
    await push.register_token(db, user_id=1, tenant_id=1, token="tok-123456", platform="web", accounts=["casa", "local"])
    await push.register_token(db, user_id=2, tenant_id=2, token="tok-123456", platform="web", accounts=["casa", "local"])
    assert await _owners(db) == [1, 2]
    # Una cuenta que ya no tiene sesión en ese navegador deja de recibirlos.
    await push.register_token(db, user_id=2, tenant_id=2, token="tok-123456", platform="web", accounts=["local"])
    assert await _owners(db) == [2]


async def test_an_old_client_keeps_the_last_one_wins_rule(db):
    await _two(db)
    await push.register_token(db, user_id=1, tenant_id=1, token="tok-123456", platform="web")
    await push.register_token(db, user_id=2, tenant_id=2, token="tok-123456", platform="web")
    assert await _owners(db) == [2]


async def test_signing_out_of_one_account_keeps_the_other(db):
    await _two(db)
    for uid, tid in ((1, 1), (2, 2)):
        await push.register_token(db, user_id=uid, tenant_id=tid, token="tok-123456", platform="web",
                                  accounts=["casa", "local"])
    await push.unregister_token(db, "tok-123456", 2)
    assert await _owners(db) == [1]


async def test_a_shared_device_says_which_account_and_opens_it(db, monkeypatch):
    await _two(db)
    for uid, tid in ((1, 1), (2, 2)):
        await push.register_token(db, user_id=uid, tenant_id=tid, token="tok-123456", platform="web",
                                  accounts=["casa", "local"])
    db.add(DeviceToken(tenant_id=2, user_id=2, token="solo-del-local", platform="web"))
    await db.flush()
    sent = []

    def fake_send(messages):
        sent.extend(messages)
        return SimpleNamespace(success_count=len(messages),
                               responses=[SimpleNamespace(success=True) for _ in messages])

    monkeypatch.setattr(push.messaging, "send_each", fake_send)
    assert await push.send_to_users(db, [2], title="¿Vendiste algo?", body="Anotalo ahora.", path="/ventas?nueva=1") == 2
    by_token = {m.token: m for m in sent}
    shared = by_token["tok-123456"]
    assert shared.notification.title == "Rotisería · ¿Vendiste algo?"
    assert shared.data == {"url": "/ventas?nueva=1&cuenta=local&espacio=2"}
    alone = by_token["solo-del-local"]
    assert alone.notification.title == "¿Vendiste algo?" and alone.data == {"url": "/ventas?nueva=1"}


async def test_every_space_of_a_person_gets_the_device(db):
    db.add_all([Tenant(id=1, name="Casa Gómez"), Tenant(id=2, name="Rotisería", kind="business")])
    db.add_all([
        User(id=1, tenant_id=1, firebase_uid="ana", email="a@a.com"),
        User(id=2, tenant_id=2, firebase_uid="ana", email="a@a.com", space_default=False),
    ])
    await db.flush()
    await push.register_token(db, user_id=1, tenant_id=1, token="tok-123456", platform="web", accounts=["ana"])
    assert await _owners(db) == [1, 2]
    # Un cliente viejo (sin la lista) tampoco se lo saca a los otros espacios.
    await push.register_token(db, user_id=2, tenant_id=2, token="tok-123456", platform="web")
    assert await _owners(db) == [1, 2]
    await push.unregister_token(db, "tok-123456", 1)
    assert await _owners(db) == []


async def test_a_person_keeps_at_most_five_devices(db):
    from datetime import datetime, timedelta
    db.add(Tenant(id=1, name="Casa"))
    db.add(User(id=1, tenant_id=1, firebase_uid="ana", email="a@a.com"))
    await db.flush()
    base = datetime(2026, 12, 1)
    for i in range(5):
        db.add(DeviceToken(tenant_id=1, user_id=1, token=f"viejo-{i:06d}", platform="web",
                           last_seen_at=base + timedelta(days=i)))
    await db.flush()
    await push.register_token(db, user_id=1, tenant_id=1, token="nuevo-123456", platform="web")
    tokens = sorted((await db.scalars(select(DeviceToken.token))).all())
    assert len(tokens) == 5
    assert "viejo-000000" not in tokens and "nuevo-123456" in tokens

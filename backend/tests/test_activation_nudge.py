"""El aviso único a quien creó la cuenta y no cargó nada: a quién le llega."""
from datetime import date, datetime, timedelta
from decimal import Decimal

from app.models.business import Product
from app.models.expense import ExpenseCategory, ExpenseEntry
from app.models.tenant import Tenant
from app.models.user import User, UserRole
from app.services import activation_nudge

NOW = datetime(2026, 12, 1, 15, 0)
_phones = iter(range(100, 999))


async def _user(db, *, hours_ago=30, kind="household", tenant=None, **kw):
    if tenant is None:
        tenant = Tenant(name="Casa", kind=kind)
        db.add(tenant)
        await db.flush()
    user = User(
        firebase_uid=f"uid-{next(_phones)}", tenant_id=tenant.id, email="x@example.com",
        first_name="Ana", whatsapp_phone=kw.pop("whatsapp_phone", f"+54938340{next(_phones)}"),
        **kw,
    )
    db.add(user)
    await db.flush()
    user.created_at = NOW - timedelta(hours=hours_ago)
    await db.flush()
    return tenant, user


async def _ids(db):
    return {u.id for u, _ in await activation_nudge.candidates(db, now=NOW)}


async def test_empty_account_after_a_day_gets_it(db):
    _, user = await _user(db)
    assert await _ids(db) == {user.id}


async def test_too_new_or_too_old_does_not(db):
    await _user(db, hours_ago=5)
    await _user(db, hours_ago=24 * 10)
    assert await _ids(db) == set()


async def test_only_once(db):
    _, user = await _user(db)
    user.activation_nudged_at = NOW - timedelta(days=1)
    await db.flush()
    assert await _ids(db) == set()


async def test_respects_whatsapp_pause_and_role(db):
    await _user(db, whatsapp_phone=None)
    await _user(db, whatsapp_notifications=False)
    await _user(db, paused_at=NOW)
    await _user(db, role=UserRole.employee)
    assert await _ids(db) == set()


async def test_a_household_with_data_is_left_alone(db):
    tenant, user = await _user(db)
    cat = ExpenseCategory(tenant_id=tenant.id, name="Súper", color="#000000", is_fixed=False)
    db.add(cat)
    await db.flush()
    # Lo cargó otra persona del hogar: quien se sumó no necesita que le expliquen cómo arrancar.
    _, partner = await _user(db, tenant=tenant)
    db.add(ExpenseEntry(
        tenant_id=tenant.id, user_id=partner.id, category_id=cat.id,
        amount=Decimal("1000"), expense_date=date(2026, 11, 30), description="súper",
    ))
    await db.flush()
    assert await _ids(db) == set()


async def test_a_business_with_products_is_left_alone(db):
    tenant, _ = await _user(db, kind="business")
    db.add(Product(tenant_id=tenant.id, name="Empanada", name_key="empanada"))
    await db.flush()
    assert await _ids(db) == set()


async def test_message_by_account_kind():
    home = activation_nudge.message_for("Ana", "household")
    biz = activation_nudge.message_for(None, "business")
    assert home.startswith("Hola Ana, soy tood.") and "12 lucas verdulería" in home
    assert biz.startswith("Hola, soy tood.") and "vendí 3 empanadas" in biz
    assert "—" not in home + biz

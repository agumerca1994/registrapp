"""Un número en dos cuentas (hogar y negocio): a cuál va cada mensaje."""
from app.models.tenant import Tenant
from app.models.user import User
from app.models.wa_message import WaMessage
from app.services import wa_accounts
from app.services.wa_bot import InboundMessage

PHONE = "+5493510000000"


async def _two(db, primary=None):
    db.add_all([Tenant(id=1, name="Casa Gómez"), Tenant(id=2, name="Rotisería", kind="business")])
    casa = User(id=1, tenant_id=1, firebase_uid="casa", email="a@a.com", whatsapp_phone=PHONE,
                wa_primary=primary == "casa")
    local = User(id=2, tenant_id=2, firebase_uid="local", email="b@b.com", whatsapp_phone=PHONE,
                 wa_primary=primary == "local")
    db.add_all([casa, local])
    await db.flush()
    return [casa, local]


def _in(text, wa_id="W1", kind="text", quoted=None):
    return InboundMessage(phone="5493510000000", wa_id=wa_id, kind=kind, text=text, quoted_wa_id=quoted)


async def test_a_sale_always_goes_to_the_business(db):
    users = await _two(db)
    r = await wa_accounts.route(db, users, _in("vendí 3 empanadas 4500"))
    assert r.user.id == 2


async def test_an_expense_without_primary_asks_and_the_answer_loads_it(db):
    users = await _two(db)
    r = await wa_accounts.route(db, users, _in("15000 nafta"))
    assert r.user is None and "1. Casa Gómez (hogar)" in r.reply and "2. Rotisería (negocio)" in r.reply
    r = await wa_accounts.route(db, users, _in("2", wa_id="W2"))
    assert r.user.id == 2 and r.inbound.text == "15000 nafta"
    assert "los gastos van a Rotisería" in r.prefix and "«de casa»" in r.prefix
    assert users[1].wa_primary and not users[0].wa_primary
    # Ya elegida, no vuelve a preguntar.
    r = await wa_accounts.route(db, users, _in("3000 verdura", wa_id="W3"))
    assert r.user.id == 2


async def test_saying_which_account_overrides_the_primary(db):
    users = await _two(db, primary="local")
    r = await wa_accounts.route(db, users, _in("15000 super de casa"))
    assert r.user.id == 1 and r.inbound.text == "15000 super"
    r = await wa_accounts.route(db, users, _in("40 lucas alquiler del local"))
    assert r.user.id == 2 and r.inbound.text == "40 lucas alquiler"


async def test_switching_the_primary(db):
    users = await _two(db, primary="casa")
    r = await wa_accounts.route(db, users, _in("pasar a negocio"))
    assert r.user is None and "Rotisería" in r.reply
    assert users[1].wa_primary and not users[0].wa_primary


async def test_undo_follows_the_last_conversation(db):
    users = await _two(db, primary="casa")
    db.add(WaMessage(user_id=2, direction="out", kind="text", text="✅ Venta"))
    await db.flush()
    r = await wa_accounts.route(db, users, _in("deshacer"))
    assert r.user.id == 2


async def test_quoting_stays_in_that_account(db):
    users = await _two(db, primary="casa")
    db.add(WaMessage(user_id=2, direction="out", kind="text", text="✅", wa_message_id="BOT1"))
    await db.flush()
    r = await wa_accounts.route(db, users, _in("categoría insumos", quoted="BOT1"))
    assert r.user.id == 2


async def test_a_photo_without_primary_asks_to_send_it_again(db):
    users = await _two(db)
    r = await wa_accounts.route(db, users, _in("", kind="image"))
    assert r.user is None and "mandámelo de nuevo" in r.reply
    r = await wa_accounts.route(db, users, _in("casa", wa_id="W2"))
    assert r.user is None and "Mandámelo de nuevo" in r.reply and users[0].wa_primary


async def test_one_account_note_is_only_for_two(db):
    users = await _two(db)
    accs = await wa_accounts.accounts_for(db, users)
    assert "Casa Gómez (hogar) y Rotisería (negocio)" in wa_accounts.linked_note(accs)
    assert wa_accounts.linked_note(accs[:1]) is None

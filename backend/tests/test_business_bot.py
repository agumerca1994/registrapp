"""El bot de WhatsApp de un negocio (business/bot.py): de lo que se escribe a
ventas, cierres, compras, stock y pagos, con sus preguntas y su deshacer."""
from decimal import Decimal
from types import SimpleNamespace

from sqlalchemy import func, select

from app.models.business import Sale, StockMovement
from app.models.expense import ExpenseCategory, ExpenseEntry
from app.models.income import IncomeEntry
from app.models.tenant import Tenant
from app.models.user import UserRole
from app.schemas.business import SaleLineIn, SalePaymentIn
from app.services import wa_bot
from app.services.business import price_lists, payees, products, sales, stock
from app.services.clock import business_today
from app.services.wa_bot import InboundMessage

D = Decimal
OWNER = SimpleNamespace(id=1, tenant_id=1)
EMPLOYEE = SimpleNamespace(id=7, tenant_id=1, role=UserRole.employee)
_seq = iter(range(1, 10_000))


def _in(text):
    return InboundMessage(phone="549383", wa_id=f"W{next(_seq)}", kind="text", text=text)


async def _say(db, text, user=OWNER):
    [reply] = await wa_bot.handle(db, user, _in(text))
    return reply


async def _rotiseria(db):
    db.add(Tenant(id=1, name="Rotisería", kind="business"))
    await db.flush()
    empanada = await products.create_product(
        db, 1, name="Empanada de carne", kind="elaborado", cost=D(1500), track_stock=True,
    )
    coca = await products.create_product(db, 1, name="Coca-Cola", kind="reventa", cost=D(2500))
    await price_lists.create_list(db, 1, name="Mostrador")  # al costo: el precio de estos casos
    return empanada, coca


async def _cat(db, name):
    cat = ExpenseCategory(tenant_id=1, name=name, color="#000000", is_fixed=False)
    db.add(cat)
    await db.flush()
    return cat


async def _level(db, product):
    return (await stock.on_hand(db, 1, [product.id])).get(product.id, D(0))


async def _count(db, model):
    return await db.scalar(select(func.count()).select_from(model))


# ── Ventas ─────────────────────────────────────────────────────────────────────

async def test_a_sale_with_products_amount_and_method(db):
    empanada, coca = await _rotiseria(db)
    reply = await _say(db, "vendí 3 empanadas y 1 coca 6500 efectivo")

    assert reply.startswith("✅ Venta de hoy: 3 Empanada de carne + 1 Coca-Cola · $6.500 en efectivo")
    sale = await db.scalar(select(Sale))
    assert (sale.total, sale.source, sale.sale_date) == (D(6500), "whatsapp", business_today())
    assert [(ln.product_id, ln.qty) for ln in sale.lines] == [(empanada.id, 3), (coca.id, 1)]
    # Entra al libro como el ingreso del día, y no como un gasto.
    assert (await db.scalar(select(IncomeEntry))).amount == D(6500)
    assert await _count(db, ExpenseEntry) == 0
    # Sin stock cargado la venta no se frena: avisa.
    assert "Coca-Cola quedó en -1: cargá el ingreso" in reply
    assert "Empanada de carne quedó en -3: cargá la producción" in reply


async def test_without_an_amount_it_uses_the_list_price(db):
    await _rotiseria(db)
    reply = await _say(db, "vendí 2 empanadas")
    assert "$3.000 en efectivo (a precio de lista)" in reply
    assert (await db.scalar(select(Sale))).total == D(3000)


async def test_without_amount_or_price_it_asks_and_resumes(db):
    await _rotiseria(db)
    reply = await _say(db, "vendí 2 tartas")  # no hay un producto "tartas"
    assert reply.startswith("¿Cuánto cobraste por 2 Tartas?")
    assert await _count(db, Sale) == 0

    reply = await _say(db, "4 lucas mp")
    assert "✅ Venta de hoy: 2 Tartas · $4.000 en Mercado Pago" in reply
    sale = await db.scalar(select(Sale))
    # Lo que no es un producto queda como texto, no se inventa un producto.
    assert [(ln.product_id, ln.description) for ln in sale.lines] == [(None, "Tartas")]
    assert sale.payments[0].method == "mercadopago"


async def test_two_products_that_match_are_asked(db):
    empanada, _ = await _rotiseria(db)
    pollo = await products.create_product(db, 1, name="Empanada de pollo", cost=D(1500))
    reply = await _say(db, "vendí 2 empanadas 3000")
    assert reply.startswith("¿Cuál es «Empanadas»?")
    assert "1. Empanada de carne" in reply and "2. Empanada de pollo" in reply and "3. Ninguno" in reply

    await _say(db, "2")
    sale = await db.scalar(select(Sale))
    assert [ln.product_id for ln in sale.lines] == [pollo.id]
    assert sale.total == D(3000)


async def test_quantity_and_money_without_a_verb_asks_sale_or_purchase(db):
    await _rotiseria(db)
    assert (await _say(db, "3 empanadas 4500")).startswith("¿Qué fue?")
    await _say(db, "1")
    assert (await db.scalar(select(Sale))).total == D(4500)


async def test_edit_the_amount_and_undo_a_sale(db):
    await _rotiseria(db)
    await _say(db, "vendí 2 empanadas 3000")
    assert "$3.500 en efectivo" in await _say(db, "editar monto 3500")
    assert (await db.scalar(select(IncomeEntry))).amount == D(3500)

    assert "Deshecha la venta de hoy de $3.500" in await _say(db, "deshacer")
    assert await _count(db, Sale) == 0
    assert await _count(db, IncomeEntry) == 0


# ── Cierre ─────────────────────────────────────────────────────────────────────

async def test_the_close_counts_by_method_and_compares_with_tickets(db):
    await _rotiseria(db)
    await _say(db, "vendí 2 empanadas 3000")
    reply = await _say(db, "cierre: 200 lucas efectivo, 150 mp")
    assert reply.startswith("✅ Cierre de hoy: efectivo $200.000 · Mercado Pago $150.000 = $350.000")
    assert "Ventas cargadas: $3.000 · sin ticket: $347.000" in reply
    # El día suma lo contado.
    assert (await db.scalar(select(IncomeEntry))).amount == D(350000)

    assert "Deshecho el cierre de hoy" in await _say(db, "deshacer")
    assert (await db.scalar(select(IncomeEntry))).amount == D(3000)


async def test_closing_again_by_chat_keeps_the_units_loaded_in_the_app(db):
    empanada, _ = await _rotiseria(db)
    await sales.upsert_close(
        db, tenant_id=1, user_id=1, day=business_today(),
        counted=[SalePaymentIn(method="efectivo", amount=D(100000))],
        units=[SaleLineIn(product_id=empanada.id, qty=D(10))],
    )
    reply = await _say(db, "cierre 300 lucas")
    assert "Reemplazó al cierre" in reply
    close = await sales.get_close(db, 1, business_today())
    assert close.total == D(300000)
    assert [(ln.product_id, ln.qty) for ln in close.lines] == [(empanada.id, 10)]


# ── Compras y gastos ───────────────────────────────────────────────────────────

async def test_a_stock_purchase_is_an_expense_with_stock_and_undo_takes_both(db):
    _, coca = await _rotiseria(db)
    await _cat(db, "Mercadería")
    reply = await _say(db, "compré 12 coca a 18 lucas")

    assert "✅ $18.000 en 12 Coca-Cola, lo puse en Mercadería" in reply
    assert "📦 Coca-Cola: hay 12" in reply
    entry = await db.scalar(select(ExpenseEntry))
    assert entry.amount == D(18000)  # no $12: el 12 es la cantidad
    assert await _level(db, coca) == 12
    move = await db.scalar(select(StockMovement))
    assert (move.expense_entry_id, move.unit_cost) == (entry.id, D(1500))

    assert "Listo, saqué" in await _say(db, "deshacer")
    assert await _count(db, ExpenseEntry) == 0
    assert await _level(db, coca) == 0


async def test_raw_material_is_a_plain_expense_without_stock(db):
    await _rotiseria(db)
    await _cat(db, "Materia prima")
    reply = await _say(db, "compré 3 kilos de pan a 6 lucas")
    assert "¿En qué categoría pongo $6.000 en *Pan*?" in reply

    await _say(db, "materia prima")
    entry = await db.scalar(select(ExpenseEntry))
    assert (entry.amount, entry.description) == (D(6000), "Pan")
    assert await _count(db, StockMovement) == 0
    # "12 lucas de verdura": la plata no es una cantidad.
    await _say(db, "compré 12 lucas de verdura")
    assert await db.scalar(select(func.max(ExpenseEntry.amount))) == D(6000)  # pregunta la categoría


async def test_a_stock_purchase_waits_for_the_category_with_its_stock(db):
    _, coca = await _rotiseria(db)
    await _cat(db, "Bebidas")  # sin "Mercadería": hay que preguntar
    assert "¿En qué categoría pongo" in await _say(db, "compré 6 coca 9000")
    assert await _level(db, coca) == 0
    reply = await _say(db, "bebidas")
    assert "📦 Coca-Cola: hay 6" in reply
    assert await _level(db, coca) == 6


async def test_paying_an_employee_goes_to_their_category(db):
    await _rotiseria(db)
    sueldos = await _cat(db, "Sueldos")
    juan = await payees.create_payee(db, 1, name="Juan Pérez", kind="empleado")
    reply = await _say(db, "pagué 80 lucas a juan")
    assert "✅ $80.000 en Juan Pérez, lo puse en Sueldos" in reply
    entry = await db.scalar(select(ExpenseEntry))
    assert (entry.payee_id, entry.category_id) == (juan.id, sueldos.id)


async def test_a_card_purchase_goes_through_the_app(db):
    await _rotiseria(db)
    assert "desde la app" in await _say(db, "compré 12 coca a 18 lucas con tarjeta")
    assert await _count(db, ExpenseEntry) == 0


# ── Stock ──────────────────────────────────────────────────────────────────────

async def test_production_offers_to_create_the_product_and_undo_removes_the_batch(db):
    empanada, _ = await _rotiseria(db)
    reply = await _say(db, "hice 30 tartas y 20 empanadas")
    assert reply.startswith("No tengo un producto «Tartas». ¿Lo creo?")

    reply = await _say(db, "1")
    assert "✅ Producción de hoy: 30 Tartas (hay 30) · 20 Empanada de carne (hay 20)" in reply
    assert "Creé Tartas en Productos" in reply
    tarta = (await products.resolve_product(db, 1, "tartas"))[0]
    assert tarta.track_stock and await _level(db, tarta) == 30

    # Un "deshacer" se lleva todo lo que cargó ese mensaje.
    assert "Deshecho lo que cargué de Tartas y Empanada de carne" in await _say(db, "deshacer")
    assert await _level(db, tarta) == 0 and await _level(db, empanada) == 0


async def test_count_adjusts_and_query_tells(db):
    _, coca = await _rotiseria(db)
    await stock.record_movement(db, tenant_id=1, user_id=1, product_id=coca.id, kind="compra",
                                qty=D(8), movement_date=business_today())
    reply = await _say(db, "quedan 5 coca")
    assert reply.startswith("📦 Conteo de hoy: Coca-Cola 5 (ajuste -3)")
    assert await _level(db, coca) == 5
    assert await _say(db, "stock coca") == "📦 Coca-Cola: 5"
    assert "Coca-Cola: 5" in await _say(db, "stock")


# ── Empleados ──────────────────────────────────────────────────────────────────

async def test_an_employee_sells_and_counts_but_does_not_buy(db):
    _, coca = await _rotiseria(db)
    assert "✅ Venta de hoy" in await _say(db, "vendí 2 empanadas 3000", EMPLOYEE)
    assert "Conteo de hoy" in await _say(db, "quedan 4 coca", EMPLOYEE)
    assert "Como empleado podés cargar" in await _say(db, "compré 12 coca a 18 lucas", EMPLOYEE)
    assert "lo de hoy y de ayer" in await _say(db, "anteayer vendí 2 empanadas 3000", EMPLOYEE)
    # Un empleado no crea productos: se le avisa en vez de preguntarle.
    assert "Pedile al dueño" in await _say(db, "hice 10 flanes", EMPLOYEE)
    assert await _count(db, ExpenseEntry) == 0
    assert await _count(db, Sale) == 1


# ── Cuenta corriente ───────────────────────────────────────────────────────────

async def test_a_sale_on_account_creates_the_customer_and_does_not_add_to_the_day(db):
    from app.models.business import Customer
    await _rotiseria(db)
    reply = await _say(db, "vendí 2 empanadas a cuenta de Juan")
    assert reply.startswith("No tengo anotado a «Juan». ¿Lo anoto como cliente nuevo?")
    assert await _count(db, Sale) == 0

    reply = await _say(db, "1")
    assert reply.startswith("✅ Venta de hoy: 2 Empanada de carne · $3.000 a cuenta de Juan (cliente nuevo)")
    assert "No suma a la caja de hoy" in reply and "Ahora debe $3.000." in reply
    sale = await db.scalar(select(Sale))
    assert sale.payments[0].method == "a_cuenta"
    assert (await db.scalar(select(Customer))).name == "Juan"
    # El ingreso del día no la cuenta: entra cuando paga.
    assert (await sales.day_summary(db, 1, business_today())).total == 0

    # Un segundo fiado al mismo cliente lo encuentra solo.
    reply = await _say(db, "fiado a juan 1 coca")
    assert "$2.500 a cuenta de Juan" in reply and "Ahora debe $5.500." in reply


async def test_a_customer_pays_by_chat_asks_the_amount_and_undo_takes_it_back(db):
    from app.services.business import customers
    await _rotiseria(db)
    juan = await customers.create_customer(db, 1, name="Juan Pérez")
    await sales.create_ticket(
        db, tenant_id=1, user_id=1, sale_date=business_today(), lines=[],
        payments=[SalePaymentIn(method="a_cuenta", amount=D(8000))], customer_id=juan.id,
    )
    await db.commit()

    reply = await _say(db, "Juan me pagó 5 lucas mp")
    assert reply.startswith("✅ Cobro de hoy: Juan Pérez te pagó $5.000 en Mercado Pago. Ahora debe $3.000.")
    assert (await sales.day_summary(db, 1, business_today())).total == D(5000)

    reply = await _say(db, "deshacer")
    assert reply.startswith("🗑️ Deshecho el cobro de Juan Pérez de $5.000. Ahora debe $8.000.")

    reply = await _say(db, "cobré a juan")
    assert reply.startswith("¿Cuánto te pagó Juan Pérez (debe $8.000)?")
    reply = await _say(db, "8000")
    assert "Quedó al día." in reply

    assert await _say(db, "cuánto me debe juan?") == "Juan Pérez está al día."
    assert await _say(db, "quién me debe") == "Nadie te debe nada."


async def test_who_owes_lists_and_an_unknown_payer_is_not_created(db):
    from app.services.business import customers
    await _rotiseria(db)
    for name, amount in (("Marta", 4000), ("Don Ramón", 1500)):
        c = await customers.create_customer(db, 1, name=name)
        await sales.create_ticket(
            db, tenant_id=1, user_id=1, sale_date=business_today(), lines=[],
            payments=[SalePaymentIn(method="a_cuenta", amount=D(amount))], customer_id=c.id,
        )
    await db.commit()
    reply = await _say(db, "quién me debe?")
    assert reply == "Te deben $5.500:\n• Marta: $4.000\n• Don Ramón: $1.500"

    reply = await _say(db, "pedro me pagó 2000")
    assert reply.startswith("No tengo anotado a «Pedro». Te deben: Marta y Don Ramón.")

    reply = await _say(db, "me pagaron 2000")
    assert reply.startswith("¿Quién te pagó?\n1. Marta\n2. Don Ramón")
    reply = await _say(db, "Marta")
    assert reply.startswith("✅ Cobro de hoy: Marta te pagó $2.000 en efectivo. Ahora debe $2.000.")


async def test_an_employee_sells_on_account_and_collects(db):
    from app.services.business import customers
    await _rotiseria(db)
    await customers.create_customer(db, 1, name="Juan")
    await db.commit()
    reply = await _say(db, "vendí 1 coca a cuenta de juan", user=EMPLOYEE)
    assert "$2.500 a cuenta de Juan" in reply
    reply = await _say(db, "juan me pagó 2500", user=EMPLOYEE)
    assert "Quedó al día." in reply


def test_due_dates_from_what_people_write():
    from datetime import date
    from app.services.business.bot import due_date_from
    from app.services.business.capture import extract_due
    tue = date(2026, 12, 8)   # martes
    cases = {
        "para el viernes": date(2026, 12, 11),
        "vence el martes": date(2026, 12, 15),      # el que viene, no hoy
        "a 30 dias": date(2027, 1, 7),
        "paga el 20": date(2026, 12, 20),
        "paga el 3": date(2027, 1, 3),              # el 3 ya pasó: el del mes que viene
        "para el 15/1": date(2027, 1, 15),
        "vence el 5 de marzo": date(2027, 3, 5),
        "hasta fin de mes": date(2026, 12, 31),
        "la semana que viene": date(2026, 12, 15),
        "para manana": date(2026, 12, 9),
    }
    for text, expected in cases.items():
        spec, rest = extract_due(text)
        assert due_date_from(spec, tue) == expected, text
        assert rest == "" or rest in ("la", "el"), (text, rest)
    assert due_date_from({"day": 31, "month": 2}, tue) is None


async def test_a_partial_payment_leaves_the_rest_on_account_with_its_due_date(db):
    from datetime import timedelta
    from app.services.business import customers
    await _rotiseria(db)
    juan = await customers.create_customer(db, 1, name="Juan")
    await db.commit()
    reply = await _say(db, "vendí 4 empanadas 6000, pagó 2000 y el resto a cuenta de juan a 15 días")
    due = (business_today() + timedelta(days=15)).strftime("%d/%m")
    assert reply.startswith(f"✅ Venta de hoy: 4 Empanada de carne · $2.000 en efectivo + $4.000 a cuenta de Juan, vence el {due}")
    assert "Lo que quedó a cuenta no suma a la caja de hoy" in reply and "Ahora debe $4.000." in reply
    sale = await db.scalar(select(Sale))
    assert sorted((p.method, p.amount) for p in sale.payments) == [("a_cuenta", D(4000)), ("efectivo", D(2000))]
    assert (await sales.day_summary(db, 1, business_today())).total == D(2000)
    await customers.attach_balances(db, 1, [juan])
    assert juan.balance == D(4000)


async def test_explicit_parts_list_price_and_a_due_date_afterwards(db):
    await _rotiseria(db)
    from app.services.business import customers
    await customers.create_customer(db, 1, name="Marta")
    await db.commit()
    # "2000 mp y 1000 a cuenta": cada parte con lo suyo.
    reply = await _say(db, "vendí 2 empanadas, 2000 mp y 1000 a cuenta de marta")
    assert "$2.000 en Mercado Pago + $1.000 a cuenta de Marta" in reply

    # Sin total: el precio de lista menos lo que dejó.
    reply = await _say(db, "fiado a marta 2 empanadas, dejó 1000")
    assert "$1.000 en efectivo + $2.000 a cuenta de Marta" in reply

    # El vencimiento después, contestando a la venta.
    reply = await _say(db, "vence el 20/12")
    assert reply.startswith("✏️ Listo: lo que se llevó Marta vence el 20/12")
    last = (await db.scalars(select(Sale).order_by(Sale.id.desc()))).first()
    assert last.due_date is not None and (last.due_date.day, last.due_date.month) == (20, 12)

    # Pagó más que el total: no se carga.
    reply = await _say(db, "fiado a marta 1 empanada 1500, pagó 2000")
    assert reply.startswith("Lo que pagó ($2.000) es más que el total")

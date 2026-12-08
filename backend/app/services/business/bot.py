"""El bot de WhatsApp de un negocio: ventas, el cierre del día, compras,
producción, conteos, consultas de stock y pagos.

`capture.parse_business_text` dice QUÉ pasó; acá se resuelve contra los
productos y los proveedores del negocio y se ejecuta con las mismas funciones
que usan la app y el conector (`sales`, `stock`, `products`, y el gasto del bot
de siempre). El canal traduce, el motor decide.

Cuando lo escrito no alcanza —dos productos que se llaman parecido, una venta
sin monto ni precio, "hice 30 X" de un producto que no existe— se pregunta con
opciones numeradas, y la respuesta retoma desde donde quedó: el estado entero
viaja en `wa_messages.pending` (los tipos `biz_*`).

Reglas:
- Un empleado carga ventas, el cierre y el stock de hoy y de ayer, la misma
  ventana que la app (`access.assert_staff_day`). Compras, pagos y gastos son
  de los dueños.
- Lo que no es un producto no se inventa. En una venta queda como texto libre;
  en una compra el gasto se carga igual, sin stock (es materia prima). Sólo
  "hice 30 X" ofrece crear el producto, y sólo a un dueño.
- Una compra entra al stock sólo como gasto simple: con tarjeta va por la app.
- Todo responde lo que entendió, y se deshace con *deshacer*.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace

from fastapi import HTTPException
from sqlalchemy import select

from app.core.access import Actor, assert_staff_day
from app.services.business import price_lists
from app.models.business import (
    ACCOUNT_METHOD, PRODUCT_KIND_RESALE, SALE_KIND_TICKET, STOCK_KIND_PRODUCTION, STOCK_KIND_PURCHASE,
    CustomerPayment, Payee, Product, Sale, StockMovement,
)
from app.models.expense import ExpenseCategory
from app.models.tenant import TENANT_KIND_BUSINESS
from app.models.wa_message import WaMessage
from app.schemas.business import SaleLineIn, SalePaymentIn
from app.services import quick_capture, wa_bot as wa
from app.services.business import capture, customers as customers_service, payees as payees_service, products as products_service, sales, stock
from app.services.business.capture import fmt_qty
from app.services.business.sales import method_label
from app.services.clock import business_today
from app.services.search import fold_text

# Lo que `deshacer` sabe revertir, además de un gasto.
BUSINESS_REFS = ("sale", "close", "stock", "cpay")
OWNER_OPS = {"purchase", "pay", "expense"}
# El medio de un gasto simple: los de `services/expenses.PAYMENT_METHODS`. En
# una compra o un pago, Mercado Pago es una transferencia.
EXPENSE_METHODS = {
    "efectivo": "efectivo", "debito": "debito", "transferencia": "transferencia", "mercadopago": "transferencia",
}
MSG_CARD = (
    "Con tarjeta de crédito cargalo desde la app (Egresos → Tarjeta): así va al resumen "
    "que corresponde. Si entró mercadería, sumala en Productos → Ingreso."
)
MSG_STAFF_WINDOW = "Como empleado podés cargar y corregir lo de hoy y de ayer."
MSG_UNDO_HINT = "Respondé *deshacer* si algo no quedó bien."


# ── Contexto y memoria ────────────────────────────────────────────────────────

def _ctx(user) -> SimpleNamespace:
    """Lo que hace falta del usuario, leído una vez. Después de un rollback el
    objeto del ORM queda expirado, y leerlo en async es un MissingGreenlet."""
    employee = wa._is_employee(user)
    return SimpleNamespace(
        id=user.id, tenant_id=user.tenant_id, employee=employee, role="employee" if employee else None,
    )


def _day_ok(ctx, day: date) -> bool:
    if not ctx.employee:
        return True
    try:
        assert_staff_day(Actor(user=ctx, tenant_kind=TENANT_KIND_BUSINESS), day)
    except HTTPException:
        return False
    return True


async def _done(db, ctx, inbound, reply: str, *, ref_type=None, ref_id=None, pending=None) -> list[str]:
    wa._remember(db, ctx.id, "in", inbound.kind, wa_id=inbound.wa_id, text=inbound.text or None,
                 ref_type=ref_type, ref_id=ref_id)
    wa._remember(db, ctx.id, "out", "text", text=reply, pending=pending)
    await db.commit()
    return [reply]


async def _ask(db, ctx, inbound, st: dict, ptype: str, question: str, **extra) -> list[str]:
    return await _done(db, ctx, inbound, question, pending={"type": ptype, "state": st, **extra})


async def _drop_superseded(db, user_id: int) -> None:
    """Un mensaje nuevo del negocio deja sin efecto las preguntas del negocio
    que quedaron abiertas y la oferta de descripción: si no, un "1" o un texto
    de más tarde contestaría algo que ya no está en pantalla. La pregunta de
    categoría de un gasto no se toca: sin respuesta, ese gasto no existe."""
    rows = (await db.scalars(
        select(WaMessage).where(
            WaMessage.user_id == user_id, WaMessage.pending.is_not(None), WaMessage.created_at >= wa._cutoff(),
        )
    )).all()
    for row in rows:
        ptype = (row.pending or {}).get("type") or ""
        if ptype.startswith("biz_") or ptype == "description_offer":
            row.pending = None


# ── Formato ───────────────────────────────────────────────────────────────────

def _money(amount) -> str:
    return wa._money(Decimal(amount), "ARS")


def _when(day: date) -> str:
    today = business_today()
    if day == today:
        return "de hoy"
    if day == today - timedelta(days=1):
        return "de ayer"
    return f"del {day.strftime('%d/%m')}"


def _key(n: int) -> str:
    return f"{n}."


def _names(names: list[str]) -> str:
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " y " + names[-1]


def _items_text(items: list[dict]) -> str:
    return " + ".join(f"{fmt_qty(it['qty'])} {it['label']}" for it in items)


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


# ── Estado ────────────────────────────────────────────────────────────────────

def _state(intent: capture.Intent, text: str) -> dict:
    """La intención como dato: es lo que se guarda mientras se espera una respuesta."""
    return {
        "op": intent.op,
        "day": (business_today() - timedelta(days=intent.day_offset)).isoformat(),
        "amount": None if intent.amount is None else str(intent.amount),
        "method": intent.method,
        "payments": {m: str(a) for m, a in intent.payments.items()},
        "each": intent.each,
        "items": [
            {"qty": str(it.qty), "term": it.term, "label": capture.display(text, it.term), "pid": None, "skip": False}
            for it in intent.items
        ],
        "payee": None if not intent.payee_term else {
            "term": intent.payee_term, "label": capture.display(text, intent.payee_term), "id": None, "skip": False,
        },
        "counted": {m: str(a) for m, a in intent.counted.items()},
        "account": intent.account,
        "paid": {m: str(a) for m, a in intent.paid.items()},
        "account_amount": None if intent.account_amount is None else str(intent.account_amount),
        "due": intent.due,
        "customer": None if not intent.customer_term else {
            "term": intent.customer_term, "label": capture.display(text, intent.customer_term), "id": None,
        },
        "term": intent.term,
        "label": capture.display(text, intent.term),
    }


def _amount(st: dict) -> Decimal | None:
    if st["payments"]:
        return sum((Decimal(a) for a in st["payments"].values()), Decimal(0))
    if st["amount"] is None:
        return None
    amount = Decimal(st["amount"])
    if st["each"]:  # "a 1500 c/u"
        amount *= sum((Decimal(it["qty"]) for it in st["items"]), Decimal(0)) or Decimal(1)
    return amount.quantize(Decimal("0.01"))


def _payee_id(st: dict) -> int | None:
    return (st.get("payee") or {}).get("id")


async def _products(db, ids) -> dict[int, Product]:
    if not ids:
        return {}
    rows = list((await db.scalars(select(Product).where(Product.id.in_(ids)))).all())
    # El precio que propone una venta: el de la lista predeterminada.
    if rows:
        await price_lists.attach_prices(db, rows[0].tenant_id, rows)
    return {p.id: p for p in rows}


async def _category_named(db, tenant_id: int, name: str) -> ExpenseCategory | None:
    key = fold_text(name)
    cats = (await db.scalars(select(ExpenseCategory).where(ExpenseCategory.tenant_id == tenant_id))).all()
    return next((c for c in cats if fold_text(c.name) == key), None)


# ── Entradas ──────────────────────────────────────────────────────────────────

async def handle_intent(db, user, inbound, intent: capture.Intent) -> list[str]:
    ctx = _ctx(user)
    await _drop_superseded(db, ctx.id)
    return await _run(db, ctx, inbound, _state(intent, inbound.text))


async def answer_number(db, user, inbound, row: WaMessage, number: int) -> list[str] | None:
    """La respuesta "1".."9" a una pregunta del negocio. None = no era una."""
    pending = row.pending or {}
    ptype = pending.get("type")
    if ptype not in ("biz_pick", "biz_payee", "biz_create", "biz_kind", "biz_customer", "biz_newcustomer"):
        return None
    st = pending["state"]
    if ptype == "biz_customer":
        options = pending.get("options") or []
        can_create = bool(pending.get("can_create"))
        top = len(options) + (1 if can_create else 0)
        if not 1 <= number <= max(top, 1) or top == 0:
            return ["Escribí el nombre del cliente." if top == 0 else f"Respondé un número del 1 al {top}, o escribí el nombre."]
        if number <= len(options):
            st["customer"] = {"term": options[number - 1]["name"], "label": options[number - 1]["name"],
                              "id": options[number - 1]["id"]}
        else:
            st["customer"]["create"] = True
        row.pending = None
        return await _run(db, _ctx(user), inbound, st)
    if ptype == "biz_newcustomer":
        if number not in (1, 2):
            return ["Respondé *1* para anotarlo como cliente nuevo o *2* si es otro."]
        if number == 1:
            st["customer"]["create"] = True
        else:
            st["customer"] = None
        row.pending = None
        return await _run(db, _ctx(user), inbound, st)
    if ptype == "biz_kind":
        if number not in (1, 2):
            return ["Respondé *1* si fue una venta o *2* si fue una compra."]
        st["op"] = "sale" if number == 1 else "purchase"
    elif ptype == "biz_create":
        if number not in (1, 2):
            return ["Respondé *1* para crearlo o *2* para dejarlo afuera."]
        st["items"][pending["index"]]["create" if number == 1 else "skip"] = True
    else:
        options = pending.get("options") or []
        if not 1 <= number <= len(options) + 1:
            return [f"Respondé un número del 1 al {len(options) + 1}."]
        target = st["payee"] if ptype == "biz_payee" else st["items"][pending["index"]]
        if number <= len(options):
            target["id" if ptype == "biz_payee" else "pid"] = options[number - 1]["id"]
            target["label"] = options[number - 1]["name"]
        else:
            target["skip"] = True
    row.pending = None
    return await _run(db, _ctx(user), inbound, st)


async def answer_text(db, user, inbound) -> list[str] | None:
    """La respuesta a "¿cuánto cobraste/pagaste?": sólo un monto (y el medio).
    None = no era eso, y el mensaje sigue su camino."""
    row = await wa._open_pending(db, user.id)
    ptype = (row.pending or {}).get("type") if row is not None else None
    if ptype == "biz_customer":
        # "¿A cuenta de quién?" / "¿Quién te pagó?": un nombre, no una frase.
        term = capture.customer_name(fold_text(inbound.text or "").split())
        if not term or any(ch.isdigit() for ch in term) or len(term.split()) > 4:
            return None
        st = row.pending["state"]
        st["customer"] = {"term": term, "label": capture.display(inbound.text, term), "id": None}
        row.pending = None
        return await _run(db, _ctx(user), inbound, st)
    amount, method = capture.parse_amount(inbound.text)
    if amount is None or amount <= 0:
        return None
    if ptype != "biz_amount":
        return None
    st = row.pending["state"]
    st.update(amount=str(amount), payments={}, each=False)
    if method:
        st["method"] = method
    row.pending = None
    return await _run(db, _ctx(user), inbound, st)


async def _run(db, ctx, inbound, st: dict) -> list[str]:
    op = st["op"]
    day = date.fromisoformat(st["day"])
    if ctx.employee:
        if op in OWNER_OPS:
            return await _done(db, ctx, inbound, wa.MSG_EMPLOYEE_ONLY)
        if op == "ambiguous":
            st["op"] = op = "sale"  # un empleado no carga compras
        if op not in ("query", "debts") and not _day_ok(ctx, day):
            return await _done(db, ctx, inbound, MSG_STAFF_WINDOW)
    try:
        if op == "ambiguous":
            return await _ask(db, ctx, inbound, st, "biz_kind",
                              f"¿Qué fue?\n{_key(1)} Una venta\n{_key(2)} Una compra")
        if op in ("sale", "purchase", "production", "count"):
            asked = await _resolve_items(db, ctx, inbound, st)
            if asked is not None:
                return asked
        if st.get("payee"):
            asked = await _resolve_payee(db, ctx, inbound, st)
            if asked is not None:
                return asked
        if (op == "sale" and st.get("account")) or op == "collect" or (op == "debts" and st.get("customer")):
            asked = await _resolve_customer(db, ctx, inbound, st)
            if asked is not None:
                return asked
        handler = {
            "sale": _sale, "close": _close, "purchase": _purchase, "production": _production,
            "count": _count, "query": _query, "pay": _expense, "expense": _expense,
            "collect": _collect, "debts": _debts, "set_due": _set_due,
        }[op]
        return await handler(db, ctx, inbound, st, day)
    except HTTPException as exc:
        # Una regla del servicio (un producto archivado con ese nombre, una
        # cantidad en cero): se contesta, no es un error del bot.
        await db.rollback()
        return await _done(db, ctx, inbound, f"No pude cargarlo: {exc.detail}")


async def _resolve_items(db, ctx, inbound, st: dict) -> list[str] | None:
    """Cada ítem a un producto. Devuelve la pregunta si hace falta una."""
    op = st["op"]
    for i, it in enumerate(st["items"]):
        if it["pid"] is not None or it["skip"]:
            continue
        if it.get("create"):
            product = await products_service.create_product(
                db, ctx.tenant_id, name=it["label"], kind="elaborado", track_stock=True,
            )
            it.update(pid=product.id, label=product.name, created=True)
            continue
        matches = await products_service.resolve_product(db, ctx.tenant_id, it["term"]) if it["term"] else []
        if len(matches) == 1:
            it.update(pid=matches[0].id, label=matches[0].name)
        elif len(matches) > 1:
            options = [{"id": p.id, "name": p.name} for p in matches[:8]]
            none = {"sale": "Ninguno: dejarlo como texto", "purchase": "Ninguno: no va al stock"}.get(op, "Ninguno")
            listed = "\n".join(f"{_key(n)} {o['name']}" for n, o in enumerate(options, 1))
            question = f"¿Cuál es «{it['label']}»?\n{listed}\n{_key(len(options) + 1)} {none}"
            return await _ask(db, ctx, inbound, st, "biz_pick", question, index=i, options=options)
        elif op == "production" and not ctx.employee:
            question = f"No tengo un producto «{it['label']}». ¿Lo creo?\n{_key(1)} Sí, crearlo\n{_key(2)} No"
            return await _ask(db, ctx, inbound, st, "biz_create", question, index=i)
        else:
            it["skip"] = True
    return None


async def _resolve_payee(db, ctx, inbound, st: dict) -> list[str] | None:
    payee = st["payee"]
    if payee["id"] is not None or payee["skip"]:
        return None
    matches = await payees_service.resolve_payee(db, ctx.tenant_id, payee["term"])
    if len(matches) == 1:
        payee.update(id=matches[0].id, label=matches[0].name)
    elif len(matches) > 1 and st["op"] == "pay":
        options = [{"id": p.id, "name": p.name} for p in matches[:8]]
        listed = "\n".join(f"{_key(n)} {o['name']}" for n, o in enumerate(options, 1))
        question = f"¿A quién le pagaste?\n{listed}\n{_key(len(options) + 1)} Ninguno de estos"
        return await _ask(db, ctx, inbound, st, "biz_payee", question, options=options)
    else:
        payee["skip"] = True
    return None


async def _resolve_customer(db, ctx, inbound, st: dict) -> list[str] | None:
    """El cliente de una venta a cuenta, de un cobro o de una consulta. En una
    venta, uno que no existe se ofrece crear (sólo con el nombre, como en la app);
    en un cobro no: nadie le debe plata a un cliente que no estaba anotado."""
    op = st["op"]
    c = st.get("customer")
    if c is None:
        owing = sorted((x for x in await customers_service.list_customers(db, ctx.tenant_id) if x.balance > 0),
                       key=lambda x: -x.balance) if op == "collect" else []
        options = [{"id": x.id, "name": x.name} for x in owing[:8]]
        listed = "\n".join(f"{_key(n)} {o['name']}" for n, o in enumerate(options, 1))
        question = ("¿Quién te pagó?" if op == "collect" else "¿A cuenta de quién?")
        question += f"\n{listed}\nO escribí el nombre." if options else " Escribí el nombre."
        return await _ask(db, ctx, inbound, st, "biz_customer", question, options=options)
    if c.get("id"):
        return None
    if c.get("create"):
        customer = await customers_service.create_customer(db, ctx.tenant_id, name=c["label"])
        c.update(id=customer.id, label=customer.name, created=True)
        return None
    matches = await customers_service.resolve_customer(db, ctx.tenant_id, c["term"])
    if len(matches) == 1:
        c.update(id=matches[0].id, label=matches[0].name)
        return None
    if len(matches) > 1:
        options = [{"id": x.id, "name": x.name} for x in matches[:8]]
        listed = "\n".join(f"{_key(n)} {o['name']}" for n, o in enumerate(options, 1))
        create = op == "sale"
        extra = f"\n{_key(len(options) + 1)} Otro: anotar a «{c['label']}»" if create else ""
        return await _ask(db, ctx, inbound, st, "biz_customer", f"¿Cuál «{c['label']}»?\n{listed}{extra}",
                          options=options, can_create=create)
    if op == "sale":
        return await _ask(db, ctx, inbound, st, "biz_newcustomer",
                          f"No tengo anotado a «{c['label']}». ¿Lo anoto como cliente nuevo?\n"
                          f"{_key(1)} Sí, anotarlo\n{_key(2)} No, es otro")
    owing = sorted((x for x in await customers_service.list_customers(db, ctx.tenant_id) if x.balance > 0),
                   key=lambda x: -x.balance)
    names = [x.name for x in owing[:6]]
    hint = f" Te deben: {_names(names)}." if names else ""
    return await _done(db, ctx, inbound, f"No tengo anotado a «{c['label']}».{hint}")


def due_date_from(spec: dict | None, sale_day: date) -> date | None:
    """De "para el viernes", "a 30 días" o "el 20" a una fecha, desde el día de
    la venta. Un día del mes que ya pasó es el del mes que viene."""
    if not spec:
        return None
    if "days" in spec:
        return sale_day + timedelta(days=spec["days"])
    if "weekday" in spec:
        ahead = (spec["weekday"] - sale_day.weekday()) % 7 or 7
        return sale_day + timedelta(days=ahead)
    if spec.get("eom"):
        nxt = (sale_day.replace(day=28) + timedelta(days=4)).replace(day=1)
        return nxt - timedelta(days=1)
    if "months" in spec:
        month = sale_day.month % 12 + 1
        year = sale_day.year + (sale_day.month == 12)
        day = min(sale_day.day, 28 if month == 2 else 30 if month in (4, 6, 9, 11) else 31)
        return date(year, month, day)
    day, month = spec.get("day"), spec.get("month")
    try:
        if month:
            due = date(sale_day.year, month, day)
            return due if due >= sale_day else date(sale_day.year + 1, month, day)
        due = date(sale_day.year, sale_day.month, day)
        if due < sale_day:
            month = sale_day.month % 12 + 1
            due = date(sale_day.year + (sale_day.month == 12), month, day)
        return due
    except ValueError:
        return None


def _balance_text(customer) -> str:
    if customer.balance > 0:
        late = f", {_money(customer.overdue)} ya vencido" if customer.overdue > 0 else ""
        return f"Ahora debe {_money(customer.balance)}{late}."
    if customer.balance < 0:
        return f"Queda con {_money(-customer.balance)} a favor."
    return "Quedó al día."


# ── Operaciones ───────────────────────────────────────────────────────────────

async def _sale(db, ctx, inbound, st: dict, day: date) -> list[str]:
    items = st["items"]
    products = await _products(db, [it["pid"] for it in items if it["pid"]])
    customer = None
    prices = {pid: p.sale_price for pid, p in products.items()}
    if st.get("account"):
        customer = await customers_service.assert_owns_customer(db, ctx.tenant_id, st["customer"]["id"])
        if customer.price_list_id and products:
            # A un cliente con su lista se le vende a ese precio, como en la app.
            pl = await price_lists.resolve_list(db, ctx.tenant_id, customer.price_list_id)
            prices = await price_lists.prices_for(db, ctx.tenant_id, list(products.values()), pl)
    lines = [
        SaleLineIn(product_id=it["pid"], qty=Decimal(it["qty"]), unit_price=prices.get(it["pid"]))
        if it["pid"] else SaleLineIn(description=it["label"] or it["term"], qty=Decimal(it["qty"]))
        for it in items
    ]
    due = None
    if customer is not None:
        # Lo que pagó en el momento, y el resto a cuenta: "6000, pagó 2000 y el
        # resto a cuenta", "2000 efectivo y 4000 a cuenta", "dejó 2 lucas".
        paid = {m: Decimal(a) for m, a in (st.get("paid") or {}).items()}
        paid_total = sum(paid.values(), Decimal(0))
        on_account = Decimal(st["account_amount"]) if st.get("account_amount") else None
        if on_account is None:
            amount = _amount(st)
            if amount is None and lines and all(ln.unit_price is not None for ln in lines):
                amount = sum((ln.qty * ln.unit_price for ln in lines), Decimal(0)).quantize(Decimal("0.01"))
                st["listed"] = True
            if amount is None:
                what = f" lo que se llevó ({_items_text(items)})" if items else ""
                question = (f"¿Cuánto es en total{what}? Pagó {_money(paid_total)} y el resto queda a cuenta."
                            if paid_total else f"¿Cuánto es{what}? Escribí el total, por ejemplo *6500*.")
                return await _ask(db, ctx, inbound, st, "biz_amount", question)
            on_account = amount - paid_total
        if on_account < 0:
            return await _done(db, ctx, inbound,
                               f"Lo que pagó ({_money(paid_total)}) es más que el total: revisá los montos.")
        payments = [SalePaymentIn(method=m, amount=a) for m, a in paid.items() if a > 0]
        if on_account > 0:
            payments.append(SalePaymentIn(method=ACCOUNT_METHOD, amount=on_account))
            due = due_date_from(st.get("due"), day)
    elif st["payments"]:
        payments = [SalePaymentIn(method=m, amount=Decimal(a)) for m, a in st["payments"].items()]
    else:
        amount = _amount(st)
        if amount is None and lines and all(ln.unit_price is not None for ln in lines):
            # Sin monto pero con precio en todos: a precio de lista.
            amount = sum((ln.qty * ln.unit_price for ln in lines), Decimal(0)).quantize(Decimal("0.01"))
            st["listed"] = True
        if amount is None:
            what = f" por {_items_text(items)}" if items else ""
            return await _ask(db, ctx, inbound, st, "biz_amount",
                              f"¿Cuánto cobraste{what}? Escribí el total, por ejemplo *6500 efectivo*.")
        payments = [SalePaymentIn(method=st["method"] or "efectivo", amount=amount)]

    sale, _ = await sales.create_ticket(
        db, tenant_id=ctx.tenant_id, user_id=ctx.id, sale_date=day, lines=lines, payments=payments,
        source="whatsapp", customer_id=customer.id if customer else None,
        price_list_id=customer.price_list_id if customer else None, due_date=due,
    )
    account_part = next((p.amount for p in payments if p.method == ACCOUNT_METHOD), None)
    if customer is not None:
        parts = [f"{_money(p.amount)} en {method_label(p.method)}" for p in payments if p.method != ACCOUNT_METHOD]
        if account_part:
            parts.append(f"{_money(account_part)} a cuenta de {customer.name}")
        how = " + ".join(parts) if account_part else " + ".join(parts) + f" ({customer.name})"
        if st["customer"].get("created"):
            how += " (cliente nuevo)"
        if due:
            how += f", vence el {due.strftime('%d/%m')}"
    else:
        how = " + ".join(f"{_money(p.amount)} en {method_label(p.method)}" for p in payments)
    head = f"✅ Venta {_when(day)}: " + (f"{_items_text(items)} · " if items else "") + how
    out = [head + (" (a precio de lista)" if st.get("listed") else "")]
    if customer is not None and account_part:
        await customers_service.attach_balances(db, ctx.tenant_id, [customer])
        what = "Lo que quedó a cuenta no suma" if len(payments) > 1 else "No suma"
        out.append(f"{what} a la caja de hoy: suma el día que te pague. {_balance_text(customer)}")
        if st.get("due") and due is None:
            out.append("No entendí la fecha de vencimiento: ponela desde la app.")
    out += await _stock_warnings(db, ctx.tenant_id, [p for p in products.values() if p.track_stock])
    if await sales.get_close(db, ctx.tenant_id, day) is not None:
        out.append(
            "Ojo: ese día ya cerraste la caja. Si esta venta no estaba en lo que contaste, "
            "mandá el cierre de nuevo."
        )
    if await wa._show_hints(db, ctx.id):
        out.append(MSG_UNDO_HINT)
    return await _done(db, ctx, inbound, "\n".join(out), ref_type="sale", ref_id=sale.id)


async def _collect(db, ctx, inbound, st: dict, day: date) -> list[str]:
    """Un cliente pagó (todo o parte de) lo que debía. Suma a la caja de ese día."""
    customer = await customers_service.assert_owns_customer(db, ctx.tenant_id, st["customer"]["id"])
    amount = _amount(st)
    if amount is None:
        await customers_service.attach_balances(db, ctx.tenant_id, [customer])
        owes = f" (debe {_money(customer.balance)})" if customer.balance > 0 else ""
        return await _ask(db, ctx, inbound, st, "biz_amount",
                          f"¿Cuánto te pagó {customer.name}{owes}? Escribí el monto, por ejemplo *5000 efectivo*.")
    method = st["method"] or "efectivo"
    payment, _ = await customers_service.record_payment(
        db, customer, user_id=ctx.id, amount=amount, method=method, pay_date=day,
    )
    await customers_service.attach_balances(db, ctx.tenant_id, [customer])
    reply = f"✅ Cobro {_when(day)}: {customer.name} te pagó {_money(amount)} en {method_label(method)}. {_balance_text(customer)}"
    if await wa._show_hints(db, ctx.id):
        reply += f"\n{MSG_UNDO_HINT}"
    return await _done(db, ctx, inbound, reply, ref_type="cpay", ref_id=payment.id)


async def _set_due(db, ctx, inbound, st: dict, day: date) -> list[str]:
    """"Vence el viernes" después de una venta a cuenta: le pone la fecha."""
    ref = await wa._last_ref(db, ctx.id, ("sale",), inbound.quoted_wa_id)
    sale = await db.get(Sale, ref.ref_id) if ref is not None else None
    if (sale is None or sale.tenant_id != ctx.tenant_id or sale.customer_id is None
            or not any(p.method == ACCOUNT_METHOD for p in sale.payments)):
        return await _done(db, ctx, inbound,
                           "Para poner cuándo vence, primero cargá la venta a cuenta: *vendí 3 empanadas a cuenta de Juan*.")
    if not _day_ok(ctx, sale.sale_date):
        return await _done(db, ctx, inbound, MSG_STAFF_WINDOW)
    due = due_date_from(st.get("due"), sale.sale_date)
    if due is None:
        return await _done(db, ctx, inbound, "No entendí la fecha. Probá: *vence el viernes* o *vence el 20/12*.")
    lines = [SaleLineIn(product_id=ln.product_id, description=ln.description, qty=ln.qty, unit_price=ln.unit_price)
             for ln in sale.lines]
    payments = [SalePaymentIn(method=p.method, amount=p.amount) for p in sale.payments]
    await sales.update_ticket(db, sale, user_id=ctx.id, sale_date=sale.sale_date, lines=lines,
                              payments=payments, notes=sale.notes, due_date=due)
    customer = await customers_service.assert_owns_customer(db, ctx.tenant_id, sale.customer_id)
    return await _done(db, ctx, inbound, f"✏️ Listo: lo que se llevó {customer.name} vence el {due.strftime('%d/%m')}.")


async def _debts(db, ctx, inbound, st: dict, day: date) -> list[str]:
    """"Cuánto me debe Juan" o "quién me debe"."""
    if st.get("customer"):
        customer = await customers_service.assert_owns_customer(db, ctx.tenant_id, st["customer"]["id"])
        await customers_service.attach_balances(db, ctx.tenant_id, [customer])
        if customer.balance > 0:
            reply = f"{customer.name} te debe {_money(customer.balance)}"
            if customer.overdue > 0:
                reply += f", {_money(customer.overdue)} ya vencido"
            elif customer.next_due:
                reply += f". Vence el {customer.next_due.strftime('%d/%m')}"
            reply += "."
        elif customer.balance < 0:
            reply = f"{customer.name} tiene {_money(-customer.balance)} a favor."
        else:
            reply = f"{customer.name} está al día."
        return await _done(db, ctx, inbound, reply)
    owing = [c for c in await customers_service.list_customers(db, ctx.tenant_id) if c.balance > 0]
    if not owing:
        return await _done(db, ctx, inbound, "Nadie te debe nada.")
    owing.sort(key=lambda c: (c.overdue <= 0, -c.balance))
    total = sum((c.balance for c in owing), Decimal(0))
    rows = [f"• {c.name}: {_money(c.balance)}" + (f" ({_money(c.overdue)} vencido)" if c.overdue > 0 else "")
            for c in owing[:15]]
    if len(owing) > 15:
        rows.append(f"… y {len(owing) - 15} más en la app, en Cuentas corrientes.")
    return await _done(db, ctx, inbound, f"Te deben {_money(total)}:\n" + "\n".join(rows))


async def _stock_warnings(db, tenant_id: int, products: list[Product]) -> list[str]:
    if not products:
        return []
    levels = await stock.on_hand(db, tenant_id, [p.id for p in products])
    out = []
    for p in products:
        n = levels.get(p.id, Decimal(0))
        if n < 0:
            todo = "el ingreso" if p.kind == PRODUCT_KIND_RESALE else "la producción"
            out.append(f"⚠️ {p.name} quedó en {fmt_qty(n)}: cargá {todo}.")
    return out


async def _close(db, ctx, inbound, st: dict, day: date) -> list[str]:
    counted = [SalePaymentIn(method=m, amount=Decimal(a)) for m, a in st["counted"].items()]
    previous = await sales.get_close(db, ctx.tenant_id, day)
    replaced = previous is not None
    # Volver a cerrar por chat cambia la plata, no las unidades del cierre que
    # se hayan cargado en la app: sin esto, `upsert_close` las borraría.
    units = [SaleLineIn(product_id=ln.product_id, qty=ln.qty) for ln in previous.lines if ln.product_id] if replaced else None
    notes = previous.notes if replaced else None
    close = await sales.upsert_close(
        db, tenant_id=ctx.tenant_id, user_id=ctx.id, day=day, counted=counted, units=units, notes=notes,
        source="whatsapp",
    )
    summary = await sales.day_summary(db, ctx.tenant_id, day)
    parts = " · ".join(f"{method_label(p.method)} {_money(p.amount)}" for p in counted)
    out = [f"✅ Cierre {_when(day)}: {parts}" + (f" = {_money(close.total)}" if len(counted) > 1 else "")]
    if summary.tickets:
        line = f"Ventas cargadas: {_money(summary.ticketed_total)}"
        if close.total > summary.ticketed_total:
            line += f" · sin ticket: {_money(close.total - summary.ticketed_total)}"
        out.append(line)
    out += [f"⚠️ {w}" for w in summary.warnings]
    if replaced:
        # Deshacer borraría el cierre entero, también lo que había antes.
        out.append("Reemplazó al cierre que ya tenía ese día. Si algo no quedó bien, mandalo de nuevo.")
        return await _done(db, ctx, inbound, "\n".join(out))
    if await wa._show_hints(db, ctx.id):
        out.append(MSG_UNDO_HINT)
    return await _done(db, ctx, inbound, "\n".join(out), ref_type="close", ref_id=close.id)


async def _purchase(db, ctx, inbound, st: dict, day: date) -> list[str]:
    if st["method"] == "credito":
        return await _done(db, ctx, inbound, MSG_CARD)
    items = st["items"]
    stocked = [it for it in items if it["pid"] and not it["skip"]]
    if not stocked:
        # Nada de lo comprado es un producto: es materia prima o un insumo, y
        # va como cualquier gasto, con su categoría.
        st["term"] = " y ".join(it["term"] for it in items)
        st["label"] = " y ".join(it["label"] for it in items)
        return await _expense(db, ctx, inbound, st, day)
    amount = _amount(st)
    if amount is None:
        return await _ask(db, ctx, inbound, st, "biz_amount",
                          f"¿Cuánto pagaste por {_items_text(items)}? Escribí el total, por ejemplo *18 lucas*.")
    draft = quick_capture.QuickDraft(
        amount=amount, currency="ARS", expense_date=day, term=_items_text(items), legacy=False,
    )
    extra = {"stock": [{"pid": it["pid"], "qty": it["qty"]} for it in stocked], "payee_id": _payee_id(st)}
    return await wa._capture_draft(
        db, ctx, inbound, draft, payment_method=EXPENSE_METHODS.get(st["method"] or ""),
        category=await _category_named(db, ctx.tenant_id, "Mercadería"), extra=extra,
    )


async def _expense(db, ctx, inbound, st: dict, day: date) -> list[str]:
    """Un gasto o un pago, por el mismo camino que el gasto de siempre del bot
    (categoría, preguntas, deshacer), con el proveedor o empleado si se nombró."""
    if st["method"] == "credito":
        return await _done(db, ctx, inbound, MSG_CARD)
    amount = _amount(st)
    if amount is None:
        what = f" por {st['label']}" if st.get("label") else ""
        return await _ask(db, ctx, inbound, st, "biz_amount",
                          f"¿Cuánto pagaste{what}? Escribí el total, por ejemplo *18 lucas*.")
    term = st.get("label") or st.get("term") or ""
    payee = await db.get(Payee, _payee_id(st)) if _payee_id(st) else None
    category = None
    if payee is not None:
        term = payee.name
        if payee.default_category_id:
            category = await db.get(ExpenseCategory, payee.default_category_id)
        elif payee.kind == "empleado":
            category = await _category_named(db, ctx.tenant_id, "Sueldos")
    elif not term and st.get("payee"):
        term = st["payee"]["label"]
    draft = quick_capture.QuickDraft(amount=amount, currency="ARS", expense_date=day, term=term or "Pago", legacy=False)
    return await wa._capture_draft(
        db, ctx, inbound, draft, payment_method=EXPENSE_METHODS.get(st["method"] or ""),
        category=category, extra={"payee_id": payee.id} if payee is not None else None,
    )


def _not_found(ctx, missing: list[str]) -> str:
    who = "Pedile al dueño que los cargue en Productos." if ctx.employee else "Se cargan en Productos, en la app."
    return f"No encontré {_names(missing)} entre los productos. {who}"


async def _production(db, ctx, inbound, st: dict, day: date) -> list[str]:
    batch = _now()  # el mismo instante en todo el mensaje: deshacer lo borra junto
    done, missing = [], []
    for it in st["items"]:
        if not it["pid"]:
            missing.append(it["label"])
            continue
        product = await products_service.assert_owns_product(db, ctx.tenant_id, it["pid"])
        # Un producto de reventa no se produce: entra (lo mismo que hace la app).
        kind = STOCK_KIND_PURCHASE if product.kind == PRODUCT_KIND_RESALE else STOCK_KIND_PRODUCTION
        movement = await stock.record_movement(
            db, tenant_id=ctx.tenant_id, user_id=ctx.id, product_id=product.id, kind=kind,
            qty=Decimal(it["qty"]), movement_date=day, source="whatsapp",
        )
        movement.created_at = batch
        done.append((product, Decimal(it["qty"]), movement))
    if not done:
        return await _done(db, ctx, inbound, _not_found(ctx, missing))
    levels = await stock.on_hand(db, ctx.tenant_id, [p.id for p, _, _ in done])
    what = " · ".join(f"{fmt_qty(q)} {p.name} (hay {fmt_qty(levels.get(p.id, 0))})" for p, q, _ in done)
    out = [f"✅ Producción {_when(day)}: {what}"]
    created = [it["label"] for it in st["items"] if it.get("created")]
    if created:
        out.append(f"Creé {_names(created)} en Productos: el precio de venta se pone desde la app.")
    if missing:
        out.append(_not_found(ctx, missing))
    if await wa._show_hints(db, ctx.id):
        out.append(MSG_UNDO_HINT)
    return await _done(db, ctx, inbound, "\n".join(out), ref_type="stock", ref_id=done[0][2].id)


async def _count(db, ctx, inbound, st: dict, day: date) -> list[str]:
    batch = _now()
    parts, moves, missing = [], [], []
    for it in st["items"]:
        if not it["pid"]:
            missing.append(it["label"])
            continue
        product = await products_service.assert_owns_product(db, ctx.tenant_id, it["pid"])
        counted = Decimal(it["qty"])
        movement = await stock.record_count(
            db, tenant_id=ctx.tenant_id, user_id=ctx.id, product_id=product.id, counted_qty=counted,
            movement_date=day, source="whatsapp",
        )
        if movement is None:
            parts.append(f"{product.name} {fmt_qty(counted)} (ya coincidía)")
            continue
        movement.created_at = batch
        moves.append(movement)
        sign = "+" if movement.qty > 0 else ""
        parts.append(f"{product.name} {fmt_qty(counted)} (ajuste {sign}{fmt_qty(movement.qty)})")
    if not parts:
        return await _done(db, ctx, inbound, _not_found(ctx, missing))
    out = [f"📦 Conteo {_when(day)}: " + " · ".join(parts)]
    if missing:
        out.append(_not_found(ctx, missing))
    if moves:
        if await wa._show_hints(db, ctx.id):
            out.append(MSG_UNDO_HINT)
    ref = ("stock", moves[0].id) if moves else (None, None)
    return await _done(db, ctx, inbound, "\n".join(out), ref_type=ref[0], ref_id=ref[1])


def _alert(alert: str | None) -> str:
    return {"negativo": " ⚠️ en negativo: falta cargar producción o ingreso", "bajo": " ⚠️ queda poco"}.get(alert or "", "")


async def _query(db, ctx, inbound, st: dict, day: date) -> list[str]:
    levels = await stock.stock_levels(db, ctx.tenant_id)
    if not st["term"]:
        if not levels:
            return await _done(db, ctx, inbound, (
                "Todavía no hay productos con stock. Se activa solo cuando cargás la "
                "producción o una compra de un producto."
            ))
        levels.sort(key=lambda lv: (lv["alert"] is None, lv["name"]))
        out = ["📦 Stock:"] + [f"• {lv['name']}: {fmt_qty(lv['on_hand'])}{_alert(lv['alert'])}" for lv in levels[:15]]
        if len(levels) > 15:
            out.append(f"… y {len(levels) - 15} más en la app.")
        return await _done(db, ctx, inbound, "\n".join(out))
    matches = await products_service.resolve_product(db, ctx.tenant_id, st["term"])
    if not matches:
        return await _done(db, ctx, inbound, f"No encontré «{st['label']}» entre los productos.")
    by_id = {lv["product_id"]: lv for lv in levels}
    rows = [
        f"{p.name}: {fmt_qty(by_id[p.id]['on_hand'])}{_alert(by_id[p.id]['alert'])}" if p.id in by_id
        else f"{p.name}: no lleva stock"
        for p in matches[:8]
    ]
    reply = f"📦 {rows[0]}" if len(rows) == 1 else "📦 Stock:\n" + "\n".join(f"• {r}" for r in rows)
    return await _done(db, ctx, inbound, reply)


# ── Deshacer y editar ─────────────────────────────────────────────────────────

async def undo(db, user, inbound, ref: WaMessage) -> list[str]:
    """Deshace una venta, un cierre o un movimiento de stock cargados por el bot."""
    ctx = _ctx(user)
    try:
        reply = await _undo(db, ctx, ref)
    except HTTPException as exc:
        await db.rollback()
        return await _done(db, ctx, inbound, f"No pude deshacerlo: {exc.detail}")
    return await _done(db, ctx, inbound, reply)


async def _undo(db, ctx, ref: WaMessage) -> str:
    if ref.ref_type == "cpay":
        payment = await db.get(CustomerPayment, ref.ref_id)
        if payment is None or payment.tenant_id != ctx.tenant_id:
            ref.ref_type = ref.ref_id = None
            return "Eso ya no está: se borró desde la app."
        if not _day_ok(ctx, payment.pay_date):
            return MSG_STAFF_WINDOW
        customer = await customers_service.assert_owns_customer(db, ctx.tenant_id, payment.customer_id)
        name, amount = customer.name, payment.amount
        await customers_service.delete_payment(db, payment, user_id=ctx.id)
        await customers_service.attach_balances(db, ctx.tenant_id, [customer])
        ref.ref_type = ref.ref_id = None
        return f"🗑️ Deshecho el cobro de {name} de {_money(amount)}. {_balance_text(customer)}"
    if ref.ref_type in ("sale", "close"):
        sale = await db.get(Sale, ref.ref_id)
        if sale is None or sale.tenant_id != ctx.tenant_id:
            ref.ref_type = ref.ref_id = None
            return "Eso ya no está: se borró desde la app."
        day = sale.sale_date
        if not _day_ok(ctx, day):
            return MSG_STAFF_WINDOW
        if sale.kind == SALE_KIND_TICKET:
            total = sale.total
            await sales.delete_ticket(db, sale, user_id=ctx.id)
            reply = f"🗑️ Deshecha la venta {_when(day)} de {_money(total)}."
        else:
            await sales.delete_close(db, tenant_id=ctx.tenant_id, user_id=ctx.id, day=day)
            reply = f"🗑️ Deshecho el cierre {_when(day)}: el día vuelve a sumar las ventas cargadas."
    else:
        first = await db.get(StockMovement, ref.ref_id)
        if first is None or first.tenant_id != ctx.tenant_id:
            ref.ref_type = ref.ref_id = None
            return "Eso ya no está: se borró desde la app."
        if not _day_ok(ctx, first.movement_date):
            return MSG_STAFF_WINDOW
        # Todo lo que cargó ese mensaje ("hice 30 empanadas y 10 tartas").
        group = (await db.scalars(
            select(StockMovement).where(
                StockMovement.tenant_id == ctx.tenant_id, StockMovement.user_id == first.user_id,
                StockMovement.created_at == first.created_at, StockMovement.source == "whatsapp",
                StockMovement.sale_id.is_(None), StockMovement.expense_entry_id.is_(None),
            ).order_by(StockMovement.id)
        )).all()
        products = await _products(db, [m.product_id for m in group])
        names = list(dict.fromkeys(products[m.product_id].name for m in group))
        for movement in group:
            await stock.delete_manual_movement(db, ctx.tenant_id, movement.id)
        reply = f"🗑️ Deshecho lo que cargué de {_names(names)}."
    ref.ref_type = ref.ref_id = None
    return reply


async def edit_sale_amount(db, user, inbound, ref: WaMessage, value: str) -> list[str]:
    """`editar monto 7000` sobre la última venta: cambia lo cobrado, si se cobró
    con un solo medio (con dos, cuál cambia es ambiguo: desde la app)."""
    ctx = _ctx(user)
    sale = await db.get(Sale, ref.ref_id)
    if sale is None or sale.tenant_id != ctx.tenant_id or sale.kind != SALE_KIND_TICKET:
        return await _done(db, ctx, inbound, "Esa venta ya no está.")
    day = sale.sale_date
    if not _day_ok(ctx, day):
        return await _done(db, ctx, inbound, MSG_STAFF_WINDOW)
    amount, _ = capture.parse_amount(value)
    if amount is None or amount <= 0:
        return await _done(db, ctx, inbound, "No entendí el monto. Probá: *editar monto 7000*")
    if len(sale.payments) != 1:
        return await _done(db, ctx, inbound, "Esa venta se cobró con más de un medio: corregila desde la app.")
    method = sale.payments[0].method
    lines = [
        SaleLineIn(product_id=ln.product_id, description=ln.description, qty=ln.qty, unit_price=ln.unit_price)
        for ln in sale.lines
    ]
    try:
        await sales.update_ticket(
            db, sale, user_id=ctx.id, sale_date=day, lines=lines,
            payments=[SalePaymentIn(method=method, amount=amount)], notes=sale.notes,
        )
    except HTTPException as exc:
        await db.rollback()
        return await _done(db, ctx, inbound, f"No pude cambiarlo: {exc.detail}")
    return await _done(db, ctx, inbound, f"✏️ Listo: venta {_when(day)} · {_money(amount)} en {method_label(method)}")

"""Comprar desde una lista: la compra en curso y su cierre.

Una compra se abre con lo que tiene la lista (cantidad pedida y el costo que
tiene cada producto), se corrige mientras se compra y se guarda a cada cambio,
así se puede dejar y retomar. Al finalizar es UN egreso, por el mismo camino que
una compra cargada en Egresos con stock (`stock.add_purchase_lines`): borrar el
gasto se lleva el stock. Los impuestos y recargos (`extra`) suman al gasto pero
no al costo de nada.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timezone
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.business import (
    PURCHASE_DONE, PURCHASE_OPEN, Payee, Product, Purchase, PurchaseLine, PurchaseList, PurchaseListItem,
)
from app.models.expense import EXPENSE_SOURCE_PURCHASE, ExpenseCategory
from app.services import clock
from app.services import expenses as expenses_service
from app.services.business import payees as payees_service
from app.services.business import products as products_service
from app.services.business import stock as stock_service
from app.services.business.common import name_and_key
from app.services.business.products import assert_owns_product
from app.services.business.purchases import delete_list, rename_list

MAX_LINES = 300
CATEGORY = "Mercadería"
INVOICE_TYPES = ("A", "B", "C", "Ticket", "Remito", "Otro")


def invoice_label(kind: str | None, number: str | None) -> str | None:
    """"Factura A 0001-00001234", "Ticket 123" o None."""
    if not kind and not number:
        return None
    head = f"Factura {kind}" if kind in ("A", "B", "C") else (kind or "Comprobante")
    return f"{head} {number}" if number else head


async def assert_owns_purchase(db: AsyncSession, tenant_id: int, purchase_id: int) -> Purchase:
    p = await db.get(Purchase, purchase_id)
    if p is None or p.tenant_id != tenant_id:
        raise HTTPException(404, "No existe esa compra")
    return p


def _open(p: Purchase) -> Purchase:
    if p.status != PURCHASE_OPEN:
        raise HTTPException(409, "Esa compra ya se finalizó")
    return p


async def lines_of(db: AsyncSession, purchase_id: int) -> list[PurchaseLine]:
    return list((await db.scalars(
        select(PurchaseLine).where(PurchaseLine.purchase_id == purchase_id)
        .order_by(PurchaseLine.position, PurchaseLine.id)
    )).all())


async def open_by_list(db: AsyncSession, tenant_id: int) -> dict[int, int]:
    """lista → su compra en curso."""
    rows = (await db.execute(select(Purchase.list_id, Purchase.id).where(
        Purchase.tenant_id == tenant_id, Purchase.status == PURCHASE_OPEN, Purchase.list_id.is_not(None)))).all()
    return {list_id: pid for list_id, pid in rows}


async def start(db: AsyncSession, pl: PurchaseList, user_id: int) -> Purchase:
    """La compra en curso de la lista, o una nueva con lo que tiene la lista."""
    current = await db.scalar(select(Purchase).where(
        Purchase.list_id == pl.id, Purchase.status == PURCHASE_OPEN))
    if current is not None:
        return current
    p = Purchase(tenant_id=pl.tenant_id, list_id=pl.id, list_name=pl.name, status=PURCHASE_OPEN,
                 purchase_date=clock.business_today(), user_id=user_id)
    db.add(p)
    await db.flush()
    items = (await db.scalars(select(PurchaseListItem).where(PurchaseListItem.list_id == pl.id)
                              .order_by(PurchaseListItem.id))).all()
    costs = {}
    ids = [i.product_id for i in items if i.product_id is not None]
    if ids:
        costs = {pid: cost for pid, cost in (await db.execute(
            select(Product.id, Product.cost).where(Product.id.in_(ids)))).all()}
    for n, it in enumerate(items):
        db.add(PurchaseLine(tenant_id=pl.tenant_id, purchase_id=p.id, position=n, kind="item",
                            product_id=it.product_id, description=None if it.product_id else it.description,
                            qty=it.qty, unit_cost=costs.get(it.product_id)))
    await db.flush()
    return p


@dataclass
class LineIn:
    kind: str = "item"
    product_id: int | None = None
    description: str | None = None
    qty: Decimal | None = None
    unit_cost: Decimal | None = None
    amount: Decimal | None = None
    add_to_stock: bool = False


def _clean_text(raw: str | None) -> str | None:
    text = " ".join((raw or "").split())
    return text[:120] or None


async def save_draft(db: AsyncSession, p: Purchase, *, purchase_date: date | None, lines: list) -> None:
    """Reemplaza la compra en curso por lo que hay en pantalla. Acepta lo que
    está a medio escribir (sin cantidad o sin costo): se exige al finalizar."""
    _open(p)
    if len(lines) > MAX_LINES:
        raise HTTPException(409, f"Hasta {MAX_LINES} renglones por compra")
    if purchase_date is not None:
        p.purchase_date = purchase_date
    await db.execute(delete(PurchaseLine).where(PurchaseLine.purchase_id == p.id))
    seen_products: set[int] = set()
    for n, raw in enumerate(lines):
        kind = raw.kind if raw.kind in ("item", "extra") else "item"
        if kind == "item" and raw.product_id is not None and raw.product_id not in seen_products:
            await assert_owns_product(db, p.tenant_id, raw.product_id)
            seen_products.add(raw.product_id)
        for v in (raw.qty, raw.unit_cost):
            if v is not None and v < 0:
                raise HTTPException(422, "La cantidad y el costo no pueden ser negativos")
        db.add(PurchaseLine(
            tenant_id=p.tenant_id, purchase_id=p.id, position=n, kind=kind,
            product_id=raw.product_id if kind == "item" else None,
            description=None if (kind == "item" and raw.product_id) else _clean_text(raw.description),
            qty=raw.qty if kind == "item" else None,
            unit_cost=raw.unit_cost if kind == "item" else None,
            amount=raw.amount if kind == "extra" else None,
            add_to_stock=bool(raw.add_to_stock) and kind == "item" and raw.product_id is None,
        ))
    await db.flush()


def line_total(line: PurchaseLine) -> Decimal | None:
    if line.kind == "extra":
        return line.amount
    if line.qty is None or line.unit_cost is None:
        return None
    return (Decimal(line.qty) * Decimal(line.unit_cost)).quantize(Decimal("0.01"))


def total(lines: list[PurchaseLine]) -> Decimal:
    return sum((line_total(l) or Decimal(0) for l in lines), Decimal(0))


async def discard(db: AsyncSession, p: Purchase) -> None:
    _open(p)
    await db.execute(delete(PurchaseLine).where(PurchaseLine.purchase_id == p.id))
    await db.delete(p)
    await db.flush()


async def _category_id(db: AsyncSession, tenant_id: int, payee: Payee | None) -> int:
    if payee is not None and payee.default_category_id is not None:
        return payee.default_category_id
    cat = await expenses_service.find_category_by_name(db, tenant_id, CATEGORY)
    if cat is None:
        cat = ExpenseCategory(tenant_id=tenant_id, name=CATEGORY, color="#3b82f6", is_fixed=False)
        db.add(cat)
        await db.flush()
    return cat.id


async def _payee(db: AsyncSession, tenant_id: int, payee_id: int | None, new_name: str | None) -> Payee | None:
    if payee_id is not None:
        return await payees_service.assert_owns_payee(db, tenant_id, payee_id)
    if not (new_name or "").strip():
        return None
    _, key = name_and_key(new_name)
    found = await db.scalar(select(Payee).where(Payee.tenant_id == tenant_id, Payee.name_key == key))
    if found is not None:
        if not found.is_active:
            found.is_active = True
        return found
    cat = await expenses_service.find_category_by_name(db, tenant_id, CATEGORY)
    return await payees_service.create_payee(
        db, tenant_id, name=new_name, kind="proveedor", default_category_id=cat.id if cat else None)


def _summary(lines: list[PurchaseLine], names: dict[int, str]) -> str:
    parts = []
    for l in lines:
        if l.kind != "item":
            continue
        name = names.get(l.product_id, "") if l.product_id else (l.description or "")
        qty = Decimal(l.qty).normalize()
        parts.append(f"{qty:f} {name}".strip())
    return ", ".join(parts)


def _fit(text: str) -> str:
    return text if len(text) <= 500 else text[:499] + "…"


@dataclass
class Finished:
    expense_entry_id: int
    total: Decimal
    updated_costs: int
    created_products: int = 0


async def finish(db: AsyncSession, p: Purchase, *, user_id: int, payment_method: str,
                 payee_id: int | None = None, new_payee_name: str | None = None,
                 update_costs: bool = True, list_action: str = "keep",
                 invoice_type: str | None = None, invoice_number: str | None = None) -> Finished:
    """La compra pasa a ser un egreso con su stock. **Sólo flush.**

    Un renglón sin cantidad (o en cero) no se compró y no cuenta. Lo que se
    compró necesita su costo. Con `update_costs`, el costo de cada producto
    pasa a ser el que se pagó (queda en su historial como "compra")."""
    _open(p)
    if payment_method not in expenses_service.PAYMENT_METHODS:
        raise HTTPException(422, "Elegí cómo pagaste")
    if list_action not in ("keep", "clear", "delete"):
        raise HTTPException(422, "¿Qué hacemos con la lista?")
    invoice_type = (invoice_type or "").strip() or None
    if invoice_type is not None and invoice_type not in INVOICE_TYPES:
        raise HTTPException(422, "Ese tipo de comprobante no existe")
    invoice_number = " ".join((invoice_number or "").split())[:30] or None
    lines = await lines_of(db, p.id)
    bought = [l for l in lines if l.kind == "item" and l.qty is not None and l.qty > 0]
    extras = [l for l in lines if l.kind == "extra" and l.amount]
    if any(l.unit_cost is None for l in bought):
        raise HTTPException(422, "Falta el costo de algo que compraste")
    if any(l.product_id is None and not l.description for l in bought):
        raise HTTPException(422, "Falta decir qué es uno de los renglones")
    amount = total(bought + extras)
    if amount <= 0:
        raise HTTPException(422, "La compra no tiene nada con cantidad y costo")

    await stock_service_lock(db, p.tenant_id)
    payee = await _payee(db, p.tenant_id, payee_id, new_payee_name)
    created = await _create_products(db, p.tenant_id, bought, user_id)
    product_ids = {l.product_id for l in bought if l.product_id}
    products = {pr.id: pr for pr in (await db.scalars(
        select(Product).where(Product.id.in_(product_ids)))).all()} if product_ids else {}
    names = {pid: pr.name for pid, pr in products.items()}
    entry = await expenses_service.create_expense(
        db, tenant_id=p.tenant_id, user_id=user_id, amount=amount, expense_date=p.purchase_date,
        category_id=await _category_id(db, p.tenant_id, payee),
        description=(payee.name if payee else f"Compra en {p.list_name}")[:255],
        notes=_fit(" · ".join(x for x in (invoice_label(invoice_type, invoice_number), _summary(bought, names)) if x)) or None,
        payment_method=payment_method,
        payee_id=payee.id if payee else None, source=EXPENSE_SOURCE_PURCHASE,
    )
    stock_lines = [_StockLine(l.product_id, Decimal(l.qty), Decimal(l.unit_cost))
                   for l in bought if l.product_id]
    if stock_lines:
        await stock_service.add_purchase_lines(
            db, tenant_id=p.tenant_id, user_id=user_id, entry=entry, lines=stock_lines)

    updated = 0
    if update_costs:
        # El último precio pagado por producto (si vino en dos renglones, el de abajo).
        latest: dict[int, Decimal] = {}
        for l in bought:
            if l.product_id:
                latest[l.product_id] = Decimal(l.unit_cost)
        for pid, cost in latest.items():
            pr = products[pid]
            if pr.cost is None or Decimal(pr.cost) != cost:
                await products_service.update_product(db, pr, p.tenant_id, {"cost": cost},
                                                      user_id=user_id, source="compra")
                pr.cost_reviewed_at = datetime.now(timezone.utc).replace(tzinfo=None)
                updated += 1

    p.status = PURCHASE_DONE
    p.finished_at = datetime.now(timezone.utc).replace(tzinfo=None)
    p.expense_entry_id = entry.id
    p.user_id = user_id
    p.invoice_type, p.invoice_number = invoice_type, invoice_number
    await db.flush()

    if p.list_id is not None:
        pl = await db.get(PurchaseList, p.list_id)
        if pl is not None:
            # Se eligió un proveedor que ya existía con otro nombre: la lista pasa a
            # llamarse como él, así la próxima compra lo encuentra solo. Si ya hay
            # otra lista con ese nombre, queda como estaba.
            if payee_id is not None and payee is not None and list_action != "delete" and pl.name_key != payee.name_key:
                taken = await db.scalar(select(PurchaseList.id).where(
                    PurchaseList.tenant_id == pl.tenant_id, PurchaseList.name_key == payee.name_key,
                    PurchaseList.id != pl.id))
                if taken is None:
                    await rename_list(db, pl, payee.name)
                    p.list_name = pl.name
            if list_action == "clear":
                await db.execute(delete(PurchaseListItem).where(PurchaseListItem.list_id == pl.id))
            elif list_action == "delete":
                await delete_list(db, pl)
    await db.flush()
    return Finished(expense_entry_id=entry.id, total=amount, updated_costs=updated, created_products=created)


async def _create_products(db: AsyncSession, tenant_id: int, bought: list[PurchaseLine], user_id: int) -> int:
    """Lo anotado a mano con "Agregar al stock de ventas" pasa a ser un producto
    de reventa por unidad, con lo pagado como costo; el renglón queda apuntando
    a él y desde ahí sigue como cualquier producto (stock, costo). Si ya hay uno
    con ese nombre, aunque esté archivado, se usa ése."""
    created = 0
    by_key: dict[str, int] = {}
    for l in bought:
        if l.product_id is not None or not l.add_to_stock or not l.description:
            continue
        name, key = name_and_key(l.description)
        if key in by_key:
            l.product_id = by_key[key]
            continue
        found = await db.scalar(select(Product).where(Product.tenant_id == tenant_id, Product.name_key == key))
        if found is not None:
            if not found.is_active:
                found.is_active = True
            product = found
        else:
            product = await products_service.create_product(
                db, tenant_id, name=name, kind=products_service.PRODUCT_KIND_RESALE, unit="unidad",
                cost=Decimal(l.unit_cost), user_id=user_id)
            created += 1
        by_key[key] = product.id
        l.product_id = product.id
        l.description = None
    await db.flush()
    return created


@dataclass
class _StockLine:
    product_id: int
    qty: Decimal
    unit_cost: Decimal


async def stock_service_lock(db: AsyncSession, tenant_id: int) -> None:
    from app.services.business import sales as sales_service

    await sales_service.lock_tenant(db, tenant_id)

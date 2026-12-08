"""Clientes y cuenta corriente de un negocio, desde el asistente.

Las mismas reglas que el resto de las tools del negocio (`tools_business`):
vista previa por default (la escritura real deshecha), sin lógica propia —todo
pasa por `services/business/customers.py`, lo mismo que la app y el bot—,
auditoría y límite por hora. Dejar una venta a cuenta es `record_sale` con
`customer`; acá están leer la cuenta, cobrar y el alta del cliente.
"""
from typing import Any

from fastapi import HTTPException
from mcp.server.fastmcp.exceptions import ToolError

from app.mcp_server.context import tool_session
from app.mcp_server.instance import READ_ONLY, mcp
from app.mcp_server.params import parse_date
from app.mcp_server.serialize import f0, guard
from app.mcp_server.tools_business import _business_caller, _dec, _method_key, customer_arg
from app.mcp_server.write_common import DESTRUCTIVE, WRITE, audit, finish, http_to_tool, limit_writes
from app.models.business import Customer
from app.services.business import customers as service, price_lists
from app.services.clock import business_today

MAX_MOVEMENTS = 50


def _customer_dict(c: Customer) -> dict[str, Any]:
    return {
        "id": c.id,
        "name": c.name,
        "phone": c.phone,
        "price_list_id": c.price_list_id,
        "notes": c.notes,
        "active": c.is_active,
        "balance": f0(c.balance),
        "overdue": f0(c.overdue),
        "next_due": c.next_due.isoformat() if c.next_due else None,
    }


def _entry_dict(e: dict) -> dict[str, Any]:
    return {
        "kind": e["kind"],
        "id": e["id"],
        "date": e["entry_date"].isoformat(),
        "amount": f0(e["amount"]),
        "due_date": e["due_date"].isoformat() if e["due_date"] else None,
        "method": e["method"],
        "sale_id": e["sale_id"],
        "balance_after": f0(e["balance"]),
    }


@mcp.tool(annotations=READ_ONLY)
async def get_customers(customer: str | None = None, only_owing: bool = False, movements: int = 0) -> dict[str, Any]:
    """Los clientes del negocio con lo que debe cada uno (cuenta corriente,
    fiado): `balance` es lo que debe (negativo = tiene a favor), `overdue`
    cuánto de eso ya venció y `next_due` el próximo vencimiento. Lo vencido se
    calcula cancelando primero lo más viejo.

    Args:
        customer: Sólo este cliente (nombre, sin tildes).
        only_owing: true = sólo los que deben algo.
        movements: Con `customer`, sus últimos N movimientos (máx. 50): cada
            venta a cuenta y cada pago, con lo que debía después.
    """
    async with tool_session() as db:
        caller = await _business_caller(db)
        tid = caller.tenant_id
        if customer:
            rows = [await customer_arg(db, tid, customer, None)]
        else:
            rows = await service.list_customers(db, tid)
        if only_owing:
            rows = [c for c in rows if c.balance > 0]
        owed, overdue, late = await service.receivables(db, tid)
        result: dict[str, Any] = {
            "total_owed": f0(owed),
            "total_overdue": f0(overdue),
            "customers_overdue": late,
            "customers": [_customer_dict(c) for c in rows],
        }
        if customer and movements > 0:
            result["movements"] = [_entry_dict(e) for e in await service.account(db, rows[0], limit=min(movements, MAX_MOVEMENTS))]
    return guard(result)


@mcp.tool(annotations=WRITE)
async def record_customer_payment(
    amount: float,
    customer: str | None = None,
    customer_id: int | None = None,
    method: str = "efectivo",
    pay_date: str | None = None,
    notes: str | None = None,
    dry_run: bool = True,
) -> dict[str, Any]:
    """Registra lo que pagó un cliente de su cuenta corriente. El pago suma al
    ingreso de las ventas del día en que se cobra (no al de la venta), y baja
    lo que debe.

    Arranca en dry_run=true: mostrá la vista previa y aplicá sólo si el
    usuario confirma.

    Args:
        amount: Lo que pagó.
        customer: El cliente, por nombre (sin tildes).
        customer_id: En vez de customer, su id.
        method: Cómo pagó: efectivo (default), debito, mercadopago,
            transferencia… o uno propio del negocio.
        pay_date: Día del pago, YYYY-MM-DD (default: hoy).
        notes: Nota libre.
        dry_run: true = vista previa (default). false = guardar.
    """
    value = _dec(amount, "amount")
    day = parse_date(pay_date, "pay_date") if pay_date else business_today()
    async with tool_session() as db:
        caller = await _business_caller(db)
        limit_writes(caller)
        tid = caller.tenant_id
        try:
            client = await customer_arg(db, tid, customer, customer_id)
            before = f0(client.balance)
            key = await _method_key(db, tid, method)
            payment, _ = await service.record_payment(
                db, client, user_id=caller.user_id, amount=value, method=key, pay_date=day, notes=notes,
            )
            await service.attach_balances(db, tid, [client])
            warnings = []
            if client.balance < 0:
                warnings.append(f"Pagó más de lo que debía: queda con {f0(-client.balance)} a favor.")
            elif before <= 0:
                warnings.append(f"{client.name} no debía nada: el pago queda a favor.")
            result = {
                "customer": client.name,
                "payment": {"id": None if dry_run else payment.id, "date": day.isoformat(),
                            "amount": f0(value), "method": key},
                "balance_before": before,
                "balance_after": f0(client.balance),
                "warnings": warnings,
            }
            pid = payment.id
            return await finish(db, dry_run, result, lambda: audit(
                db, caller, "record_customer_payment", f"pago {pid} de {client.name} ({f0(value)})",
                {"payment_id": pid, "customer_id": client.id, "amount": f0(value)},
            ))
        except HTTPException as exc:
            await db.rollback()
            raise http_to_tool(exc)


@mcp.tool(annotations=DESTRUCTIVE)
async def delete_customer_payment(payment_id: int, dry_run: bool = True) -> dict[str, Any]:
    """Borra un pago de un cliente (cargado por error). Lo que debe vuelve a
    subir y el ingreso de ese día se recalcula. Los ids salen de
    get_customers(customer=…, movements=N).

    Args:
        payment_id: El id del pago.
        dry_run: true = vista previa (default). false = borrar.
    """
    async with tool_session() as db:
        caller = await _business_caller(db)
        limit_writes(caller)
        tid = caller.tenant_id
        try:
            payment = await service.get_payment(db, tid, payment_id)
            client = await customer_arg(db, tid, None, payment.customer_id)
            before = f0(client.balance)
            gone = {"id": payment.id, "date": payment.pay_date.isoformat(), "amount": f0(payment.amount),
                    "method": payment.method}
            await service.delete_payment(db, payment, user_id=caller.user_id)
            await service.attach_balances(db, tid, [client])
            result = {"customer": client.name, "deleted": gone,
                      "balance_before": before, "balance_after": f0(client.balance)}
            return await finish(db, dry_run, result, lambda: audit(
                db, caller, "delete_customer_payment", f"pago {payment_id} de {client.name}", {"payment": gone},
            ))
        except HTTPException as exc:
            await db.rollback()
            raise http_to_tool(exc)


@mcp.tool(annotations=WRITE)
async def save_customer(
    name: str | None = None,
    customer_id: int | None = None,
    phone: str | None = None,
    price_list: str | None = None,
    notes: str | None = None,
    is_active: bool | None = None,
    dry_run: bool = True,
) -> dict[str, Any]:
    """Crea un cliente o edita uno. Para crearlo alcanza con el nombre. Un
    cliente no se borra: se archiva (is_active=false), y sólo si no debe nada.

    Args:
        name: Nombre (al crear, obligatorio; al editar, para renombrar).
        customer_id: Para EDITAR: el id (get_customers).
        phone: WhatsApp con código de país ("+5493511234567"). "" lo saca.
        price_list: Nombre de la lista de precios con la que se le vende. "" la saca.
        notes: Nota libre. "" la saca.
        is_active: false = archivar, true = restaurar.
        dry_run: true = vista previa (default). false = guardar.
    """
    async with tool_session() as db:
        caller = await _business_caller(db)
        limit_writes(caller)
        tid = caller.tenant_id
        try:
            list_id = None
            if price_list:
                key = price_list.strip().casefold()
                lists = await price_lists.list_lists(db, tid)
                match = [pl for pl in lists if pl.name.casefold() == key] or [pl for pl in lists if key in pl.name.casefold()]
                if len(match) != 1:
                    raise ToolError(f"No encuentro una sola lista «{price_list}». Listas: {', '.join(pl.name for pl in lists)}")
                list_id = match[0].id
            if customer_id is None:
                if not name:
                    raise ToolError("Para crear un cliente hace falta el nombre.")
                client = await service.create_customer(db, tid, name=name, phone=phone or None,
                                                       price_list_id=list_id, notes=notes or None)
                before = None
            else:
                client = await customer_arg(db, tid, None, customer_id)
                before = _customer_dict(client)
                updates: dict[str, Any] = {}
                if name is not None:
                    updates["name"] = name
                if phone is not None:
                    updates["phone"] = phone or None
                if price_list is not None:
                    updates["price_list_id"] = list_id
                if notes is not None:
                    updates["notes"] = notes or None
                if is_active is not None:
                    updates["is_active"] = is_active
                if not updates:
                    raise ToolError("No hay nada que cambiar.")
                await service.update_customer(db, client, updates)
            after = _customer_dict(client)
            if dry_run and customer_id is None:
                after["id"] = None
            result = {"action": "update" if customer_id else "create", "customer": after, "before": before}
            cid = client.id
            return await finish(db, dry_run, result, lambda: audit(
                db, caller, "save_customer", f"{'editado' if customer_id else 'creado'} cliente {cid} ({client.name})",
                {"customer_id": cid, "before": before, "after": after},
            ))
        except HTTPException as exc:
            await db.rollback()
            raise http_to_tool(exc)


"""Aviso push, a la mañana, de lo que vence hoy en las cuentas corrientes.

Sólo push (decisión del usuario: por ahora nada de WhatsApp). Le llega al dueño
y a los socios; un empleado no, porque no ve lo que se debe en total. Sale de
`customers.due_in_month`, así dice lo mismo que el calendario: lo que falta de
cada venta que vence hoy, con los pagos ya descontados.
"""
from __future__ import annotations

import logging
from datetime import date

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.business import ACCOUNT_METHOD, SALE_KIND_TICKET, Sale, SalePayment
from app.models.user import User, UserRole
from app.services import push
from app.services.business import customers
from app.services.clock import business_today
from app.services.whatsapp import _money

logger = logging.getLogger(__name__)


def message(dues: list[dict]) -> tuple[str, str]:
    """(título, cuerpo) del aviso para los vencimientos de hoy de un negocio."""
    total = sum(d["amount"] for d in dues)
    if len(dues) == 1:
        return "Hoy vence una cuenta corriente", f"{dues[0]['name']} te tiene que pagar {_money(dues[0]['amount'])}."
    names = ", ".join(f"{d['name']} {_money(d['amount'])}" for d in dues[:4])
    more = f" y {len(dues) - 4} más" if len(dues) > 4 else ""
    return f"Hoy vencen {len(dues)} cuentas corrientes", f"Te tienen que pagar {_money(total)}: {names}{more}."


async def notify_tenant(db: AsyncSession, tenant_id: int, today: date) -> int:
    dues = [d for d in await customers.due_in_month(db, tenant_id, today.year, today.month)
            if d["due_date"] == today]
    if not dues:
        return 0
    owners = (await db.scalars(select(User.id).where(
        User.tenant_id == tenant_id, User.role != UserRole.employee, User.deleted_at.is_(None)))).all()
    if not owners:
        return 0
    title, body = message(dues)
    return await push.send_to_users(db, list(owners), title=title, body=body, path="/cuentas")


async def send_due_today(db: AsyncSession) -> int:
    """Un aviso por negocio con algo que vence hoy. Devuelve cuántos negocios se avisaron."""
    today = business_today()
    tenants = (await db.scalars(
        select(Sale.tenant_id).join(SalePayment, SalePayment.sale_id == Sale.id)
        .where(Sale.due_date == today, Sale.kind == SALE_KIND_TICKET,
               Sale.customer_id.is_not(None), SalePayment.method == ACCOUNT_METHOD)
        .distinct()
    )).all()
    sent = 0
    for tenant_id in tenants:
        try:
            if await notify_tenant(db, tenant_id, today):
                sent += 1
        except Exception:
            logger.exception("aviso de vencimientos: falló el negocio %s", tenant_id)
    return sent

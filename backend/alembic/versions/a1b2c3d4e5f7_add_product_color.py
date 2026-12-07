"""products.color: el color de cada producto, distinto dentro del negocio

Los que ya existen reciben uno al azar de la paleta, sin repetir dentro de cada
negocio mientras alcance.

Revision ID: a1b2c3d4e5f7
Revises: z9a0b1c2d3e4
"""
import colorsys
import random

import sqlalchemy as sa
from alembic import op

revision = "a1b2c3d4e5f7"
down_revision = "z9a0b1c2d3e4"
branch_labels = None
depends_on = None

# Copia de PRODUCT_COLORS (services/business/products.py): la migración no
# importa la app, así sigue igual aunque la paleta cambie.
COLORS = (
    "#5B4FE9", "#10B981", "#F59E0B", "#EC4899", "#0EA5E9", "#EF4444",
    "#84CC16", "#8B5CF6", "#F97316", "#14B8A6", "#E11D48", "#6366F1",
    "#CA8A04", "#06B6D4", "#D946EF", "#22C55E", "#B45309", "#3B82F6",
    "#A855F7", "#65A30D", "#DB2777", "#0D9488", "#EA580C", "#7C3AED",
)


def upgrade() -> None:
    op.execute(sa.text("ALTER TABLE products ADD COLUMN IF NOT EXISTS color VARCHAR(7)"))
    conn = op.get_bind()
    rows = conn.execute(sa.text(
        "SELECT id, tenant_id FROM products WHERE color IS NULL ORDER BY tenant_id, id"
    )).all()
    rng = random.Random()
    tenant, pool = None, []
    for pid, tid in rows:
        if tid != tenant:
            tenant = tid
            taken = {r[0] for r in conn.execute(sa.text(
                "SELECT color FROM products WHERE tenant_id = :t AND color IS NOT NULL"), {"t": tid})}
            pool = [c for c in COLORS if c not in taken]
            rng.shuffle(pool)
        if pool:
            color = pool.pop()
        else:  # más productos que colores en la paleta: uno inventado que no repite
            while True:
                r, g, b = colorsys.hls_to_rgb(rng.random(), rng.uniform(0.38, 0.55), rng.uniform(0.55, 0.85))
                color = f"#{round(r * 255):02X}{round(g * 255):02X}{round(b * 255):02X}"
                if color not in taken:
                    break
        taken.add(color)
        conn.execute(sa.text("UPDATE products SET color = :c WHERE id = :i"), {"c": color, "i": pid})


def downgrade() -> None:
    op.execute(sa.text("ALTER TABLE products DROP COLUMN IF EXISTS color"))

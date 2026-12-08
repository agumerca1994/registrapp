"""Historial de precios: un cambio puede ser el precio fijo de una lista

Revision ID: f6a7b8c9d0e2
Revises: e5f6a7b8c9d1
"""
import sqlalchemy as sa
from alembic import op

revision = "f6a7b8c9d0e2"
down_revision = "e5f6a7b8c9d1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(sa.text(
        "ALTER TABLE product_price_changes ADD COLUMN IF NOT EXISTS price_list_id INTEGER "
        "REFERENCES price_lists(id) ON DELETE CASCADE"))


def downgrade() -> None:
    op.execute(sa.text("DELETE FROM product_price_changes WHERE price_list_id IS NOT NULL"))
    op.execute(sa.text("ALTER TABLE product_price_changes DROP COLUMN IF EXISTS price_list_id"))

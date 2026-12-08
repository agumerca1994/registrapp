"""Catálogo de una lista de precios: link público y WhatsApp para los pedidos

Revision ID: e5f6a7b8c9d1
Revises: d4e5f6a7b8c0
"""
import sqlalchemy as sa
from alembic import op

revision = "e5f6a7b8c9d1"
down_revision = "d4e5f6a7b8c0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(sa.text("ALTER TABLE price_lists ADD COLUMN IF NOT EXISTS catalog_token VARCHAR(32)"))
    op.execute(sa.text("ALTER TABLE price_lists ADD COLUMN IF NOT EXISTS catalog_phone VARCHAR(20)"))
    op.execute(sa.text(
        "CREATE UNIQUE INDEX IF NOT EXISTS price_lists_catalog_token_key ON price_lists (catalog_token)"))


def downgrade() -> None:
    op.execute(sa.text("DROP INDEX IF EXISTS price_lists_catalog_token_key"))
    op.execute(sa.text("ALTER TABLE price_lists DROP COLUMN IF EXISTS catalog_phone"))
    op.execute(sa.text("ALTER TABLE price_lists DROP COLUMN IF EXISTS catalog_token"))

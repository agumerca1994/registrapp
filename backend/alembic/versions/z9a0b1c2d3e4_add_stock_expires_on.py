"""stock_movements.expires_on: el vencimiento de lo que entra al stock

Revision ID: z9a0b1c2d3e4
Revises: y7z8a9b0c1d2
"""
import sqlalchemy as sa
from alembic import op

revision = "z9a0b1c2d3e4"
down_revision = "y7z8a9b0c1d2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(sa.text("ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS expires_on DATE"))


def downgrade() -> None:
    op.execute(sa.text("ALTER TABLE stock_movements DROP COLUMN IF EXISTS expires_on"))

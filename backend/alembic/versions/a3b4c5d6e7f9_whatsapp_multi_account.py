"""Un número de WhatsApp en varias cuentas, y cuál recibe los gastos.

Con varias cuentas abiertas (frontend lib/accounts.ts), la misma persona vincula
su número en cada una, verificando el código en cada una. El número deja de ser
único; `wa_primary` marca la cuenta a la que van los gastos que no dicen de cuál
son (services/wa_accounts.py).

Revision ID: a3b4c5d6e7f9
Revises: f2a3b4c5d6e8
"""
from alembic import op
import sqlalchemy as sa

revision = "a3b4c5d6e7f9"
down_revision = "f2a3b4c5d6e8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(sa.text("ALTER TABLE users DROP CONSTRAINT IF EXISTS uq_users_whatsapp_phone"))
    op.execute(sa.text("DROP INDEX IF EXISTS ix_users_whatsapp_phone"))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_users_whatsapp_phone ON users (whatsapp_phone)"))
    op.execute(sa.text(
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS wa_primary BOOLEAN NOT NULL DEFAULT false"))


def downgrade() -> None:
    op.execute(sa.text("ALTER TABLE users DROP COLUMN IF EXISTS wa_primary"))

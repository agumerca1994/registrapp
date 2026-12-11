"""primeros pasos: estado de desafíos y rutinas

Revision ID: e1f2a3b4c5d7
Revises: d0e1f2a3b4c6
"""
import sqlalchemy as sa
from alembic import op

revision = "e1f2a3b4c5d7"
down_revision = "d0e1f2a3b4c6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(sa.text("""
        CREATE TABLE IF NOT EXISTS challenge_states (
            id SERIAL PRIMARY KEY,
            tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            key VARCHAR(40) NOT NULL,
            first_offered_at TIMESTAMP NULL,
            snoozed_until TIMESTAMP NULL,
            dismissed_at TIMESTAMP NULL,
            done_at TIMESTAMP NULL,
            CONSTRAINT uq_challenge_states_user_key UNIQUE (user_id, tenant_id, key)
        )
    """))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_challenge_states_user_id ON challenge_states (user_id)"))
    op.execute(sa.text("""
        CREATE TABLE IF NOT EXISTS challenge_pushes (
            id SERIAL PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            key VARCHAR(40) NOT NULL,
            sent_at TIMESTAMP NOT NULL DEFAULT now()
        )
    """))
    op.execute(sa.text(
        "CREATE INDEX IF NOT EXISTS ix_challenge_pushes_user_sent ON challenge_pushes (user_id, sent_at)"))


def downgrade() -> None:
    op.execute(sa.text("DROP TABLE IF EXISTS challenge_pushes"))
    op.execute(sa.text("DROP TABLE IF EXISTS challenge_states"))

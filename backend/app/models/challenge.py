"""Primeros pasos: lo que se ofreció, se postergó o se descartó de cada desafío.

El avance NO se guarda acá: si un desafío está hecho lo dicen los datos (hay
una venta, hay un producto…). Esta tabla sólo guarda lo que los datos no
saben: cuándo se ofreció por primera vez (una rutina cuenta como aprendida si
después de eso pasó lo que pedía), "Después" (`snoozed_until`), "No"
(`dismissed_at`) y que ya se dio por hecho (`done_at`, así no se vuelve a
calcular). Ver services/challenges.py.
"""
from datetime import datetime, timezone

from sqlalchemy import DateTime, ForeignKey, Index, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class ChallengeState(Base):
    __tablename__ = "challenge_states"
    __table_args__ = (UniqueConstraint("user_id", "tenant_id", "key", name="uq_challenge_states_user_key"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id", ondelete="CASCADE"))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    key: Mapped[str] = mapped_column(String(40))
    first_offered_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    snoozed_until: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    dismissed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    done_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class ChallengePush(Base):
    """Cada aviso que salió, para el tope por día y por rutina."""
    __tablename__ = "challenge_pushes"
    __table_args__ = (Index("ix_challenge_pushes_user_sent", "user_id", "sent_at"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    key: Mapped[str] = mapped_column(String(40))
    sent_at: Mapped[datetime] = mapped_column(DateTime, default=_utcnow)

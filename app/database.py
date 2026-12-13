import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from sqlalchemy import (
    Boolean, Column, DateTime, ForeignKey, Integer, MetaData, String, Table, Text,
    create_engine, delete, func, insert, select, update,
)
from sqlalchemy.pool import NullPool

DEFAULT_SQLITE_PATH = Path(__file__).resolve().parent.parent / "mateando.db"


def _database_url() -> str:
    url = os.environ.get("DATABASE_URL") or os.environ.get("POSTGRES_URL") or ""
    if not url:
        return f"sqlite:///{DEFAULT_SQLITE_PATH}"
    if url.startswith("postgres://"):
        url = "postgresql+psycopg://" + url[len("postgres://"):]
    elif url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    return url


DATABASE_URL = _database_url()
IS_SQLITE = DATABASE_URL.startswith("sqlite")

engine = create_engine(
    DATABASE_URL,
    poolclass=None if IS_SQLITE else NullPool,
    connect_args={"check_same_thread": False} if IS_SQLITE else {},
)

metadata = MetaData()

users = Table(
    "users", metadata,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("email", String(255), unique=True, nullable=False),
    Column("nickname", String(50), nullable=False),
    Column("password_hash", String(255), nullable=True),
    Column("google_sub", String(255), unique=True, nullable=True),
    Column("created_at", DateTime(timezone=True), server_default=func.now()),
)

password_resets = Table(
    "password_resets", metadata,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("user_id", Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
    Column("token_hash", String(128), unique=True, nullable=False),
    Column("expires_at", DateTime(timezone=True), nullable=False),
    Column("used", Boolean, nullable=False, default=False),
)

saved_rounds = Table(
    "saved_rounds", metadata,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("user_id", Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
    Column("name", String(100), nullable=False),
    Column("config", Text, nullable=False),
    Column("created_at", DateTime(timezone=True), server_default=func.now()),
    Column("updated_at", DateTime(timezone=True), server_default=func.now()),
)

mateada_history = Table(
    "mateada_history", metadata,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("user_id", Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
    Column("group_name", String(100)),
    Column("cebador_name", String(100)),
    Column("total_rounds", Integer, default=0),
    Column("total_mates", Integer, default=0),
    Column("duration_seconds", Integer, default=0),
    Column("participants_data", Text),
    Column("created_at", DateTime(timezone=True), server_default=func.now()),
)

PUBLIC_USER_COLUMNS = (users.c.id, users.c.email, users.c.nickname)


def init_db() -> None:
    metadata.create_all(engine)


def _row(row) -> Optional[Dict[str, Any]]:
    return dict(row._mapping) if row else None


# ---------------- USUARIOS ----------------

def create_user(email: str, nickname: str, password_hash: Optional[str], google_sub: Optional[str] = None) -> Dict[str, Any]:
    with engine.begin() as conn:
        result = conn.execute(
            insert(users)
            .values(email=email, nickname=nickname, password_hash=password_hash, google_sub=google_sub)
            .returning(*PUBLIC_USER_COLUMNS)
        )
        return _row(result.first())


def get_user_by_email(email: str) -> Optional[Dict[str, Any]]:
    with engine.connect() as conn:
        return _row(conn.execute(select(users).where(users.c.email == email)).first())


def get_user_by_id(user_id: int) -> Optional[Dict[str, Any]]:
    with engine.connect() as conn:
        return _row(conn.execute(select(*PUBLIC_USER_COLUMNS).where(users.c.id == user_id)).first())


def get_user_by_google_sub(google_sub: str) -> Optional[Dict[str, Any]]:
    with engine.connect() as conn:
        return _row(conn.execute(select(users).where(users.c.google_sub == google_sub)).first())


def link_google_account(user_id: int, google_sub: str) -> None:
    with engine.begin() as conn:
        conn.execute(update(users).where(users.c.id == user_id).values(google_sub=google_sub))


def update_password(user_id: int, password_hash: str) -> None:
    with engine.begin() as conn:
        conn.execute(update(users).where(users.c.id == user_id).values(password_hash=password_hash))


# ---------------- RECUPERACIÓN DE CONTRASEÑA ----------------

def create_password_reset(user_id: int, token_hash: str, expires_at: datetime) -> None:
    with engine.begin() as conn:
        conn.execute(
            update(password_resets)
            .where(password_resets.c.user_id == user_id, password_resets.c.used == False)  # noqa: E712
            .values(used=True)
        )
        conn.execute(insert(password_resets).values(user_id=user_id, token_hash=token_hash, expires_at=expires_at, used=False))


def consume_password_reset(token_hash: str) -> Optional[int]:
    with engine.begin() as conn:
        row = conn.execute(select(password_resets).where(password_resets.c.token_hash == token_hash)).first()
        if not row or row.used:
            return None
        expires_at = row.expires_at
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        if expires_at < datetime.now(timezone.utc):
            return None
        conn.execute(update(password_resets).where(password_resets.c.id == row.id).values(used=True))
        return row.user_id


# ---------------- RONDAS GUARDADAS ----------------

def _round_to_dict(row) -> Dict[str, Any]:
    data = dict(row._mapping)
    data["config"] = json.loads(data["config"])
    for key in ("created_at", "updated_at"):
        if data.get(key) is not None:
            data[key] = data[key].isoformat()
    return data


def list_rounds(user_id: int) -> List[Dict[str, Any]]:
    with engine.connect() as conn:
        rows = conn.execute(
            select(saved_rounds).where(saved_rounds.c.user_id == user_id).order_by(saved_rounds.c.updated_at.desc(), saved_rounds.c.id.desc())
        ).all()
        return [_round_to_dict(r) for r in rows]


def create_round(user_id: int, name: str, config: Dict[str, Any]) -> int:
    with engine.begin() as conn:
        result = conn.execute(
            insert(saved_rounds)
            .values(user_id=user_id, name=name, config=json.dumps(config, ensure_ascii=False))
            .returning(saved_rounds.c.id)
        )
        return result.scalar_one()


def update_round(user_id: int, round_id: int, name: str, config: Dict[str, Any]) -> bool:
    with engine.begin() as conn:
        result = conn.execute(
            update(saved_rounds)
            .where(saved_rounds.c.id == round_id, saved_rounds.c.user_id == user_id)
            .values(name=name, config=json.dumps(config, ensure_ascii=False), updated_at=func.now())
        )
        return result.rowcount > 0


def delete_round(user_id: int, round_id: int) -> bool:
    with engine.begin() as conn:
        result = conn.execute(
            delete(saved_rounds).where(saved_rounds.c.id == round_id, saved_rounds.c.user_id == user_id)
        )
        return result.rowcount > 0


# ---------------- HISTORIAL ----------------

def save_session_history(user_id: Optional[int], group_name: str, cebador_name: str, total_rounds: int,
                         total_mates: int, duration_seconds: int, participants_data: Any) -> int:
    with engine.begin() as conn:
        result = conn.execute(
            insert(mateada_history)
            .values(
                user_id=user_id,
                group_name=group_name,
                cebador_name=cebador_name,
                total_rounds=total_rounds,
                total_mates=total_mates,
                duration_seconds=duration_seconds,
                participants_data=json.dumps(participants_data, ensure_ascii=False),
            )
            .returning(mateada_history.c.id)
        )
        return result.scalar_one()

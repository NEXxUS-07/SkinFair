"""SQLAlchemy engine / session setup (PostgreSQL in production, SQLite locally)."""
from __future__ import annotations

from collections.abc import Generator

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from config import settings

_is_sqlite = settings.DATABASE_URL.startswith("sqlite")
engine = create_engine(
    settings.DATABASE_URL,
    pool_pre_ping=True,
    connect_args={"check_same_thread": False} if _is_sqlite else {},
    **({} if _is_sqlite else {"pool_size": 10, "max_overflow": 20}),
)
if _is_sqlite:
    from sqlalchemy import event

    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(conn, _record):
        # several phones and the desktop at once: readers never block the writer (WAL), and a writer waits up to
        # 30 s for another instead of failing at once with "database is locked"
        cur = conn.cursor()
        cur.execute("PRAGMA journal_mode=WAL")
        cur.execute("PRAGMA busy_timeout=30000")
        cur.execute("PRAGMA synchronous=NORMAL")
        cur.close()

SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    """Bring the schema up to date on startup.

    * empty database            -> create all tables, stamp the latest Alembic revision
    * Alembic-managed database  -> ``alembic upgrade head``
    * legacy database (tables created by ``create_all`` before migrations were tracked) -> stamp 0002, upgrade
    """
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import inspect

    from config import BACKEND_DIR
    from models import db_models  # noqa: F401  (register tables)

    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.attributes["configure_logger"] = False
    tables = set(inspect(engine).get_table_names())
    if not tables:
        Base.metadata.create_all(bind=engine)
        command.stamp(cfg, "head")
        return
    if "alembic_version" not in tables:
        command.stamp(cfg, "0002")
    command.upgrade(cfg, "head")

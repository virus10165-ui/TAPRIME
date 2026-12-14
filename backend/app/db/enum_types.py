from sqlalchemy import Enum


def str_enum(enum_cls):
    """Колонка на основе Python str-Enum, которая хранит в БД .value ("superadmin"),
    а не .name ("SUPERADMIN") — по умолчанию SQLAlchemy делает наоборот, что не
    совпадает со значениями enum-типа, созданными в Alembic-миграции, и роняет
    приложение ошибкой psycopg2.errors.InvalidTextRepresentation."""
    return Enum(enum_cls, values_callable=lambda obj: [e.value for e in obj])

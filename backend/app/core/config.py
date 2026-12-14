from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Настройки приложения. Значения берутся из переменных окружения / .env."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    PROJECT_NAME: str = "TAPRIME"

    # База данных
    DATABASE_URL: str = "postgresql+psycopg2://postgres:postgres@localhost:5432/taprime"

    # JWT
    SECRET_KEY: str = "change-me-in-production"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24  # 24 часа

    # Первый суперадмин платформы, создаётся при первом старте, если ещё не существует
    FIRST_SUPERADMIN_EMAIL: str = "admin@taprime.local"
    FIRST_SUPERADMIN_PASSWORD: str = "change-me-in-production"

    # Каталог для загруженных файлов (вложения задач, Phase 2) — реальное
    # файловое хранилище на диске сервера, в отличие от фото/картинок,
    # которые хранятся как base64 прямо в БД. Путь относительный к рабочему
    # каталогу контейнера (/app) — смонтирован отдельным Docker-томом
    # (taprime_uploads_data), чтобы файлы переживали пересборку образа.
    UPLOAD_DIR: str = "uploads"


settings = Settings()

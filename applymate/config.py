import os
from pathlib import Path

from dotenv import load_dotenv
from openai import OpenAI


ENV_FILE = Path(__file__).resolve().with_name(".env")
REQUIRED_SETTINGS = ("DASHSCOPE_API_KEY", "DASHSCOPE_BASE_URL", "DASHSCOPE_MODEL")


class ModelConfigurationError(ValueError):
    pass


def load_settings() -> dict[str, str]:
    load_dotenv(dotenv_path=ENV_FILE, override=False, interpolate=False)
    settings = {name: os.getenv(name, "").strip() for name in REQUIRED_SETTINGS}
    missing = [name for name, value in settings.items() if not value]
    if missing:
        raise ModelConfigurationError(
            f"缺少配置：{', '.join(missing)}。请参考 .env.example 配置项目目录中的 .env。"
        )
    return settings


def create_model_client(
    settings: dict[str, str], *, timeout: float = 30.0, max_retries: int = 2
) -> OpenAI:
    return OpenAI(
        api_key=settings["DASHSCOPE_API_KEY"],
        base_url=settings["DASHSCOPE_BASE_URL"],
        timeout=timeout,
        max_retries=max_retries,
    )

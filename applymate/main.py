from config import ModelConfigurationError, create_model_client, load_settings


def main() -> None:
    try:
        settings = load_settings()
    except ModelConfigurationError as exc:
        raise SystemExit(str(exc)) from None
    with create_model_client(settings) as client:
        with client.chat.completions.create(
            model=settings["DASHSCOPE_MODEL"],
            messages=[{"role": "user", "content": "你是谁"}],
            extra_body={"enable_thinking": True},
            stream=True,
        ) as completion:
            is_answering = False
            print("\n" + "=" * 20 + "思考过程" + "=" * 20)
            for chunk in completion:
                if not chunk.choices:
                    continue
                delta = chunk.choices[0].delta
                reasoning = getattr(delta, "reasoning_content", None)
                if reasoning and not is_answering:
                    print(reasoning, end="", flush=True)
                if delta.content:
                    if not is_answering:
                        print("\n" + "=" * 20 + "完整回复" + "=" * 20)
                        is_answering = True
                    print(delta.content, end="", flush=True)
            print()


if __name__ == "__main__":
    main()

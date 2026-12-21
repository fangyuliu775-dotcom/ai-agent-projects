from typing import NotRequired, TypedDict

from langgraph.graph import END, START, StateGraph
from openai import APIConnectionError, APIStatusError, OpenAI

from config import ModelConfigurationError, create_model_client, load_settings


SYSTEM_PROMPT = (
    "你是 ApplyMate 的求职助手。默认使用简体中文回答用户，"
    "包括解释、提示和操作说明。引用用户提供的简历或岗位描述时保留原文，"
    "只有用户明确要求翻译时才译写。"
)


class AgentState(TypedDict):
    question: str
    answer: NotRequired[str]


def build_agent(client: OpenAI, model: str):
    def call_qwen(state: AgentState) -> dict[str, str]:
        response = client.chat.completions.create(
            model=model,
            messages=[
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": state["question"]},
            ],
            extra_body={"enable_thinking": False},
        )
        content = response.choices[0].message.content if response.choices else None
        return {"answer": (content or "").strip()}

    graph = StateGraph(AgentState)
    graph.add_node("call_qwen", call_qwen)
    graph.add_edge(START, "call_qwen")
    graph.add_edge("call_qwen", END)
    return graph.compile()


def main() -> None:
    try:
        question = input("请输入一句话：").strip()
    except EOFError:
        question = ""
    if not question:
        raise SystemExit("请输入非空内容。")

    try:
        settings = load_settings()
        with create_model_client(settings) as client:
            agent = build_agent(client, settings["DASHSCOPE_MODEL"])
            result = agent.invoke({"question": question})
    except ModelConfigurationError as exc:
        raise SystemExit(str(exc)) from None
    except APIConnectionError:
        raise SystemExit("无法连接模型服务，请检查网络和 Base URL。") from None
    except APIStatusError as exc:
        raise SystemExit(f"模型请求失败（HTTP {exc.status_code}）。") from None

    if not result["answer"]:
        raise SystemExit("模型没有返回文本，请重试。")
    print(f"模型回答：{result['answer']}")


if __name__ == "__main__":
    main()

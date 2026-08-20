"""LLM 造句判句服务 — OpenAI 兼容接口抽象层，对应技术设计文档 §7.4。

未配置 LLM_* 环境变量时返回 None，调用方应优雅降级（句子照常落库，不带评级）。

LLM_THINK=false 时改走 Ollama 原生 /api/chat 并传 think=false：
Ollama 的 OpenAI 兼容端点会忽略 think 参数，推理 token 会耗尽输出导致 content 为空。
"""

from __future__ import annotations

import json
import re

import httpx
from openai import AsyncOpenAI

from app.config import LLM_API_KEY, LLM_BASE_URL, LLM_MODEL, LLM_THINK_OFF

_client: AsyncOpenAI | None = None
_native_url: str | None = None

PROMPT_TEMPLATE = """你是一位耐心的英语老师。学生正在背单词，需要用指定单词造句。

目标单词：{headword}
学生造句：{sentence}

请评估这个句子，输出严格的 JSON（不要输出其他内容）：
{{"grade": <0 或 1 或 2>, "comment": "<中文点评>", "translation": "<学生句子的中文翻译>"}}

评级标准：
- 2 = 完美：语法正确、拼写正确、自然地道，且正确使用了目标单词
- 1 = 合格：能看懂意图，但有小错误（时态/单复数/搭配等），或目标单词用法略生硬
- 0 = 有误，以下任一情况必须判 0（不许给 1）：
  - 不是完整的句子（只写了目标单词本身、名词短语、缺少谓语动词等）
  - 有严重语法错误或拼写错误
  - 没有使用目标单词或其变形

判断第一步：先检查这是不是一个有谓语动词的完整句子。不是 → grade 必须为 0。

示例（目标单词 apple）：
- 学生造句 "apple" → grade 0（只写单词本身，不是句子）
- 学生造句 "The red apple on the tree" → grade 0（名词短语，缺少谓语动词）
- 学生造句 "I eat a apple every day." → grade 1（冠词应为 an，小错误）
- 学生造句 "I eat an apple every day." → grade 2（完美）
示例（目标单词 that）：
- 学生造句 "That book on the table" → grade 0（名词短语，没有谓语动词）

点评要求：中文，不超过 80 字；有错误时指出具体错误并给出正确说法；写得好则具体表扬。点评中给出的英文例句必须使用英文标点（句号用 . ）。"""


def llm_available() -> bool:
    return bool(LLM_BASE_URL and LLM_API_KEY and LLM_MODEL)


def _get_client() -> AsyncOpenAI | None:
    global _client
    if not llm_available():
        return None
    if _client is None:
        _client = AsyncOpenAI(
            base_url=LLM_BASE_URL, api_key=LLM_API_KEY, timeout=15.0, max_retries=0
        )
    return _client


def _get_native_url() -> str:
    """从 OpenAI 兼容 base_url 推导 Ollama 原生接口地址（去掉 /v1 后缀）。"""
    global _native_url
    if _native_url is None:
        base = (LLM_BASE_URL or "").rstrip("/")
        if base.endswith("/v1"):
            base = base[: -len("/v1")]
        _native_url = f"{base}/api/chat"
    return _native_url


async def _chat_native(messages: list[dict]) -> str:
    """Ollama 原生 /api/chat：think=false 关闭推理，content 即答案。"""
    async with httpx.AsyncClient(timeout=15.0) as http:
        resp = await http.post(
            _get_native_url(),
            json={
                "model": LLM_MODEL,
                "messages": messages,
                "stream": False,
                "think": False,
                "options": {"temperature": 0.3},
            },
        )
        resp.raise_for_status()
        return resp.json()["message"]["content"]


def _parse_result(text: str) -> dict:
    """解析 LLM 返回：优先取 JSON；解析失败降级为纯文本点评。"""
    match = re.search(r"\{.*\}", text, re.DOTALL)
    if match:
        try:
            data = json.loads(match.group(0))
            grade = data.get("grade")
            return {
                "grade": int(grade) if isinstance(grade, (int, float)) and grade in (0, 1, 2) else None,
                "comment": (data.get("comment") or "").strip() or None,
                "translation": (data.get("translation") or "").strip() or None,
            }
        except (ValueError, TypeError):
            pass
    return {"grade": None, "comment": text.strip()[:300] or None, "translation": None}


async def evaluate_sentence(headword: str, sentence: str) -> dict | None:
    """判句。返回 {"grade", "comment", "translation", "model"}；LLM 不可用/失败返回 None。"""
    client = _get_client()
    if client is None:
        return None

    messages = [
        {"role": "system", "content": "你是英语学习应用的造句评估助手，只输出 JSON。"},
        {"role": "user", "content": PROMPT_TEMPLATE.format(headword=headword, sentence=sentence)},
    ]

    for _attempt in range(2):  # 15s 超时 + 一次重试
        try:
            if LLM_THINK_OFF:
                text = await _chat_native(messages)
            else:
                resp = await client.chat.completions.create(
                    model=LLM_MODEL,
                    messages=messages,
                    temperature=0.3,
                )
                text = resp.choices[0].message.content or ""
            result = _parse_result(text)
            result["model"] = LLM_MODEL
            return result
        except Exception:  # noqa: BLE001 — 外部服务失败统一降级，不阻塞学习流
            continue
    return None

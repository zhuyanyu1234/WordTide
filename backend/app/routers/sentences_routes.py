"""造句评估路由 — POST /api/sentences/evaluate。

LLM 判句结果与句子一起落库（含 model 留档）；LLM 不可用时降级为
本地规则评估（句子包含目标词/变体 → 合格），保证造句环节始终可用。
提交前先做谓语校验：句子里没有谓语动词（光杆单词/名词短语）直接判 0，
不进 LLM——小参数模型对碎片句容易放水。
"""

import re

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.constants import USER_ID
from app.database import get_session
from app.ecdict import find_ecdict
from app.llm import evaluate_sentence, llm_available
from app.models import Sentence, Word
from app.schemas import SentenceEvaluateRequest, SentenceEvaluation

router = APIRouter(prefix="/api/sentences", tags=["sentences"])

# 系动词/助动词/情态动词：ECDICT 里变形数据不全（am 缺失、are 无原形），直接硬编码
_AUX_VERBS = frozenset(
    "am is are was were be been being do does did done doing have has had having "
    "will would shall should can could may might must ought "
    "don't doesn't didn't haven't hasn't hadn't isn't aren't wasn't weren't "
    "can't couldn't won't wouldn't shouldn't mustn't".split()
)
_VERB_POS = re.compile(r"(?:^|/)v:(\d+)")
_VERB_LINE = re.compile(r"(?m)^\s*(?:v|vt|vi|aux)\.")
_LEMMA = re.compile(r"(?:^|/)0:([a-zA-Z']+)")


async def _is_verb(session: AsyncSession, token: str, depth: int = 0) -> bool:
    if token in _AUX_VERBS:
        return True
    entry = await find_ecdict(session, token)
    if entry is None:
        return False
    # 原形按词性权重：v 占比 ≥15 才算。校准自 ECDICT 统计——常用动词最低
    # v:12~22（fish/rain/like），纯名词 v:1~8（book/water/man）
    if entry.pos:
        weights = [int(w) for w in _VERB_POS.findall(entry.pos) if w.isdigit()]
        if weights and max(weights) >= 15:
            return True
    lemma = _LEMMA.search(entry.exchange or "")
    inflected = lemma is not None and lemma.group(1).lower() != token
    # 变形词（praised/went/studying）的 translation 带 v. 行即为动词形式
    if inflected and entry.translation and _VERB_LINE.search(entry.translation):
        return True
    if depth == 0 and lemma:
        return await _is_verb(session, lemma.group(1).lower(), 1)
    # 无 pos 数据的词退回 translation 兜底
    if not entry.pos and entry.translation and _VERB_LINE.search(entry.translation):
        return True
    return False


async def _has_predicate(session: AsyncSession, sentence: str) -> bool:
    tokens = list(dict.fromkeys(re.findall(r"[a-zA-Z']+", sentence.lower())))[:20]
    for token in tokens:
        if await _is_verb(session, token):
            return True
    return False


def _local_evaluate(headword: str, sentence: str) -> dict:
    """无 LLM 时的规则评估：句中出现目标词（含变形）即记录，不评等级。"""
    tokens = {t for t in re.findall(r"[a-zA-Z]+", sentence.lower())}
    target = headword.lower()
    variants = {target, f"{target}s", f"{target}es", f"{target}ed", f"{target}ing"}
    if target.endswith("e"):
        variants.add(f"{target[:-1]}ing")
    if target.endswith("y"):
        variants.add(f"{target[:-1]}ies")
        variants.add(f"{target[:-1]}ied")
    hit = bool(tokens & variants)
    return {
        "grade": None if hit else 0,
        "comment": (
            "句子里用上了目标单词，已记录。（未配置 AI，接入后可获得详细点评）"
            if hit
            else "句子里似乎没有用到目标单词，再检查一下拼写或换一种表达吧。"
            "（未配置 AI，接入后可获得详细点评）"
        ),
        "translation": None,
        "model": None,
    }


@router.post("/evaluate", response_model=SentenceEvaluation)
async def evaluate(
    body: SentenceEvaluateRequest, session: AsyncSession = Depends(get_session)
):
    word = await session.get(Word, body.word_id)
    if word is None:
        raise HTTPException(status_code=404, detail="单词不存在")

    if not await _has_predicate(session, body.sentence):
        result = {
            "grade": 0,
            "comment": "这还不是一个完整的句子——句子里没有谓语动词。"
            "试着加上 is/are 或一个动作动词，比如 \"That book is on the table.\"。",
            "translation": None,
            "model": None,
        }
    else:
        if llm_available():
            result = await evaluate_sentence(word.headword, body.sentence)
            if result is None:  # LLM 配置了但调用失败 → 降级本地评估
                result = _local_evaluate(word.headword, body.sentence)
        else:
            result = _local_evaluate(word.headword, body.sentence)

    row = Sentence(
        user_id=USER_ID,
        word_id=word.id,
        sentence=body.sentence,
        grade=result.get("grade"),
        comment=result.get("comment"),
        translation=result.get("translation"),
        model=result.get("model"),
    )
    session.add(row)
    await session.commit()

    return SentenceEvaluation(
        sentence_id=row.id,
        grade=row.grade,
        comment=row.comment,
        translation=row.translation,
    )

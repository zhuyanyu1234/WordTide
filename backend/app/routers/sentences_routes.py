"""造句评估路由 — POST /api/sentences/evaluate。

LLM 判句结果与句子一起落库（含 model 留档）；LLM 不可用时降级为
本地规则评估（句子包含目标词/变体 → 合格），保证造句环节始终可用。
提交前先做谓语校验：句子里没有谓语动词（光杆单词/名词短语）直接判 0，
不进 LLM——小参数模型对碎片句容易放水。

多用户：造句记录按 user_id 隔离；游客（user_id=1）AI 造句全局每日
配额 GUEST_SENTENCE_DAILY_LIMIT 次，用完当天不能再造句。
"""

import re
from datetime import datetime, time
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.constants import GUEST_SENTENCE_DAILY_LIMIT
from app.database import get_session
from app.ecdict import find_ecdict
from app.llm import evaluate_sentence, llm_available
from app.models import Sentence, Word
from app.schemas import (
    SentenceEvaluateRequest,
    SentenceEvaluation,
    SentenceListResponse,
    SentenceOut,
)
from app.security import Requester, get_requester
from app.user_context import get_visible_book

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

# 游客配额检查的 advisory lock key（任意常数，仅用于串行化配额路径）
_GUEST_QUOTA_LOCK_KEY = 94101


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


async def _guest_llm_used_today(session: AsyncSession) -> int:
    """游客今日已消耗的 AI 造句次数（model 非空 = 真实走了 LLM）。"""
    now_local = datetime.now().astimezone()
    today_start = datetime.combine(
        now_local.date(), time.min, tzinfo=now_local.tzinfo
    )
    return (
        await session.scalar(
            select(func.count(Sentence.id)).where(
                Sentence.user_id == 1,
                Sentence.model.is_not(None),
                Sentence.created_at >= today_start,
            )
        )
        or 0
    )


@router.post("/evaluate", response_model=SentenceEvaluation)
async def evaluate(
    body: SentenceEvaluateRequest,
    requester: Annotated[Requester, Depends(get_requester)],
    session: AsyncSession = Depends(get_session),
):
    word = await session.get(Word, body.word_id)
    if word is None:
        raise HTTPException(status_code=404, detail="单词不存在")
    # word_id 来自客户端，必须校验所属词书对当前用户可见，防跨用户枚举词条
    await get_visible_book(session, word.wordbook_id, requester.user_id)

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
            # 游客全局每日配额：只限真实 LLM 调用（本地降级不花钱不限次）。
            # advisory xact lock 串行化「计数→调用→落库」，防并发请求绕过配额；
            # 持锁到本路由 commit（游客路径低频，可接受）
            if requester.is_guest:
                await session.execute(
                    text("SELECT pg_advisory_xact_lock(:k)"),
                    {"k": _GUEST_QUOTA_LOCK_KEY},
                )
                used = await _guest_llm_used_today(session)
                if used >= GUEST_SENTENCE_DAILY_LIMIT:
                    raise HTTPException(
                        status_code=429,
                        detail=f"游客今日 AI 造句次数已用完（{GUEST_SENTENCE_DAILY_LIMIT} 次/天），"
                        "注册登录后不受限制。",
                    )
            result = await evaluate_sentence(word.headword, body.sentence)
            if result is None:  # LLM 配置了但调用失败 → 降级本地评估
                result = _local_evaluate(word.headword, body.sentence)
        else:
            result = _local_evaluate(word.headword, body.sentence)

    row = Sentence(
        user_id=requester.user_id,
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


@router.get("", response_model=SentenceListResponse)
async def list_sentences(
    requester: Annotated[Requester, Depends(get_requester)],
    wordbook_id: int | None = None,
    grade: str | None = None,
    search: str | None = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=1000),
    session: AsyncSession = Depends(get_session),
):
    """列出当前用户的造句记录，最新在前。

    过滤条件：
    - wordbook_id：按词书过滤（联表 Word.wordbook_id）
    - grade：按等级精确过滤，接受 "0"/"1"/"2" 或 "null"（未评级，
      对应 SQL NULL）；不传则不过滤
    - search：按单词 headword 子串搜索（ILIKE）
    """
    conds = [Sentence.user_id == requester.user_id]
    if wordbook_id is not None:
        conds.append(Word.wordbook_id == wordbook_id)
    if grade is not None:
        if grade == "null":
            conds.append(Sentence.grade.is_(None))
        else:
            try:
                grade_num = int(grade)
            except ValueError as exc:
                raise HTTPException(
                    status_code=422, detail="grade 必须是 0/1/2 或 null"
                ) from exc
            if grade_num not in (0, 1, 2):
                raise HTTPException(
                    status_code=422, detail="grade 必须是 0/1/2 或 null"
                )
            conds.append(Sentence.grade == grade_num)
    if search:
        # 转义 LIKE 元字符（\ % _）：用户输入按字面匹配，不当通配符
        esc = search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        conds.append(Word.headword.ilike(f"%{esc}%", escape="\\"))

    total = (
        await session.scalar(
            select(func.count(Sentence.id))
            .join(Word, Sentence.word_id == Word.id)
            .where(*conds)
        )
        or 0
    )

    stmt = (
        select(Sentence, Word.headword, Word.phonetic)
        .join(Word, Sentence.word_id == Word.id)
        .where(*conds)
        .order_by(Sentence.created_at.desc(), Sentence.id.desc())
        .offset(offset)
        .limit(limit)
    )
    rows = (await session.execute(stmt)).all()

    items = [
        SentenceOut(
            id=s.id,
            word_id=s.word_id,
            headword=headword,
            phonetic=phonetic,
            sentence=s.sentence,
            grade=s.grade,
            comment=s.comment,
            translation=s.translation,
            model=s.model,
            created_at=s.created_at,
        )
        for s, headword, phonetic in rows
    ]
    return SentenceListResponse(
        items=items, total=total, has_more=offset + len(items) < total
    )


@router.delete("/{sentence_id}", status_code=204)
async def delete_sentence(
    sentence_id: int,
    requester: Annotated[Requester, Depends(get_requester)],
    session: AsyncSession = Depends(get_session),
):
    """删除当前用户的造句记录；不存在或非本人所有时返回 404。"""
    row = await session.get(Sentence, sentence_id)
    if row is None or row.user_id != requester.user_id:
        raise HTTPException(status_code=404, detail="造句不存在")
    await session.delete(row)
    await session.commit()

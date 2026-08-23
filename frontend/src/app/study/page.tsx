"use client";

import {
  Fragment,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  History,
  Loader2,
  RotateCcw,
  Settings2,
  X,
} from "lucide-react";
import {
  StudyCard,
  speakWord,
  type CardPhase,
  type FirstJudgement,
} from "@/components/StudyCard";
import { DefinitionBlock } from "@/components/DefinitionBlock";
import { SentencePanel } from "@/components/SentencePanel";
import { Sidebar } from "@/components/Sidebar";
import {
  SettingsPanel,
  loadAutoSpeak,
  AUTO_SPEAK_KEY,
} from "@/components/SettingsPanel";
import {
  fetchFeed,
  getCurrentWordbook,
  postReview,
  settingsApi,
  wordbooksApi,
  type FeedCard,
  type FeedResponse,
  type QueueInfo,
  type Settings,
  type Word,
} from "@/lib/api";

type StudyMode = "learn" | "browse";

function isStudyMode(v: string | null): v is StudyMode {
  return v === "learn" || v === "browse";
}

// ── 会话级排除（sessionStorage：刷新保留，关标签页重置） ──
// 不能用 localStorage 持久化：否则困难词回流时被永久排除，拼写题永不出现。

function loadExcludeIds(storageKey: string): number[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((n): n is number => typeof n === "number")
      : [];
  } catch {
    return [];
  }
}

function saveExcludeIds(storageKey: string, ids: number[]): void {
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify(ids));
  } catch {
    // 存储不可用时静默降级，不影响学习流程
  }
}

// ── 通用 UI ────────────────────────────────────────────

const primaryBtn =
  "flex-1 rounded-md bg-primary py-3 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90 active:translate-y-px";
const secondaryBtn =
  "flex-1 rounded-md border py-3 text-base font-semibold transition-colors hover:bg-muted active:translate-y-px";

const iconBtn =
  "flex size-9 items-center justify-center rounded-full border bg-card text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary";

function LoadingScreen() {
  return (
    // suppressHydrationWarning：浏览器插件（如自动化工具注入 data-trae-ref）
    // 会在 React 注水前改写属性树，属预期内的一次性差异，忽略即可
    <div
      suppressHydrationWarning
      className="flex min-h-[60vh] flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
    >
      <Loader2 className="size-4 animate-spin" />
      加载中…
    </div>
  );
}

function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-sm text-destructive">加载卡片失败，请确认后端服务已启动</p>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-lg border px-4 py-2 text-sm font-medium transition-colors hover:bg-muted"
      >
        重试
      </button>
    </div>
  );
}

// ── 首次引导（F-ONBOARD） ──────────────────────────────
// 首次进入学习会话展示 3 步操作说明，可跳过；完成后写 localStorage 记忆，只出现一次。

const ONBOARD_STEPS = [
  {
    title: "认识还是不认识？",
    desc: "正面只显示单词。认识按 E，不认识按 W，翻到答案。",
    hint: "E / W",
  },
  {
    title: "回忆有多清晰？",
    desc: "翻到答案后，回忆模糊按 E，完全记住按空格继续。",
    hint: "E / 空格",
  },
  {
    title: "困难词会强化",
    desc: "没记住的词会以拼写题再次出现，还可造句加深记忆。",
    hint: "拼写 / 造句",
  },
];

function OnboardingOverlay({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const last = step === ONBOARD_STEPS.length - 1;
  const cur = ONBOARD_STEPS[step];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDone();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDone]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.22, ease: "easeOut" }}
        className="w-full max-w-sm rounded-lg border bg-card p-6 shadow-md"
      >
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-muted-foreground">
            快速上手 · {step + 1}/{ONBOARD_STEPS.length}
          </p>
          <button
            type="button"
            onClick={onDone}
            aria-label="关闭引导"
            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="mt-3 flex gap-1.5">
          {ONBOARD_STEPS.map((_, i) => (
            <span
              key={i}
              className={`h-1.5 flex-1 rounded-full transition-colors ${
                i <= step ? "bg-primary" : "bg-muted"
              }`}
            />
          ))}
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={step}
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="mt-5"
          >
            <h2 className="text-lg font-bold tracking-tight">{cur.title}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              {cur.desc}
            </p>
            <span className="mt-3 inline-block rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">
              {cur.hint}
            </span>
          </motion.div>
        </AnimatePresence>

        <div className="mt-6 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            disabled={step === 0}
            className="rounded-lg border px-3 py-2 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-40"
          >
            上一步
          </button>
          <button
            type="button"
            onClick={onDone}
            className="ml-auto rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            跳过引导
          </button>
          <button
            type="button"
            onClick={() => (last ? onDone() : setStep((s) => s + 1))}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {last ? "开始学习" : "下一步"}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}

// ── 无限卡片流（学习会话底层） ─────────────────────────
// 全事件驱动：批次换入发生在 next() 回调或预取 promise 回调中，
// 渲染期用 session ?? initialQuery.data 派生当前批次，无 setState-in-effect。

interface FeedQueue {
  cards: FeedCard[];
  queueInfo: QueueInfo | null;
  currentIndex: number;
  sessionStats: { new: number; review: number; total: number };
  loading: boolean;
  loadError: boolean;
  waitingNext: boolean;
  prefetchError: boolean;
  score: (rating: number, mode?: number, durationMs?: number) => void;
  next: () => void;
  goBack: () => boolean;
  retryPrefetch: () => void;
  retryLoad: () => void;
}

function useFeedQueue(bookId: number): FeedQueue {
  const storageKey = `wordtide:exclude:${bookId}`;

  const [session, setSession] = useState<FeedResponse | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [sessionStats, setSessionStats] = useState({ new: 0, review: 0, total: 0 });
  const [excludeIds, setExcludeIds] = useState<number[]>(() =>
    loadExcludeIds(storageKey)
  );
  const [waitingNext, setWaitingNext] = useState(false);
  const [prefetchError, setPrefetchError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  const excludeIdsRef = useRef<number[]>([]);
  const scoredIdsRef = useRef<Set<number>>(new Set());
  const historyRef = useRef<number[]>([]);
  const nextBatchRef = useRef<FeedResponse | null>(null);
  const waitingNextRef = useRef(false);

  const setWaiting = useCallback((v: boolean) => {
    waitingNextRef.current = v;
    setWaitingNext(v);
  }, []);

  useEffect(() => {
    // 同步到外部系统（sessionStorage + ref），非渲染状态更新
    excludeIdsRef.current = excludeIds;
    saveExcludeIds(storageKey, excludeIds);
  }, [storageKey, excludeIds]);

  const swapIn = useCallback((batch: FeedResponse) => {
    nextBatchRef.current = null;
    setPrefetchError(false);
    setSession(batch);
    setCurrentIndex(0);
    historyRef.current = [];
  }, []);

  // 无限推送：本会话刷尽整本词书（返回空批）时，重置排除集与已评分标记，
  // 从头再取一批（后端到期优先 + 新词 + 超前复习兜底），学习流永不终止
  const fetchBatch = useCallback(async (): Promise<FeedResponse> => {
    let res = await fetchFeed(bookId, excludeIdsRef.current);
    if (
      res.cards.length === 0 &&
      (excludeIdsRef.current.length > 0 || scoredIdsRef.current.size > 0)
    ) {
      excludeIdsRef.current = [];
      scoredIdsRef.current = new Set();
      historyRef.current = [];
      setExcludeIds([]);
      saveExcludeIds(storageKey, []);
      res = await fetchFeed(bookId, []);
    }
    return res;
  }, [bookId, storageKey]);

  const initialQuery = useQuery({
    queryKey: ["feed", bookId, "learn"],
    queryFn: fetchBatch,
    enabled: bookId != null && session == null,
    staleTime: Infinity,
  });

  // 渲染期派生：首批来自 react-query 缓存，滚动后由本地 session 接管
  const active: FeedResponse | null = useMemo(
    () => session ?? initialQuery.data ?? null,
    [session, initialQuery.data]
  );
  const cards = useMemo(() => active?.cards ?? [], [active]);
  const queueInfo = active?.queue_info ?? null;

  useEffect(() => {
    if (bookId == null || cards.length === 0) return;
    const nearEnd = currentIndex >= cards.length - 2 || waitingNextRef.current;
    if (!nearEnd || nextBatchRef.current != null) return;
    let cancelled = false;
    fetchBatch()
      .then((res) => {
        if (cancelled) return;
        setPrefetchError(false);
        if (waitingNextRef.current) {
          setWaiting(false);
          swapIn(res);
        } else {
          nextBatchRef.current = res;
        }
      })
      .catch(() => {
        if (!cancelled) setPrefetchError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [bookId, cards.length, currentIndex, retryTick, swapIn, setWaiting, fetchBatch]);

  const submitReviewWithRetry = useCallback(
    async (
      cardId: number,
      rating: number,
      mode: number,
      card: FeedCard,
      durationMs?: number
    ) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await postReview(cardId, rating, mode, durationMs);
          return;
        } catch {
          if (attempt < 2)
            await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        }
      }
      // 提交彻底失败：撤销本地评分，让卡片回到队列重新出现
      scoredIdsRef.current.delete(cardId);
      setExcludeIds((prev) => prev.filter((id) => id !== cardId));
      setSessionStats((s) => ({
        new: Math.max(0, s.new - (card.is_new ? 1 : 0)),
        review: Math.max(0, s.review - (card.is_new ? 0 : 1)),
        total: Math.max(0, s.total - 1),
      }));
    },
    []
  );

  const score = useCallback(
    (rating: number, mode = 0, durationMs?: number) => {
      const card = cards[currentIndex];
      if (!card || scoredIdsRef.current.has(card.card_id)) return;
      scoredIdsRef.current.add(card.card_id);
      setSessionStats((s) => ({
        new: s.new + (card.is_new ? 1 : 0),
        review: s.review + (card.is_new ? 0 : 1),
        total: s.total + 1,
      }));
      setExcludeIds((prev) =>
        prev.includes(card.card_id) ? prev : [...prev, card.card_id]
      );
      void submitReviewWithRetry(card.card_id, rating, mode, card, durationMs);
    },
    [cards, currentIndex, submitReviewWithRetry]
  );

  const next = useCallback(() => {
    if (currentIndex + 1 < cards.length) {
      historyRef.current.push(currentIndex);
      setCurrentIndex(currentIndex + 1);
      return;
    }
    const batch = nextBatchRef.current;
    if (batch) {
      swapIn(batch);
      return;
    }
    setWaiting(true);
  }, [currentIndex, cards.length, swapIn, setWaiting]);

  const goBack = useCallback((): boolean => {
    if (waitingNextRef.current) {
      setWaiting(false);
      return true;
    }
    const prev = historyRef.current.pop();
    if (prev != null) {
      setCurrentIndex(prev);
      return true;
    }
    return false;
  }, [setWaiting]);

  return {
    cards,
    queueInfo,
    currentIndex,
    sessionStats,
    loading: initialQuery.isLoading && cards.length === 0,
    loadError: initialQuery.isError && cards.length === 0,
    waitingNext,
    prefetchError,
    score,
    next,
    goBack,
    retryPrefetch: () => setRetryTick((t) => t + 1),
    retryLoad: () => void initialQuery.refetch(),
  };
}

// ── 拼写题（融入刷卡流的困难词强化） ───────────────────

function normalizeAnswer(s: string): string {
  return s.trim().toLowerCase().replace(/[.,!?;:'"]/g, "");
}

function checkSpelling(input: string, card: FeedCard): boolean {
  const ans = normalizeAnswer(card.headword);
  if (!ans) return false;
  if (normalizeAnswer(input) === ans) return true;
  return Object.values(card.variants ?? {}).some(
    (v) => normalizeAnswer(v) === normalizeAnswer(input)
  );
}

/** 拼写槽位闪烁光标 */
function SpellCaret() {
  return (
    <motion.span
      initial={false}
      animate={{ opacity: [1, 0.15, 1] }}
      transition={{ duration: 1.05, repeat: Infinity, ease: "easeInOut" }}
      className="h-[1.05em] w-[3px] shrink-0 self-center rounded-full bg-primary"
    />
  );
}

// ── 学习模式：统一浅色刷卡流 ───────────────────────────
// 普通卡：front 认识(e)/不认识(w) → answer(绿/红) 二级评分（立即提交 FSRS）→
//   settled 确认态（颜色=首判+评分）：认识→继续(3) 绿「记住了」/
//   认识→误记(1)、不认识→回忆模糊(2) 黄「还需巩固」/ 不认识→继续(1) 红「没记住」
//   →「下一个」；只有 不认识→继续(1) 且造句开 →「去造句」先进造句面板
// 拼写卡（上次 Again 的困难词）：直接拼写；拼对=Good 绿，拼错选 想起来了(2)=黄 / 完全忘了(1)=红，不触发造句

function LearnSession({ bookId }: { bookId: number }) {
  const q = useFeedQueue(bookId);
  const settingsQuery = useQuery({
    queryKey: ["settings"],
    queryFn: settingsApi.get,
    staleTime: 60_000,
    retry: 1,
  });
  const settings = settingsQuery.data;

  // 行为值走 ref（避免 hydration 差异），UI 开关在打开面板时同步
  const autoSpeakRef = useRef(loadAutoSpeak());
  const [autoSpeak, setAutoSpeak] = useState(true);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [onboardStep, setOnboardStep] = useState<number | null>(null);
  const [phase, setPhase] = useState<CardPhase>("front");
  const [judgement, setJudgement] = useState<FirstJudgement>("unknown");
  const [settledRating, setSettledRating] = useState<number | null>(null);
  const [spellInput, setSpellInput] = useState("");
  const [spellChecked, setSpellChecked] = useState<"correct" | "wrong" | null>(null);
  const [spellSettled, setSpellSettled] = useState<number | null>(null);
  const [spellTries, setSpellTries] = useState(1);
  const [sentenceFor, setSentenceFor] = useState<FeedCard | null>(null);
  const spellInputRef = useRef<HTMLInputElement>(null);
  // 当前卡片展示时刻：评分时计算复习耗时（推荐记忆率计算需要）
  const cardShownAtRef = useRef<number>(0);

  const sentenceEnabled = (settings?.sentence_mode ?? true) && (settings?.llm_available ?? false);
  const showPhonetic = settings?.show_phonetic ?? true;

  const card = q.cards[q.currentIndex];
  const nextCard = q.cards[q.currentIndex + 1];

  // 换卡即重置计时（评分时计算本次复习耗时）
  useEffect(() => {
    cardShownAtRef.current = Date.now();
  }, [card?.card_id]);

  const goNext = useCallback(() => {
    setPhase("front");
    setSettledRating(null);
    setSpellInput("");
    setSpellChecked(null);
    setSpellSettled(null);
    setSpellTries(1);
    setSentenceFor(null);
    q.next();
    if (autoSpeakRef.current && nextCard && !nextCard.spell)
      speakWord(nextCard.headword);
  }, [q, nextCard]);

  // 二级评分 → 先提交 FSRS，进入 settled 确认态（2~3 黄 / 1 红）
  const rate = useCallback(
    (rating: number) => {
      if (!card) return;
      const durationMs = Date.now() - cardShownAtRef.current;
      q.score(rating, card.spell ? 2 : 0, durationMs > 0 ? durationMs : undefined);
      if (card.spell) {
        setSpellSettled(rating);
      } else {
        setSettledRating(rating);
        setPhase("settled");
      }
    },
    [card, q]
  );

  // settled 的「下一个」：只有 不认识→继续(1) 且造句开 → 先造句；其余直接下一张
  const proceedAfterSettled = useCallback(() => {
    if (
      sentenceFor == null &&
      card &&
      !card.spell &&
      judgement === "unknown" &&
      settledRating === 1 &&
      sentenceEnabled
    ) {
      setSentenceFor(card);
      return;
    }
    goNext();
  }, [sentenceFor, card, judgement, settledRating, sentenceEnabled, goNext]);

  const checkSpell = useCallback(
    (value?: string) => {
      if (!card || spellChecked) return;
      const v = value ?? spellInput;
      const ok = checkSpelling(v, card);
      if (ok) {
        setSpellChecked("correct");
        // 首拼对 = Good；重拼后拼对 = Hard（看过答案再拼出，记忆仍偏弱）
        rate(spellTries === 1 ? 3 : 2);
      } else {
        setSpellChecked("wrong");
        speakWord(card.headword);
      }
    },
    [card, spellInput, spellChecked, spellTries, rate]
  );

  // 拼错 → 直接重拼直到正确：清空输入回到槽位，尝试次数 +1
  const retrySpell = useCallback(() => {
    setSpellChecked(null);
    setSpellInput("");
    setSpellTries((n) => n + 1);
  }, []);

  // 拼错反馈停留片刻后自动回到输入（也可回车/空格立即重拼）
  useEffect(() => {
    if (spellChecked !== "wrong") return;
    const t = setTimeout(retrySpell, 1600);
    return () => clearTimeout(t);
  }, [spellChecked, retrySpell]);

  const patchSettings = useCallback(
    (data: Partial<Omit<Settings, "llm_available">>) => {
      void settingsApi.update(data).catch(() => {});
    },
    []
  );

  const changeAutoSpeak = useCallback((v: boolean) => {
    autoSpeakRef.current = v;
    setAutoSpeak(v);
    try {
      window.localStorage.setItem(AUTO_SPEAK_KEY, v ? "1" : "0");
    } catch {
      // 忽略存储失败
    }
  }, []);

  const openSettings = useCallback(() => {
    setAutoSpeak(autoSpeakRef.current);
    setSettingsOpen(true);
  }, []);

  // 首次进入学习会话：无 wordtide:onboarded 标记则展示引导
  useEffect(() => {
    if (typeof window === "undefined") return;
    void (async () => {
      try {
        if (window.localStorage.getItem("wordtide:onboarded") !== "1") {
          setOnboardStep(0);
        }
      } catch {
        // 存储不可用时静默跳过引导
      }
    })();
  }, []);

  const finishOnboard = useCallback(() => {
    setOnboardStep(null);
    try {
      window.localStorage.setItem("wordtide:onboarded", "1");
    } catch {
      // 忽略存储失败
    }
  }, []);

  // 首卡自动发音（进入会话时一次）
  const spokeFirstRef = useRef(false);
  useEffect(() => {
    if (spokeFirstRef.current || !card || card.spell) return;
    spokeFirstRef.current = true;
    if (autoSpeakRef.current) speakWord(card.headword);
  }, [card]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (onboardStep != null) return; // 引导遮罩打开时，学习快捷键全部让位
      if (sidebarOpen || settingsOpen) {
        if (e.key === "Escape") {
          setSidebarOpen(false);
          setSettingsOpen(false);
        }
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (sentenceFor) return; // 造句面板自己的键盘逻辑接管
      if (e.key === "ArrowLeft") {
        // 回退：settled → answer → front → 上一张
        if (card?.spell) {
          if (spellSettled != null) setSpellSettled(null);
          else if (spellChecked) setSpellChecked(null);
          else q.goBack();
        } else if (phase === "settled") {
          setPhase("answer");
          setSettledRating(null);
        } else if (phase === "answer") {
          setPhase("front");
        } else q.goBack();
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        if (card) speakWord(card.headword);
        return;
      }
      if (card?.spell) {
        if (spellSettled != null) {
          if (e.key === " ") {
            e.preventDefault();
            proceedAfterSettled();
          }
        } else if (spellChecked === "correct") {
          if (e.key === " ") {
            e.preventDefault();
            proceedAfterSettled();
          }
        } else if (spellChecked === "wrong") {
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            retrySpell(); // 拼错不评分，直接重拼直到正确
          }
        }
        return;
      }
      if (phase === "front") {
        if (e.key === "e" || e.key === "E") {
          setJudgement("known");
          setPhase("answer");
        } else if (e.key === "w" || e.key === "W") {
          setJudgement("unknown");
          setPhase("answer");
        }
      } else if (phase === "answer") {
        if (judgement === "known") {
          if (e.key === "w" || e.key === "W") rate(1);
          else if (e.key === " ") {
            e.preventDefault();
            rate(3);
          }
        } else {
          if (e.key === "e" || e.key === "E") rate(2);
          else if (e.key === " ") {
            e.preventDefault();
            rate(1);
          }
        }
      } else if (phase === "settled") {
        if (e.key === " ") {
          e.preventDefault();
          proceedAfterSettled();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    sidebarOpen,
    settingsOpen,
    onboardStep,
    phase,
    judgement,
    spellChecked,
    spellSettled,
    card,
    rate,
    proceedAfterSettled,
    retrySpell,
    q,
    sentenceFor,
  ]);

  if (q.loading) return <LoadingScreen />;
  if (q.loadError) return <LoadError onRetry={q.retryLoad} />;
  if (q.cards.length === 0) {
    // 无限推送下空批只剩一种情况：词书本身没有可学单词
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-16 text-center">
        <BookOpen className="size-8 text-muted-foreground" />
        <p className="text-lg font-semibold tracking-tight">
          这本词书没有可学的单词
        </p>
        <p className="text-sm text-muted-foreground">
          导入词表或切换到其他词书，学习流会一直推送下去
        </p>
        <Link
          href="/wordbooks"
          className="mt-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          去词书管理
        </Link>
      </div>
    );
  }
  if (q.waitingNext) {
    if (q.prefetchError) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
          <p className="text-sm text-destructive">加载下一批卡片失败</p>
          <button
            type="button"
            onClick={q.retryPrefetch}
            className="rounded-lg border px-4 py-2 text-sm font-medium transition-colors hover:bg-muted"
          >
            重试
          </button>
        </div>
      );
    }
    return <LoadingScreen />;
  }

  const nextLabel =
    card && !card.spell && judgement === "unknown" && settledRating === 1 && sentenceEnabled
      ? "去造句"
      : "下一个";

  // 拼写题：首字母作为固定提示（单词长度 ≥2 时），其余字母由用户补齐
  const spellHintLen = card && card.headword.length >= 2 ? 1 : 0;
  const spellRest = card ? card.headword.length - spellHintLen : 0;
  const spellFullInput = card
    ? card.headword.slice(0, spellHintLen) + spellInput
    : "";

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 pb-10">
      {/* 工具行：统计 | 侧边栏/设置 */}
      <div className="flex items-center justify-between py-3">
        <p className="text-xs text-muted-foreground">
          新学 <span className="font-semibold text-foreground">{q.sessionStats.new}</span>
          {" · "}复习{" "}
          <span className="font-semibold text-foreground">{q.sessionStats.review}</span>
          {" · "}待复习 {q.queueInfo?.due_remaining ?? "—"} · 新词{" "}
          {q.queueInfo?.new_remaining ?? "—"}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            aria-label="学习历史"
            onClick={() => setSidebarOpen(true)}
            className={iconBtn}
          >
            <History className="size-4" />
          </button>
          <button
            type="button"
            aria-label="设置"
            onClick={openSettings}
            className={iconBtn}
          >
            <Settings2 className="size-4" />
          </button>
        </div>
      </div>

      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <SettingsPanel
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        autoSpeak={autoSpeak}
        onPatch={patchSettings}
        onAutoSpeakChange={changeAutoSpeak}
      />

      <AnimatePresence>
        {onboardStep != null && <OnboardingOverlay onDone={finishOnboard} />}
      </AnimatePresence>

      {/* 主区 */}
      <main className="flex flex-1 flex-col items-center justify-center">
        <AnimatePresence mode="wait">
          {sentenceFor ? (
            <motion.div
              key="sentence"
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -16 }}
              transition={{ duration: 0.28, ease: "easeOut" }}
              className="w-full rounded-lg border bg-card p-8"
            >
              <SentencePanel card={sentenceFor} onDone={goNext} />
            </motion.div>
          ) : card?.spell ? (
            <motion.div
              key={`spell-${card.card_id}`}
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -16 }}
              transition={{ duration: 0.28, ease: "easeOut" }}
              className="w-full rounded-lg border bg-card p-8"
            >
              <p className="text-center text-xs font-medium text-primary">
                拼写强化 · 上次的困难词
              </p>

              <AnimatePresence mode="wait" initial={false}>
                {spellChecked == null ? (
                  <motion.div
                    key="spell-input"
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -12 }}
                    transition={{ duration: 0.22, ease: "easeOut" }}
                    className="mt-4 flex min-h-[280px] flex-col"
                  >
                    <div className="space-y-1.5 text-center">
                      <DefinitionBlock
                        senses={card.senses}
                        definitionCn={card.definition_cn}
                        fallback="（该词暂无释义，凭记忆拼写）"
                      />
                    </div>

                    {/* 遮罩区即输入区：首字母提示 + 逐字母槽位，隐藏 input 接管键盘 */}
                    <div
                      className="relative mt-10 flex min-h-[3.5rem] cursor-text items-center justify-center gap-[0.3em] font-mono text-4xl font-bold sm:text-5xl"
                      onClick={() => spellInputRef.current?.focus()}
                    >
                      {card.headword.slice(0, spellHintLen).split("").map((ch, i) =>
                        ch === " " ? (
                          <span key={`hint-${i}`} className="w-[0.6em]" />
                        ) : (
                          <span key={`hint-${i}`} className="text-muted-foreground/60">
                            {ch}
                          </span>
                        )
                      )}
                      {card.headword.slice(spellHintLen).split("").map((ch, i) => {
                        if (ch === " ")
                          return (
                            <Fragment key={`t-${i}`}>
                              {i === spellInput.length && i < spellRest && <SpellCaret />}
                              <span className="w-[0.6em]" />
                            </Fragment>
                          );
                        const typed = spellInput[i];
                        return (
                          <Fragment key={`t-${i}`}>
                            {i === spellInput.length && i < spellRest && <SpellCaret />}
                            <motion.span
                              key={`${i}-${typed ?? "_"}`}
                              initial={{ opacity: 0, y: 10, scale: 0.7 }}
                              animate={{ opacity: 1, y: 0, scale: 1 }}
                              transition={{ type: "spring", stiffness: 480, damping: 26 }}
                              className={
                                typed ? "text-foreground" : "text-muted-foreground/40"
                              }
                            >
                              {typed ?? "_"}
                            </motion.span>
                          </Fragment>
                        );
                      })}
                      <input
                        ref={spellInputRef}
                        autoFocus
                        value={spellInput}
                        maxLength={spellRest}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setSpellInput(raw);
                          if (raw.length >= spellRest) {
                            checkSpell(card.headword.slice(0, spellHintLen) + raw);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            if (spellInput) {
                              checkSpell(
                                card.headword.slice(0, spellHintLen) + spellInput
                              );
                            }
                          } else if (e.key === "Tab") {
                            e.preventDefault();
                            speakWord(card.headword);
                          }
                        }}
                        aria-label="拼写输入"
                        autoComplete="off"
                        autoCapitalize="off"
                        autoCorrect="off"
                        spellCheck={false}
                        className="absolute inset-0 h-full w-full cursor-text opacity-0"
                      />
                    </div>
                    <p className="mt-5 text-center text-xs text-muted-foreground/70">
                      {spellTries > 1 && (
                        <span className="font-medium text-amber-600 dark:text-amber-400">
                          第 {spellTries} 次尝试 ·{" "}
                        </span>
                      )}
                      {spellHintLen > 0 && "首字母已给出 · "}
                      拼完自动确认 · Tab 发音
                    </p>
                  </motion.div>
                ) : (
                  <motion.div
                    key="spell-result"
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -12 }}
                    transition={{ duration: 0.22, ease: "easeOut" }}
                    className="mt-4 flex min-h-[280px] flex-col"
                  >
                    <div className="text-center">
                      <h2 className="flex min-h-[1.25em] flex-wrap items-center justify-center gap-[0.05em] font-display text-4xl font-medium tracking-tight sm:text-5xl">
                        {card.headword.split("").map((ch, i) => {
                          if (ch === " ") return <span key={i} className="w-[0.5em]" />;
                          const settled =
                            spellSettled != null
                              ? spellSettled >= 3
                                ? "text-green-600 dark:text-green-400"
                                : spellSettled === 2
                                  ? "text-amber-500 dark:text-amber-400"
                                  : "text-red-500 dark:text-red-400"
                              : null;
                          // 出错时只标红写错的字母，其余保持默认色
                          const wrong =
                            spellChecked === "wrong" &&
                            spellSettled == null &&
                            (spellFullInput[i] ?? "").toLowerCase() !== ch.toLowerCase();
                          const cls =
                            settled ??
                            (wrong
                              ? "text-red-500 dark:text-red-400"
                              : spellChecked === "correct"
                                ? "text-green-600 dark:text-green-400"
                                : "text-foreground");
                          return (
                            <motion.span
                              key={i}
                              initial={{ opacity: 0, y: 12 }}
                              animate={
                                wrong
                                  ? { opacity: 1, y: 0, x: [0, -5, 5, -3, 3, 0] }
                                  : { opacity: 1, y: 0 }
                              }
                              transition={{
                                delay: i * 0.035,
                                duration: wrong ? 0.45 : 0.22,
                                ease: "easeOut",
                              }}
                              className={`${cls} transition-colors`}
                            >
                              {ch}
                            </motion.span>
                          );
                        })}
                      </h2>
                      <motion.p
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.15, duration: 0.22, ease: "easeOut" }}
                        className={`mt-2 text-sm font-medium ${
                          spellChecked === "correct"
                            ? "text-green-600 dark:text-green-400"
                            : "text-red-500 dark:text-red-400"
                        }`}
                      >
                        {spellChecked === "correct"
                          ? spellTries > 1
                            ? `重拼后拼对了（第 ${spellTries} 次）`
                            : "拼写正确，记住了"
                          : `拼错了（你输入的是 ${spellFullInput.trim() || "空"}）· 再拼一次`}
                      </motion.p>
                      {card.phonetic && (
                        <p className="mt-1 text-sm text-muted-foreground">
                          {card.phonetic}
                        </p>
                      )}
                    </div>

                    <div className="mt-5 space-y-1.5 text-center">
                      <DefinitionBlock
                        senses={card.senses}
                        definitionCn={card.definition_cn}
                        fallback={null}
                      />
                    </div>

                    <div className="mt-auto flex gap-3 pt-8">
                      {spellChecked === "wrong" ? (
                        <motion.button
                          type="button"
                          onClick={retrySpell}
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: [0.75, 1, 0.75] }}
                          transition={{
                            opacity: { duration: 1.4, repeat: Infinity, ease: "easeInOut" },
                            y: { duration: 0.2, ease: "easeOut" },
                          }}
                          className="flex w-full items-center justify-center gap-2 rounded-md border border-red-200 bg-red-50 py-3 text-base font-semibold text-red-600 transition-colors hover:bg-red-100 dark:border-red-500/30 dark:bg-red-500/10 dark:hover:bg-red-500/20"
                        >
                          <RotateCcw className="size-4" />
                          马上重拼，直到拼对 <span className="text-sm font-normal opacity-70">(回车)</span>
                        </motion.button>
                      ) : (
                        <button type="button" onClick={proceedAfterSettled} className={primaryBtn}>
                          {nextLabel} <span className="text-sm font-normal opacity-70">(空格)</span>
                        </button>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          ) : (
            card && (
              <motion.div
                key={card.card_id}
                initial={{ opacity: 0, y: 24 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
                transition={{ duration: 0.28, ease: "easeOut" }}
                className="w-full rounded-lg border bg-card p-8"
              >
                <StudyCard
                  card={card}
                  phase={phase}
                  judgement={judgement}
                  settledRating={settledRating}
                  showPhonetic={showPhonetic}
                />

                <div className="mt-10 flex gap-3">
                  {phase === "front" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setJudgement("unknown");
                          setPhase("answer");
                        }}
                        className={secondaryBtn}
                      >
                        不认识 <span className="text-sm font-normal opacity-70">(w)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setJudgement("known");
                          setPhase("answer");
                        }}
                        className={primaryBtn}
                      >
                        认识 <span className="text-sm font-normal opacity-70">(e)</span>
                      </button>
                    </>
                  ) : phase === "answer" ? (
                    judgement === "known" ? (
                      <>
                        <button type="button" onClick={() => rate(1)} className={secondaryBtn}>
                          误记/遗漏 <span className="text-sm font-normal opacity-70">(w)</span>
                        </button>
                        <button type="button" onClick={() => rate(3)} className={primaryBtn}>
                          继续 <span className="text-sm font-normal opacity-70">(空格)</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <button type="button" onClick={() => rate(2)} className={secondaryBtn}>
                          回忆模糊 <span className="text-sm font-normal opacity-70">(e)</span>
                        </button>
                        <button type="button" onClick={() => rate(1)} className={primaryBtn}>
                          继续 <span className="text-sm font-normal opacity-70">(空格)</span>
                        </button>
                      </>
                    )
                  ) : (
                    <button type="button" onClick={proceedAfterSettled} className={primaryBtn}>
                      {nextLabel} <span className="text-sm font-normal opacity-70">(空格)</span>
                    </button>
                  )}
                </div>
              </motion.div>
            )
          )}
        </AnimatePresence>
      </main>
    </div>
  );
}

// ── 浏览模式：按词序翻阅，不评分 ───────────────────────

const BROWSE_PAGE_SIZE = 50;

function BrowseSession({ bookId }: { bookId: number }) {
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Word[]>([]);
  const [total, setTotal] = useState(0);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(
    async (p: number) => {
      try {
        const res = await wordbooksApi.words(bookId, p, BROWSE_PAGE_SIZE);
        setItems(res.items);
        setTotal(res.total);
        setPage(p);
        setIndex(0);
        setError(false);
      } catch {
        setError(true);
      } finally {
        setLoading(false);
      }
    },
    [bookId]
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await wordbooksApi.words(bookId, 1, BROWSE_PAGE_SIZE);
        if (cancelled) return;
        setItems(res.items);
        setTotal(res.total);
        setError(false);
      } catch {
        if (!cancelled) setError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bookId]);

  const globalIndex = (page - 1) * BROWSE_PAGE_SIZE + index + 1;
  const word = items[index];
  const hasPrev = globalIndex > 1;
  const hasNext = globalIndex < total;

  const goPrev = useCallback(() => {
    if (index > 0) setIndex((i) => i - 1);
    else if (page > 1) {
      setLoading(true);
      void load(page - 1).then(() => setIndex(BROWSE_PAGE_SIZE - 1));
    }
  }, [index, page, load]);

  const goNext = useCallback(() => {
    if (index < items.length - 1) setIndex((i) => i + 1);
    else if (hasNext) {
      setLoading(true);
      void load(page + 1);
    }
  }, [index, items.length, hasNext, page, load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }
      if (e.key === "ArrowRight") goNext();
      else if (e.key === "ArrowLeft") goPrev();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goNext, goPrev]);

  if (loading && items.length === 0) {
    return error ? <LoadError onRetry={() => void load(1)} /> : <LoadingScreen />;
  }

  if (total === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-16 text-center">
        <BookOpen className="size-8 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">这本词书还是空的</p>
        <Link
          href="/wordbooks"
          className="mt-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          去导入单词
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 pb-10">
      <p className="py-3 text-xs text-muted-foreground">
        第 <span className="font-semibold text-foreground">{globalIndex}</span> /{" "}
        {total} 词（← → 翻页，不评分）
      </p>

      <main className="flex flex-1 flex-col items-center justify-center">
        <AnimatePresence mode="wait">
          {word && (
            <motion.div
              key={word.id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -16 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              className="flex min-h-[320px] w-full flex-col rounded-lg border bg-card p-8 text-center"
            >
              <div className="flex items-center justify-center gap-3">
                <h2 className="font-display text-4xl font-medium tracking-tight sm:text-5xl">
                  {word.headword}
                </h2>
                {word.phonetic && (
                  <span className="text-sm text-muted-foreground">{word.phonetic}</span>
                )}
              </div>
              <div className="mt-6 space-y-1.5">
                <DefinitionBlock
                  senses={word.senses}
                  definitionCn={word.definition_cn}
                  fallback="（暂无释义）"
                />
              </div>
              {(word.example_en || word.example_cn) && (
                <div className="mt-5 space-y-1 rounded-lg border-l-2 border-muted pl-4 text-left">
                  {word.example_en && (
                    <p className="text-sm italic text-foreground/90">{word.example_en}</p>
                  )}
                  {word.example_cn && (
                    <p className="text-xs text-muted-foreground">{word.example_cn}</p>
                  )}
                </div>
              )}
              {loading && (
                <p className="mt-auto flex items-center justify-center gap-2 pt-6 text-xs text-muted-foreground">
                  <Loader2 className="size-3 animate-spin" />
                  正在加载…
                </p>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      <div className="mt-8 flex gap-3">
        <button
          type="button"
          onClick={goPrev}
          disabled={!hasPrev}
          className={`${secondaryBtn} flex items-center justify-center gap-1 disabled:opacity-40`}
        >
          <ChevronLeft className="size-5" />
          上一个
        </button>
        <button
          type="button"
          onClick={goNext}
          disabled={!hasNext}
          className={`${primaryBtn} flex items-center justify-center gap-1 disabled:opacity-40`}
        >
          下一个
          <ChevronRight className="size-5" />
        </button>
      </div>
    </div>
  );
}

// ── 页面入口 ───────────────────────────────────────────

export default function StudyPage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <StudySession />
    </Suspense>
  );
}

function StudySession() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
      })
  );
  return (
    <QueryClientProvider client={queryClient}>
      <StudyInner />
    </QueryClientProvider>
  );
}

function StudyInner() {
  const searchParams = useSearchParams();
  const bookParam = searchParams.get("book");
  const modeParam = searchParams.get("mode") ?? "learn";
  const mode: StudyMode = isStudyMode(modeParam) ? modeParam : "learn";

  const parsedBook = Number(bookParam);
  const hasBookParam = bookParam != null && Number.isFinite(parsedBook);

  const bookQuery = useQuery({
    queryKey: ["current-wordbook"],
    queryFn: getCurrentWordbook,
    enabled: !hasBookParam,
    staleTime: Infinity,
  });

  const bookId = hasBookParam ? parsedBook : (bookQuery.data?.id ?? null);

  const body = useMemo(() => {
    if (bookId == null) return null;
    if (mode === "browse")
      return <BrowseSession key={`browse:${bookId}`} bookId={bookId} />;
    return <LearnSession key={`learn:${bookId}`} bookId={bookId} />;
  }, [bookId, mode]);

  if (body != null) return <>{body}</>;

  if (bookQuery.isLoading) return <LoadingScreen />;
  const noCurrent =
    bookQuery.error instanceof Error &&
    bookQuery.error.message === "No current wordbook";
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-16 text-center">
      {noCurrent ? (
        <>
          <p className="text-lg font-semibold tracking-tight">还没有选择词书</p>
          <p className="text-sm text-muted-foreground">
            先去词书管理选择一本当前词书，再开始学习
          </p>
          <Link
            href="/wordbooks"
            className="mt-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            去选择词书
          </Link>
        </>
      ) : (
        <LoadError onRetry={() => void bookQuery.refetch()} />
      )}
    </div>
  );
}

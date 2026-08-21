"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  CheckCircle2,
  Loader2,
  RotateCcw,
  Sparkles,
  XCircle,
} from "lucide-react";
import { DefinitionBlock } from "@/components/DefinitionBlock";
import { SentencePanel } from "@/components/SentencePanel";
import {
  getCurrentWordbook,
  spellApi,
  type FeedCard,
  type SpellSessionItem,
} from "@/lib/api";

type Phase = "configure" | "answer" | "result";

interface SpellResult {
  wordId: number;
  headword: string;
  correct: boolean;
}

const LIMIT_OPTIONS = [10, 20, 50];

const primaryBtn =
  "flex-1 rounded-xl bg-primary py-3 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90 active:translate-y-px disabled:opacity-40";
const secondaryBtn =
  "flex-1 rounded-xl border py-3 text-base font-semibold transition-colors hover:bg-muted active:translate-y-px disabled:opacity-40";

// 把拼写错词（SpellSessionItem）适配成 SentencePanel 需要的 FeedCard
function toFeedCard(item: SpellSessionItem): FeedCard {
  return {
    card_id: item.card_id ?? 0,
    word_id: item.word_id,
    headword: item.headword,
    phonetic: item.phonetic,
    definition_cn: item.definition_cn,
    senses: item.senses,
    example_en: item.example_en,
    example_cn: item.example_cn,
    variants: item.variants,
    is_new: false,
    early_review: false,
    spell: true,
    fsrs: { difficulty: 0, stability: 0, reps: 0, lapses: 0, retrievability: 0, state: 0 },
  };
}

function LoadingScreen() {
  return (
    <div
      suppressHydrationWarning
      className="flex min-h-[60vh] flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
    >
      <Loader2 className="size-4 animate-spin" />
      加载中…
    </div>
  );
}

function SpellInner() {
  const searchParams = useSearchParams();
  const bookParam = searchParams.get("book");
  const parsedBook = Number(bookParam);
  const hasBookParam = bookParam != null && Number.isFinite(parsedBook);

  const bookQuery = useQuery({
    queryKey: ["current-wordbook"],
    queryFn: getCurrentWordbook,
    enabled: !hasBookParam,
    staleTime: Infinity,
  });
  const bookId = hasBookParam ? parsedBook : (bookQuery.data?.id ?? null);

  const [phase, setPhase] = useState<Phase>("configure");
  const [limit, setLimit] = useState(10);
  const [writeback, setWriteback] = useState(false);
  const [items, setItems] = useState<SpellSessionItem[]>([]);
  const [queueIndex, setQueueIndex] = useState(0);
  const [input, setInput] = useState("");
  const [feedback, setFeedback] = useState<"correct" | "wrong" | null>(null);
  const [results, setResults] = useState<SpellResult[]>([]);
  const [wrongItems, setWrongItems] = useState<SpellSessionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // 错词造句：逐词打开 SentencePanel
  const [sentenceMode, setSentenceMode] = useState(false);
  const [sentenceIdx, setSentenceIdx] = useState(0);

  const startTest = useCallback(async () => {
    if (bookId == null) return;
    setLoading(true);
    setError(false);
    try {
      const res = await spellApi.session(bookId, limit);
      setItems(res.items);
      setQueueIndex(0);
      setInput("");
      setFeedback(null);
      setResults([]);
      setWrongItems([]);
      setPhase("answer");
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [bookId, limit]);

  const retestWrong = useCallback(() => {
    if (wrongItems.length === 0) return;
    setItems(wrongItems);
    setQueueIndex(0);
    setInput("");
    setFeedback(null);
    setResults([]);
    setPhase("answer");
  }, [wrongItems]);

  // 错词造句：完成当前词后进入下一个错词，全部完成则退出造句
  const handleSentenceDone = useCallback(() => {
    if (sentenceIdx + 1 < wrongItems.length) {
      setSentenceIdx((i) => i + 1);
    } else {
      setSentenceMode(false);
      setSentenceIdx(0);
    }
  }, [sentenceIdx, wrongItems.length]);

  const submit = useCallback(async () => {
    const item = items[queueIndex];
    if (!item) return;
    const answer = input.trim();
    if (!answer) return;
    try {
      const res = await spellApi.check(item.word_id, answer, writeback);
      if (res.correct) {
        if (feedback !== "wrong") {
          setResults((prev) => [
            ...prev,
            { wordId: item.word_id, headword: item.headword, correct: true },
          ]);
        }
        setFeedback("correct");
      } else {
        if (feedback !== "wrong") {
          setResults((prev) => [
            ...prev,
            { wordId: item.word_id, headword: item.headword, correct: false },
          ]);
          setWrongItems((prev) =>
            prev.some((w) => w.word_id === item.word_id) ? prev : [...prev, item]
          );
        }
        setFeedback("wrong");
        setInput("");
      }
    } catch {
      setError(true);
    }
  }, [items, queueIndex, input, writeback, feedback]);

  const next = useCallback(() => {
    if (queueIndex + 1 < items.length) {
      setQueueIndex((i) => i + 1);
      setInput("");
      setFeedback(null);
      inputRef.current?.focus();
    } else {
      setPhase("result");
    }
  }, [items.length, queueIndex]);

  // 答对后空格/回车可进入下一题
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (phase !== "answer" || feedback !== "correct") return;
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        next();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, feedback, next]);

  if (bookId == null) {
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
              先去词书管理选择一本当前词书，再开始拼写测试
            </p>
            <Link
              href="/wordbooks"
              className="mt-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              去选择词书
            </Link>
          </>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <p className="text-sm text-destructive">加载词书失败，请确认后端服务已启动</p>
            <button
              type="button"
              onClick={() => void bookQuery.refetch()}
              className="rounded-lg border px-4 py-2 text-sm font-medium transition-colors hover:bg-muted"
            >
              重试
            </button>
          </div>
        )}
      </div>
    );
  }

  if (phase === "configure") {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 pb-10">
        <div className="flex items-center justify-between py-3">
          <p className="text-xs text-muted-foreground">拼写测试 · 配置</p>
          <Link href="/" className="text-xs text-muted-foreground transition-colors hover:text-foreground">
            返回首页
          </Link>
        </div>

        <main className="flex flex-1 flex-col items-center justify-center">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, ease: "easeOut" }}
            className="w-full rounded-2xl border bg-card p-8 shadow-sm"
          >
            <div className="flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-400">
                <Sparkles className="size-5" />
              </div>
              <div>
                <h1 className="text-xl font-bold tracking-tight">拼写测试</h1>
                <p className="text-xs text-muted-foreground">
                  看中文释义拼英文，已学词优先出题
                </p>
              </div>
            </div>

            {error && (
              <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400">
                出题失败，请确认后端服务已启动
              </p>
            )}

            <div className="mt-6">
              <p className="text-sm font-medium">题量</p>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {LIMIT_OPTIONS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setLimit(n)}
                    className={`rounded-xl border py-2.5 text-sm font-semibold transition-colors ${
                      limit === n
                        ? "border-primary bg-primary text-primary-foreground"
                        : "hover:bg-muted"
                    }`}
                  >
                    {n} 题
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-6 flex items-center justify-between rounded-xl border px-4 py-3">
              <div>
                <p className="text-sm font-medium">写回复习计划</p>
                <p className="text-xs text-muted-foreground">
                  开启后：拼对=Good / 拼错=Again，计入 FSRS
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={writeback}
                onClick={() => setWriteback((v) => !v)}
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                  writeback ? "bg-primary" : "bg-muted"
                }`}
              >
                <span
                  className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${
                    writeback ? "left-[22px]" : "left-0.5"
                  }`}
                />
              </button>
            </div>

            <button
              type="button"
              onClick={() => void startTest()}
              disabled={loading}
              className={`${primaryBtn} mt-6 flex items-center justify-center gap-2`}
            >
              {loading && <Loader2 className="size-4 animate-spin" />}
              开始测试
            </button>
          </motion.div>
        </main>
      </div>
    );
  }

  if (phase === "answer") {
    const item = items[queueIndex];
    if (!item) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-16 text-center">
          <p className="text-lg font-semibold tracking-tight">这本词书没有可测的单词</p>
          <p className="text-sm text-muted-foreground">导入单词后即可开始拼写测试</p>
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
        <div className="flex items-center justify-between py-3">
          <p className="text-xs text-muted-foreground">
            第 <span className="font-semibold text-foreground">{queueIndex + 1}</span> /{" "}
            {items.length} 题
          </p>
          <button
            type="button"
            onClick={() => setPhase("configure")}
            className="text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            退出测试
          </button>
        </div>

        <main className="flex flex-1 flex-col items-center justify-center">
          <AnimatePresence mode="wait">
            <motion.div
              key={item.word_id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -16 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              className="w-full rounded-2xl border bg-card p-8 shadow-sm"
            >
              <div className="space-y-1.5 text-center">
                <DefinitionBlock
                  senses={item.senses}
                  definitionCn={item.definition_cn}
                  fallback="（该词暂无释义，凭记忆拼写）"
                />
                {item.phonetic && (
                  <p className="text-sm text-muted-foreground">{item.phonetic}</p>
                )}
              </div>

              <div className="mt-8">
                <input
                  ref={inputRef}
                  autoFocus
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (feedback === "correct") next();
                      else void submit();
                    }
                  }}
                  placeholder="输入英文单词…"
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  disabled={feedback === "correct"}
                  className={`w-full rounded-xl border bg-background px-4 py-3 text-center font-mono text-2xl font-bold tracking-wide outline-none transition-colors placeholder:text-base placeholder:font-normal placeholder:text-muted-foreground/50 focus:border-primary ${
                    feedback === "correct"
                      ? "border-green-500 text-green-600"
                      : feedback === "wrong"
                        ? "border-red-500 text-red-500"
                        : "border-input"
                  }`}
                />
              </div>

              <AnimatePresence mode="wait" initial={false}>
                {feedback && (
                  <motion.div
                    key={feedback}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.2, ease: "easeOut" }}
                    className="mt-4 flex items-center justify-center gap-2 text-center"
                  >
                    {feedback === "correct" ? (
                      <>
                        <CheckCircle2 className="size-5 text-green-600" />
                        <p className="text-sm font-medium text-green-600">拼写正确</p>
                      </>
                    ) : (
                      <>
                        <XCircle className="size-5 text-red-500" />
                        <p className="text-sm font-medium text-red-500">
                          拼错了 · 正确答案是{" "}
                          <span className="font-mono font-bold">{item.headword}</span>
                          {" · 请重新拼写"}
                        </p>
                      </>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="mt-8 flex gap-3">
                {feedback === "correct" ? (
                  <button type="button" onClick={next} className={primaryBtn}>
                    下一个 <span className="text-sm font-normal opacity-70">(回车/空格)</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void submit()}
                    disabled={!input.trim()}
                    className={`${primaryBtn} flex items-center justify-center gap-2`}
                  >
                    {feedback === "wrong" && <RotateCcw className="size-4" />}
                    {feedback === "wrong" ? "重新拼写" : "提交"} <span className="text-sm font-normal opacity-70">(回车)</span>
                  </button>
                )}
              </div>
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    );
  }

  // result
  const correctCount = results.filter((r) => r.correct).length;
  const accuracy =
    results.length > 0 ? Math.round((correctCount / results.length) * 100) : 0;

  // 错词造句：逐词打开 SentencePanel
  if (sentenceMode && wrongItems[sentenceIdx]) {
    const card = toFeedCard(wrongItems[sentenceIdx]);
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 pb-10">
        <div className="flex items-center justify-between py-3">
          <p className="text-xs text-muted-foreground">
            错词造句 · 第 <span className="font-semibold text-foreground">{sentenceIdx + 1}</span> /{" "}
            {wrongItems.length}
          </p>
          <button
            type="button"
            onClick={() => {
              setSentenceMode(false);
              setSentenceIdx(0);
            }}
            className="text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            退出造句
          </button>
        </div>

        <main className="flex flex-1 flex-col items-center justify-center">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, ease: "easeOut" }}
            className="w-full rounded-2xl border bg-card p-8 shadow-sm"
          >
            <SentencePanel card={card} onDone={handleSentenceDone} />
          </motion.div>
        </main>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 pb-10">
      <div className="flex items-center justify-between py-3">
        <p className="text-xs text-muted-foreground">拼写测试 · 结算</p>
        <Link href="/" className="text-xs text-muted-foreground transition-colors hover:text-foreground">
          返回首页
        </Link>
      </div>

      <main className="flex flex-1 flex-col items-center justify-center">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: "easeOut" }}
          className="w-full rounded-2xl border bg-card p-8 shadow-sm"
        >
          <div className="text-center">
            <p className="text-sm text-muted-foreground">正确率</p>
            <p
              className={`mt-1 text-5xl font-bold tracking-tight ${
                accuracy >= 80
                  ? "text-green-600"
                  : accuracy >= 50
                    ? "text-amber-500"
                    : "text-red-500"
              }`}
            >
              {accuracy}%
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              共 {results.length} 题 · 答对 {correctCount} · 答错 {results.length - correctCount}
            </p>
          </div>

          {wrongItems.length > 0 && (
            <div className="mt-6">
              <p className="text-sm font-medium">错词回顾</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {wrongItems.map((w) => (
                  <span
                    key={w.word_id}
                    className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 font-mono text-sm font-semibold text-red-600 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400"
                  >
                    {w.headword}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="mt-8 flex gap-3">
            {wrongItems.length > 0 && (
              <button type="button" onClick={retestWrong} className={primaryBtn}>
                <RotateCcw className="mr-1 inline size-4" />
                错词重练（{wrongItems.length}）
              </button>
            )}
            {wrongItems.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSentenceIdx(0);
                  setSentenceMode(true);
                }}
                className={secondaryBtn}
              >
                错词造句（{wrongItems.length}）
              </button>
            )}
            <button type="button" onClick={() => setPhase("configure")} className={secondaryBtn}>
              重新测试
            </button>
          </div>
        </motion.div>
      </main>
    </div>
  );
}

export default function SpellPage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
          })
        }
      >
        <SpellInner />
      </QueryClientProvider>
    </Suspense>
  );
}
"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { Loader2, PenLine, Search, Trash2 } from "lucide-react";
import {
  sentencesApi,
  wordbooksApi,
  type SentenceItem,
  type SentenceListParams,
  type Wordbook,
} from "@/lib/api";

// 一次拉取足够多的条目，使统计（累计/完美/本周）基于完整数据集而非仅首页
const LIST_LIMIT = 1000;

type GradeFilter = "all" | 2 | 1 | 0 | "null";

const GRADE_OPTIONS: { value: GradeFilter; label: string }[] = [
  { value: "all", label: "全部" },
  { value: 2, label: "完美" },
  { value: 1, label: "合格" },
  { value: 0, label: "有误" },
  { value: "null", label: "未评级" },
];

const primaryBtn =
  "flex-1 rounded-xl bg-primary py-3 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90 active:translate-y-px disabled:opacity-40";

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

/** 将 ISO 时间格式化为 YYYY-MM-DD */
function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** 是否为最近 7 天内创建 */
function isWithinWeek(iso: string): boolean {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return false;
  return t >= Date.now() - 7 * 24 * 60 * 60 * 1000;
}

function GradeBadge({ grade }: { grade: number | null }) {
  if (grade === 2)
    return (
      <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700 dark:bg-green-500/15 dark:text-green-400">
        完美
      </span>
    );
  if (grade === 1)
    return (
      <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-700 dark:bg-blue-500/15 dark:text-blue-400">
        合格
      </span>
    );
  if (grade === 0)
    return (
      <span className="rounded-full bg-orange-100 px-2 py-0.5 text-xs font-medium text-orange-700 dark:bg-orange-500/15 dark:text-orange-400">
        有误
      </span>
    );
  return (
    <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
      未评级
    </span>
  );
}

export default function SentencesPage() {
  const [wordbooks, setWordbooks] = useState<Wordbook[] | null>(null);
  const [selectedBook, setSelectedBook] = useState<number | "all">("all");
  const [gradeFilter, setGradeFilter] = useState<GradeFilter>("all");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");

  const [items, setItems] = useState<SentenceItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  // 二次确认：记录待删除项的 id
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  // 词书下拉
  useEffect(() => {
    wordbooksApi
      .list()
      .then(setWordbooks)
      .catch(() => setWordbooks([]));
  }, []);

  // 搜索防抖
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  // 拉取列表（带过滤）
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(false);
    (async () => {
      try {
        const params: SentenceListParams = { offset: 0, limit: LIST_LIMIT };
        if (selectedBook !== "all") params.wordbook_id = selectedBook;
        if (gradeFilter !== "all") params.grade = gradeFilter;
        if (debounced.trim()) params.search = debounced.trim();
        const res = await sentencesApi.list(params);
        if (cancelled) return;
        // 时间倒序兜底（后端未必保证顺序）
        const sorted = [...res.items].sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        );
        setItems(sorted);
        setTotal(res.total);
      } catch {
        if (!cancelled) setError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedBook, gradeFilter, debounced, retryTick]);

  // 统计：累计 / 完美 / 本周，均基于已加载（足够多的）数据计算
  const stats = useMemo(() => {
    const perfect = items.filter((s) => s.grade === 2).length;
    const week = items.filter((s) => isWithinWeek(s.created_at)).length;
    return { total, perfect, week };
  }, [items, total]);

  const handleDelete = async (id: number) => {
    setDeletingId(id);
    try {
      await sentencesApi.remove(id);
      setItems((prev) => prev.filter((s) => s.id !== id));
      setTotal((t) => Math.max(0, t - 1));
      setConfirmId(null);
    } catch {
      setError(true);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 pb-10">
      {/* 顶部：标题 + 返回 */}
      <div className="flex items-center justify-between py-3">
        <p className="text-xs text-muted-foreground">我的造句</p>
        <Link
          href="/"
          className="text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          返回首页
        </Link>
      </div>

      <main className="flex flex-1 flex-col">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: "easeOut" }}
          className="w-full"
        >
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <PenLine className="size-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight">我的造句</h1>
              <p className="text-xs text-muted-foreground">
                回顾你为单词造过的句子与评分
              </p>
            </div>
          </div>

          {/* 统计条 */}
          <div className="mt-5 grid grid-cols-3 gap-3">
            <div className="rounded-xl bg-muted/60 px-4 py-3">
              <p className="text-xs text-muted-foreground">累计</p>
              <p className="text-2xl font-bold tracking-tight">{stats.total}</p>
            </div>
            <div className="rounded-xl bg-green-500/10 px-4 py-3">
              <p className="text-xs text-muted-foreground">完美</p>
              <p className="text-2xl font-bold tracking-tight text-green-600 dark:text-green-400">
                {stats.perfect}
              </p>
            </div>
            <div className="rounded-xl bg-sky-500/10 px-4 py-3">
              <p className="text-xs text-muted-foreground">本周</p>
              <p className="text-2xl font-bold tracking-tight text-sky-600 dark:text-sky-400">
                {stats.week}
              </p>
            </div>
          </div>

          {/* 过滤器 */}
          <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center">
            <select
              value={selectedBook === "all" ? "all" : String(selectedBook)}
              onChange={(e) =>
                setSelectedBook(
                  e.target.value === "all" ? "all" : Number(e.target.value)
                )
              }
              className="rounded-xl border bg-background px-3 py-2 text-sm outline-none transition-colors focus-visible:border-ring"
            >
              <option value="all">全部词书</option>
              {(wordbooks ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>

            <div className="flex flex-wrap gap-2">
              {GRADE_OPTIONS.map((opt) => (
                <button
                  key={String(opt.value)}
                  type="button"
                  onClick={() => setGradeFilter(opt.value)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    gradeFilter === opt.value
                      ? "border-primary bg-primary text-primary-foreground"
                      : "hover:bg-muted"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="relative sm:ml-auto sm:w-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索单词…"
                autoComplete="off"
                className="w-full rounded-xl border bg-background py-2 pl-9 pr-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring"
              />
            </div>
          </div>

          {/* 列表 */}
          <div className="mt-5">
            {loading && items.length === 0 ? (
              <LoadingScreen />
            ) : error ? (
              <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
                <p className="text-sm text-destructive">
                  加载失败，请确认后端服务已启动
                </p>
                <button
                  type="button"
                  onClick={() => setRetryTick((t) => t + 1)}
                  className="rounded-lg border px-4 py-2 text-sm font-medium transition-colors hover:bg-muted"
                >
                  重试
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed bg-card/50 px-6 py-16 text-center">
                <PenLine className="size-8 text-muted-foreground" />
                <p className="font-semibold">还没有造句记录</p>
                <p className="text-sm text-muted-foreground">
                  去学习页为单词造句吧
                </p>
                <Link
                  href="/study"
                  className="mt-1 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                >
                  去学习页造句
                </Link>
              </div>
            ) : (
              <ul className="space-y-3">
                <AnimatePresence initial={false}>
                  {items.map((s) => (
                    <motion.li
                      key={s.id}
                      layout
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, height: 0, marginBottom: 0 }}
                      transition={{ duration: 0.2, ease: "easeOut" }}
                      className="rounded-2xl border bg-card p-4 shadow-sm"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold tracking-tight">
                              {s.headword}
                            </span>
                            {s.phonetic && (
                              <span className="text-xs text-muted-foreground">
                                {s.phonetic}
                              </span>
                            )}
                            <GradeBadge grade={s.grade} />
                          </div>
                          <p className="mt-1.5 text-sm leading-relaxed text-foreground/90">
                            {s.sentence}
                          </p>
                          {s.comment && (
                            <p className="mt-1 text-xs text-muted-foreground">
                              {s.comment}
                            </p>
                          )}
                          {s.translation && (
                            <p className="mt-0.5 text-xs italic text-muted-foreground">
                              {s.translation}
                            </p>
                          )}
                          <p className="mt-2 text-xs text-muted-foreground/70">
                            {formatDate(s.created_at)}
                          </p>
                        </div>

                        <div className="shrink-0">
                          {confirmId === s.id ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleDelete(s.id)}
                                disabled={deletingId === s.id}
                                className="rounded-lg bg-destructive px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-destructive/90 disabled:opacity-40"
                              >
                                确认
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmId(null)}
                                className="rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors hover:bg-muted"
                              >
                                取消
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              aria-label="删除"
                              onClick={() => setConfirmId(s.id)}
                              className="flex size-8 items-center justify-center rounded-lg border text-muted-foreground transition-colors hover:border-destructive/50 hover:text-destructive"
                            >
                              <Trash2 className="size-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ul>
            )}
          </div>
        </motion.div>
      </main>
    </div>
  );
}

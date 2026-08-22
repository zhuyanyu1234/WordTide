"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { BookOpen, ChevronLeft, ChevronRight, Loader2, Volume2 } from "lucide-react";
import { DefinitionBlock } from "@/components/DefinitionBlock";
import { speakWord } from "@/components/StudyCard";
import { browseApi, getCurrentWordbook, type BrowseItem } from "@/lib/api";

const BROWSE_PAGE_SIZE = 10;

interface BrowsePageData {
  items: BrowseItem[];
  nextCursor: number | null;
  hasMore: boolean;
}

function loadSavedPos(bookId: number): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(`wordtide:browse:cursor:${bookId}`);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) && n >= 0 ? n : 0;
  } catch {
    return 0;
  }
}

function savePos(bookId: number, pos: number): void {
  try {
    window.localStorage.setItem(`wordtide:browse:cursor:${bookId}`, String(pos));
  } catch {
    // 存储不可用时静默降级，不影响浏览
  }
}

const primaryBtn =
  "flex-1 rounded-xl bg-primary py-3 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90 active:translate-y-px disabled:opacity-40";
const secondaryBtn =
  "flex-1 rounded-xl border py-3 text-base font-semibold transition-colors hover:bg-muted active:translate-y-px disabled:opacity-40";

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

function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-sm text-destructive">加载词书失败，请确认后端服务已启动</p>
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

function BrowseInner() {
  const router = useRouter();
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

  // 无 book 参数且没有当前词书 → 重定向首页
  useEffect(() => {
    if (!hasBookParam && bookQuery.isError) router.replace("/");
  }, [hasBookParam, bookQuery.isError, router]);

  const [pages, setPages] = useState<BrowsePageData[]>([]);
  const [pageIdx, setPageIdx] = useState(0);
  const [index, setIndex] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  // 首次加载：从 localStorage 恢复上次浏览位置
  useEffect(() => {
    if (bookId == null) return;
    let cancelled = false;
    const pos = loadSavedPos(bookId);
    const cursor = Math.max(0, pos - 1);
    void (async () => {
      setLoading(true);
      try {
        const res = await browseApi.fetch(bookId, cursor, BROWSE_PAGE_SIZE);
        if (cancelled) return;
        setPages([
          { items: res.items, nextCursor: res.next_cursor, hasMore: res.has_more },
        ]);
        setPageIdx(0);
        const savedIdx = res.items.findIndex((w) => w.position === pos);
        setIndex(savedIdx >= 0 ? savedIdx : 0);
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
  }, [bookId, retryTick]);

  const current = pages[pageIdx];
  const word = current?.items[index];

  // 当前词变化时持久化浏览位置
  useEffect(() => {
    if (bookId != null && word) savePos(bookId, word.position);
  }, [bookId, word]);

  const goNext = useCallback(() => {
    if (!current || bookId == null) return;
    if (index < current.items.length - 1) {
      setIndex((i) => i + 1);
      return;
    }
    if (current.hasMore && current.nextCursor != null) {
      setLoading(true);
      void browseApi
        .fetch(bookId, current.nextCursor, BROWSE_PAGE_SIZE)
        .then((res) => {
          setPages((prev) => [
            ...prev,
            { items: res.items, nextCursor: res.next_cursor, hasMore: res.has_more },
          ]);
          setPageIdx((p) => p + 1);
          setIndex(0);
          setError(false);
        })
        .catch(() => setError(true))
        .finally(() => setLoading(false));
    }
  }, [bookId, current, index]);

  const goPrev = useCallback(() => {
    if (!current || bookId == null) return;
    if (index > 0) {
      setIndex((i) => i - 1);
      return;
    }
    if (pageIdx > 0) {
      setPageIdx((p) => p - 1);
      setIndex(pages[pageIdx - 1].items.length - 1);
      return;
    }
    // 恢复位置后的首屏左边界：向前拉取一页（position 连续，取 firstPos 前最多 10 词）
    const firstPos = current.items[0]?.position ?? 0;
    if (firstPos <= 1) return;
    const backCursor = Math.max(0, firstPos - 1 - BROWSE_PAGE_SIZE);
    setLoading(true);
    void browseApi
      .fetch(bookId, backCursor, BROWSE_PAGE_SIZE + 1)
      .then((res) => {
        const prevItems = res.items
          .filter((w) => w.position < firstPos)
          .slice(-BROWSE_PAGE_SIZE);
        if (prevItems.length) {
          setPages((prev) => [
            {
              items: prevItems,
              nextCursor: prevItems[prevItems.length - 1].position,
              hasMore: true,
            },
            ...prev,
          ]);
          setPageIdx(0);
          setIndex(prevItems.length - 1);
        }
        setError(false);
      })
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [bookId, current, index, pageIdx, pages]);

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

  // position 即词书内全局序号（1..N），恢复位置后页内累加会错位，直接用 position
  const globalIndex = word?.position ?? 0;

  if (bookId == null) {
    if (bookQuery.isLoading) return <LoadingScreen />;
    return null; // 重定向中
  }
  if (loading && pages.length === 0) {
    return error ? <LoadError onRetry={() => setRetryTick((t) => t + 1)} /> : <LoadingScreen />;
  }
  if (total === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-16 text-center">
        <BookOpen className="size-8 text-muted-foreground" />
        <p className="text-lg font-semibold tracking-tight">这本词书还是空的</p>
        <p className="text-sm text-muted-foreground">导入单词后即可开始浏览</p>
        <Link
          href="/wordbooks"
          className="mt-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          去导入单词
        </Link>
      </div>
    );
  }

  const hasPrev = globalIndex > 1;
  const hasNext = globalIndex < total;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 pb-10">
      {/* 顶部：进度 + 返回 */}
      <div className="flex items-center justify-between py-3">
        <p className="text-xs text-muted-foreground">
          第 <span className="font-semibold text-foreground">{globalIndex}</span> /{" "}
          {total} 词（← → 翻页）
        </p>
        <Link href="/" className="text-xs text-muted-foreground transition-colors hover:text-foreground">
          返回首页
        </Link>
      </div>

      {/* 浏览模式提示 */}
      <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300">
        浏览模式不影响复习计划 · 浏览位置已自动保存
      </div>

      <main className="flex flex-1 flex-col items-center justify-center">
        <AnimatePresence mode="wait">
          {word && (
            <motion.div
              key={word.id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -16 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              className="flex min-h-[320px] w-full flex-col rounded-2xl border bg-card p-8 text-center shadow-sm"
            >
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  aria-label="播放发音"
                  onClick={() => speakWord(word.headword)}
                  className="flex size-9 shrink-0 items-center justify-center rounded-full border bg-background text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
                >
                  <Volume2 className="size-4" />
                </button>
                <h2 className="text-4xl font-bold tracking-tight sm:text-5xl">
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
          className={`${secondaryBtn} flex items-center justify-center gap-1`}
        >
          <ChevronLeft className="size-5" />
          上一个
        </button>
        <button
          type="button"
          onClick={goNext}
          disabled={!hasNext}
          className={`${primaryBtn} flex items-center justify-center gap-1`}
        >
          下一个
          <ChevronRight className="size-5" />
        </button>
      </div>
    </div>
  );
}

export default function BrowsePage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
          })
        }
      >
        <BrowseInner />
      </QueryClientProvider>
    </Suspense>
  );
}
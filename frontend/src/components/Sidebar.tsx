"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, X } from "lucide-react";
import { statsApi, wordbooksApi } from "@/lib/api";

type Tab = "history" | "wordbook" | "me";

const TABS: { key: Tab; label: string }[] = [
  { key: "history", label: "历史" },
  { key: "wordbook", label: "词书" },
  { key: "me", label: "我" },
];

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("history");

  const statsQuery = useQuery({
    queryKey: ["stats"],
    queryFn: statsApi.get,
    enabled: open,
    staleTime: 10_000,
  });
  const recentQuery = useQuery({
    queryKey: ["stats-recent"],
    queryFn: statsApi.recent,
    enabled: open && tab === "history",
    staleTime: 10_000,
  });
  const booksQuery = useQuery({
    queryKey: ["wordbooks"],
    queryFn: wordbooksApi.list,
    enabled: open && tab === "wordbook",
    staleTime: 30_000,
  });
  const currentBook = booksQuery.data?.find((b) => b.is_current);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-40 bg-black/25"
            onClick={onClose}
          />
          <motion.aside
            initial={{ x: -340, opacity: 0.5 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -340, opacity: 0.5 }}
            transition={{ duration: 0.25, ease: "easeOut" }}
            className="fixed top-3 left-3 z-50 flex max-h-[calc(100vh-1.5rem)] w-80 flex-col rounded-2xl border bg-card p-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <span className="text-lg font-bold tracking-tight">词汐</span>
              <button
                type="button"
                aria-label="关闭侧边栏"
                onClick={onClose}
                className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTab(t.key)}
                  className={`rounded-md py-1.5 text-sm transition-colors ${
                    tab === t.key
                      ? "bg-background font-medium shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="mt-4 flex-1 overflow-y-auto">
              {tab === "history" && (
                <div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-xl border bg-muted/40 p-3">
                      <p className="text-xs text-muted-foreground">累计学习</p>
                      <p className="mt-1 text-2xl font-bold">
                        {statsQuery.data?.total_reviews ?? "—"}
                      </p>
                    </div>
                    <div className="rounded-xl border bg-muted/40 p-3">
                      <p className="text-xs text-muted-foreground">成功记住</p>
                      <p className="mt-1 text-2xl font-bold text-green-600 dark:text-green-400">
                        {statsQuery.data?.successful_reviews ?? "—"}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void statsQuery.refetch();
                      void recentQuery.refetch();
                    }}
                    className="mt-3 flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <RefreshCw className="size-3" />
                    刷新统计
                  </button>
                  <p className="mt-4 text-xs font-medium text-muted-foreground">
                    最近学习的单词:
                  </p>
                  <ul className="mt-2 space-y-1">
                    {recentQuery.isLoading && (
                      <li className="text-xs text-muted-foreground">加载中…</li>
                    )}
                    {recentQuery.data?.items.map((item) => (
                      <li
                        key={item.headword + item.created_at}
                        className="flex items-center justify-between rounded-md px-2 py-1 text-sm hover:bg-muted"
                      >
                        <span className={item.rating === 1 ? "text-red-500 dark:text-red-400" : ""}>
                          {item.headword}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] ${
                            item.has_sentence
                              ? "bg-green-100 text-green-700 dark:bg-green-500/15 dark:text-green-400"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {item.has_sentence ? "已造句" : "未造句"}
                        </span>
                      </li>
                    ))}
                    {recentQuery.data && recentQuery.data.items.length === 0 && (
                      <li className="text-xs text-muted-foreground">还没有学习记录</li>
                    )}
                  </ul>
                </div>
              )}

              {tab === "wordbook" && (
                <div>
                  {booksQuery.isLoading ? (
                    <p className="text-xs text-muted-foreground">加载中…</p>
                  ) : currentBook ? (
                    <>
                      <p className="text-base leading-relaxed">
                        当前正在使用
                        <span className="font-semibold text-primary">
                          「{currentBook.name}」
                        </span>
                      </p>
                      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                        共 {currentBook.word_count} 个单词，其中{" "}
                        {currentBook.filled_count} 个已补全释义。
                      </p>
                      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                        词汐支持导入自定义词书，按 FSRS 曲线安排复习。
                      </p>
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      还没有选择当前词书
                    </p>
                  )}
                  <Link
                    href="/wordbooks"
                    onClick={onClose}
                    className="mt-4 inline-block rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                  >
                    管理词书
                  </Link>
                </div>
              )}

              {tab === "me" && (
                <div className="space-y-2.5 text-sm leading-relaxed">
                  <p className="text-lg font-semibold">你好，学习者！</p>
                  <p className="text-muted-foreground">
                    你已经在词汐学习了{" "}
                    <span className="font-bold text-blue-600 dark:text-blue-400">
                      {statsQuery.data?.total_reviews ?? "—"}
                    </span>{" "}
                    张卡片，
                  </p>
                  <p className="text-muted-foreground">
                    成功记住{" "}
                    <span className="font-bold text-green-600 dark:text-green-400">
                      {statsQuery.data?.successful_reviews ?? "—"}
                    </span>{" "}
                    次，完成了{" "}
                    <span className="font-bold text-purple-600 dark:text-purple-400">
                      {statsQuery.data?.perfect_sentences ?? "—"}
                    </span>{" "}
                    个完美无瑕的造句，
                  </p>
                  <p className="text-muted-foreground">
                    今日学习{" "}
                    <span className="font-bold text-amber-600 dark:text-amber-400">
                      {statsQuery.data?.today_reviews ?? "—"}
                    </span>{" "}
                    张卡片。
                  </p>
                  <p className="text-muted-foreground">
                    FSRS 推词算法会在你即将遗忘时，把单词送回你眼前。
                  </p>
                </div>
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

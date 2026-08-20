"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { BookOpen, GraduationCap, Library, Loader2, MessageSquare, PenLine, Waves } from "lucide-react";
import { fetchFeed, wordbooksApi, type QueueInfo, type Wordbook } from "@/lib/api";

export default function Home() {
  const [books, setBooks] = useState<Wordbook[] | null>(null);
  const [queue, setQueue] = useState<QueueInfo | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await wordbooksApi.list();
        if (cancelled) return;
        setBooks(list);
        setError(false);
        const current = list.find((b) => b.is_current);
        if (current) {
          // size=1 仅为拿队列统计，GET 不会消耗卡片
          const res = await fetchFeed(current.id, [], 1);
          if (!cancelled) setQueue(res.queue_info);
        }
      } catch {
        if (!cancelled) setError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-24 text-center">
        <p className="text-sm text-destructive">加载失败，请确认后端服务已启动</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-lg border px-4 py-2 text-sm font-medium transition-colors hover:bg-muted"
        >
          重试
        </button>
      </div>
    );
  }

  if (books == null) {
    return (
      <div className="flex min-h-[60vh] flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        加载中…
      </div>
    );
  }

  const current = books.find((b) => b.is_current) ?? null;
  const noBooks = books.length === 0;
  const studyHref = current ? `/study?mode=learn&book=${current.id}` : "/wordbooks";
  const browseHref = current ? `/browse?book=${current.id}` : "/browse";
  const spellHref = current ? `/spell?book=${current.id}` : "/spell";

  return (
    <div className="flex flex-1 flex-col bg-gradient-to-b from-primary/5 via-background to-background">
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 py-12">
        {/* 品牌区 */}
        <div className="flex items-center gap-3">
          <div className="flex size-12 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-md">
            <Waves className="size-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">词汐 WordTide</h1>
            <p className="text-sm text-muted-foreground">
              让每个单词随记忆的潮汐，在最好的时刻归来
            </p>
          </div>
        </div>

        {noBooks ? (
          /* 无词书引导 */
          <section className="mt-12 flex flex-col items-center gap-4 rounded-2xl border border-dashed bg-card/50 px-6 py-16 text-center">
            <Library className="size-10 text-muted-foreground" />
            <div>
              <p className="font-semibold">从一本词书开始</p>
              <p className="mt-1 text-sm text-muted-foreground">
                新建词书并导入你的生词本，词汐会用 FSRS 算法安排复习
              </p>
            </div>
            <Link
              href="/wordbooks"
              className="rounded-xl bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground shadow transition-colors hover:bg-primary/90"
            >
              去词书管理
            </Link>
          </section>
        ) : (
          <>
            {/* 当前词书状态卡 */}
            <section className="mt-10 rounded-2xl border bg-card p-6 shadow-sm">
              {current ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <BookOpen className="size-5 text-primary" />
                      <div>
                        <h2 className="text-lg font-semibold tracking-tight">
                          {current.name}
                        </h2>
                        <p className="text-xs text-muted-foreground">
                          共 {current.word_count} 词 · 已补全 {current.filled_count}
                        </p>
                      </div>
                    </div>
                    <Link
                      href="/wordbooks"
                      className="rounded-lg border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      切换词书
                    </Link>
                  </div>

                  <div className="mt-5 grid grid-cols-2 gap-3">
                    <div className="rounded-xl bg-amber-500/10 px-4 py-3">
                      <p className="text-xs text-muted-foreground">待复习</p>
                      <p className="text-2xl font-bold tracking-tight text-amber-600 dark:text-amber-400">
                        {queue?.due_remaining ?? "—"}
                      </p>
                    </div>
                    <div className="rounded-xl bg-sky-500/10 px-4 py-3">
                      <p className="text-xs text-muted-foreground">新词</p>
                      <p className="text-2xl font-bold tracking-tight text-sky-600 dark:text-sky-400">
                        {queue?.new_remaining ?? "—"}
                      </p>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center gap-3 text-center">
                  <p className="font-semibold">还没有选择当前词书</p>
                  <p className="text-sm text-muted-foreground">
                    去词书管理选一本，即可开始学习
                  </p>
                  <Link
                    href="/wordbooks"
                    className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                  >
                    去选择词书
                  </Link>
                </div>
              )}
            </section>

            {/* 学习入口：刷卡主流程已融入拼写强化与造句 */}
            {current && (
              <section className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Link
                  href={studyHref}
                  className="group flex flex-col gap-3 rounded-2xl border bg-card p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md"
                >
                  <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <GraduationCap className="size-5" />
                  </div>
                  <div>
                    <p className="font-semibold">刷卡学习</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      两键评分推送；困难词自动变拼写题，造句强化融入流程
                    </p>
                  </div>
                </Link>
                <Link
                  href={browseHref}
                  className="group flex flex-col gap-3 rounded-2xl border bg-card p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md"
                >
                  <div className="flex size-10 items-center justify-center rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400">
                    <BookOpen className="size-5" />
                  </div>
                  <div>
                    <p className="font-semibold">浏览词书</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      按词序翻阅整本词书，不影响复习进度
                    </p>
                  </div>
                </Link>
                <Link
                  href={spellHref}
                  className="group flex flex-col gap-3 rounded-2xl border bg-card p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md"
                >
                  <div className="flex size-10 items-center justify-center rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-400">
                    <PenLine className="size-5" />
                  </div>
                  <div>
                    <p className="font-semibold">拼写测试</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      看释义拼英文，已学词优先，可写回复习计划
                    </p>
                  </div>
                </Link>
                <Link
                  href="/sentences"
                  className="group flex flex-col gap-3 rounded-2xl border bg-card p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md"
                >
                  <div className="flex size-10 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
                    <MessageSquare className="size-5" />
                  </div>
                  <div>
                    <p className="font-semibold">我的造句</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      回顾为单词造过的句子与评分，巩固记忆
                    </p>
                  </div>
                </Link>
              </section>
            )}
          </>
        )}

        <footer className="mt-auto pt-12 text-center text-xs text-muted-foreground/70">
          FSRS 间隔重复 · 数据存储在本地 PostgreSQL
        </footer>
      </main>
    </div>
  );
}

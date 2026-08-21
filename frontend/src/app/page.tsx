"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlarmClock,
  BookOpen,
  CheckCircle2,
  Flame,
  GraduationCap,
  Library,
  Loader2,
  MessageSquare,
  PenLine,
  Waves,
} from "lucide-react";
import {
  statsApi,
  wordbooksApi,
  type TodayStats,
  type Wordbook,
} from "@/lib/api";

function StatCell({
  label,
  value,
  unit,
  icon,
  className,
}: {
  label: string;
  value: string;
  unit?: string;
  icon?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={`mt-1 flex items-center gap-1 text-2xl font-bold tracking-tight ${
          className ?? ""
        }`}
      >
        {icon}
        {value}
        {unit && (
          <span className="ml-0.5 text-sm font-medium text-muted-foreground">
            {unit}
          </span>
        )}
      </p>
    </div>
  );
}

export default function Home() {
  const [books, setBooks] = useState<Wordbook[] | null>(null);
  const [stats, setStats] = useState<TodayStats | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await wordbooksApi.list();
        if (cancelled) return;
        setBooks(list);
        setError(false);
        try {
          const s = await statsApi.today();
          if (!cancelled) setStats(s);
        } catch {
          // 统计接口失败不阻塞主页，四宫格显示占位符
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
      <div
        // 浏览器插件注入 data-trae-ref 会导致注水属性差异，属预期内，忽略
        suppressHydrationWarning
        className="flex min-h-[60vh] flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
      >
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

  // 今日任务与四宫格依赖当前词书（待复习/进度按书核算）
  const dueNow = stats?.due_now ?? null;
  const taskDone = dueNow === 0;
  const progressPct =
    stats && stats.total_words > 0
      ? Math.round((stats.learned_words / stats.total_words) * 100)
      : null;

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
        ) : current ? (
          <>
            {/* 今日任务条（F-REMIND） */}
            <section
              className={`mt-8 flex items-center gap-3 rounded-2xl border px-5 py-4 ${
                taskDone
                  ? "border-emerald-500/30 bg-emerald-500/10"
                  : "border-amber-500/30 bg-amber-500/10"
              }`}
            >
              {taskDone ? (
                <CheckCircle2 className="size-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlarmClock className="size-5 shrink-0 animate-pulse text-amber-600 dark:text-amber-400" />
              )}
              {taskDone ? (
                <p className="text-sm font-medium text-emerald-700 dark:text-emerald-300">
                  今日复习任务已完成，继续保持
                </p>
              ) : (
                <p className="text-sm font-medium text-amber-700 dark:text-amber-300">
                  今日任务 · 待复习 {dueNow} 张，建议完成
                </p>
              )}
              {stats && !taskDone && stats.today_new + stats.today_reviews > 0 && (
                <span className="ml-auto text-xs text-amber-600/80 dark:text-amber-400/80">
                  已学 {stats.today_new + stats.today_reviews} 张
                </span>
              )}
            </section>

            {/* 四宫格（F-STATS） */}
            <section className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatCell
                label="今日待复习"
                value={dueNow === null ? "—" : String(dueNow)}
                unit="张"
                className="text-amber-600 dark:text-amber-400"
              />
              <StatCell
                label="今日新学"
                value={stats ? String(stats.today_new) : "—"}
                unit="词"
                className="text-sky-600 dark:text-sky-400"
              />
              <StatCell
                label="连续打卡"
                value={stats ? String(stats.streak_days) : "—"}
                unit="天"
                icon={<Flame className="size-4 text-orange-500" />}
                className="text-orange-600 dark:text-orange-400"
              />
              <StatCell
                label="词书进度"
                value={progressPct === null ? "—" : `${progressPct}%`}
                className="text-primary"
              />
            </section>

            {/* 当前词书卡 + 继续学习（红点提醒） */}
            <section className="mt-6 rounded-2xl border bg-card p-6 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <BookOpen className="size-5 text-primary" />
                  <div>
                    <h2 className="text-lg font-semibold tracking-tight">
                      {current.name}
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      共 {current.word_count} 词 · 已补全 {current.filled_count}
                      {stats && stats.total_words > 0 && (
                        <> · 已学 {stats.learned_words}</>
                      )}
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

              {stats && stats.total_words > 0 && (
                <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-all"
                    style={{
                      width: `${Math.max(progressPct ?? 0, 1.5)}%`,
                    }}
                  />
                </div>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <Link
                  href={studyHref}
                  className="relative flex items-center gap-2 rounded-xl bg-primary px-6 py-3 text-base font-semibold text-primary-foreground shadow transition-all hover:bg-primary/90 active:translate-y-px"
                >
                  <GraduationCap className="size-5" />
                  继续学习
                  {dueNow !== null && dueNow > 0 && (
                    <span className="absolute -right-1.5 -top-1.5 flex size-4">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-60" />
                      <span className="relative inline-flex size-4 rounded-full border-2 border-card bg-red-500" />
                    </span>
                  )}
                </Link>
                <p className="text-xs text-muted-foreground">
                  两键两段式评分；困难词自动拼写强化与 AI 造句
                </p>
              </div>
            </section>

            {/* 辅助入口：浏览 / 拼写 / 我的造句 */}
            <section className="mt-6 grid gap-4 sm:grid-cols-3">
              <Link
                href={browseHref}
                className="group flex flex-col gap-3 rounded-2xl border bg-card p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-sky-500/50 hover:shadow-md"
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
                className="group flex flex-col gap-3 rounded-2xl border bg-card p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-violet-500/50 hover:shadow-md"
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
                className="group flex flex-col gap-3 rounded-2xl border bg-card p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-amber-500/50 hover:shadow-md"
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
          </>
        ) : (
          /* 有词书但未设当前词书 */
          <section className="mt-12 flex flex-col items-center gap-4 rounded-2xl border border-dashed bg-card/50 px-6 py-16 text-center">
            <Library className="size-10 text-muted-foreground" />
            <div>
              <p className="font-semibold">还没有选择当前词书</p>
              <p className="mt-1 text-sm text-muted-foreground">
                去词书管理选一本，即可开始学习
              </p>
            </div>
            <Link
              href="/wordbooks"
              className="rounded-xl bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground shadow transition-colors hover:bg-primary/90"
            >
              去选择词书
            </Link>
          </section>
        )}

        <footer className="mt-auto pt-12 text-center text-xs text-muted-foreground/70">
          FSRS 间隔重复 · 数据存储在本地 PostgreSQL
        </footer>
      </main>
    </div>
  );
}

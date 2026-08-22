"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlarmClock,
  BookOpen,
  CheckCircle2,
  GraduationCap,
  Library,
} from "lucide-react";
import {
  statsApi,
  wordbooksApi,
  type TodayStats,
  type Wordbook,
} from "@/lib/api";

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
          // 统计接口失败不阻塞主页，统计行显示占位符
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
          className="rounded-md border px-4 py-2 text-sm font-medium transition-colors hover:bg-muted"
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
        className="flex min-h-[60vh] flex-1 items-center justify-center text-sm text-muted-foreground"
      >
        加载中…
      </div>
    );
  }

  const current = books.find((b) => b.is_current) ?? null;
  const noBooks = books.length === 0;
  const studyHref = current ? `/study?mode=learn&book=${current.id}` : "/wordbooks";
  const browseHref = current ? `/browse?book=${current.id}` : "/browse";
  const spellHref = current ? `/spell?book=${current.id}` : "/spell";

  // 今日任务与统计行依赖当前词书（待复习/进度按书核算）
  const dueNow = stats?.due_now ?? null;
  const taskDone = dueNow === 0;
  const progressPct =
    stats && stats.total_words > 0
      ? Math.round((stats.learned_words / stats.total_words) * 100)
      : null;

  const statCells = [
    { label: "今日待复习", value: dueNow === null ? "—" : String(dueNow) },
    { label: "今日新学", value: stats ? String(stats.today_new) : "—" },
    { label: "连续打卡", value: stats ? String(stats.streak_days) : "—" },
    { label: "词书进度", value: progressPct === null ? "—" : `${progressPct}%` },
  ];

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 py-10">
        {/* 品牌区 */}
        <div className="flex items-baseline gap-3">
          <h1 className="text-xl font-semibold tracking-wide">词汐</h1>
          <p className="text-sm text-muted-foreground">
            让每个单词随记忆的潮汐，在最好的时刻归来
          </p>
        </div>

        {noBooks ? (
          /* 无词书引导 */
          <section className="mt-14 flex flex-col items-center gap-4 px-6 py-20 text-center">
            <Library className="size-8 text-muted-foreground/60" />
            <div>
              <p className="font-medium">从一本词书开始</p>
              <p className="mt-1 text-sm text-muted-foreground">
                新建词书并导入你的生词本，词汐会用 FSRS 算法安排复习
              </p>
            </div>
            <Link
              href="/wordbooks"
              className="rounded-md bg-primary px-5 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/85"
            >
              去词书管理
            </Link>
          </section>
        ) : current ? (
          <>
            {/* 今日任务：一条细线行 */}
            <section className="mt-8 flex items-center gap-3 border-y py-3.5 text-sm">
              {taskDone ? (
                <CheckCircle2 className="size-4 shrink-0 text-primary" />
              ) : (
                <AlarmClock className="size-4 shrink-0 text-muted-foreground" />
              )}
              {taskDone ? (
                <p className="text-muted-foreground">今日复习任务已完成，继续保持</p>
              ) : (
                <p>
                  今日任务 · 待复习 <span className="font-semibold">{dueNow}</span>{" "}
                  张，建议完成
                </p>
              )}
              {stats && !taskDone && stats.today_new + stats.today_reviews > 0 && (
                <span className="ml-auto text-xs text-muted-foreground">
                  已学 {stats.today_new + stats.today_reviews} 张
                </span>
              )}
            </section>

            {/* 统计行：细线分隔，衬线数字 */}
            <section className="grid grid-cols-2 sm:grid-cols-4">
              {statCells.map((s, i) => (
                <div
                  key={s.label}
                  className={`py-4 pr-4 ${
                    i === 1 || i === 2 ? "border-l pl-4" : ""
                  } ${i >= 1 ? "sm:border-l sm:pl-4" : ""}`}
                >
                  <p className="text-xs text-muted-foreground">{s.label}</p>
                  <p className="mt-1 font-display text-2xl font-medium tracking-tight">
                    {s.value}
                  </p>
                </div>
              ))}
            </section>

            {/* 当前词书 + 继续学习（红点提醒） */}
            <section className="mt-4 rounded-lg border bg-card p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <BookOpen className="size-4 text-muted-foreground" />
                  <div>
                    <h2 className="text-base font-semibold tracking-tight">
                      {current.name}
                    </h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      共 {current.word_count} 词 · 已补全 {current.filled_count}
                      {stats && stats.total_words > 0 && (
                        <> · 已学 {stats.learned_words}</>
                      )}
                    </p>
                  </div>
                </div>
                <Link
                  href="/wordbooks"
                  className="rounded-md border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  切换词书
                </Link>
              </div>

              {stats && stats.total_words > 0 && (
                <div className="mt-4 h-px bg-border">
                  <div
                    className="h-px bg-primary transition-all"
                    style={{ width: `${Math.max(progressPct ?? 0, 1.5)}%` }}
                  />
                </div>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <Link
                  href={studyHref}
                  className="relative flex items-center gap-2 rounded-md bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/85"
                >
                  <GraduationCap className="size-4" />
                  继续学习
                  {dueNow !== null && dueNow > 0 && (
                    <span className="absolute -right-1.5 -top-1.5 flex size-3.5">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-60" />
                      <span className="relative inline-flex size-3.5 rounded-full border-2 border-card bg-red-500" />
                    </span>
                  )}
                </Link>
                <p className="text-xs text-muted-foreground">
                  两键两段式评分；困难词自动拼写强化与 AI 造句
                </p>
              </div>
            </section>

            {/* 辅助入口：安静的三栏 */}
            <section className="mt-4 grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-3">
              {[
                { href: browseHref, title: "浏览词书", desc: "按词序翻阅，不影响复习进度" },
                { href: spellHref, title: "拼写测试", desc: "看释义拼英文，可写回复习计划" },
                { href: "/sentences", title: "我的造句", desc: "回顾造过的句子与评分" },
              ].map((e) => (
                <Link
                  key={e.title}
                  href={e.href}
                  className="flex flex-col gap-1 bg-card p-5 transition-colors hover:bg-muted/50"
                >
                  <p className="text-sm font-medium">{e.title}</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {e.desc}
                  </p>
                </Link>
              ))}
            </section>
          </>
        ) : (
          /* 有词书但未设当前词书 */
          <section className="mt-14 flex flex-col items-center gap-4 px-6 py-20 text-center">
            <Library className="size-8 text-muted-foreground/60" />
            <div>
              <p className="font-medium">还没有选择当前词书</p>
              <p className="mt-1 text-sm text-muted-foreground">
                去词书管理选一本，即可开始学习
              </p>
            </div>
            <Link
              href="/wordbooks"
              className="rounded-md bg-primary px-5 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/85"
            >
              去选择词书
            </Link>
          </section>
        )}
      </main>
    </div>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Flame } from "lucide-react";
import { insightsApi, type Insights } from "@/lib/api";

const DAY_MS = 86400_000;

function fmtDate(d: string): string {
  return d;
}

/** GitHub 式热力图：53 周 × 7 天，细网格 + 潮汐青四档透明度 */
function Heatmap({ points }: { points: Insights["heatmap"] }) {
  const byDate = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of points) m.set(p.date, p.count);
    return m;
  }, [points]);

  const max = Math.max(1, ...points.map((p) => p.count));
  const weeks = useMemo(() => {
    const today = new Date();
    // 对齐到周一，从一年前的周开始
    const end = new Date(today);
    end.setDate(end.getDate() + (6 - ((end.getDay() + 6) % 7)));
    const start = new Date(end);
    start.setDate(start.getDate() - 52 * 7);
    const cols: { date: string; count: number }[][] = [];
    for (let w = 0; w < 53; w++) {
      const col: { date: string; count: number }[] = [];
      for (let d = 0; d < 7; d++) {
        const cur = new Date(start);
        cur.setDate(start.getDate() + w * 7 + d);
        const iso = cur.toISOString().slice(0, 10);
        col.push({ date: iso, count: cur > today ? -1 : (byDate.get(iso) ?? 0) });
      }
      cols.push(col);
    }
    return cols;
  }, [byDate]);

  const level = (c: number) => {
    if (c < 0) return "bg-transparent";
    if (c === 0) return "bg-muted";
    const r = c / max;
    if (r <= 0.25) return "bg-primary/25";
    if (r <= 0.5) return "bg-primary/50";
    if (r <= 0.75) return "bg-primary/75";
    return "bg-primary";
  };

  return (
    <div className="overflow-x-auto pb-1">
      <div className="flex gap-[3px]">
        {weeks.map((col, i) => (
          <div key={i} className="flex flex-col gap-[3px]">
            {col.map((cell) => (
              <span
                key={cell.date}
                title={cell.count >= 0 ? `${fmtDate(cell.date)} · ${cell.count} 次` : ""}
                className={`size-[10px] rounded-[2px] ${level(cell.count)}`}
              />
            ))}
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-1.5 text-[10px] text-muted-foreground">
        <span>少</span>
        <span className="size-[10px] rounded-[2px] bg-muted" />
        <span className="size-[10px] rounded-[2px] bg-primary/25" />
        <span className="size-[10px] rounded-[2px] bg-primary/50" />
        <span className="size-[10px] rounded-[2px] bg-primary/75" />
        <span className="size-[10px] rounded-[2px] bg-primary" />
        <span>多</span>
      </div>
    </div>
  );
}

/** 30 天趋势：复习（主色）+ 新学（浅色）堆叠柱 */
function Trend({ points }: { points: Insights["trend"] }) {
  const max = Math.max(1, ...points.map((p) => p.reviews + p.new_words));
  return (
    <div>
      <div className="flex h-24 items-end gap-[3px]">
        {points.map((p) => (
          <div
            key={p.date}
            title={`${p.date} · 复习 ${p.reviews} · 新学 ${p.new_words}`}
            className="flex h-full flex-1 flex-col justify-end gap-px"
          >
            {p.new_words > 0 && (
              <div
                className="rounded-t-[2px] bg-primary/30"
                style={{ height: `${(p.new_words / max) * 100}%` }}
              />
            )}
            <div
              className={`rounded-[2px] ${p.new_words > 0 ? "" : "rounded-t-[2px]"} bg-primary/70`}
              style={{ height: `${(p.reviews / max) * 100}%`, minHeight: p.reviews > 0 ? "2px" : "0" }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[10px] text-muted-foreground">
        <span>{points[0]?.date.slice(5)}</span>
        <span>今日</span>
      </div>
    </div>
  );
}

function sec(ms: number | null): string {
  if (ms == null) return "—";
  return `${(ms / 1000).toFixed(1)}s`;
}

export default function InsightsPage() {
  const [data, setData] = useState<Insights | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    insightsApi
      .get()
      .then((d) => !cancelled && setData(d))
      .catch(() => !cancelled && setError(true));
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-16 text-center">
        <p className="text-sm text-destructive">加载失败，请确认后端服务已启动</p>
        <Link href="/" className="text-xs text-muted-foreground underline underline-offset-2">
          返回首页
        </Link>
      </div>
    );
  }
  if (!data) {
    return (
      <div
        suppressHydrationWarning
        className="flex min-h-[60vh] flex-1 items-center justify-center text-sm text-muted-foreground"
      >
        加载中…
      </div>
    );
  }

  const streak = data.heatmap.filter((p) => p.count > 0).length;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 pb-10">
      <div className="flex items-center justify-between py-3">
        <p className="text-xs text-muted-foreground">数据洞察</p>
        <Link href="/" className="text-xs text-muted-foreground transition-colors hover:text-foreground">
          返回首页
        </Link>
      </div>

      {/* 热力图 */}
      <section className="rounded-lg border bg-card p-5">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">学习热力图</p>
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <Flame className="size-3.5 text-orange-500" />
            近一年学习 {streak} 天
          </p>
        </div>
        <div className="mt-4">
          <Heatmap points={data.heatmap} />
        </div>
      </section>

      {/* 30 天趋势 + 思考时长 */}
      <section className="mt-4 grid gap-4 sm:grid-cols-5">
        <div className="rounded-lg border bg-card p-5 sm:col-span-3">
          <p className="text-sm font-medium">30 天趋势</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            深色为复习、浅色为新学
          </p>
          <div className="mt-4">
            <Trend points={data.trend} />
          </div>
        </div>
        <div className="rounded-lg border bg-card p-5 sm:col-span-2">
          <p className="text-sm font-medium">思考时长</p>
          <p className="mt-0.5 text-xs text-muted-foreground">30 天内平均每次评分前思考</p>
          <div className="mt-4 space-y-3">
            <div>
              <p className="font-display text-2xl font-medium tracking-tight">
                {sec(data.duration.d30_avg_ms)}
              </p>
              <p className="text-xs text-muted-foreground">平均</p>
            </div>
            <div>
              <p className="font-display text-2xl font-medium tracking-tight">
                {sec(data.duration.d30_median_ms)}
              </p>
              <p className="text-xs text-muted-foreground">中位数（{data.duration.samples} 次采样）</p>
            </div>
          </div>
        </div>
      </section>

      {/* 困难词 */}
      <section className="mt-4 rounded-lg border bg-card p-5">
        <p className="text-sm font-medium">困难词 Top 10</p>
        <p className="mt-0.5 text-xs text-muted-foreground">按遗忘次数排序，考虑去造个句</p>
        {data.hard_words.length === 0 ? (
          <p className="mt-4 text-xs text-muted-foreground">还没有学习记录</p>
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {data.hard_words.map((w) => (
              <li key={w.headword} className="flex items-center justify-between py-2">
                <span className="font-display text-base">{w.headword}</span>
                <span className="font-mono text-xs text-muted-foreground">
                  忘记 {w.lapses} · 复习 {w.reps}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

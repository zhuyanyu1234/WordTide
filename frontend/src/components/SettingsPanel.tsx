"use client";

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Info, Loader2, Sparkles, X } from "lucide-react";
import { useTheme } from "next-themes";
import {
  apiErrorMessage,
  fsrsApi,
  type FsrsStatus,
  type Settings,
} from "@/lib/api";

export const AUTO_SPEAK_KEY = "wordtide:autoSpeak";

export function loadAutoSpeak(): boolean {
  if (typeof window === "undefined") return true;
  return window.localStorage.getItem(AUTO_SPEAK_KEY) !== "0";
}

/** 主题三态：浅色 / 深色 / 跟随系统 */
const THEME_OPTIONS = [
  { key: "light", label: "浅色" },
  { key: "dark", label: "深色" },
  { key: "system", label: "跟随系统" },
] as const;

interface SettingsPanelProps {
  open: boolean;
  onClose: () => void;
  settings: Settings | undefined;
  autoSpeak: boolean;
  onPatch: (data: Partial<Omit<Settings, "llm_available">>) => void;
  onAutoSpeakChange: (v: boolean) => void;
}

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
        on ? "bg-primary" : "bg-muted-foreground/30"
      }`}
    >
      <span
        className={`absolute top-0.5 size-4 rounded-full bg-background transition-all ${
          on ? "left-[1.125rem]" : "left-0.5"
        }`}
      />
    </button>
  );
}

function Row({
  label,
  desc,
  on,
  onChange,
}: {
  label: string;
  desc: string;
  on: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-2.5">
      <div className="min-w-0">
        <p className="flex items-center gap-1 text-sm font-medium">
          {label}
          <Info className="size-3 shrink-0 text-muted-foreground" aria-hidden />
        </p>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">{desc}</p>
      </div>
      <Toggle on={on} onChange={onChange} />
    </div>
  );
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "—"
    : `${d.getMonth() + 1}-${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const TIER_LABEL: Record<string, string> = {
  personal: "个人权重",
  global: "全局权重",
  default: "官方默认",
};

export function SettingsPanel({
  open,
  onClose,
  settings,
  autoSpeak,
  onPatch,
  onAutoSpeakChange,
}: SettingsPanelProps) {
  const { theme, setTheme } = useTheme();
  const [fsrs, setFsrs] = useState<FsrsStatus | null>(null);
  const [optimizing, setOptimizing] = useState(false);
  const [optimizeMsg, setOptimizeMsg] = useState<string | null>(null);
  // 滑杆本地态：拖动不发包，松手/回车提交一次，避免 PUT 风暴
  const [retentionDraft, setRetentionDraft] = useState<number | null>(null);

  // 面板打开时，若后端 settings.theme 与当前主题不一致，先同步到 next-themes
  useEffect(() => {
    if (open && settings?.theme && settings.theme !== theme) {
      setTheme(settings.theme);
    }
  }, [open, settings?.theme, theme, setTheme]);

  const refreshFsrs = useCallback(() => {
    fsrsApi.status().then(setFsrs).catch(() => setFsrs(null));
  }, []);

  useEffect(() => {
    if (!open) return;
    void (async () => {
      setOptimizeMsg(null);
      setRetentionDraft(null); // 重新打开面板时回到已保存值
      refreshFsrs();
    })();
  }, [open, refreshFsrs]);

  const changeTheme = (t: string) => {
    setTheme(t);
    onPatch({ theme: t });
  };

  const runOptimize = async () => {
    if (optimizing) return;
    setOptimizing(true);
    setOptimizeMsg(null);
    try {
      const res = await fsrsApi.optimize();
      const parts: string[] = [];
      if (res.personal.triggered) parts.push("个人训练已开始");
      else parts.push(`个人：${res.personal.detail}`);
      if (res.global.triggered) parts.push("全局训练已开始");
      else parts.push(`全局：${res.global.detail}`);
      setOptimizeMsg(parts.join(" · "));
      if (res.personal.triggered || res.global.triggered) {
        // 训练在后台进行（约 10-30s），分三次轮询状态
        [4000, 9000, 16000].forEach((d) => setTimeout(refreshFsrs, d));
      }
    } catch (e) {
      setOptimizeMsg(await apiErrorMessage(e));
    } finally {
      setOptimizing(false);
    }
  };

  const retention = retentionDraft ?? (settings?.desired_retention ?? 0.9);
  const recommended = fsrs?.recommended_retention ?? null;

  // 提交后保留 draft 作为显示值（PUT 响应不回写 react-query 缓存，
  // 避免松手瞬间滑回旧刻度）；面板重开时在 open effect 里重置
  const commitRetention = () => {
    if (retentionDraft == null) return;
    onPatch({ desired_retention: retentionDraft });
  };

  const applyRecommended = () => {
    if (recommended == null) return;
    // 后端已夹到 [0.80,0.95]，此处再兜一层防越界 PUT
    const v = Math.min(0.95, Math.max(0.8, recommended));
    setRetentionDraft(v);
    onPatch({ desired_retention: v });
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-40"
            onClick={onClose}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -6 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="fixed top-16 right-4 z-50 flex max-h-[calc(100vh-5rem)] w-72 flex-col rounded-lg border bg-card p-2 shadow-md"
          >
            <div className="flex items-center justify-between px-3 py-1.5">
              <p className="text-base font-semibold">设置</p>
              <button
                type="button"
                aria-label="关闭设置"
                onClick={onClose}
                className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="mt-1 flex-1 divide-y divide-border overflow-y-auto rounded-md border bg-muted/30">
              <div className="px-3 py-2.5">
                <p className="flex items-center gap-1 text-sm font-medium">
                  主题
                  <Info className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  浅色 / 深色 / 跟随系统
                </p>
                <div className="mt-2 grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
                  {THEME_OPTIONS.map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => changeTheme(opt.key)}
                      className={`rounded-md py-1.5 text-sm transition-colors ${
                        theme === opt.key
                          ? "bg-background font-medium"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 记忆目标：即时改变全部复习间隔 */}
              <div className="px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1 text-sm font-medium">
                    记忆目标
                    <Info className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                  </p>
                  <div className="flex items-center gap-1.5">
                    {recommended != null && Math.abs(recommended - retention) > 0.005 && (
                      <button
                        type="button"
                        onClick={applyRecommended}
                        className="rounded-full border border-primary/30 px-2 py-0.5 text-[10px] font-medium text-primary transition-colors hover:bg-primary/10"
                      >
                        应用建议 {Math.round(recommended * 100)}%
                      </button>
                    )}
                    <span className="font-display text-sm font-medium">
                      {Math.round(retention * 100)}%
                    </span>
                  </div>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  调高记更牢、复习更多；调低更轻松
                </p>
                <input
                  type="range"
                  min={0.8}
                  max={0.95}
                  step={0.01}
                  value={retention}
                  onChange={(e) => setRetentionDraft(Number(e.target.value))}
                  onPointerUp={commitRetention}
                  onKeyUp={commitRetention}
                  onBlur={commitRetention}
                  className="mt-2 h-1 w-full cursor-pointer appearance-none rounded-full bg-muted-foreground/25 accent-[var(--primary)]"
                  aria-label="记忆目标"
                />
              </div>

              <Row
                label="造句模式"
                desc="“困难”单词需要造句来强化记忆"
                on={settings?.sentence_mode ?? true}
                onChange={(v) => onPatch({ sentence_mode: v })}
              />
              <Row
                label="自动发音"
                desc="出卡时自动播放单词发音"
                on={autoSpeak}
                onChange={onAutoSpeakChange}
              />
              <Row
                label="显示音标"
                desc="在卡片上显示单词音标"
                on={settings?.show_phonetic ?? true}
                onChange={(v) => onPatch({ show_phonetic: v })}
              />
              <Row
                label="推送拼写"
                desc="困难词下次推送时以拼写题出现"
                on={settings?.push_spell ?? false}
                onChange={(v) => onPatch({ push_spell: v })}
              />

              {/* FSRS 优化状态 + 立即优化 */}
              <div className="px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1 text-sm font-medium">
                    FSRS 优化
                    <span className="rounded-full border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                      {TIER_LABEL[fsrs?.tier ?? "default"]}
                    </span>
                  </p>
                  <button
                    type="button"
                    onClick={() => void runOptimize()}
                    disabled={optimizing}
                    className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-50"
                  >
                    {optimizing ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <Sparkles className="size-3" />
                    )}
                    立即优化
                  </button>
                </div>
                <div className="mt-1.5 space-y-1 text-xs text-muted-foreground">
                  <p>
                    个人 {fsrs?.personal.review_count ?? "—"}/
                    {fsrs?.personal.min_required ?? "—"} 条 · 上次{" "}
                    {fmtDate(fsrs?.personal.trained_at ?? null)}
                  </p>
                  <p>
                    全局 {fsrs?.global.review_count ?? "—"}/
                    {fsrs?.global.min_required ?? "—"} 条 · 上次{" "}
                    {fmtDate(fsrs?.global.trained_at ?? null)}
                  </p>
                </div>
                {optimizeMsg && (
                  <p className="mt-1.5 text-xs leading-relaxed text-foreground/80">
                    {optimizeMsg}
                  </p>
                )}
              </div>
            </div>
            <p className="px-3 py-2 text-center text-[10px] text-muted-foreground">
              词汐 WordTide · FSRS 间隔重复
            </p>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

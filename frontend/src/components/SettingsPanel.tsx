"use client";

import { useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Info, X } from "lucide-react";
import { useTheme } from "next-themes";
import type { Settings } from "@/lib/api";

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
        className={`absolute top-0.5 size-4 rounded-full bg-background shadow-sm transition-all ${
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

export function SettingsPanel({
  open,
  onClose,
  settings,
  autoSpeak,
  onPatch,
  onAutoSpeakChange,
}: SettingsPanelProps) {
  const { theme, setTheme } = useTheme();

  // 面板打开时，若后端 settings.theme 与当前主题不一致，先同步到 next-themes
  useEffect(() => {
    if (open && settings?.theme && settings.theme !== theme) {
      setTheme(settings.theme);
    }
  }, [open, settings?.theme, theme, setTheme]);

  const changeTheme = (t: string) => {
    setTheme(t);
    onPatch({ theme: t });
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
            className="fixed top-16 right-4 z-50 w-72 rounded-2xl border bg-card p-2 shadow-xl"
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
            <div className="mt-1 divide-y divide-border rounded-xl border bg-muted/30">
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
                          ? "bg-background font-medium shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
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

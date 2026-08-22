"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Volume2 } from "lucide-react";
import { DefinitionBlock } from "@/components/DefinitionBlock";
import type { FeedCard } from "@/lib/api";

/** front=题面；answer=翻答案(带首判颜色)；settled=评分确认态 */
export type CardPhase = "front" | "answer" | "settled";
export type FirstJudgement = "known" | "unknown";

interface StudyCardProps {
  card: FeedCard;
  phase: CardPhase;
  judgement?: FirstJudgement;
  settledRating?: number | null;
  showPhonetic?: boolean;
}

export function speakWord(word: string): void {
  try {
    const synth = window.speechSynthesis;
    if (!synth) return;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(word);
    u.lang = "en-US";
    synth.speak(u);
  } catch {
    // 语音合成不可用时静默降级
  }
}

const riseIn = {
  initial: { opacity: 0, y: 24 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -16 },
  transition: { duration: 0.28, ease: "easeOut" as const },
};

export function StudyCard({
  card,
  phase,
  judgement,
  settledRating,
  showPhonetic = false,
}: StudyCardProps) {
  const { fsrs } = card;

  // 终态颜色由「首判 + 评分」共同决定（黄色=中间态）：
  // 认识→继续(3) 绿；认识→误记/遗漏(1) 黄；不认识→回忆模糊(2) 黄；不认识→继续(1) 红
  const settledTone =
    phase === "settled" && settledRating != null
      ? judgement === "known"
        ? settledRating >= 2
          ? ("green" as const)
          : ("yellow" as const)
        : settledRating >= 2
          ? ("yellow" as const)
          : ("red" as const)
      : null;

  const wordColor =
    phase === "front"
      ? "text-foreground"
      : settledTone === "green"
        ? "text-green-600 dark:text-green-400"
        : settledTone === "yellow"
          ? "text-amber-500 dark:text-amber-400"
          : settledTone === "red"
            ? "text-red-500 dark:text-red-400"
            : judgement === "known"
              ? "text-green-600 dark:text-green-400"
              : "text-red-500 dark:text-red-400";

  const settledBadge =
    settledTone === "green"
      ? {
          text: "记住了",
          cls: "border-green-600/25 text-green-700 dark:border-green-400/25 dark:text-green-400",
        }
      : settledTone === "yellow"
        ? {
            text: "还需巩固",
            cls: "border-amber-600/25 text-amber-700 dark:border-amber-400/25 dark:text-amber-400",
          }
        : settledTone === "red"
          ? {
              text: "没记住",
              cls: "border-red-600/25 text-red-700 dark:border-red-400/25 dark:text-red-400",
            }
          : null;

  return (
    <div className="w-full">
      <AnimatePresence mode="wait" initial={false}>
        {phase === "front" ? (
          <motion.div
            key="front"
            {...riseIn}
            className="flex min-h-[320px] flex-col items-center justify-center gap-4 text-center"
          >
            <button
              type="button"
              aria-label="播放发音"
              onClick={() => speakWord(card.headword)}
              className="flex size-9 items-center justify-center rounded-full border text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
            >
              <Volume2 className="size-4" />
            </button>
            {card.early_review && (
              <span className="rounded-full border border-green-600/25 px-2.5 py-0.5 text-xs font-medium text-green-700 dark:border-green-400/25 dark:text-green-400">
                超前复习
              </span>
            )}
            <h1 className="font-display text-5xl font-medium tracking-tight sm:text-6xl">
              {card.headword}
            </h1>
            {showPhonetic && card.phonetic && (
              <p className="font-mono text-sm text-muted-foreground">{card.phonetic}</p>
            )}
            <p className="text-xs text-muted-foreground/60">按 Tab 发音</p>
          </motion.div>
        ) : (
          <motion.div
            key="answer"
            {...riseIn}
            className="flex min-h-[320px] flex-col px-1 text-center sm:px-4"
          >
            <div className="flex items-baseline justify-center gap-3">
              <h2 className={`font-display text-4xl font-medium tracking-tight transition-colors sm:text-5xl ${wordColor}`}>
                {card.headword}
              </h2>
              {showPhonetic && card.phonetic && (
                <span className="font-mono text-xs text-muted-foreground">{card.phonetic}</span>
              )}
              {settledBadge && (
                <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${settledBadge.cls}`}>
                  {settledBadge.text}
                </span>
              )}
            </div>

            <div className="mx-auto mt-5 w-16 border-t" />

            <div className="mt-4 space-y-1.5">
              <DefinitionBlock
                senses={card.senses}
                definitionCn={card.definition_cn}
                fallback="（暂无释义）"
              />
            </div>

            {(card.example_en || card.example_cn) && (
              <div className="mt-5 space-y-1 text-left sm:px-8">
                {card.example_en && (
                  <p className="font-display text-base italic text-foreground/90">
                    {card.example_en}
                  </p>
                )}
                {card.example_cn && (
                  <p className="text-xs text-muted-foreground">{card.example_cn}</p>
                )}
              </div>
            )}

            <p className="mt-auto pt-6 font-mono text-[11px] text-muted-foreground/70">
              难度 {fsrs.difficulty.toFixed(1)} · 稳定性 {fsrs.stability.toFixed(1)}天 ·
              复习 {fsrs.reps}次 · 忘记 {fsrs.lapses}次 · 预计记住{" "}
              {(fsrs.retrievability * 100).toFixed(0)}%
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

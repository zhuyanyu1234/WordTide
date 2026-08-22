"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CornerDownLeft, Loader2, RotateCcw, Volume2 } from "lucide-react";
import { sentencesApi, type FeedCard, type SentenceEvaluation } from "@/lib/api";
import { speakWord } from "@/components/StudyCard";
import { DefinitionBlock } from "@/components/DefinitionBlock";

interface SentencePanelProps {
  card: FeedCard;
  onDone: () => void;
}

const VERDICTS = [
  {
    title: "这个句子没过关",
    cls: "border border-red-600/25 text-red-600 dark:border-red-400/25 dark:text-red-400",
  },
  {
    title: "不错的句子！",
    cls: "border border-primary/30 text-primary",
  },
  {
    title: "完美无瑕的句子！",
    cls: "border border-green-600/25 text-green-700 dark:border-green-400/25 dark:text-green-400",
  },
] as const;

/** 光杆单词/碎片不算句子：少于 2 个英文词，或全是目标词本身。 */
function looksLikeSentence(s: string, headword: string): boolean {
  const words = s.toLowerCase().match(/[a-z']+/g) ?? [];
  if (words.length < 2) return false;
  const target = headword.toLowerCase();
  return words.some((w) => w !== target);
}

export function SentencePanel({ card, onDone }: SentencePanelProps) {
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<SentenceEvaluation | null>(null);
  const [notice, setNotice] = useState<{ kind: "warn" | "error"; text: string } | null>(
    null
  );
  const [attempts, setAttempts] = useState(1);
  const inputRef = useRef<HTMLInputElement>(null);

  // grade 0 = 打回重造，不给过
  const rejected = result?.grade === 0;

  useEffect(() => {
    if (!result) {
      inputRef.current?.focus();
      if (attempts > 1) inputRef.current?.select();
    }
  }, [result, attempts]);

  const submit = async () => {
    const s = text.trim();
    if (!s || submitting) return;
    if (!looksLikeSentence(s, card.headword)) {
      setNotice({
        kind: "warn",
        text: `这还不是一个句子哦，请写一个包含 "${card.headword}" 的完整句子`,
      });
      return;
    }
    setSubmitting(true);
    setNotice(null);
    try {
      setResult(await sentencesApi.evaluate(card.word_id, s));
    } catch {
      setNotice({ kind: "error", text: "提交失败，请重试或跳过造句" });
    } finally {
      setSubmitting(false);
    }
  };

  const retry = () => {
    setResult(null);
    setAttempts((n) => n + 1);
  };

  useEffect(() => {
    if (!result) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === " " || (rejected && e.key === "Enter")) {
        e.preventDefault();
        if (rejected) retry();
        else onDone();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [result, rejected, onDone]);

  const verdict =
    result?.grade != null && VERDICTS[result.grade] ? VERDICTS[result.grade] : null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: "easeOut" }}
      className="flex w-full flex-col px-1 text-center sm:px-4"
    >
      <div className="relative">
        <button
          type="button"
          onClick={onDone}
          disabled={submitting}
          className="absolute -top-2 right-0 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
        >
          我不想造句
        </button>

        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            aria-label="播放发音"
            onClick={() => speakWord(card.headword)}
            className="flex size-9 items-center justify-center rounded-full border bg-background text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
          >
            <Volume2 className="size-4" />
          </button>
          <h2 className="font-display text-3xl font-medium tracking-tight">{card.headword}</h2>
        </div>
        <div className="mt-3 space-y-1">
          <DefinitionBlock
            senses={card.senses}
            definitionCn={card.definition_cn}
            sliceTo={2}
            fallback={null}
          />
        </div>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {!result ? (
          <motion.div
            key="input"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="mt-8 flex flex-col items-center gap-3"
          >
            {attempts > 1 && (
              <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
                第 {attempts} 次尝试 · 根据点评修改后重新提交
              </p>
            )}
            <input
              ref={inputRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void submit();
                }
                if (e.key === "Tab") {
                  e.preventDefault();
                  speakWord(card.headword);
                }
              }}
              placeholder={`请用 "${card.headword}" 造一个句子...`}
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-md border border-input bg-background px-4 py-3 text-base outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
            {notice && (
              <p
                className={
                  notice.kind === "error"
                    ? "text-sm text-destructive"
                    : "text-sm text-amber-600 dark:text-amber-400"
                }
              >
                {notice.text}
              </p>
            )}
            <button
              type="button"
              onClick={() => void submit()}
              disabled={!text.trim() || submitting}
              className="flex items-center gap-2 rounded-md bg-primary px-6 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-40"
            >
              {submitting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <CornerDownLeft className="size-4" />
              )}
              提交造句 (回车)
            </button>
            <p className="text-xs text-muted-foreground/70">按 Tab 发音</p>
          </motion.div>
        ) : (
          <motion.div
            key="result"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="mt-8 flex flex-1 flex-col items-center gap-4"
          >
            {verdict ? (
              <motion.p
                initial={{ scale: 0.5, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ type: "spring", stiffness: 420, damping: 22, delay: 0.05 }}
                className={`rounded-full px-4 py-1.5 text-lg font-bold ${verdict.cls}`}
              >
                {verdict.title}
              </motion.p>
            ) : (
              <p className="text-lg font-semibold text-muted-foreground">句子已保存</p>
            )}
            <motion.p
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.12, duration: 0.2, ease: "easeOut" }}
              className="text-base font-medium text-green-600 dark:text-green-400"
            >
              {text.trim()}
            </motion.p>
            {(result.comment || result.translation) && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.18, duration: 0.22, ease: "easeOut" }}
                className="w-full space-y-2 rounded-md border bg-muted/40 px-4 py-3 text-left"
              >
                {result.comment && (
                  <p className="text-sm leading-relaxed">{result.comment}</p>
                )}
                {result.translation && (
                  <p className="text-sm text-muted-foreground">
                    句子翻译： {result.translation}
                  </p>
                )}
              </motion.div>
            )}
            {rejected ? (
              <motion.button
                type="button"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.24, duration: 0.2 }}
                onClick={retry}
                className="mt-2 flex w-full items-center justify-center gap-2 rounded-md bg-primary py-3 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90 active:translate-y-px"
              >
                <RotateCcw className="size-4" />
                重新造句 <span className="text-sm font-normal opacity-70">(回车)</span>
              </motion.button>
            ) : (
              <motion.button
                type="button"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.24, duration: 0.2 }}
                onClick={onDone}
                className="mt-2 w-full rounded-md bg-primary py-3 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90 active:translate-y-px"
              >
                下一个 <span className="text-sm font-normal opacity-70">(空格)</span>
              </motion.button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

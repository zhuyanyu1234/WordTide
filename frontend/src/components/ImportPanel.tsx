"use client";

import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { Button } from "@/components/ui/button";
import { apiErrorMessage, importApi, type ImportProgress } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
  CheckCircle2,
  ChevronDown,
  FileText,
  Loader2,
  Upload,
  XCircle,
} from "lucide-react";

interface ImportPanelProps {
  wordbookId: number;
  onImportDone: () => void;
}

const ACCEPTED_EXTENSIONS = ".txt,.csv,.json";

const FORMAT_HELP = [
  "TXT：一行一词，或 word|释义，或 word|例句|释义",
  "CSV：表头 word,sentence,definition（或无表头按列序）",
  'JSON：[{"word":"...", "sentence":"...", "definition":"..."}]',
];

export function ImportPanel({ wordbookId, onImportDone }: ImportPanelProps) {
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // 轮询导入进度（每 1s 一次），直到任务结束
  useEffect(() => {
    if (!taskId) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const p = await importApi.progress(taskId);
        if (cancelled) return;
        setProgress(p);
        if (p.status !== "running") {
          window.clearInterval(timer);
          setTaskId(null);
          setUploading(false);
          if (p.status === "done") {
            setFile(null);
            if (inputRef.current) inputRef.current.value = "";
            onImportDone();
          } else if (p.error) {
            setError(p.error);
          }
        }
      } catch {
        // 瞬时网络错误：保持轮询，下次再试
      }
    }, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [taskId, onImportDone]);

  const handleUpload = useCallback(async () => {
    if (!file || uploading) return;
    setUploading(true);
    setError(null);
    setProgress(null);
    try {
      const { task_id } = await importApi.upload(file, wordbookId);
      setTaskId(task_id);
    } catch (e) {
      setUploading(false);
      setError(await apiErrorMessage(e));
    }
  }, [file, uploading, wordbookId]);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) setFile(dropped);
  };

  const percent =
    progress && progress.total > 0
      ? Math.round((progress.done / progress.total) * 100)
      : 0;

  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-4 dark:bg-muted/10">
      {/* 文件选择区 */}
      <div
        role="button"
        tabIndex={0}
        aria-label="选择导入文件"
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") inputRef.current?.click();
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
          dragOver
            ? "border-primary bg-primary/5"
            : "border-border hover:border-primary/50 hover:bg-muted/50"
        )}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED_EXTENSIONS}
          className="hidden"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        {file ? (
          <>
            <FileText className="size-6 text-primary" />
            <p className="max-w-full truncate text-sm font-medium">{file.name}</p>
            <p className="text-xs text-muted-foreground">
              {(file.size / 1024).toFixed(1)} KB · 点击更换文件
            </p>
          </>
        ) : (
          <>
            <Upload className="size-6 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              拖拽文件到此处，或点击选择
            </p>
            <p className="text-xs text-muted-foreground/70">
              支持 .txt / .csv / .json
            </p>
          </>
        )}
      </div>

      {/* 格式说明（折叠） */}
      <div className="rounded-lg border bg-background">
        <button
          type="button"
          onClick={() => setFormatOpen((open) => !open)}
          className="flex w-full items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          aria-expanded={formatOpen}
        >
          格式说明
          <ChevronDown
            className={cn(
              "size-3.5 transition-transform duration-200",
              formatOpen && "rotate-180"
            )}
          />
        </button>
        {formatOpen && (
          <ul className="space-y-1 border-t px-3 py-2 text-xs text-muted-foreground">
            {FORMAT_HELP.map((line) => (
              <li key={line} className="list-disc pl-4">
                {line}
              </li>
            ))}
            <li className="list-disc pl-4">编码：UTF-8 优先，GBK 自动检测</li>
          </ul>
        )}
      </div>

      {/* 上传按钮 */}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          onClick={() => void handleUpload()}
          disabled={!file || uploading}
        >
          {uploading ? (
            <Loader2 className="animate-spin" />
          ) : (
            <Upload />
          )}
          {uploading ? "上传中…" : "开始导入"}
        </Button>
        {file && !uploading && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setFile(null);
              setProgress(null);
              setError(null);
              if (inputRef.current) inputRef.current.value = "";
            }}
          >
            清除
          </Button>
        )}
      </div>

      {/* 进度条 */}
      {progress && progress.status === "running" && (
        <div className="flex flex-col gap-1.5">
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all duration-500 ease-out"
              style={{ width: `${percent}%` }}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            正在导入… {progress.done}/{progress.total}（{percent}%）
          </p>
        </div>
      )}

      {/* 结果摘要 */}
      {progress && progress.status === "done" && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-xs text-green-700 dark:border-green-500/30 dark:bg-green-500/10 dark:text-green-400">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>
            导入完成：共 {progress.total} 词，已补全 {progress.filled}，待补全{" "}
            {progress.pending}
          </span>
        </div>
      )}

      {/* 错误提示 */}
      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <XCircle className="size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
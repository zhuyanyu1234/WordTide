"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ImportPanel } from "@/components/ImportPanel";
import { wordbooksApi, type Wordbook } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
  BookOpen,
  Check,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from "lucide-react";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/40"
        onClick={onClose}
        aria-hidden
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative w-full max-w-sm rounded-lg border bg-card p-5 text-card-foreground shadow-lg"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const inputClass =
  "mt-4 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export default function WordbooksPage() {
  const [books, setBooks] = useState<Wordbook[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<Wordbook | null>(null);
  const [renameName, setRenameName] = useState("");
  const [deleting, setDeleting] = useState<Wordbook | null>(null);
  const [importingId, setImportingId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    try {
      const data = await wordbooksApi.list();
      setBooks(data);
      setError(null);
    } catch {
      setError("加载词书列表失败，请确认后端服务已启动");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const data = await wordbooksApi.list();
        if (cancelled) return;
        setBooks(data);
        setError(null);
      } catch {
        if (cancelled) return;
        setError("加载词书列表失败，请确认后端服务已启动");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleCreate = async () => {
    const name = newName.trim();
    if (!name) return;
    try {
      await wordbooksApi.create(name);
      setCreating(false);
      setNewName("");
      await refresh();
    } catch {
      setError("创建词书失败");
    }
  };

  const handleRename = async () => {
    if (!renaming) return;
    const name = renameName.trim();
    if (!name) return;
    try {
      await wordbooksApi.update(renaming.id, { name });
      setRenaming(null);
      await refresh();
    } catch {
      setError("重命名失败");
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      await wordbooksApi.delete(deleting.id);
      setDeleting(null);
      await refresh();
    } catch {
      setError("删除词书失败");
    }
  };

  const handleSetCurrent = async (book: Wordbook) => {
    setBusyId(book.id);
    try {
      await wordbooksApi.update(book.id, { is_current: true });
      await refresh();
    } catch {
      setError("设置当前词书失败");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="min-h-[calc(100vh-3rem)] flex-1 bg-zinc-50 dark:bg-zinc-950">
      <div className="mx-auto w-full max-w-5xl px-4 py-8">
        {/* 顶部标题 + 新建 */}
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">词书管理</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">
              管理你的词书，导入生词本开始学习
            </p>
          </div>
          <Button onClick={() => setCreating(true)}>
            <Plus />
            新建词书
          </Button>
        </div>

        {/* 错误提示 */}
        {error && (
          <div className="mt-4 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </div>
        )}

        {/* 词书卡片列表 */}
        {loading ? (
          <div className="mt-8 flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            加载中…
          </div>
        ) : books.length === 0 ? (
          <div className="mt-8 flex flex-col items-center gap-3 rounded-lg border border-dashed py-16 text-center">
            <BookOpen className="size-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              还没有词书，点击右上角「新建词书」开始
            </p>
          </div>
        ) : (
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {books.map((book) => {
              const fillPercent =
                book.word_count > 0
                  ? Math.round((book.filled_count / book.word_count) * 100)
                  : 0;
              return (
                <div
                  key={book.id}
                  className={cn(
                    "flex flex-col gap-3 rounded-lg border bg-card p-4 text-card-foreground shadow-sm",
                    book.is_builtin &&
                      "border-blue-500/60 dark:border-blue-400/50"
                  )}
                >
                  {/* 名称 + 徽章 */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="truncate text-sm font-semibold">
                          {book.name}
                        </h3>
                        {book.is_builtin && (
                          <span className="shrink-0 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-700 dark:bg-blue-500/15 dark:text-blue-400">
                            📌 内置
                          </span>
                        )}
                        {book.is_current && (
                          <span className="shrink-0 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700 dark:bg-green-500/15 dark:text-green-400">
                            ✓ 当前
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        创建于 {formatDate(book.created_at)}
                      </p>
                    </div>
                    <BookOpen className="size-5 shrink-0 text-muted-foreground" />
                  </div>

                  {/* 统计标签 */}
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="rounded-md bg-muted px-2 py-0.5 text-muted-foreground">
                      共 {book.word_count} 词
                    </span>
                    <span className="rounded-md bg-green-100 px-2 py-0.5 font-medium text-green-700 dark:bg-green-500/15 dark:text-green-400">
                      已补全 {book.filled_count}
                    </span>
                    <span className="rounded-md bg-muted px-2 py-0.5 text-muted-foreground">
                      待补全 {book.pending_count}
                    </span>
                  </div>

                  {/* 补全进度条 */}
                  {book.word_count > 0 && (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-green-500/80 transition-all duration-500"
                        style={{ width: `${fillPercent}%` }}
                      />
                    </div>
                  )}

                  {/* 操作按钮 */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!book.is_current && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleSetCurrent(book)}
                        disabled={busyId === book.id}
                      >
                        {busyId === book.id ? (
                          <Loader2 className="animate-spin" />
                        ) : (
                          <Check />
                        )}
                        设为当前
                      </Button>
                    )}
                    {!book.is_builtin && (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setRenaming(book);
                            setRenameName(book.name);
                          }}
                        >
                          <Pencil />
                          重命名
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => setDeleting(book)}
                        >
                          <Trash2 />
                          删除
                        </Button>
                      </>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setImportingId(importingId === book.id ? null : book.id)
                      }
                    >
                      <Upload />
                      导入
                    </Button>
                    {book.is_current && book.word_count > 0 && (
                      <>
                        <Button
                          size="sm"
                          variant="default"
                          onClick={() =>
                            (window.location.href = `/study?mode=learn&book=${book.id}`)
                          }
                        >
                          <Play />
                          学习
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            (window.location.href = `/study?mode=browse&book=${book.id}`)
                          }
                        >
                          <BookOpen />
                          浏览
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            (window.location.href = `/study?mode=spell&book=${book.id}`)
                          }
                        >
                          <Pencil />
                          拼写
                        </Button>
                      </>
                    )}
                  </div>

                  {/* 导入面板（展开/收起） */}
                  {importingId === book.id && (
                    <ImportPanel
                      wordbookId={book.id}
                      onImportDone={() => void refresh()}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 新建词书弹窗 */}
      {creating && (
        <Modal title="新建词书" onClose={() => setCreating(false)}>
          <input
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleCreate();
            }}
            placeholder="输入词书名称"
            className={inputClass}
          />
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCreating(false)}>
              取消
            </Button>
            <Button
              onClick={() => void handleCreate()}
              disabled={!newName.trim()}
            >
              创建
            </Button>
          </div>
        </Modal>
      )}

      {/* 重命名弹窗 */}
      {renaming && (
        <Modal title="重命名词书" onClose={() => setRenaming(null)}>
          <input
            autoFocus
            value={renameName}
            onChange={(e) => setRenameName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleRename();
            }}
            placeholder="输入新名称"
            className={inputClass}
          />
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRenaming(null)}>
              取消
            </Button>
            <Button
              onClick={() => void handleRename()}
              disabled={!renameName.trim()}
            >
              保存
            </Button>
          </div>
        </Modal>
      )}

      {/* 删除确认弹窗 */}
      {deleting && (
        <Modal title="删除词书" onClose={() => setDeleting(null)}>
          <p className="mt-3 text-sm text-muted-foreground">
            确定要删除「{deleting.name}」吗？该操作不可恢复。
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              取消
            </Button>
            <Button variant="destructive" onClick={() => void handleDelete()}>
              删除
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { apiErrorMessage, authApi } from "@/lib/api";

function ResetInner() {
  const token = useSearchParams().get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async () => {
    if (busy) return;
    setError(null);
    if (password.length < 8) {
      setError("密码至少 8 位");
      return;
    }
    if (password !== confirm) {
      setError("两次输入的密码不一致");
      return;
    }
    setBusy(true);
    try {
      await authApi.reset(token, password);
      setDone(true);
    } catch (e) {
      setError(await apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm rounded-2xl border bg-white p-6 text-center shadow-sm dark:bg-zinc-950">
          <XCircle className="mx-auto size-10 text-red-500" />
          <p className="mt-4 text-sm font-medium">链接无效：缺少重置参数</p>
          <Link
            href="/forgot"
            className="mt-6 inline-block text-sm text-muted-foreground underline underline-offset-2"
          >
            重新申请重置邮件
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm rounded-2xl border bg-white p-6 shadow-sm dark:bg-zinc-950">
        <h1 className="text-center text-xl font-semibold">设置新密码</h1>
        {done ? (
          <div className="mt-6 flex flex-col items-center gap-4 text-center">
            <CheckCircle2 className="size-10 text-emerald-500" />
            <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400">
              密码已重置，请用新密码登录。
            </p>
            <Link
              href="/login"
              className="rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
            >
              去登录
            </Link>
          </div>
        ) : (
          <form
            className="mt-6 flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">新密码</span>
              <input
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="至少 8 位"
                className="rounded-xl border bg-transparent px-3 py-2.5 outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">确认新密码</span>
              <input
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="再输入一次"
                className="rounded-xl border bg-transparent px-3 py-2.5 outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            {error && (
              <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-500/10 dark:text-red-400">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={busy}
              className="flex items-center justify-center gap-2 rounded-xl bg-primary py-2.5 font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {busy && <Loader2 className="size-4 animate-spin" />}
              重置密码
            </button>
          </form>
        )}
      </div>
    </main>
  );
}

export default function ResetPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          加载中…
        </div>
      }
    >
      <ResetInner />
    </Suspense>
  );
}

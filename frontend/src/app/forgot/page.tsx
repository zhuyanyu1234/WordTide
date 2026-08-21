"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { apiErrorMessage, authApi } from "@/lib/api";

export default function ForgotPage() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const submit = async () => {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      await authApi.forgot(email.trim());
      setSent(true);
    } catch (e) {
      setError(await apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm rounded-2xl border bg-white p-6 shadow-sm dark:bg-zinc-950">
        <h1 className="text-center text-xl font-semibold">找回密码</h1>
        {sent ? (
          <div className="mt-6 flex flex-col gap-4 text-center">
            <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400">
              如果该邮箱已注册，重置邮件已发出，请在 1 小时内完成重置。
            </p>
            <Link
              href="/login"
              className="text-sm text-muted-foreground underline underline-offset-2"
            >
              返回登录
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
              <span className="font-medium">注册邮箱</span>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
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
              发送重置邮件
            </button>
            <Link
              href="/login"
              className="text-center text-sm text-muted-foreground underline underline-offset-2"
            >
              返回登录
            </Link>
          </form>
        )}
      </div>
    </main>
  );
}

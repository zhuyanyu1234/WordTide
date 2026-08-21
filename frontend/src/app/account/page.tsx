"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, LogOut, Mail, UserRound } from "lucide-react";
import { apiErrorMessage, authApi } from "@/lib/api";
import { useAuth } from "@/components/AuthProvider";

function ChangePasswordForm() {
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  const submit = async () => {
    if (busy) return;
    setError(null);
    setOk(false);
    if (newPassword.length < 8) {
      setError("新密码至少 8 位");
      return;
    }
    if (newPassword !== confirm) {
      setError("两次输入的新密码不一致");
      return;
    }
    setBusy(true);
    try {
      await authApi.changePassword(oldPassword, newPassword);
      setOk(true);
      setOldPassword("");
      setNewPassword("");
      setConfirm("");
    } catch (e) {
      setError(await apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">当前密码</span>
        <input
          type="password"
          required
          autoComplete="current-password"
          value={oldPassword}
          onChange={(e) => setOldPassword(e.target.value)}
          className="rounded-xl border bg-transparent px-3 py-2.5 outline-none focus:ring-2 focus:ring-ring"
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">新密码</span>
        <input
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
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
      {ok && (
        <p className="flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400">
          <CheckCircle2 className="size-4 shrink-0" />
          密码已修改
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="flex items-center justify-center gap-2 rounded-xl bg-primary py-2.5 font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
      >
        {busy && <Loader2 className="size-4 animate-spin" />}
        修改密码
      </button>
    </form>
  );
}

export default function AccountPage() {
  const { me, loading, refresh } = useAuth();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);

  const logout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await authApi.logout();
      await refresh();
      router.push("/");
    } finally {
      setLoggingOut(false);
    }
  };

  if (loading) {
    return (
      <main className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        加载中…
      </main>
    );
  }

  if (me == null || me.is_guest) {
    return (
      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm rounded-2xl border bg-white p-6 text-center shadow-sm dark:bg-zinc-950">
          <p className="text-sm font-medium">当前是游客模式</p>
          <p className="mt-2 text-sm text-muted-foreground">
            登录后可管理账号和密码。
          </p>
          <Link
            href="/login"
            className="mt-6 inline-block rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
          >
            去登录
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 py-10">
      <h1 className="text-xl font-semibold">账号设置</h1>

      <div className="mt-6 rounded-2xl border bg-white p-5 dark:bg-zinc-950">
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3 text-sm">
            <UserRound className="size-4 text-muted-foreground" />
            <span className="text-muted-foreground">昵称</span>
            <span className="font-medium">{me.nickname ?? "未设置"}</span>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <Mail className="size-4 text-muted-foreground" />
            <span className="text-muted-foreground">邮箱</span>
            <span className="font-medium">{me.email}</span>
          </div>
        </div>
      </div>

      <div className="mt-6 rounded-2xl border bg-white p-5 dark:bg-zinc-950">
        <h2 className="mb-4 text-sm font-semibold">修改密码</h2>
        <ChangePasswordForm />
        <Link
          href="/forgot"
          className="mt-3 block text-center text-xs text-muted-foreground underline underline-offset-2"
        >
          忘记密码？
        </Link>
      </div>

      <button
        type="button"
        onClick={logout}
        disabled={loggingOut}
        className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl border border-red-200 py-2.5 text-sm font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50 dark:border-red-500/30 dark:text-red-400 dark:hover:bg-red-500/10"
      >
        {loggingOut ? <Loader2 className="size-4 animate-spin" /> : <LogOut className="size-4" />}
        退出登录
      </button>
    </main>
  );
}

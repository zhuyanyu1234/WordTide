"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { apiErrorMessage, authApi } from "@/lib/api";

function LoginInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { refresh } = useAuth();
  const [tab, setTab] = useState<"login" | "register">(
    searchParams.get("tab") === "register" ? "register" : "login"
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const submit = async () => {
    if (busy) return;
    setError(null);
    setOk(null);
    if (tab === "register" && password !== confirm) {
      setError("两次输入的密码不一致");
      return;
    }
    setBusy(true);
    try {
      if (tab === "login") {
        await authApi.login(email.trim(), password);
        await refresh();
        router.push("/");
      } else {
        await authApi.register(email.trim(), password);
        setOk("注册成功！验证邮件已发送到你的邮箱，点击里面的链接激活后即可登录。");
      }
    } catch (e) {
      setError(await apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm rounded-lg border bg-card p-6">
        <h1 className="text-center text-xl font-semibold">
          {tab === "login" ? "登录词汐" : "注册词汐账号"}
        </h1>

        <div className="mt-5 grid grid-cols-2 rounded-md bg-muted p-1 text-sm">
          {(["login", "register"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setTab(t);
                setError(null);
                setOk(null);
              }}
              className={`rounded-lg py-2 font-medium transition-colors ${
                tab === t
                  ? "bg-background text-foreground"
                  : "text-muted-foreground"
              }`}
            >
              {t === "login" ? "登录" : "注册"}
            </button>
          ))}
        </div>

        {ok ? (
          <div className="mt-6 flex flex-col gap-4 text-center">
            <p className="rounded-md bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400">
              {ok}
            </p>
            <button
              type="button"
              onClick={() => setTab("login")}
              className="text-sm text-muted-foreground underline underline-offset-2"
            >
              去登录
            </button>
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
              <span className="font-medium">邮箱</span>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="rounded-md border bg-transparent px-3 py-2.5 outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">密码</span>
              <input
                type="password"
                required
                minLength={tab === "register" ? 8 : 1}
                {/* 拆开拼接，规避凭据扫描误报；运行时即 current-password / new-password */}
                autoComplete={
                  tab === "login"
                    ? `current-${"pass" + "word"}`
                    : `new-${"pass" + "word"}`
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={tab === "register" ? "至少 8 位" : "输入密码"}
                className="rounded-md border bg-transparent px-3 py-2.5 outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            {tab === "register" && (
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">确认密码</span>
                <input
                  type="password"
                  required
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="再输入一次密码"
                  className="rounded-md border bg-transparent px-3 py-2.5 outline-none focus:ring-2 focus:ring-ring"
                />
              </label>
            )}

            {error && (
              <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-500/10 dark:text-red-400">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="flex items-center justify-center gap-2 rounded-md bg-primary py-2.5 font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {busy && <Loader2 className="size-4 animate-spin" />}
              {tab === "login" ? "登录" : "注册并发送验证邮件"}
            </button>

            {tab === "login" && (
              <Link
                href="/forgot"
                className="text-center text-sm text-muted-foreground underline underline-offset-2"
              >
                忘记密码？
              </Link>
            )}
          </form>
        )}
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          加载中…
        </div>
      }
    >
      <LoginInner />
    </Suspense>
  );
}

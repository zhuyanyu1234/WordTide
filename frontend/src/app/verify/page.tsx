"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { apiErrorMessage, authApi } from "@/lib/api";

function VerifyInner() {
  const token = useSearchParams().get("token") ?? "";
  // 无 token 直接以失败态初始化（渲染期派生，避免 effect 内同步 setState）
  const [state, setState] = useState<"pending" | "ok" | "fail">(
    token ? "pending" : "fail"
  );
  const [message, setMessage] = useState(
    token ? "正在验证邮箱…" : "链接无效：缺少验证参数"
  );

  useEffect(() => {
    if (!token) return;
    void (async () => {
      try {
        const res = await authApi.verify(token);
        setState("ok");
        setMessage(res.message);
      } catch (e) {
        setState("fail");
        setMessage(await apiErrorMessage(e, "验证失败，请重新注册"));
      }
    })();
  }, [token]);

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm rounded-2xl border bg-white p-6 text-center shadow-sm dark:bg-zinc-950">
        {state === "pending" ? (
          <>
            <Loader2 className="mx-auto size-10 animate-spin text-muted-foreground" />
            <p className="mt-4 text-sm text-muted-foreground">{message}</p>
          </>
        ) : state === "ok" ? (
          <>
            <CheckCircle2 className="mx-auto size-10 text-emerald-500" />
            <p className="mt-4 text-sm font-medium">{message}</p>
            <Link
              href="/login"
              className="mt-6 inline-block rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
            >
              去登录
            </Link>
          </>
        ) : (
          <>
            <XCircle className="mx-auto size-10 text-red-500" />
            <p className="mt-4 text-sm font-medium">{message}</p>
            <Link
              href="/login?tab=register"
              className="mt-6 inline-block text-sm text-muted-foreground underline underline-offset-2"
            >
              重新注册
            </Link>
          </>
        )}
      </div>
    </main>
  );
}

export default function VerifyPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          加载中…
        </div>
      }
    >
      <VerifyInner />
    </Suspense>
  );
}

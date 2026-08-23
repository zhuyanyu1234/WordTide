"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { LogOut, UserRound } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { authApi } from "@/lib/api";

export function SiteHeader() {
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

  const loggedIn = me != null && !me.is_guest;

  return (
    <>
      <nav className="border-b bg-background">
        <div className="max-w-5xl mx-auto px-4 h-12 flex items-center gap-6">
          <Link href="/" className="text-base font-semibold tracking-wide">
            词汐
          </Link>
          <div className="flex items-center gap-5">
            <Link
              href="/wordbooks"
              className="text-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              词书
            </Link>
            <Link
              href="/browse"
              className="text-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              浏览
            </Link>
            <Link
              href="/spell"
              className="text-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              拼写
            </Link>
            <Link
              href="/sentences"
              className="text-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              造句
            </Link>
            <Link
              href="/insights"
              className="text-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              数据
            </Link>
          </div>
          <div className="ml-auto flex items-center gap-3">
            {loading ? null : loggedIn ? (
              <>
                <Link
                  href="/account"
                  className="flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
                  title="账号设置"
                >
                  <UserRound className="size-4" />
                  <span className="max-w-[160px] truncate">{me?.nickname || me?.email}</span>
                </Link>
                <button
                  type="button"
                  onClick={logout}
                  disabled={loggingOut}
                  className="flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-destructive disabled:opacity-50"
                >
                  <LogOut className="size-4" />
                  登出
                </button>
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  className="text-sm text-muted-foreground transition-colors hover:text-foreground"
                >
                  登录
                </Link>
                <Link
                  href="/login?tab=register"
                  className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/85"
                >
                  注册
                </Link>
              </>
            )}
          </div>
        </div>
      </nav>
      {!loading && !loggedIn && (
        <div className="border-b bg-muted/40">
          <div className="max-w-5xl mx-auto px-4 py-1.5 flex items-center gap-2 text-xs text-muted-foreground">
            <span className="inline-block size-1.5 rounded-full bg-primary/70" />
            <span>游客模式 · 学习数据每日重置，不能导入词书</span>
            <Link
              href="/login?tab=register"
              className="ml-auto font-medium text-primary underline underline-offset-2 hover:text-primary/80"
            >
              注册账号永久保存进度
            </Link>
          </div>
        </div>
      )}
    </>
  );
}

"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { authApi, type AuthMe } from "@/lib/api";

interface AuthContextValue {
  me: AuthMe | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  me: null,
  loading: true,
  refresh: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<AuthMe | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      setMe(await authApi.me());
    } catch {
      // 瞬时网络错误重试一次，仍失败才按游客降级（避免后端抖动误显示游客态）
      try {
        await new Promise((r) => setTimeout(r, 800));
        setMe(await authApi.me());
      } catch {
        setMe({ is_guest: true, email: null, nickname: null });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await refresh();
    })();
  }, [refresh]);

  return (
    <AuthContext.Provider value={{ me, loading, refresh }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

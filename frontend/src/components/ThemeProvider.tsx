"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";
import type { ReactNode } from "react";

/**
 * 主题提供器：基于 next-themes，把当前主题写到 <html> 的 class 上
 * （Tailwind v4 的 dark 变体挂在 html.dark，globals.css 已配 @custom-variant dark）。
 * defaultTheme="system"：首次访问跟随系统；用户切换后由 next-themes 持久化到 localStorage。
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
    >
      {children}
    </NextThemesProvider>
  );
}
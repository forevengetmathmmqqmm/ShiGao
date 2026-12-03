import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

// 全站 HTML 元信息：标题与描述，由 Next.js 注入到 <head>。
export const metadata: Metadata = {
  title: "拾稿｜小说引导助手",
  description: "一步步把脑洞落地为小说",
};

/** 根布局：设置页面语言为中文，并承载所有子页面。 */
export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}

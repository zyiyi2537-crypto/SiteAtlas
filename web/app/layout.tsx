import type { Metadata, Viewport } from "next"
import type { ReactNode } from "react"

import { SiteHeader } from "@/components/site-header"

import "./globals.css"

export const metadata: Metadata = {
  applicationName: "衡图 SiteAtlas",
  title: {
    default: "衡图 SiteAtlas · 全自动托管建站",
    template: "%s · 衡图 SiteAtlas",
  },
  description: "上传公司材料，AI 生成完整网站。你预览确认后，一键发布。",
  icons: {
    icon: [
      { url: "/favicon.ico?v=20261223", sizes: "16x16 32x32 48x48 64x64" },
      { url: "/favicon.svg?v=20261223", type: "image/svg+xml" },
      { url: "/favicon-32.png?v=20261223", type: "image/png", sizes: "32x32" },
      { url: "/favicon-16.png?v=20261223", type: "image/png", sizes: "16x16" },
      { url: "/icon-192.png?v=20261223", type: "image/png", sizes: "192x192" },
      { url: "/icon-512.png?v=20261223", type: "image/png", sizes: "512x512" },
    ],
    apple: [{ url: "/apple-touch-icon.png?v=20261223", sizes: "180x180" }],
    shortcut: ["/favicon.ico?v=20261223"],
  },
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f5f5f7",
}

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode
}>) {
  return (
    <html lang="zh-CN">
      <body className="min-h-dvh bg-background text-foreground antialiased">
        <SiteHeader />
        {children}
      </body>
    </html>
  )
}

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
      {
        url: "/favicon.svg",
        type: "image/svg+xml",
      },
    ],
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

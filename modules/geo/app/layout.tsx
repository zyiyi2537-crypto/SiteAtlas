import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { siteOrigin } from "@/lib/agent-discovery";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  display: "swap",
});

const description =
  "开源、自托管的 AI 品牌可见度监测平台，通过监测任务追踪 DeepSeek、豆包、元宝、文心一言和千问中的品牌提及与引用，支持账户管理、任务执行与监测结果分析。";

export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin()),
  title: "GEO/AEO 品牌监测",
  description,
  openGraph: {
    title: "GEO/AEO 品牌监测",
    description,
    type: "website",
    url: "/",
    siteName: "GEO/AEO 品牌监测",
  },
};

/** Inline script to apply theme before first paint — prevents flash */
const themeScript = `(function(){try{var t=localStorage.getItem('sovereign-theme');if(t==='dark'||(t!=='light'&&window.matchMedia('(prefers-color-scheme:dark)').matches)){document.documentElement.classList.add('dark')}}catch(e){}})()`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body
        suppressHydrationWarning
        className={`${inter.variable} ${jetbrainsMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}

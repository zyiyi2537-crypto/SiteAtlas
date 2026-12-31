"use client"

import { useEffect, useId, useRef, useState } from "react"
import { usePathname } from "next/navigation"
import { Menu, X } from "lucide-react"
import { motion, useReducedMotion } from "motion/react"

import { BrandLockup } from "@/components/brand-logo"
import { Button } from "@/components/ui/button"
import { ShineBorder } from "@/components/ui/shine-border"
import { cn } from "@/lib/utils"

const navigation = [
  { label: "能力", href: "/capabilities" },
  { label: "风格", href: "/styles" },
  { label: "行业", href: "/industries" },
  { label: "流程", href: "/process" },
  { label: "对比", href: "/compare" },
  { label: "服务包", href: "/packages" },
  { label: "FAQ", href: "/faq" },
  { label: "GEO", href: "/geo" },
] as const

const consoleHref = "/console"

export function SiteHeader({ variant }: { variant?: "home" } = {}) {
  const pathname = usePathname()?.replace(/\/+$/, "") || "/"

  if (pathname === consoleHref || pathname.startsWith(`${consoleHref}/`) || (pathname === "/" && variant !== "home")) {
    return null
  }

  return <PublicSiteHeader key={pathname} pathname={pathname} />
}

function PublicSiteHeader({ pathname }: { pathname: string }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [hoveredHref, setHoveredHref] = useState<string | null>(null)
  const [scrolled, setScrolled] = useState(false)
  const reduceMotion = useReducedMotion()
  const headerRef = useRef<HTMLElement>(null)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const menuId = useId()

  useEffect(() => {
    function onScroll() {
      setScrolled(window.scrollY > 24)
    }
    onScroll()
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])

  useEffect(() => {
    if (!menuOpen) {
      return
    }

    const desktop = window.matchMedia("(min-width: 64rem)")

    function handleOutside(event: Event) {
      const header = headerRef.current

      if (
        header &&
        event.target instanceof Node &&
        !header.contains(event.target)
      ) {
        setMenuOpen(false)
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") {
        return
      }

      event.preventDefault()
      setMenuOpen(false)
      menuButtonRef.current?.focus()
    }

    function handleBreakpointChange(event: MediaQueryListEvent) {
      if (event.matches) {
        setMenuOpen(false)
      }
    }

    document.addEventListener("pointerdown", handleOutside)
    document.addEventListener("focusin", handleOutside)
    document.addEventListener("keydown", handleKeyDown)
    desktop.addEventListener("change", handleBreakpointChange)

    return () => {
      document.removeEventListener("pointerdown", handleOutside)
      document.removeEventListener("focusin", handleOutside)
      document.removeEventListener("keydown", handleKeyDown)
      desktop.removeEventListener("change", handleBreakpointChange)
    }
  }, [menuOpen])

  function closeMenu() {
    setMenuOpen(false)
  }

  // 迁移期间保留原生链接，让 nginx 决定由新站还是旧站提供页面。
  // 桌面端指示器用 Motion layoutId 在 hover/active 间弹簧滑动（轻微过冲回弹，简约不弹跳）；
  // 移动端菜单保持静态底色，不做追逐动画。
  function renderNavigationLinks(variant: "desktop" | "mobile") {
    return navigation.map(({ label, href }) => {
      const active = pathname === href
      const highlighted =
        variant === "desktop" && (hoveredHref ?? pathname) === href

      return (
        <a
          key={href}
          href={href}
          aria-current={active ? "page" : undefined}
          onClick={closeMenu}
          onMouseEnter={
            variant === "desktop" ? () => setHoveredHref(href) : undefined
          }
          onFocus={
            variant === "desktop" ? () => setHoveredHref(href) : undefined
          }
          className={cn(
            "relative inline-flex min-h-11 items-center justify-center rounded-xl px-3",
            // 已有颜色过渡与按压 scale 并入同一条声明（Tailwind v4 scale 为独立属性）
            "text-sm font-medium whitespace-nowrap transition-[color,scale] duration-200 ease-out motion-safe:active:scale-[0.97]",
            "outline-none focus-visible:ring-2 focus-visible:ring-primary",
            "motion-reduce:transition-none",
            "lg:min-h-9 lg:rounded-full lg:px-2.5 xl:px-3",
            variant === "mobile" && active
              ? "bg-foreground/[0.06] text-foreground"
              : "text-foreground/75 hover:text-foreground",
            active && "text-foreground"
          )}
        >
          {highlighted && (
            <motion.span
              aria-hidden="true"
              layoutId="site-nav-indicator"
              className="absolute inset-0 rounded-full bg-foreground/[0.06]"
              transition={
                reduceMotion
                  ? { duration: 0 }
                  : { type: "spring", stiffness: 400, damping: 30, mass: 0.9 }
              }
            />
          )}
          <span className="relative">{label}</span>
        </a>
      )
    })
  }

  return (
    <header
      ref={headerRef}
      className={cn(
        "fixed inset-x-0 top-0 z-50 border-b border-[#141416]/[0.06]",
        // 悬浮功能层玻璃：CSS backdrop 材质（通透+细边线），不用实验性折射库，
        // 保证导航文字在所有浏览器可读一致；不支持 backdrop 时回退近实底。
        "pt-[env(safe-area-inset-top)] transition-[background-color,box-shadow] duration-300 motion-reduce:transition-none",
        scrolled
          ? "bg-[rgba(246,246,244,0.97)] shadow-[inset_0_1px_0_rgba(255,255,255,0.65),0_8px_32px_rgba(29,29,31,0.08)] supports-[backdrop-filter:blur(1px)]:bg-[rgba(245,245,247,0.86)] supports-[backdrop-filter:blur(1px)]:backdrop-blur-[24px] supports-[backdrop-filter:blur(1px)]:backdrop-saturate-[180%]"
          : "bg-[rgba(246,246,244,0.94)] shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] supports-[backdrop-filter:blur(1px)]:bg-[rgba(245,245,247,0.72)] supports-[backdrop-filter:blur(1px)]:backdrop-blur-[20px] supports-[backdrop-filter:blur(1px)]:backdrop-saturate-[180%]"
      )}
    >
      <div className={cn("mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 transition-[height] duration-300 motion-reduce:transition-none sm:px-6 lg:px-8", scrolled ? "h-14" : "h-16")}>
        <a
          href="/"
          aria-label="衡图 SiteAtlas 首页"
          onClick={closeMenu}
          className={cn(
            "sa-press inline-flex shrink-0 items-center gap-2.5 rounded-xl",
            "outline-none focus-visible:ring-2 focus-visible:ring-primary",
            "focus-visible:ring-offset-4 focus-visible:ring-offset-white"
          )}
        >
          <BrandLockup />
        </a>

        <nav
          aria-label="官网主导航"
          className="hidden items-center gap-0.5 lg:flex xl:gap-1"
          onMouseLeave={() => setHoveredHref(null)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              setHoveredHref(null)
            }
          }}
        >
          {renderNavigationLinks("desktop")}
        </nav>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="hidden px-4 transition-[color,background-color,border-color,box-shadow,filter,scale] motion-safe:active:scale-[0.97] sm:inline-flex"
          >
            <a href={consoleHref} onClick={closeMenu}>
              登录
            </a>
          </Button>

          <span className="group relative inline-flex rounded-full transition-transform duration-200 ease-out motion-safe:hover:scale-[1.03] motion-safe:active:scale-[0.97]">
            <Button
              asChild
              size="sm"
              className="h-10 rounded-full bg-[#141416] px-5 text-sm text-white shadow-none hover:bg-[#2c2c30] hover:brightness-100 active:bg-[#141416] active:brightness-100 sm:h-9 sm:px-5"
            >
              <a href={consoleHref} onClick={closeMenu}>
                开始建站
              </a>
            </Button>
            <ShineBorder borderWidth={1.5} />
          </span>

          <Button
            ref={menuButtonRef}
            type="button"
            variant="ghost"
            size="sm"
            aria-label={menuOpen ? "关闭导航菜单" : "打开导航菜单"}
            aria-expanded={menuOpen}
            aria-controls={menuId}
            onClick={() => setMenuOpen((current) => !current)}
            className="size-11 shrink-0 p-0 transition-[color,background-color,border-color,box-shadow,filter,scale] motion-safe:active:scale-[0.97] lg:hidden"
          >
            {menuOpen ? (
              <X aria-hidden="true" className="size-5" strokeWidth={1.8} />
            ) : (
              <Menu aria-hidden="true" className="size-5" strokeWidth={1.8} />
            )}
          </Button>
        </div>
      </div>

      <nav
        id={menuId}
        aria-label="移动端官网导航"
        hidden={!menuOpen}
        className={cn(
          "border-t border-border/60 lg:hidden",
          menuOpen && "sa-menu-open"
        )}
      >
        <div
          className={cn(
            "mx-auto max-h-[calc(100dvh_-_4rem_-_env(safe-area-inset-top))]",
            "max-w-7xl overflow-y-auto overscroll-contain px-4 pt-3",
            "pb-[calc(1rem_+_env(safe-area-inset-bottom))] sm:px-6"
          )}
        >
          <div className="grid grid-cols-2 gap-x-2 gap-y-1 sm:grid-cols-4">
            {renderNavigationLinks("mobile")}
          </div>

          <div className="mt-3 border-t border-border/60 pt-3 sm:hidden">
            <Button asChild variant="outline" className="w-full transition-[color,background-color,border-color,box-shadow,filter,scale] motion-safe:active:scale-[0.97]">
              <a href={consoleHref} onClick={closeMenu}>
                登录
              </a>
            </Button>
          </div>
        </div>
      </nav>
    </header>
  )
}

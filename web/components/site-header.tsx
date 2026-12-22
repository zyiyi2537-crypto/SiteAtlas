"use client"

import { useEffect, useId, useRef, useState } from "react"
import { usePathname } from "next/navigation"
import { Menu, X } from "lucide-react"

import { Button } from "@/components/ui/button"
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
  const headerRef = useRef<HTMLElement>(null)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const menuId = useId()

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
  const navigationLinks = navigation.map(({ label, href }) => {
    const active = pathname === href

    return (
      <a
        key={href}
        href={href}
        aria-current={active ? "page" : undefined}
        onClick={closeMenu}
        className={cn(
          "inline-flex min-h-11 items-center justify-center rounded-xl px-3",
          "text-sm font-medium whitespace-nowrap transition-colors duration-200",
          "outline-none focus-visible:ring-2 focus-visible:ring-primary",
          "motion-reduce:transition-none",
          "lg:min-h-9 lg:rounded-full lg:px-2.5 xl:px-3",
          active
            ? "bg-foreground/[0.06] text-foreground"
            : "text-foreground/75 hover:bg-foreground/[0.045] hover:text-foreground"
        )}
      >
        {label}
      </a>
    )
  })

  return (
    <header
      ref={headerRef}
      className={cn(
        "fixed inset-x-0 top-0 z-50 border-b border-[#141416]/[0.06]",
        "bg-[rgba(246,246,244,0.92)] pt-[env(safe-area-inset-top)]",
        "backdrop-blur-[20px] backdrop-saturate-[160%] supports-[backdrop-filter:blur(1px)]:bg-[rgba(246,246,244,0.92)]"
      )}
    >
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        <a
          href="/"
          aria-label="衡图 SiteAtlas 首页"
          onClick={closeMenu}
          className={cn(
            "inline-flex shrink-0 items-center gap-2.5 rounded-xl",
            "outline-none focus-visible:ring-2 focus-visible:ring-primary",
            "focus-visible:ring-offset-4 focus-visible:ring-offset-white"
          )}
        >
          <span
            aria-hidden="true"
            className="grid size-9 place-items-center rounded-[0.7rem] bg-foreground text-lg leading-none font-semibold text-white"
          >
            衡
          </span>

          <span aria-hidden="true" className="flex flex-col gap-0.5">
            <span className="text-[17px] leading-5 font-semibold tracking-[0.04em]">
              衡图
            </span>
            <span className="text-[10px] leading-3 font-medium tracking-[0.16em] text-muted-foreground">
              SITEATLAS
            </span>
          </span>
        </a>

        <nav
          aria-label="官网主导航"
          className="hidden items-center gap-0.5 lg:flex xl:gap-1"
        >
          {navigationLinks}
        </nav>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="hidden px-4 sm:inline-flex"
          >
            <a href={consoleHref} onClick={closeMenu}>
              登录
            </a>
          </Button>

          <Button
            asChild
            size="sm"
            className="h-10 rounded-full bg-[#141416] px-5 text-sm text-white shadow-none hover:bg-[#2c2c30] hover:brightness-100 active:bg-[#141416] active:brightness-100 sm:h-9 sm:px-5"
          >
            <a href={consoleHref} onClick={closeMenu}>
              开始建站
            </a>
          </Button>

          <Button
            ref={menuButtonRef}
            type="button"
            variant="ghost"
            size="sm"
            aria-label={menuOpen ? "关闭导航菜单" : "打开导航菜单"}
            aria-expanded={menuOpen}
            aria-controls={menuId}
            onClick={() => setMenuOpen((current) => !current)}
            className="size-11 shrink-0 p-0 lg:hidden"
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
        className="border-t border-border/60 lg:hidden"
      >
        <div
          className={cn(
            "mx-auto max-h-[calc(100dvh_-_4rem_-_env(safe-area-inset-top))]",
            "max-w-7xl overflow-y-auto overscroll-contain px-4 pt-3",
            "pb-[calc(1rem_+_env(safe-area-inset-bottom))] sm:px-6"
          )}
        >
          <div className="grid grid-cols-2 gap-x-2 gap-y-1 sm:grid-cols-4">
            {navigationLinks}
          </div>

          <div className="mt-3 border-t border-border/60 pt-3 sm:hidden">
            <Button asChild variant="outline" className="w-full">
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

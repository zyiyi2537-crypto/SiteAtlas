import type { ComponentProps } from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  [
    "inline-flex shrink-0 items-center justify-center gap-2",
    "rounded-full font-medium whitespace-nowrap",
    "outline-none transition-[color,background-color,border-color,box-shadow,filter]",
    "duration-200 motion-reduce:transition-none",
    "focus-visible:ring-2 focus-visible:ring-primary",
    "focus-visible:ring-offset-2 focus-visible:ring-offset-background",
    "disabled:pointer-events-none disabled:opacity-50",
    "aria-disabled:pointer-events-none aria-disabled:opacity-50",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
    "[&_svg:not([class*='size-'])]:size-4",
  ],
  {
    variants: {
      variant: {
        default: [
          "bg-primary text-white",
          "hover:brightness-95 active:brightness-90",
        ],
        secondary: [
          "bg-foreground/[0.06] text-foreground",
          "hover:bg-foreground/10 active:bg-foreground/15",
        ],
        outline: [
          "border border-border bg-white text-foreground",
          "hover:border-foreground/30 hover:bg-background",
          "active:bg-foreground/[0.06]",
        ],
        ghost: [
          "bg-transparent text-foreground",
          "hover:bg-foreground/[0.055] active:bg-foreground/10",
        ],
      },
      size: {
        sm: "h-9 gap-1.5 px-3.5 text-sm",
        default: "h-11 px-5 text-sm",
        lg: "h-12 gap-2.5 px-6 text-base",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

type ButtonProps = ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  type,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      type={type ?? (asChild ? undefined : "button")}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  )
}

export { Button, buttonVariants }
export type { ButtonProps }

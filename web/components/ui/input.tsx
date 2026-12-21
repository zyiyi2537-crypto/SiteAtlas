import type { ComponentProps } from "react"

import { cn } from "@/lib/utils"

type InputProps = ComponentProps<"input">

function Input({ className, type = "text", ...props }: InputProps) {
  return (
    <input
      data-slot="input"
      type={type}
      className={cn(
        "flex h-11 w-full min-w-0 rounded-xl border border-border",
        "bg-white px-3.5 py-2 text-base text-foreground md:text-sm",
        "outline-none transition-[border-color,box-shadow]",
        "duration-200 motion-reduce:transition-none",
        "placeholder:text-muted-foreground",
        "selection:bg-primary selection:text-white",
        "focus-visible:border-primary focus-visible:ring-[3px]",
        "focus-visible:ring-primary/20",
        "aria-invalid:border-red-600 aria-invalid:focus-visible:ring-red-600/20",
        "disabled:cursor-not-allowed disabled:bg-background disabled:opacity-60",
        "file:mr-3 file:inline-flex file:h-7 file:items-center",
        "file:border-0 file:bg-transparent file:p-0",
        "file:text-sm file:font-medium file:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export { Input }
export type { InputProps }

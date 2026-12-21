/**
 * Shared menu surface recipe. Select, context menu and combobox keep their
 * own semantics and consume the same panel, row and motion treatment.
 */

export const MENU_POPOVER_SURFACE = [
  "z-50 max-w-full overflow-y-auto outline-none",
  "rounded-xl border border-border bg-popover p-2.5 text-popover-foreground shadow-md",
  "transition duration-150 ease-out motion-reduce:transition-none",
  "data-[entering]:scale-95 data-[entering]:opacity-0",
  "data-[exiting]:scale-95 data-[exiting]:opacity-0",
].join(" ")

export const MENU_POPOVER_COMPACT = "rounded-lg p-1"

export const MENU_ITEM_COMPACT = "px-2 py-1.5"

export const MENU_ITEMS_CONTAINER = "flex w-full flex-col gap-1 outline-none"

export const MENU_ITEM = [
  "flex w-full cursor-pointer items-center gap-2 rounded-md p-2 text-start text-sm text-foreground outline-none",
  "transition-colors motion-reduce:transition-none",
].join(" ")

export const MENU_ITEM_ACTIVE = "bg-accent text-accent-foreground"

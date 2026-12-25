import { cn } from "../../lib/utils";

/*
 * The columns of the pane beside the list. An open email, the one that is still loading, and the people who wait while
 * none is open all stand in them, so the text starts at the same place and opening an email moves nothing.
 */

/** What holds them. It is one column with everything in it, or the reply at its end couldn't stay in view all the way up. */
export const paneTracks = "relative flex min-h-full flex-col pl-6 pr-4";

/** The line at the top, where every card has its title. It stays there while a long email scrolls under it. */
export const paneBar = "sticky top-0 z-10 order-first -mr-2 flex h-11 shrink-0 items-center gap-2 bg-base-2 pr-2 pt-1";

/** The text: up to 720px. With room for it, what the other tools know stands 40px beside it. Not while a fix is open. */
export const textColumn = (folded: boolean) => cn("w-full min-w-0 max-w-[720px] shrink-0", !folded && "min-[1200px]:max-w-[min(720px,calc(100%-304px))]");
export const factColumn = "min-[1200px]:absolute min-[1200px]:left-[min(784px,calc(100%-280px))] min-[1200px]:top-[54px] min-[1200px]:mt-0 min-[1200px]:w-[264px] min-[1200px]:max-w-none min-[1200px]:pb-5";

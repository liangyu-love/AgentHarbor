import { createContext, type CSSProperties, type ReactNode } from "react";

import { cn } from "@/lib/utils";

type PageStageState = "active" | "exiting" | "idle";

export const PageActiveContext = createContext(true);

interface PageStageProps {
  state: PageStageState;
  padded?: boolean;
  /** 与内容外壳一起做纵向 flex 撑满（如账号管理分栏） */
  fillHeight?: boolean;
  scrollable?: boolean;
  children: ReactNode;
}

export function PageStage({
  state,
  padded = true,
  fillHeight = false,
  scrollable = true,
  children,
}: PageStageProps) {
  const shellTransitionStyle: CSSProperties = {
    transitionDuration: state === "active" ? "180ms" : "150ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0.82, 0.3, 1)",
  };
  const contentTransitionStyle: CSSProperties = {
    transitionDuration: state === "active" ? "300ms" : "160ms",
    transitionTimingFunction: "cubic-bezier(0.16, 1, 0.3, 1)",
    transitionDelay: state === "active" ? "20ms" : "0ms",
  };

  return (
    <section
      data-page-scroll-container={scrollable ? "" : undefined}
      data-page-inactive={state !== "active" ? "" : undefined}
      aria-hidden={state !== "active"}
      style={shellTransitionStyle}
      className={cn(
        "absolute inset-0 transition-opacity motion-reduce:transition-none",
        scrollable ? "overflow-y-auto" : "overflow-hidden",
        state === "active" && "z-20 opacity-100 pointer-events-auto",
        state === "exiting" && "z-10 opacity-0 pointer-events-none",
        // A page kept for later is not laid out, painted or composited: it holds
        // its DOM and state but no rendering memory, and keeps its scroll position.
        state === "idle" && "invisible z-0 opacity-0 pointer-events-none [content-visibility:hidden]",
      )}
    >
      <PageActiveContext.Provider value={state === "active"}>
        <div
          style={contentTransitionStyle}
          // No standing will-change or GPU transform: either keeps a page-sized layer
          // alive for good; the browser promotes the page only while it moves.
          className={cn(
            "h-full transition-[opacity,transform] motion-reduce:transition-none",
            state === "active" && "opacity-100 translate-y-0",
            state === "exiting" && "opacity-0 -translate-y-1",
            state === "idle" && "opacity-0 translate-y-2",
          )}
        >
          {padded ? (
            <div
              className={cn(
                "w-full min-w-0 px-4 pb-6 pt-[9px] lg:px-6 lg:pt-[17px]",
                fillHeight && "flex h-full min-h-0 flex-col",
              )}
            >
              {children}
            </div>
          ) : (
            children
          )}
        </div>
      </PageActiveContext.Provider>
    </section>
  );
}

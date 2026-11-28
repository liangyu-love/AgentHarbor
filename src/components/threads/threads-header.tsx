import { useTranslation } from "react-i18next";
import { MessagesSquare, RotateCw } from "lucide-react";
import { PageHero } from "@/components/layout/page-hero";
import { Button } from "@/components/ui/button";
import { ButtonBusyContent } from "@/components/ui/button-busy-content";
import { SegmentedOptions } from "@/components/ui/segmented-options";
import { ThreadToolbar } from "@/components/threads/thread-toolbar";
import { ThreadMetrics } from "@/components/threads/thread-metrics";
import type { ConversationSource } from "@/types/threads";
import type { ThreadList } from "@/components/threads/use-thread-list";

// The page's search console: which client, what to find, and what is in scope.
export function ThreadsHeader({ list }: { list: ThreadList }) {
  const { t } = useTranslation();
  const { source, setSource, sourceBusy, refreshAction, handleRefresh } = list;

  return (
    <PageHero
      kicker="Conversations"
      icon={<MessagesSquare />}
      title={t("threads.title")}
      description={t("threads.heroSubtitle")}
      childrenClassName="border-t-0 p-0 sm:px-0"
      actions={
        <>
          <div data-thread-source-controls>
            <SegmentedOptions
              items={[
                { value: "codex", label: "Codex", disabled: sourceBusy },
                { value: "claudeCode", label: "Claude Code", disabled: sourceBusy },
              ]}
              value={source}
              onChange={(value) => setSource(value as ConversationSource)}
            />
          </div>
          <Button
            variant="outline"
            className="h-9 rounded-xl bg-background/80 px-3.5 text-xs font-semibold"
            onClick={() => void handleRefresh()}
            disabled={refreshAction.busy}
          >
            <ButtonBusyContent
              busy={refreshAction.busy}
              idleIcon={<RotateCw className="h-3.5 w-3.5" />}
              idleLabel={t("threads.refresh")}
            />
          </Button>
        </>
      }
    >
      <ThreadToolbar list={list} />
      <ThreadMetrics list={list} />
    </PageHero>
  );
}

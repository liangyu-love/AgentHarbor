import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState } from "react";
import { PenLine, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { MarkupEditor } from "./markup-editor";
import { usePointerSort } from "./use-pointer-sort";
import { MAX_REFERENCES, type ReferenceImage } from "./workbench-types";

const moved = <T,>(items: T[], from: number, to: number) => {
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
};

/** The image-to-image references, in the order the prompt names them: 图1, 图2… */
export function ReferenceStrip({ references, setReferences, upload, dropping, markupSupported }: {
  references: ReferenceImage[];
  setReferences: (references: ReferenceImage[]) => void;
  upload: (files: File[]) => Promise<void>;
  /** Pictures are being dragged over the workbench; they land here. */
  dropping: boolean;
  /** The model takes marks drawn over 图1 as edit instructions. */
  markupSupported: boolean;
}) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  // A newly added reference glows briefly, so a load from the canvas, gallery or materials is seen.
  const [fresh, setFresh] = useState(false);
  const count = useRef(references.length);
  useEffect(() => {
    const grew = references.length > count.current;
    count.current = references.length;
    if (!grew) return;
    setFresh(true);
    const timer = window.setTimeout(() => setFresh(false), 1400);
    return () => window.clearTimeout(timer);
  }, [references.length]);
  const sort = usePointerSort({ onMove: (from, to) => setReferences(moved(references, from, to)) });
  const single = references.length === 1;
  const [marking, setMarking] = useState<string | null>(null);
  const marked = references.find(item => item.key === marking);
  // Marks travel with 图1 alone; elsewhere, or on a model without markup, they wait unsent.
  const strayMarks = references.some((item, index) => item.markup && (index > 0 || !markupSupported));
  return (
    <div
      data-image-reference
      data-fresh={fresh || undefined}
      data-dropping={dropping || undefined}
      className={cn(
        "relative rounded-xl border bg-background/50 p-3.5 transition-[border-color,background-color,box-shadow] duration-500 motion-reduce:transition-none",
        references.length > 0 ? "border-solid border-border" : "border-dashed border-border/80",
        fresh && "border-[#b83b38]/55 bg-[#b83b38]/[0.04] shadow-[0_0_0_3px_rgba(184,59,56,0.12)] dark:border-[#d94f4b]/55",
        dropping && "border-dashed border-[#b83b38]/70 bg-[#b83b38]/[0.06] duration-150 dark:border-[#d94f4b]/70",
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-serif text-xs font-semibold text-foreground/90">
            {t("image.studio.refs.title")}
            {references.length > 0 && (
              <span className="ml-1.5 font-sans text-[10px] font-normal tabular-nums text-muted-foreground">
                {references.length}/{MAX_REFERENCES}
              </span>
            )}
          </p>
          <p className="font-serif text-[11px] text-muted-foreground">
            {references.length > 1
              ? t("image.studio.refs.orderHint")
              : t("image.studio.refs.addHint", { max: MAX_REFERENCES })}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <input
            ref={inputRef}
            className="hidden"
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp"
            onChange={event => {
              void upload(Array.from(event.target.files ?? []));
              event.target.value = "";
            }}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 font-serif text-xs"
            disabled={references.length >= MAX_REFERENCES}
            onClick={() => inputRef.current?.click()}
          >
            <Upload className="h-3.5 w-3.5" />
            {t("image.studio.refs.choose")}
          </Button>
          {references.length > 1 && (
            <Button type="button" size="sm" variant="ghost" className="h-8 px-2 font-serif text-xs text-muted-foreground hover:text-destructive"
              onClick={() => setReferences([])}>
              {t("image.studio.common.clear")}
            </Button>
          )}
        </div>
      </div>
      {references.length > 0 && (
        <div className={cn("mt-3 flex flex-wrap gap-2", sort.drag && "select-none")}>
          {references.map((item, index) => {
            const label = t("image.studio.refs.imageN", { index: index + 1 });
            const dragging = sort.drag?.from === index;
            const dropTarget = sort.drag?.over === index && !dragging;
            return (
              <div
                key={item.key}
                ref={sort.itemRef(index)}
                data-reference={label}
                className={cn(
                  "group/reference relative rounded-lg border bg-card/60 p-1 transition-[opacity,box-shadow]",
                  single ? "w-full" : "w-[5.5rem]",
                  dragging && "opacity-50",
                  dropTarget && "ring-2 ring-[#b83b38]/40",
                )}
              >
                <button
                  type="button"
                  aria-label={t("image.studio.refs.itemAria", { label, name: item.name ? t("image.studio.refs.nameSuffix", { name: item.name }) : "" })}
                  title={references.length > 1 ? t("image.studio.refs.reorder") : undefined}
                  className={cn(
                    "block w-full touch-none rounded outline-none focus-visible:ring-2 focus-visible:ring-[#b83b38]/35",
                    references.length > 1 && "cursor-grab active:cursor-grabbing",
                  )}
                  {...sort.handleProps(index, references.length)}
                >
                  <span className={cn("relative block", single && "mx-auto w-fit")}>
                  <img
                    src={item.src}
                    alt={item.name ? t("image.studio.refs.altNamed", { label, name: item.name }) : t("image.studio.refs.alt", { label })}
                    draggable={false}
                    className={cn("mx-auto rounded", single ? "max-h-48 object-contain" : "h-20 w-full object-cover")}
                  />
                  {item.markup && (
                    <img src={item.markup.src} alt="" aria-hidden draggable={false} data-reference-markup
                      className={cn("pointer-events-none absolute inset-0 h-full w-full rounded", single ? "object-contain" : "object-cover", (index > 0 || !markupSupported) && "opacity-40")} />
                  )}
                  </span>
                </button>
                {markupSupported && index === 0 && (
                  <button
                    type="button"
                    data-markup-open
                    onClick={() => setMarking(item.key)}
                    title={t("image.studio.markup.openTip")}
                    className={cn(
                      "absolute bottom-1.5 right-1.5 flex items-center gap-1 rounded-full px-1.5 py-0.5 font-serif text-[10px] font-semibold shadow-sm ring-1 transition-colors",
                      item.markup ? "bg-[#b83b38] text-white ring-[#b83b38]/50" : "bg-background/90 text-foreground/80 ring-border/60 hover:text-[#b83b38]",
                      !single && item.name && "bottom-6",
                    )}
                  >
                    <PenLine className="h-3 w-3" />
                    {item.markup ? t("image.studio.markup.edit") : t("image.studio.markup.open")}
                  </button>
                )}
                <span className="pointer-events-none absolute left-1.5 top-1.5 rounded bg-black/55 px-1 font-sans text-[10px] font-semibold text-white">
                  {label}
                </span>
                {item.name && (
                  <p className="mt-0.5 truncate px-0.5 text-center font-serif text-[10px] text-muted-foreground" title={item.note || item.name}>
                    {item.name}
                  </p>
                )}
                <button
                  type="button"
                  aria-label={t("image.studio.refs.remove", { label })}
                  title={t("image.studio.refs.remove", { label })}
                  onClick={() => setReferences(references.filter(other => other.key !== item.key))}
                  className="absolute right-1 top-1 rounded-full bg-background/90 p-0.5 text-muted-foreground shadow-sm ring-1 ring-border/60 hover:text-destructive"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
      {strayMarks && (
        <p className="mt-2 font-serif text-[11px] text-amber-700 dark:text-amber-400" data-markup-stray>
          {markupSupported ? t("image.studio.markup.onlyFirst") : t("image.studio.markup.unsupported")}
        </p>
      )}
      {marked && (
        <MarkupEditor
          open
          src={marked.src}
          label={t("image.studio.refs.imageN", { index: references.indexOf(marked) + 1 })}
          markup={marked.markup}
          onClose={() => setMarking(null)}
          onSave={markup => {
            setReferences(references.map(item => item.key === marked.key ? { ...item, markup } : item));
            setMarking(null);
          }}
        />
      )}
    </div>
  );
}

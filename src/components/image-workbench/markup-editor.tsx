import { useTranslation } from "react-i18next";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Circle, Eraser, MoveUpRight, PenLine, Redo2, Square, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { Markup, MarkupStroke, MarkupTool } from "./workbench-types";

const PREFIX = "image.studio.markup.";
/** OpenAI's cap for both the picture and its markup layer. */
const MAX_PIXELS = 16_777_216;
const TOOLS: Array<{ tool: MarkupTool; icon: typeof PenLine }> = [
  { tool: "pen", icon: PenLine },
  { tool: "ellipse", icon: Circle },
  { tool: "rect", icon: Square },
  { tool: "arrow", icon: MoveUpRight },
  { tool: "eraser", icon: Eraser },
];
const COLORS = ["#ef4444", "#facc15", "#22c55e", "#3b82f6", "#ffffff"] as const;
/** Stroke widths as a share of the picture's longer side, so marks look alike on any size. */
const WIDTHS = [["thin", 0.004], ["medium", 0.008], ["thick", 0.016]] as const;

/** Draw the strokes on a transparent canvas; the eraser cuts back to transparency. */
export function drawStrokes(context: CanvasRenderingContext2D, strokes: MarkupStroke[]) {
  context.clearRect(0, 0, context.canvas.width, context.canvas.height);
  for (const stroke of strokes) {
    const [start] = stroke.points;
    const end = stroke.points[stroke.points.length - 1];
    if (!start || !end) continue;
    context.save();
    context.globalCompositeOperation = stroke.tool === "eraser" ? "destination-out" : "source-over";
    context.strokeStyle = stroke.color;
    context.fillStyle = stroke.color;
    context.lineWidth = stroke.width;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    if (stroke.tool === "pen" || stroke.tool === "eraser") {
      context.moveTo(start[0], start[1]);
      for (const [x, y] of stroke.points.slice(1)) context.lineTo(x, y);
      if (stroke.points.length === 1) context.lineTo(start[0] + 0.01, start[1]);
      context.stroke();
    } else if (stroke.tool === "rect") {
      context.strokeRect(Math.min(start[0], end[0]), Math.min(start[1], end[1]), Math.abs(end[0] - start[0]), Math.abs(end[1] - start[1]));
    } else if (stroke.tool === "ellipse") {
      const radiusX = Math.abs(end[0] - start[0]) / 2;
      const radiusY = Math.abs(end[1] - start[1]) / 2;
      context.ellipse((start[0] + end[0]) / 2, (start[1] + end[1]) / 2, Math.max(radiusX, 0.5), Math.max(radiusY, 0.5), 0, 0, Math.PI * 2);
      context.stroke();
    } else {
      const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
      const head = Math.max(stroke.width * 4, 12);
      context.moveTo(start[0], start[1]);
      context.lineTo(end[0], end[1]);
      context.stroke();
      context.beginPath();
      context.moveTo(end[0], end[1]);
      context.lineTo(end[0] - head * Math.cos(angle - Math.PI / 7), end[1] - head * Math.sin(angle - Math.PI / 7));
      context.lineTo(end[0] - head * Math.cos(angle + Math.PI / 7), end[1] - head * Math.sin(angle + Math.PI / 7));
      context.closePath();
      context.fill();
    }
    context.restore();
  }
}

/**
 * Mark up a reference: circle, box or point at what should change. The marks are saved as a
 * transparent PNG exactly as large as the picture, which is what markup-guided edits expect.
 */
export function MarkupEditor({ open, src, label, markup, onSave, onClose }: {
  open: boolean;
  src: string;
  label: string;
  markup?: Markup;
  onSave: (markup: Markup | undefined) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [strokes, setStrokes] = useState<MarkupStroke[]>(markup?.strokes ?? []);
  const [undone, setUndone] = useState<MarkupStroke[]>([]);
  const [tool, setTool] = useState<MarkupTool>("ellipse");
  const [color, setColor] = useState<string>(COLORS[0]);
  const [widthIndex, setWidthIndex] = useState(1);
  const draft = useRef<MarkupStroke | null>(null);
  const frame = useRef(0);

  useEffect(() => {
    if (!open) return;
    setStrokes(markup?.strokes ?? []);
    setUndone([]);
    setNatural(null);
    const image = new Image();
    image.onload = () => setNatural({ width: image.naturalWidth, height: image.naturalHeight });
    image.src = src;
  }, [open, src, markup]);

  const redraw = useCallback(() => {
    const context = canvasRef.current?.getContext("2d");
    if (!context) return;
    drawStrokes(context, draft.current ? [...strokes, draft.current] : strokes);
  }, [strokes]);

  useEffect(() => { redraw(); }, [redraw, natural]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const tooLarge = Boolean(natural && natural.width * natural.height > MAX_PIXELS);
  const longer = natural ? Math.max(natural.width, natural.height) : 1024;

  const pointAt = (event: ReactPointerEvent<HTMLCanvasElement>): [number, number] => {
    const box = event.currentTarget.getBoundingClientRect();
    const scaleX = (natural?.width ?? box.width) / box.width;
    const scaleY = (natural?.height ?? box.height) / box.height;
    return [(event.clientX - box.left) * scaleX, (event.clientY - box.top) * scaleY];
  };

  const begin = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!natural || tooLarge || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const width = Math.max(2, Math.round(longer * WIDTHS[widthIndex][1] * (tool === "eraser" ? 2.5 : 1)));
    draft.current = { tool, color, width, points: [pointAt(event)] };
    redraw();
  };

  const move = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const stroke = draft.current;
    if (!stroke) return;
    const point = pointAt(event);
    if (stroke.tool === "pen" || stroke.tool === "eraser") stroke.points.push(point);
    else stroke.points = [stroke.points[0], point];
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(redraw);
  };

  const finish = () => {
    const stroke = draft.current;
    draft.current = null;
    if (!stroke) return;
    const [start] = stroke.points;
    const end = stroke.points[stroke.points.length - 1];
    // A shape needs some size; a click alone leaves nothing but a dot for the pen.
    const tiny = stroke.tool !== "pen" && stroke.tool !== "eraser" && Math.hypot(end[0] - start[0], end[1] - start[1]) < stroke.width * 2;
    if (tiny) { redraw(); return; }
    setStrokes(current => [...current, stroke]);
    setUndone([]);
  };

  const undo = useCallback(() => {
    setStrokes(current => {
      if (current.length === 0) return current;
      setUndone(done => [...done, current[current.length - 1]]);
      return current.slice(0, -1);
    });
  }, []);
  const redo = useCallback(() => {
    setUndone(done => {
      if (done.length === 0) return done;
      setStrokes(current => [...current, done[done.length - 1]]);
      return done.slice(0, -1);
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "z") return;
      event.preventDefault();
      if (event.shiftKey) redo(); else undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, undo, redo]);

  const save = () => {
    const canvas = canvasRef.current;
    // Only erasing leaves nothing to send; a layer is kept only while something is drawn.
    const drawn = strokes.some(stroke => stroke.tool !== "eraser");
    if (!canvas || !drawn) { onSave(undefined); return; }
    drawStrokes(canvas.getContext("2d")!, strokes);
    onSave({ strokes, src: canvas.toDataURL("image/png") });
  };

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}>
      <DialogContent className="ink-hero ink-paper-bg max-w-4xl gap-3 p-5" data-markup-editor>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-serif">
            <span aria-hidden className="ink-seal h-6 w-6 rounded-[0.3rem] text-[11px] tracking-normal">{t(PREFIX + "seal")}</span>
            {t(PREFIX + "title", { label })}
          </DialogTitle>
          <DialogDescription className="font-serif text-xs">{t(PREFIX + "hint")}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label={t(PREFIX + "toolbar")}>
          <div role="radiogroup" aria-label={t(PREFIX + "toolLabel")} className="flex items-center rounded-[0.65rem] bg-black/[0.04] p-0.5 ring-1 ring-border/50 dark:bg-white/[0.04]">
            {TOOLS.map(({ tool: value, icon: Icon }) => (
              <button key={value} type="button" role="radio" aria-checked={tool === value} data-markup-tool={value}
                title={t(`${PREFIX}tools.${value}`)} aria-label={t(`${PREFIX}tools.${value}`)} onClick={() => setTool(value)}
                className={cn("flex h-8 w-8 items-center justify-center rounded-[0.5rem] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#b83b38]/35", tool === value ? "bg-background font-bold text-[#b83b38] shadow-xs dark:bg-white/[0.08] dark:text-[#fca5a5]" : "text-muted-foreground hover:text-foreground")}>
                <Icon className="h-4 w-4" />
              </button>
            ))}
          </div>
          <div role="radiogroup" aria-label={t(PREFIX + "colorLabel")} className="flex items-center gap-1.5 px-1">
            {COLORS.map(value => (
              <button key={value} type="button" role="radio" aria-checked={color === value} aria-label={t(`${PREFIX}colors.${value.slice(1)}`)}
                title={t(`${PREFIX}colors.${value.slice(1)}`)} onClick={() => setColor(value)} disabled={tool === "eraser"}
                className={cn("h-6 w-6 rounded-full ring-1 ring-inset ring-black/15 transition-transform disabled:opacity-40", color === value && "scale-110 outline outline-2 outline-offset-2 outline-[#b83b38]/70 dark:outline-[#fca5a5]/70")}
                style={{ backgroundColor: value }} />
            ))}
          </div>
          <div role="radiogroup" aria-label={t(PREFIX + "widthLabel")} className="flex items-center rounded-[0.65rem] bg-black/[0.04] p-0.5 ring-1 ring-border/50 dark:bg-white/[0.04] text-xs">
            {WIDTHS.map(([name], index) => (
              <button key={name} type="button" role="radio" aria-checked={widthIndex === index} onClick={() => setWidthIndex(index)}
                className={cn("h-8 rounded-[0.5rem] px-2.5 font-serif outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#b83b38]/35", widthIndex === index ? "bg-background font-bold text-[#b83b38] shadow-xs dark:bg-white/[0.08] dark:text-[#fca5a5]" : "text-muted-foreground hover:text-foreground")}>
                {t(`${PREFIX}widths.${name}`)}
              </button>
            ))}
          </div>
          <div className="ml-auto flex items-center gap-1">
            <Button type="button" size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={undo} disabled={strokes.length === 0} aria-label={t(PREFIX + "undo")} title={t(PREFIX + "undo")}>
              <Undo2 className="h-4 w-4" />
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={redo} disabled={undone.length === 0} aria-label={t(PREFIX + "redo")} title={t(PREFIX + "redo")}>
              <Redo2 className="h-4 w-4" />
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-8 gap-1 px-2 font-serif text-xs text-muted-foreground hover:text-destructive"
              onClick={() => { setUndone([]); setStrokes([]); }} disabled={strokes.length === 0}>
              <Trash2 className="h-3.5 w-3.5" />
              {t(PREFIX + "clear")}
            </Button>
          </div>
        </div>

        <div className="ink-scroll-frame flex min-h-48 items-center justify-center overflow-hidden p-3">
          {natural ? (
            <div className="relative inline-block max-w-full">
              <img src={src} alt={label} draggable={false} className="block max-h-[60vh] max-w-full select-none rounded-md object-contain shadow-sm" />
              <canvas
                ref={canvasRef}
                width={natural.width}
                height={natural.height}
                data-markup-canvas
                aria-label={t(PREFIX + "canvas")}
                className={cn("absolute inset-0 h-full w-full touch-none", tooLarge ? "cursor-not-allowed" : "cursor-crosshair")}
                onPointerDown={begin}
                onPointerMove={move}
                onPointerUp={finish}
                onPointerCancel={finish}
              />
            </div>
          ) : (
            <p className="font-serif text-xs text-muted-foreground">{t(PREFIX + "loading")}</p>
          )}
        </div>
        {tooLarge && <p className="font-serif text-xs text-destructive">{t(PREFIX + "tooLarge")}</p>}

        <DialogFooter className="gap-2 sm:gap-2">
          {markup && (
            <Button type="button" variant="ghost" size="sm" className="mr-auto font-serif text-muted-foreground hover:text-destructive" onClick={() => onSave(undefined)}>
              {t(PREFIX + "remove")}
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" className="font-serif" onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="button" size="sm" className="ink-generate-button gap-1.5 font-serif text-white" onClick={save} disabled={!natural || tooLarge} data-markup-save>
            <PenLine className="h-3.5 w-3.5" />
            {t(PREFIX + "save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

import { useTranslation } from "react-i18next";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, FolderInput, FolderOpen, FolderPlus, ImagePlus, Loader2, Pencil, Plus, RotateCw, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/use-toast";
import { api, type ImageMaterial, type ImageMaterialGroup } from "@/lib/api";
import { formatInvokeError } from "@/lib/invoke-error";
import { cn } from "@/lib/utils";
import { editorKeys } from "./prompt-template-dialog";
import { BookHeader, GroupNameInput } from "./library-parts";
import {
  DragGhost, MaterialMenu, MoveToButton, useMaterialDrag, useMaterialSelection, type MaterialMenuRequest,
} from "./material-selection";
import { IMAGE_MATERIAL_LIMITS, useImageMaterials } from "./use-image-materials";
import { usePointerSort } from "./use-pointer-sort";
import type { LibraryBook } from "./use-prompt-library";
import { MAX_REFERENCES, type ReferenceImage } from "./workbench-types";

/** Long edge of a grid thumbnail; a 2x screen still shows it sharp. */
const THUMB_EDGE = 320;

/** One picture's thumbnail, read once and kept for the session. */
function MaterialThumb({ item }: { item: ImageMaterial }) {
  const { t } = useTranslation();
  const thumb = useQuery({
    queryKey: ["image-material-thumb", item.id],
    queryFn: () => api.image.loadImageMaterial(item.id, THUMB_EDGE),
    staleTime: Infinity,
  });
  if (thumb.data) {
    return <img src={thumb.data} alt={item.name} draggable={false} className="h-full w-full object-cover" />;
  }
  return (
    <span className="flex h-full w-full items-center justify-center text-[10px] text-muted-foreground">
      {thumb.isError ? t("image.studio.imgbook.thumbFailed") : <Loader2 className="h-3.5 w-3.5 animate-spin" />}
    </span>
  );
}

/** A picture as PNG, the one picture type the clipboard takes; a GIF keeps its first frame. */
async function pngBlob(src: string): Promise<Blob> {
  const blob = await (await fetch(src)).blob();
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Promise((resolve, reject) => canvas.toBlob(png => png ? resolve(png) : reject(new Error("PNG encoding failed")), "image/png"));
}

/** The 画谱's image book: pictures the user keeps in groups, a click away from the references. */
export function ImageMaterialBook({ onKindChange, collapsed, onCollapsedChange, references, onAddReferences, onRemoveReference }: {
  onKindChange: (kind: LibraryBook) => void;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  references: ReferenceImage[];
  onAddReferences: (references: Omit<ReferenceImage, "key">[]) => number;
  onRemoveReference: (key: string) => void;
}) {
  const { t } = useTranslation();
  const library = useImageMaterials();
  const { groups } = library;
  const [activeId, setActiveId] = useState<string | null>(null);
  const [naming, setNaming] = useState<{ groupId: string | null } | null>(null);
  const [editing, setEditing] = useState<ImageMaterial | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [menu, setMenu] = useState<MaterialMenuRequest | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const active = groups.find(group => group.id === activeId) ?? groups[0];
  const activeItems = useMemo(() => active?.items ?? [], [active]);
  const groupSort = usePointerSort({ onMove: (from, to) => void library.moveGroup(from, to), disabled: naming !== null });
  const selection = useMaterialSelection(activeItems, active?.id);

  /** Move pictures to another group, saying where they went. */
  const moveTo = async (ids: string[], groupId: string) => {
    const target = groups.find(group => group.id === groupId);
    if (ids.length === 0 || !target) return;
    if (await library.moveItems(ids, groupId)) {
      selection.clear();
      toast({ title: t("image.studio.imgbook.moved", { count: ids.length, group: target.name }), variant: "success" });
    }
  };
  const materialDrag = useMaterialDrag({ groupId: active?.id, onDrop: (ids, groupId) => void moveTo(ids, groupId) });
  const chosen = (id: string) => references.some(reference => reference.materialId === id);

  const nameTaken = (name: string, exceptId: string | null) =>
    groups.some(group => group.name === name && group.id !== exceptId);

  const submitGroupName = async (name: string) => {
    const target = naming;
    setNaming(null);
    if (!target) return;
    if (target.groupId) {
      await library.renameGroup(target.groupId, name);
      return;
    }
    const id = await library.addGroup(name);
    if (id) setActiveId(id);
  };

  /** A click puts the picture among the references, or takes it back out. */
  const toggle = async (item: ImageMaterial) => {
    const loaded = references.find(reference => reference.materialId === item.id);
    if (loaded) {
      onRemoveReference(loaded.key);
      return;
    }
    if (picking) return;
    setPicking(item.id);
    try {
      const src = await api.image.loadImageMaterial(item.id);
      onAddReferences([{ src, materialId: item.id, name: item.name, note: item.note }]);
    } catch (cause) {
      toast({ title: t("image.studio.imgbook.loadFailed"), description: formatInvokeError(cause), variant: "destructive" });
    } finally {
      setPicking(null);
    }
  };

  /** The full picture onto the system clipboard, ready to paste into a chat or an editor. */
  const copyItem = async (item: ImageMaterial) => {
    try {
      // The blob is handed over as a promise, so the write still counts as the click's own.
      await navigator.clipboard.write([new ClipboardItem({
        "image/png": api.image.loadImageMaterial(item.id).then(pngBlob),
      })]);
      toast({ title: t("image.studio.imgbook.copied"), description: item.name });
    } catch (cause) {
      toast({ title: t("image.studio.imgbook.copyFailed"), description: formatInvokeError(cause), variant: "destructive" });
    }
  };

  const confirmDeleteGroup = (group: ImageMaterialGroup) => setConfirm({
    title: t("image.studio.imgbook.deleteGroupTitle", { name: group.name }),
    description: group.items.length > 0
      ? t("image.studio.imgbook.deleteGroupDesc", { count: group.items.length })
      : t("image.studio.imgbook.groupEmptyShort"),
    confirmLabel: t("image.studio.imgbook.deleteGroup"),
    destructive: true,
    onConfirm: () => {
      setConfirm(null);
      void library.deleteGroup(group.id);
    },
  });

  const confirmDeleteItems = (ids: string[]) => {
    const items = activeItems.filter(item => ids.includes(item.id));
    if (items.length === 0) return;
    setConfirm({
      title: items.length === 1 ? t("image.studio.imgbook.deleteOneTitle", { name: items[0].name }) : t("image.studio.imgbook.deleteManyTitle", { count: items.length }),
      description: t("image.studio.imgbook.deleteDesc"),
      confirmLabel: items.length === 1 ? t("image.studio.selection.deleteOne") : t("image.studio.selection.deleteMany", { count: items.length }),
      destructive: true,
      onConfirm: () => {
        setConfirm(null);
        void library.deleteItems(items.map(item => item.id)).then(saved => saved && selection.clear());
      },
    });
  };

  const addFiles = async (files: File[]) => {
    if (!active || files.length === 0) return;
    setAdding(true);
    await library.addImages(active.id, files);
    setAdding(false);
  };

  /** Import a whole folder: its pictures into this group, its subfolders into their own. */
  const importFolder = async () => {
    if (!active) return;
    const directory = await library.pickDirectory();
    if (!directory) return;
    setAdding(true);
    await library.importFolder(active.id, directory);
    setAdding(false);
  };

  /** Move the materials to another folder; sharing the gallery's folder is the user's call. */
  const changeFolder = async () => {
    const selected = await library.pickDirectory();
    if (!selected || await library.moveTo(selected) !== "shared") return;
    setConfirm({
      title: t("image.studio.imgbook.shareTitle"),
      description: t("image.studio.imgbook.shareDesc"),
      confirmLabel: t("image.studio.imgbook.shareConfirm"),
      onConfirm: () => {
        setConfirm(null);
        void library.moveTo(selected, true);
      },
    });
  };

  const openFolder = async () => {
    try {
      await api.openPath(library.directory);
    } catch (cause) {
      toast({ title: t("image.studio.imgbook.openFolderFailed"), description: formatInvokeError(cause), variant: "destructive" });
    }
  };

  const body = () => {
    if (library.loadError) {
      return (
        <div role="alert" className="flex flex-col items-center gap-2 py-6 text-center">
          <p className="font-serif text-xs text-destructive">{t("image.studio.imgbook.readFailed", { error: library.loadError })}</p>
          <Button type="button" variant="outline" size="xs" className="gap-1 font-serif" onClick={library.reload}>
            <RotateCw className="h-3 w-3" /> {t("image.studio.common.reload")}
          </Button>
        </div>
      );
    }
    if (!library.ready) {
      return (
        <p className="py-6 text-center font-serif text-xs text-muted-foreground">
          {library.loading ? t("image.studio.imgbook.loading") : t("image.studio.imgbook.desktopOnly")}
        </p>
      );
    }
    return (
      <>
        <div role="tablist" aria-label={t("image.studio.imgbook.groups")} className={cn(
          "flex flex-wrap gap-1 rounded-lg bg-background/45 p-1 ring-1 ring-border/45",
          groupSort.drag && "select-none",
        )}>
          {groups.map((group, index) => {
            const selected = group.id === active?.id;
            if (naming?.groupId === group.id) {
              return (
                <GroupNameInput key={group.id} label={t("image.studio.imgbook.groupLabel")} initial={group.name} taken={name => nameTaken(name, group.id)}
                  onSubmit={name => void submitGroupName(name)} onCancel={() => setNaming(null)} />
              );
            }
            const dragging = groupSort.drag?.from === index;
            const dropTarget = (groupSort.drag?.over === index && !dragging) || materialDrag.drag?.over === group.id;
            return (
              <button
                key={group.id}
                ref={groupSort.itemRef(index)}
                type="button"
                role="tab"
                aria-selected={selected}
                data-image-material-group={group.name}
                data-material-drop={group.id}
                title={t("image.studio.imgbook.tabHint")}
                onClick={() => setActiveId(group.id)}
                onDoubleClick={() => setNaming({ groupId: group.id })}
                {...groupSort.handleProps(index, groups.length)}
                className={cn(
                  "inline-flex h-7 max-w-[12rem] shrink-0 touch-none select-none items-center justify-center gap-1 whitespace-nowrap rounded-md px-2.5 font-serif text-[11px] outline-none transition-[background-color,color,box-shadow,opacity] focus-visible:ring-2 focus-visible:ring-[#b83b38]/35 focus-visible:ring-offset-1",
                  selected
                    ? "bg-background font-bold text-[#b83b38] shadow-xs ring-1 ring-[#b83b38]/20 dark:bg-white/[0.06] dark:text-[#fca5a5] dark:ring-[#d94f4b]/25"
                    : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                  dragging && "opacity-50",
                  dropTarget && "ring-2 ring-[#b83b38]/40",
                )}
              >
                <span className="truncate">{group.name}</span>
                <span className={cn("min-w-3.5 text-center font-sans text-[9px] tabular-nums opacity-60", selected && "opacity-75")}>
                  {group.items.length}
                </span>
              </button>
            );
          })}
          {naming?.groupId === null ? (
            <GroupNameInput label={t("image.studio.imgbook.groupLabel")} initial="" taken={name => nameTaken(name, null)}
              onSubmit={name => void submitGroupName(name)} onCancel={() => setNaming(null)} />
          ) : (
            <button
              type="button"
              onClick={() => setNaming({ groupId: null })}
              disabled={groups.length >= IMAGE_MATERIAL_LIMITS.groups}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-dashed border-border/70 px-2 font-serif text-[11px] text-muted-foreground outline-none transition-colors hover:border-[#b83b38]/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-[#b83b38]/35 disabled:opacity-50"
            >
              <Plus className="h-3 w-3" /> {t("image.studio.imgbook.newGroup")}
            </button>
          )}
        </div>
        {!active ? (
          <p className="mx-auto max-w-xs py-6 text-center font-serif text-xs leading-relaxed text-muted-foreground">
            {t("image.studio.imgbook.empty")}
          </p>
        ) : (
          <>
            {selection.ids.length > 0 ? (
              <div role="toolbar" aria-label={t("image.studio.imgbook.selected")} data-material-selection
                className="flex min-h-6 items-center justify-between gap-2 rounded-md bg-[#b83b38]/[0.07] px-2 py-0.5 dark:bg-[#d94f4b]/10">
                <p className="min-w-0 truncate font-serif text-[11px] text-[#b83b38] dark:text-[#fca5a5]">
                  {t("image.studio.imgbook.selectionBar", { count: selection.ids.length })}
                </p>
                <div className="flex shrink-0 items-center gap-0.5">
                  <MoveToButton groups={groups} groupId={active.id} onMove={target => void moveTo(selection.ids, target)}>
                    <Button type="button" variant="ghost" size="xs" className="h-6 gap-1 px-1.5 font-serif text-[11px]">
                      <FolderInput className="h-3.5 w-3.5" /> {t("image.studio.selection.moveTo")}
                    </Button>
                  </MoveToButton>
                  <Button type="button" variant="ghost" size="xs" className="h-6 gap-1 px-1.5 font-serif text-[11px] hover:text-destructive"
                    onClick={() => confirmDeleteItems(selection.ids)}>
                    <Trash2 className="h-3.5 w-3.5" /> {t("common.delete")}
                  </Button>
                  <Button type="button" variant="ghost" size="xs" className="h-6 px-1.5 font-serif text-[11px] text-muted-foreground"
                    onClick={selection.selectAll}>
                    {t("image.studio.common.selectAll")}
                  </Button>
                  <Button type="button" size="icon" variant="ghost" className="h-6 w-6 text-muted-foreground"
                    title={t("image.studio.imgbook.clearSelection")} aria-label={t("image.studio.imgbook.clearSelection")} onClick={selection.clear}>
                    <X className="h-3 w-3" />
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 truncate font-serif text-[11px] text-muted-foreground"
                  title={t("image.studio.imgbook.itemsHint")}>
                  {t("image.studio.imgbook.count", { count: active.items.length })}{active.items.length > 0 && t("image.studio.imgbook.countHint")}
                </p>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button type="button" variant="ghost" size="xs"
                    className="h-6 gap-1 px-1.5 font-serif text-[11px] text-muted-foreground hover:text-[#b83b38] dark:hover:text-[#fca5a5]"
                    disabled={adding || library.itemCount >= IMAGE_MATERIAL_LIMITS.items}
                    onClick={() => inputRef.current?.click()}>
                    {adding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />} {t("image.studio.imgbook.addImages")}
                  </Button>
                  <Button type="button" variant="ghost" size="xs"
                    className="h-6 gap-1 px-1.5 font-serif text-[11px] text-muted-foreground hover:text-[#b83b38] dark:hover:text-[#fca5a5]"
                    title={t("image.studio.imgbook.importFolderHint")}
                    disabled={adding || library.itemCount >= IMAGE_MATERIAL_LIMITS.items}
                    onClick={() => void importFolder()}>
                    <FolderPlus className="h-3.5 w-3.5" /> {t("image.studio.imgbook.importFolder")}
                  </Button>
                  <Button type="button" size="icon" variant="ghost" className="h-6 w-6 text-muted-foreground hover:text-foreground"
                    title={t("image.studio.imgbook.renameGroup")} aria-label={t("image.studio.imgbook.renameGroup")} onClick={() => setNaming({ groupId: active.id })}>
                    <Pencil className="h-3 w-3" />
                  </Button>
                  <Button type="button" size="icon" variant="ghost" className="h-6 w-6 text-muted-foreground hover:text-destructive"
                    title={t("image.studio.imgbook.deleteGroup")} aria-label={t("image.studio.imgbook.deleteGroup")} onClick={() => confirmDeleteGroup(active)}>
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              </div>
            )}
            <input ref={inputRef} type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif" className="hidden"
              aria-label={t("image.studio.imgbook.addMaterials")}
              onChange={event => {
                void addFiles(Array.from(event.target.files ?? []));
                event.target.value = "";
              }} />
            {active.items.length === 0 ? (
              <p className="py-6 text-center font-serif text-xs leading-relaxed text-muted-foreground">
                {t("image.studio.imgbook.groupEmpty1", { max: IMAGE_MATERIAL_LIMITS.add })}
                <br />{t("image.studio.imgbook.groupEmpty2")}
                <br />{t("image.studio.imgbook.groupEmpty3")}
              </p>
            ) : (
              <div
                role="group"
                aria-label={t("image.studio.imgbook.groupImages", { name: active.name })}
                className={cn(
                  "grid max-h-96 grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2 overflow-y-auto overscroll-contain pr-1",
                  materialDrag.drag && "cursor-grabbing select-none",
                )}
                onKeyDown={event => {
                  if (event.key === "Escape" && selection.ids.length > 0) {
                    event.preventDefault();
                    selection.clear();
                  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
                    event.preventDefault();
                    selection.selectAll();
                  }
                }}
              >
                {active.items.map(item => {
                  const index = references.findIndex(reference => reference.materialId === item.id);
                  const isChosen = index >= 0;
                  const picked = selection.has(item.id);
                  const carried = materialDrag.drag?.ids.includes(item.id) ?? false;
                  return (
                    <div key={item.id} data-image-material={item.name} className="group/card relative min-w-0">
                      <button
                        type="button"
                        aria-pressed={isChosen}
                        aria-label={(isChosen ? t("image.studio.imgbook.itemChosen", { name: item.name, index: index + 1 }) : t("image.studio.imgbook.itemAdd", { name: item.name }))
                          + (picked ? t("image.studio.imgbook.itemPicked") : "")}
                        data-picked={picked || undefined}
                        title={item.note || item.name}
                        disabled={(!isChosen && references.length >= MAX_REFERENCES && selection.ids.length === 0) || picking === item.id}
                        {...materialDrag.handleProps(() => selection.targetsOf(item))}
                        onClick={event => {
                          if (materialDrag.consumeClick() || selection.click(event, item)) return;
                          void toggle(item);
                        }}
                        onContextMenu={event => {
                          event.preventDefault();
                          if (!selection.has(item.id)) selection.clear();
                          setMenu({ x: event.clientX, y: event.clientY, ids: selection.targetsOf(item) });
                        }}
                        className={cn(
                          "block aspect-square w-full touch-none overflow-hidden rounded-lg border bg-card/60 outline-none transition-[border-color,box-shadow,opacity] focus-visible:ring-2 focus-visible:ring-[#b83b38]/35 disabled:cursor-not-allowed disabled:opacity-60",
                          isChosen ? "border-[#b83b38]/70 ring-2 ring-[#b83b38]/35" : "border-border/60 hover:border-[#b83b38]/40",
                          picked && "border-foreground/70 ring-2 ring-foreground/45 ring-offset-1 ring-offset-background",
                          carried && "opacity-45",
                        )}
                      >
                        <MaterialThumb item={item} />
                      </button>
                      {isChosen && (
                        <span className="pointer-events-none absolute left-1 top-1 inline-flex items-center gap-0.5 rounded bg-[#b83b38] px-1 font-sans text-[10px] font-semibold text-white">
                          <Check className="h-2.5 w-2.5" /> {t("image.studio.refs.imageN", { index: index + 1 })}
                        </span>
                      )}
                      {picked && (
                        <span aria-hidden className="pointer-events-none absolute bottom-6 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-foreground text-background shadow">
                          <Check className="h-2.5 w-2.5" />
                        </span>
                      )}
                      {picking === item.id && (
                        <Loader2 className="pointer-events-none absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 animate-spin text-white drop-shadow" />
                      )}
                      {selection.ids.length === 0 && (
                        <div className="absolute right-1 top-1 flex gap-0.5 opacity-0 transition-opacity group-hover/card:opacity-100 group-focus-within/card:opacity-100">
                          <button type="button" aria-label={t("image.studio.imgbook.editItem", { name: item.name })} title={t("image.studio.selection.edit")} onClick={() => setEditing(item)}
                            className="rounded bg-background/90 p-0.5 text-muted-foreground shadow-sm ring-1 ring-border/60 hover:text-foreground">
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button type="button" aria-label={t("image.studio.imgbook.deleteItem", { name: item.name })} title={t("image.studio.selection.deleteOne")} onClick={() => confirmDeleteItems([item.id])}
                            className="rounded bg-background/90 p-0.5 text-muted-foreground shadow-sm ring-1 ring-border/60 hover:text-destructive">
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                      <p className="mt-0.5 truncate text-center font-serif text-[10px] text-muted-foreground">{item.name}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </>
    );
  };

  return (
    <div data-prompt-library className="space-y-2.5 rounded-xl bg-black/[0.025] p-2.5 ring-1 ring-border/50 dark:bg-white/[0.02] sm:space-y-3 sm:p-3">
      <BookHeader kind="images" onKindChange={onKindChange} count={library.itemCount} countLabel={t("image.studio.imgbook.countLabel")}
        collapsed={collapsed} onCollapsedChange={onCollapsedChange}
        actions={library.ready && library.directory && (
          <>
            <Button type="button" variant="ghost" size="xs" className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
              title={t("image.studio.imgbook.changeFolderHint")} onClick={() => void changeFolder()}>
              <FolderInput className="h-3.5 w-3.5" /> {t("image.studio.imgbook.location")}
            </Button>
            <Button type="button" variant="ghost" size="xs" className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
              title={t("image.studio.imgbook.openFolderHint", { path: library.directory })} onClick={() => void openFolder()}>
              <FolderOpen className="h-3.5 w-3.5" /> {t("image.studio.imgbook.folder")}
            </Button>
          </>
        )} />
      {!collapsed && body()}
      <ImageMaterialDialog item={editing} onClose={() => setEditing(null)}
        onSave={async fields => {
          if (editing && await library.updateItem(editing.id, fields)) setEditing(null);
        }} />
      <MaterialMenu request={menu} onClose={() => setMenu(null)} groups={groups} groupId={active?.id} items={activeItems}
        chosen={chosen} onToggle={item => void toggle(item)} onCopy={item => void copyItem(item)} onEdit={setEditing}
        onMove={(ids, groupId) => void moveTo(ids, groupId)} onDelete={confirmDeleteItems} />
      <DragGhost drag={materialDrag.drag} groups={groups} />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

/** Rename a picture and write the note the polishing model reads beside it. */
function ImageMaterialDialog({ item, onClose, onSave }: {
  item: ImageMaterial | null;
  onClose: () => void;
  onSave: (fields: { name: string; note: string }) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!item) return;
    setName(item.name);
    setNote(item.note);
  }, [item]);
  const save = async () => {
    if (!name.trim() || saving) return;
    setSaving(true);
    await onSave({ name, note });
    setSaving(false);
  };
  return (
    <Dialog open={item !== null} onOpenChange={open => !open && !saving && onClose()}>
      <DialogContent className="max-w-md gap-4" onKeyDown={editorKeys(() => void save())}>
        <DialogHeader>
          <DialogTitle className="font-serif">{t("image.studio.imgbook.dialogTitle")}</DialogTitle>
          <DialogDescription className="font-serif text-xs">
            {t("image.studio.imgbook.dialogDesc")}
          </DialogDescription>
        </DialogHeader>
        {item && (
          <div className="flex gap-3">
            <div className="h-24 w-24 shrink-0 overflow-hidden rounded-lg border bg-card/60">
              <MaterialThumb item={item} />
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <Input value={name} maxLength={IMAGE_MATERIAL_LIMITS.name} aria-label={t("image.studio.imgbook.nameLabel")} placeholder={t("image.studio.imgbook.namePlaceholder")}
                onChange={event => setName(event.target.value)} className="h-8 font-serif text-xs font-semibold" />
              <Textarea value={note} maxLength={IMAGE_MATERIAL_LIMITS.note} aria-label={t("image.studio.imgbook.noteLabel")}
                placeholder={t("image.studio.imgbook.notePlaceholder")}
                onChange={event => setNote(event.target.value)} className="min-h-[4.5rem] resize-y font-serif text-xs" />
            </div>
          </div>
        )}
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={saving}>{t("common.cancel")}</Button>
          <Button type="button" size="sm" className="ink-generate-button text-white" onClick={() => void save()} disabled={!name.trim() || saving}>
            {saving ? t("image.studio.common.saving") : t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

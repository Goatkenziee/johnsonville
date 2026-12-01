"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowUp, Check, ImagePlus, Loader2, Paperclip, Upload, X } from "lucide-react";
import { api, ApiError, qk } from "@/lib/api/client";
import type { AssetDTO, ModelSummaryDTO, ProductionMessageDTO, ProductionStateDTO } from "@/lib/api/types";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Tooltip,
  toast,
} from "@/components/ui";
import { cn } from "@/lib/utils";
import { STATUS_LABEL, TONE_DOT } from "./labels";

const AUTO = "__auto";
const SUGGESTIONS: Array<{ label: string; message: string }> = [
  { label: "Darker music", message: "Make the music darker." },
  { label: "Shorter scenes", message: "Make the scenes shorter and cut faster." },
  { label: "Add narration", message: "Add a narrator to tell the story." },
  { label: "Make it anime", message: "Change the style to anime." },
  { label: "Add a twist", message: "Add a twist to the story in the next episode." },
  { label: "Generate a poster", message: "Generate a poster for this production." },
];
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

type Attachment = { id: string; url: string; kind: AssetDTO["kind"]; uploading?: boolean };

/**
 * The Director conversation: messages, live action chips, inline results, and a composer with a
 * model override, attachments and suggestion chips.
 */
export function DirectorChat({ state, className }: { state: ProductionStateDTO; className?: string }) {
  const qc = useQueryClient();
  const { production, isOwner } = state;
  const [text, setText] = React.useState("");
  const [modelId, setModelId] = React.useState<string>(AUTO);
  const [attachments, setAttachments] = React.useState<Attachment[]>([]);
  const [pending, setPending] = React.useState<ProductionMessageDTO[]>([]);
  const [libraryOpen, setLibraryOpen] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const logRef = React.useRef<HTMLDivElement>(null);
  const taRef = React.useRef<HTMLTextAreaElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const status = STATUS_LABEL[production.status];

  const models = useQuery({ queryKey: qk.models(), queryFn: () => api.models(), staleTime: 5 * 60_000, retry: 1 });

  const messages = React.useMemo(() => {
    const seen = new Set(state.messages.filter((m) => m.role === "user").map((m) => m.content));
    return [...state.messages, ...pending.filter((p) => !seen.has(p.content))];
  }, [state.messages, pending]);

  // Drop optimistic messages once the server copy has arrived.
  React.useEffect(() => {
    if (!pending.length) return;
    const seen = new Set(state.messages.filter((m) => m.role === "user").map((m) => m.content));
    if (pending.some((p) => seen.has(p.content))) setPending((cur) => cur.filter((p) => !seen.has(p.content)));
  }, [state.messages, pending]);

  const last = messages[messages.length - 1];
  const stickRef = React.useRef(true);
  React.useEffect(() => {
    const el = logRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, last?.content, last?.data]);

  const workingOnChat = messages.some((m) => m.kind === "action" && (m.data as { status?: string } | null)?.status === "running");
  const thinking = !!last && last.role === "user" && Date.now() - new Date(last.createdAt).getTime() < 120_000;

  const send = useMutation({
    mutationFn: (v: { message: string; modelId?: string; assetIds?: string[] }) => api.chat(production.id, v),
    onMutate: (v) => {
      setPending((p) => [
        ...p,
        { id: `tmp-${Date.now()}`, role: "user", kind: "chat", content: v.message, data: { chat: true, assetIds: v.assetIds, modelId: v.modelId }, assets: attachments.filter((a) => !a.uploading).map(toAsset), createdAt: new Date().toISOString() },
      ]);
      stickRef.current = true;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.production(production.id) }),
    onError: (e, v) => {
      setPending((p) => p.filter((x) => x.content !== v.message));
      setText((t) => t || v.message);
      toast.error(e instanceof ApiError ? e.message : "The Director did not get that. Try again.");
    },
  });

  const canSend = isOwner && !send.isPending && text.trim().length > 0 && !attachments.some((a) => a.uploading);
  const submit = (override?: string) => {
    const message = (override ?? text).trim();
    if (!message || !isOwner || attachments.some((a) => a.uploading)) return;
    send.mutate({
      message,
      modelId: modelId === AUTO ? undefined : modelId,
      assetIds: attachments.length ? attachments.map((a) => a.id) : undefined,
    });
    if (override === undefined) setText("");
    setAttachments([]);
  };

  const addFiles = async (files: File[]) => {
    for (const f of files) {
      if (!/^(image|video|audio)\//.test(f.type)) {
        toast.error(`${f.name} is not an image, video or audio file.`);
        continue;
      }
      const tmp = `up-${Math.random().toString(36).slice(2)}`;
      setAttachments((a) => [...a, { id: tmp, url: URL.createObjectURL(f), kind: f.type.startsWith("video") ? "video" : f.type.startsWith("audio") ? "audio" : "image", uploading: true }]);
      try {
        const asset = await api.upload(f);
        setAttachments((a) => a.map((x) => (x.id === tmp ? { id: asset.id, url: asset.thumbnailUrl ?? asset.url, kind: asset.kind } : x)));
      } catch (e) {
        setAttachments((a) => a.filter((x) => x.id !== tmp));
        toast.error(e instanceof ApiError ? e.message : `Could not upload ${f.name}.`);
      }
    }
  };

  const grouped = React.useMemo(() => {
    const list = (models.data ?? []).filter((m) => m.available);
    const by = (mod: string) => list.filter((m) => m.modality === mod);
    return [
      ["Image", by("image")],
      ["Video", by("video")],
      ["Audio", by("audio")],
    ] as Array<[string, ModelSummaryDTO[]]>;
  }, [models.data]);

  const pickedName = modelId === AUTO ? null : (models.data ?? []).find((m) => m.id === modelId)?.name;

  return (
    <div
      className={cn("relative flex h-full min-h-0 flex-col bg-background", className)}
      onDragOver={(e) => {
        if (isOwner && e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(e) => {
        setDragging(false);
        if (!isOwner || !e.dataTransfer.files.length) return;
        e.preventDefault();
        void addFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <h2 className="text-[14px] font-semibold text-fg">Director</h2>
        <span className="flex min-w-0 items-center gap-2 text-xs text-muted">
          <span className={cn("size-1.5 flex-none rounded-full", TONE_DOT[status.tone], status.tone === "run" && "animate-pulse motion-reduce:animate-none")} aria-hidden />
          <span className="truncate">{status.label}</span>
        </span>
      </div>

      <div
        ref={logRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-4"
        role="log"
        aria-live="polite"
        aria-label="Director conversation"
      >
        {messages.length === 0 ? (
          <div className="space-y-2 text-[13px] leading-relaxed text-muted">
            <p className="text-fg">Keep talking to the Director while it builds.</p>
            <p>Change the music, the scenes, the style or the model at any time. It edits and re-renders by itself. Try one of the suggestions below.</p>
          </div>
        ) : (
          <ol className="space-y-3">
            {messages.map((m) => (
              <MessageLine key={m.id} m={m} canAct={isOwner} onAsk={(msg, ids) => send.mutate({ message: msg, assetIds: ids })} />
            ))}
            {thinking && !send.isPending ? (
              <li className="flex items-center gap-2 text-xs text-subtle" aria-live="polite">
                <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden /> The Director is reading your note
              </li>
            ) : null}
          </ol>
        )}
      </div>

      <div className="border-t border-border p-3">
        {isOwner ? (
          <div className="mb-2 flex gap-1 overflow-x-auto pb-0.5" aria-label="Suggestions">
            {SUGGESTIONS.map((s) => (
              <button
                key={s.label}
                type="button"
                disabled={send.isPending}
                onClick={() => submit(s.message)}
                className="h-7 flex-none rounded-full border border-border px-2.5 text-xs text-muted transition-colors hover:border-border-strong hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                {s.label}
              </button>
            ))}
          </div>
        ) : null}

        <div className={cn("rounded-[8px] border bg-surface transition-colors focus-within:border-grade", dragging ? "border-grade" : "border-border")}>
          {attachments.length ? (
            <ul className="flex flex-wrap gap-1.5 px-2.5 pt-2.5">
              {attachments.map((a) => (
                <li key={a.id} className="relative size-12 overflow-hidden rounded-[4px] border border-border bg-background">
                  {a.kind === "video" ? <video src={a.url} muted className="size-full object-cover" /> : a.kind === "audio" ? <div className="grid size-full place-items-center text-[10px] text-muted">Audio</div> : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={a.url} alt="Attachment" className="size-full object-cover" />
                  )}
                  {a.uploading ? <div className="absolute inset-0 grid place-items-center bg-black/60"><Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-label="Uploading" /></div> : null}
                  <button type="button" onClick={() => setAttachments((x) => x.filter((y) => y.id !== a.id))} aria-label="Remove attachment" className="absolute right-0.5 top-0.5 grid size-4 place-items-center rounded-full bg-black/80 text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <X className="size-2.5" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <label htmlFor="director-note" className="sr-only">
            Tell the Director what to change
          </label>
          <textarea
            id="director-note"
            ref={taRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (canSend) submit();
              }
            }}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData.files);
              if (files.length && isOwner) {
                e.preventDefault();
                void addFiles(files);
              }
            }}
            rows={2}
            disabled={!isOwner}
            placeholder={isOwner ? "Tell the Director what to change. Try “make the music darker”" : "Only the owner can talk to the Director."}
            className="t-script block max-h-40 min-h-[52px] w-full resize-none bg-transparent px-3 pb-1 pt-2.5 text-[13.5px] leading-relaxed text-fg placeholder:text-subtle focus-visible:outline-none disabled:opacity-60"
          />
          <div className="flex items-center gap-1.5 px-2 pb-2">
            <input ref={fileRef} type="file" accept="image/*,video/*,audio/*" multiple hidden onChange={(e) => { void addFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
            <Popover>
              <Tooltip content="Attach an image, clip or audio">
                <span>
                  <PopoverTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="Attach" disabled={!isOwner}>
                      <Paperclip />
                    </Button>
                  </PopoverTrigger>
                </span>
              </Tooltip>
              <PopoverContent align="start" className="w-52 p-1">
                <button type="button" onClick={() => fileRef.current?.click()} className="flex w-full items-center gap-2 rounded-[4px] px-2.5 py-2 text-left text-sm hover:bg-elevated-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <Upload className="size-4 text-muted" aria-hidden /> Upload from device
                </button>
                <button type="button" onClick={() => setLibraryOpen(true)} className="flex w-full items-center gap-2 rounded-[4px] px-2.5 py-2 text-left text-sm hover:bg-elevated-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <ImagePlus className="size-4 text-muted" aria-hidden /> Pick from library
                </button>
              </PopoverContent>
            </Popover>

            <Select value={modelId} onValueChange={setModelId} disabled={!isOwner}>
              <SelectTrigger aria-label="Model for this request" className="h-8 w-auto max-w-[170px] gap-1 border-transparent bg-transparent px-2 text-xs text-muted hover:text-fg">
                <SelectValue>{pickedName ?? "Auto model"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={AUTO}>Auto (Director picks)</SelectItem>
                {models.isPending ? <div className="px-2 py-2"><Skeleton className="h-4 w-32" /></div> : null}
                {grouped.map(([label, list]) =>
                  list.length ? (
                    <SelectGroup key={label}>
                      <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium text-subtle">{label}</div>
                      {list.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ) : null,
                )}
              </SelectContent>
            </Select>

            <div className="ml-auto flex items-center gap-2">
              <span className="hidden text-[11px] text-subtle sm:inline">{workingOnChat ? "Working" : "Enter to send"}</span>
              <Tooltip content={!isOwner ? "Only the owner can talk to the Director" : !text.trim() ? "Write a note first" : "Send"}>
                <span>
                  <Button variant="primary" size="icon-sm" onClick={() => submit()} loading={send.isPending} disabled={!canSend} aria-label="Send">
                    <ArrowUp />
                  </Button>
                </span>
              </Tooltip>
            </div>
          </div>
        </div>
      </div>

      {dragging ? <div className="pointer-events-none absolute inset-2 grid place-items-center rounded-[8px] border border-dashed border-grade bg-background/80 text-sm text-fg">Drop to attach</div> : null}
      <LibraryDialog
        open={libraryOpen}
        onOpenChange={setLibraryOpen}
        onPick={(a) => {
          setAttachments((cur) => (cur.some((x) => x.id === a.id) ? cur : [...cur, { id: a.id, url: a.thumbnailUrl ?? a.posterUrl ?? a.url, kind: a.kind }]));
          setLibraryOpen(false);
          taRef.current?.focus();
        }}
      />
    </div>
  );
}

function toAsset(a: Attachment): AssetDTO {
  return { id: a.id, kind: a.kind, mime: "", url: a.url, thumbnailUrl: a.url, posterUrl: null, width: null, height: null, durationMs: null, sizeBytes: null, title: null, source: "upload", createdAt: new Date().toISOString() };
}

function LibraryDialog({ open, onOpenChange, onPick }: { open: boolean; onOpenChange: (v: boolean) => void; onPick: (a: AssetDTO) => void }) {
  const q = useQuery({ queryKey: qk.assets({ chatPicker: true }), queryFn: () => api.assets({ limit: 60 }), enabled: open, staleTime: 30_000 });
  const items = (q.data?.items ?? []).filter((a) => a.kind === "image" || a.kind === "video");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Pick from your library</DialogTitle>
          <DialogDescription>Choose an image or clip to give the Director as a reference.</DialogDescription>
        </DialogHeader>
        {q.isPending ? (
          <div className="grid grid-cols-3 gap-1 sm:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="aspect-square rounded-[6px]" />)}</div>
        ) : q.isError ? (
          <p className="py-6 text-center text-sm text-muted">Could not load your library. <button className="underline" onClick={() => void q.refetch()}>Try again</button></p>
        ) : items.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">Nothing in your library yet. Upload a file from the paperclip menu.</p>
        ) : (
          <ul className="grid max-h-[55dvh] grid-cols-3 gap-1 overflow-y-auto sm:grid-cols-4">
            {items.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => onPick(a)} className="block aspect-square w-full overflow-hidden rounded-[6px] border border-border bg-surface hover:border-grade focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={a.title ?? `${a.kind} ${a.id}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={a.thumbnailUrl ?? a.posterUrl ?? a.url} alt="" loading="lazy" className="size-full object-cover" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

// -------------------------------------------------------------------------------- messages

function Media({ a }: { a: AssetDTO }) {
  if (a.kind === "video")
    return <video src={a.url} poster={a.posterUrl ?? a.thumbnailUrl ?? undefined} controls muted playsInline preload="metadata" className="max-h-56 w-full rounded-[6px] bg-black object-contain" />;
  if (a.kind === "audio") return <audio src={a.url} controls className="w-full" />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={a.url} alt={a.title ?? "Generated image"} loading="lazy" className="max-h-56 w-full rounded-[6px] bg-black object-contain" />
  );
}

function MessageLine({ m, canAct, onAsk }: { m: ProductionMessageDTO; canAct: boolean; onAsk: (message: string, assetIds: string[]) => void }) {
  const data = (m.data ?? {}) as { tool?: string; status?: "running" | "done" | "failed"; episodeIndex?: number };
  const assets = m.assets ?? [];

  if (m.kind === "error") {
    return (
      <li className="flex items-start gap-2 text-[13px] leading-snug text-danger">
        <AlertTriangle className="mt-0.5 size-3.5 flex-none" aria-hidden />
        <span>{m.content}</span>
      </li>
    );
  }

  if (m.kind === "action") {
    const st = data.status ?? "done";
    const media = assets.filter((a) => a.kind !== "audio" || true);
    const generated = data.tool === "generate_image" || data.tool === "generate_video";
    return (
      <li>
        <div
          className={cn(
            "inline-flex max-w-full items-start gap-2 rounded-[6px] border px-2.5 py-1.5 text-[12.5px] leading-snug",
            st === "failed" ? "border-danger/40 text-danger" : st === "running" ? "border-accent/40 text-fg" : "border-border text-muted",
          )}
        >
          {st === "running" ? (
            <Loader2 className="mt-0.5 size-3.5 flex-none animate-spin text-accent motion-reduce:animate-none" aria-label="In progress" />
          ) : st === "failed" ? (
            <AlertTriangle className="mt-0.5 size-3.5 flex-none" aria-label="Failed" />
          ) : (
            <Check className="mt-0.5 size-3.5 flex-none text-success" aria-label="Done" />
          )}
          <span className="min-w-0">{m.content}</span>
        </div>
        {media.length ? (
          <div className="mt-2 space-y-1.5">
            {media.map((a) => (
              <div key={a.id} className="overflow-hidden rounded-[6px] border border-border">
                <Media a={a} />
                {generated && canAct ? (
                  <div className="flex flex-wrap gap-1 border-t border-border bg-surface p-1.5">
                    <Button size="xs" variant="secondary" onClick={() => onAsk("Use this as the poster for the production.", [a.id])}>
                      Use as poster
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => onAsk(`Add this ${a.kind === "video" ? "clip" : "image"} to the current scene.`, [a.id])}>
                      Add to scene
                    </Button>
                    <Button size="xs" variant="ghost" asChild>
                      <a href={a.url} download target="_blank" rel="noreferrer">
                        Download
                      </a>
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </li>
    );
  }

  if (m.kind === "milestone" || m.kind === "status") {
    return (
      <li className="flex items-start gap-2 text-xs leading-snug text-subtle">
        <span className="mt-1.5 size-1 flex-none rounded-full bg-subtle" aria-hidden />
        <span>{m.content}</span>
      </li>
    );
  }

  const you = m.role === "user";
  return (
    <li className={cn("flex flex-col gap-1", you ? "items-end" : "items-start")}>
      <div className="t-script text-[11px] text-subtle">
        {you ? "You" : "Director"} <span className="ml-1">{clock(m.createdAt)}</span>
      </div>
      {assets.length ? (
        <div className={cn("flex max-w-[85%] flex-wrap gap-1", you && "justify-end")}>
          {assets.map((a) => (
            <div key={a.id} className="size-16 overflow-hidden rounded-[6px] border border-border bg-surface">
              {a.kind === "video" ? <video src={a.url} muted className="size-full object-cover" /> : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={a.thumbnailUrl ?? a.url} alt="" className="size-full object-cover" />
              )}
            </div>
          ))}
        </div>
      ) : null}
      <p className={cn("t-script max-w-[92%] whitespace-pre-wrap text-[13.5px] leading-relaxed", you ? "rounded-[8px] bg-surface-2 px-3 py-2 text-fg" : "text-fg/90")}>{m.content}</p>
    </li>
  );
}

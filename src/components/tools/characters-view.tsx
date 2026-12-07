"use client";
/**
 * /app/characters: the cast. Reusable faces that stay the same in every shot (@mention them in any prompt).
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ImagePlus, Loader2, Pencil, Plus, Trash2, UserRound, Wand2, X } from "lucide-react";
import { Field } from "@/components/create/fields";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Skeleton, Textarea, toast } from "@/components/ui";
import { api, ApiError, qk } from "@/lib/api/client";
import type { AssetDTO, CharacterDTO } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { PageFrame } from "./kit";
import { VoicePicker } from "./voice-picker";

function useCharacters() {
  return useQuery({ queryKey: qk.characters, queryFn: () => api.characters(), retry: false });
}

export function CharactersView() {
  const q = useCharacters();
  const [editing, setEditing] = React.useState<CharacterDTO | "new" | null>(null);
  const [deleting, setDeleting] = React.useState<CharacterDTO | null>(null);
  const [sheets, setSheets] = React.useState<Record<string, string>>({});
  const qc = useQueryClient();
  const unavailable = q.error instanceof ApiError && (q.error.status === 404 || q.error.status >= 500);

  const makeSheet = useMutation({
    mutationFn: (c: CharacterDTO) => api.generateCharacterSheet(c.id),
    onSuccess: (g, c) => {
      setSheets((s) => ({ ...s, [c.id]: g.id }));
      toast.success(`Generating a sheet for ${c.name}`);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't start the sheet. Try again."),
  });
  const remove = useMutation({
    mutationFn: (c: CharacterDTO) => api.deleteCharacter(c.id),
    onSuccess: () => {
      toast.success("Character deleted");
      setDeleting(null);
      void qc.invalidateQueries({ queryKey: qk.characters });
    },
    onError: () => toast.error("Couldn't delete. Try again."),
  });

  return (
    <PageFrame
      title="Characters"
      lede="Create a character once, then type @name in any prompt to keep the same face, outfit and voice across images, videos and Director films."
      actions={
        <Button variant="primary" onClick={() => setEditing("new")} disabled={unavailable}>
          <Plus /> New character
        </Button>
      }
      width="max-w-6xl"
    >
      {q.isLoading ? (
        <div className="grid grid-cols-2 gap-1 md:grid-cols-3 xl:grid-cols-4" aria-busy aria-label="Loading characters">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="aspect-[3/4] rounded-[6px]" />
          ))}
        </div>
      ) : unavailable ? (
        <Empty icon={<AlertTriangle />} title="Characters aren't available on this server yet" body="The characters service isn't responding. Everything else in the studio still works." action={<Button onClick={() => q.refetch()}>Try again</Button>} />
      ) : q.isError ? (
        <Empty icon={<AlertTriangle />} title="Couldn't load your characters" body="Check your connection and try again." action={<Button onClick={() => q.refetch()}>Retry</Button>} />
      ) : !q.data?.length ? (
        <Empty
          icon={<UserRound />}
          title="No characters yet"
          body="Upload one to ten photos of a person, pet or product mascot. We turn them into a character sheet you can reuse anywhere."
          action={
            <Button variant="primary" onClick={() => setEditing("new")}>
              <Plus /> Create your first character
            </Button>
          }
        />
      ) : (
        <ul className="grid grid-cols-2 gap-1 md:grid-cols-3 xl:grid-cols-4">
          {q.data.map((c) => (
            <li key={c.id}>
              <CharacterCard c={c} sheetGen={sheets[c.id]} onEdit={() => setEditing(c)} onDelete={() => setDeleting(c)} onSheet={() => makeSheet.mutate(c)} sheetBusy={makeSheet.isPending && makeSheet.variables?.id === c.id} />
            </li>
          ))}
        </ul>
      )}
      {editing ? <CharacterDialog character={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
      <Dialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Delete {deleting?.name}?</DialogTitle>
            <DialogDescription>Past generations keep their results. Prompts that mention this character will no longer inject its references.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button variant="danger" disabled={remove.isPending} onClick={() => deleting && remove.mutate(deleting)}>
              {remove.isPending ? "Deleting" : "Delete character"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageFrame>
  );
}

function Empty({ icon, title, body, action }: { icon: React.ReactNode; title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="grid min-h-[360px] place-items-center rounded-[6px] border border-border bg-surface/40 px-6 py-16 text-center">
      <div className="grid max-w-md justify-items-center gap-2">
        <span className="text-subtle [&_svg]:size-6">{icon}</span>
        <p className="text-[16px] font-semibold">{title}</p>
        <p className="text-sm text-muted">{body}</p>
        {action ? <div className="mt-3">{action}</div> : null}
      </div>
    </div>
  );
}

function CharacterCard({ c, sheetGen, onEdit, onDelete, onSheet, sheetBusy }: { c: CharacterDTO; sheetGen?: string; onEdit: () => void; onDelete: () => void; onSheet: () => void; sheetBusy: boolean }) {
  const qc = useQueryClient();
  const gen = useQuery({
    queryKey: qk.generation(sheetGen ?? "none"),
    queryFn: () => api.generation(sheetGen!),
    enabled: !!sheetGen,
    refetchInterval: (q) => (q.state.data && (q.state.data.status === "queued" || q.state.data.status === "running") ? 2000 : false),
  });
  const running = !!gen.data && (gen.data.status === "queued" || gen.data.status === "running");
  const failed = gen.data?.status === "failed";
  const done = gen.data?.status === "succeeded";
  React.useEffect(() => {
    if (done) void qc.invalidateQueries({ queryKey: qk.characters });
  }, [done, qc]);
  const pic = c.sheet ?? c.references[0] ?? null;
  const pct = Math.round((gen.data?.progress ?? 0) * 100);
  return (
    <article className="group overflow-hidden rounded-[6px] border border-border bg-surface">
      <div className="relative aspect-[4/3] bg-background">
        {pic ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={pic.thumbnailUrl ?? pic.url} alt={c.sheet ? `${c.name} character sheet` : `${c.name} reference`} className={cn("size-full object-cover", running && "opacity-40 blur-sm")} loading="lazy" />
        ) : (
          <div className="grid size-full place-items-center text-subtle">
            <UserRound className="size-6" aria-hidden />
          </div>
        )}
        {running ? (
          <div className="absolute inset-x-0 bottom-0 grid gap-1.5 p-3" role="status">
            <div className="h-0.5 bg-white/20">
              <div className="h-full bg-accent transition-[width] duration-700" style={{ width: `${Math.max(5, pct)}%` }} />
            </div>
            <span className="t-data text-xs">Generating sheet {pct}%</span>
          </div>
        ) : null}
        {!c.sheet && !running ? <span className="absolute left-2 top-2 rounded-[4px] bg-black/70 px-1.5 py-0.5 text-[11.5px] font-medium text-muted">No sheet yet</span> : null}
        <div className="absolute right-1.5 top-1.5 flex gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100">
          <button type="button" onClick={onEdit} aria-label={`Edit ${c.name}`} className="inline-flex size-7 items-center justify-center rounded-[4px] bg-black/70 text-fg hover:bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Pencil className="size-3.5" />
          </button>
          <button type="button" onClick={onDelete} aria-label={`Delete ${c.name}`} className="inline-flex size-7 items-center justify-center rounded-[4px] bg-black/70 text-fg hover:bg-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Trash2 className="size-3.5" />
          </button>
        </div>
      </div>
      <div className="grid gap-2 p-3">
        <div className="min-w-0">
          <h3 className="truncate text-[15px] font-semibold">{c.name}</h3>
          <p className="line-clamp-2 min-h-[2.6em] text-[13px] leading-snug text-muted">{c.description || "No description"}</p>
        </div>
        <p className="truncate text-xs text-subtle">
          {c.voice ? `Voice: ${c.voice.name ?? c.voice.voiceId}` : "No voice set"}, {c.references.length} photo{c.references.length === 1 ? "" : "s"}
        </p>
        {failed ? <p className="text-xs text-danger">The sheet failed. Not billed.</p> : null}
        <Button size="sm" variant={c.sheet ? "outline" : "secondary"} onClick={onSheet} disabled={sheetBusy || running || c.references.length === 0}>
          {sheetBusy || running ? <Loader2 className="animate-spin" /> : <Wand2 />}
          {c.sheet ? "Regenerate sheet" : "Generate sheet"}
        </Button>
      </div>
    </article>
  );
}

function CharacterDialog({ character, onClose }: { character: CharacterDTO | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = React.useState(character?.name ?? "");
  const [description, setDescription] = React.useState(character?.description ?? "");
  const [refs, setRefs] = React.useState<AssetDTO[]>(character?.references ?? []);
  const [voiceId, setVoiceId] = React.useState(character?.voice?.voiceId ?? "");
  const [voiceName, setVoiceName] = React.useState(character?.voice?.name ?? "");
  const [uploading, setUploading] = React.useState(0);
  const [over, setOver] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const addFiles = async (files: FileList | File[]) => {
    const list = [...files].filter((f) => f.type.startsWith("image/")).slice(0, 10 - refs.length);
    if (!list.length) return toast.error("Add image files (up to 10).");
    setUploading((n) => n + list.length);
    const done: AssetDTO[] = [];
    for (const f of list) {
      try {
        done.push(await api.upload(f));
      } catch (e) {
        toast.error(e instanceof ApiError ? e.message : `Couldn't upload ${f.name}`);
      }
      setUploading((n) => n - 1);
    }
    setRefs((r) => [...r, ...done].slice(0, 10));
  };

  const save = useMutation({
    mutationFn: async () => {
      // null (not undefined, which JSON drops) clears a saved voice when "Let the Director choose" is picked.
      const voice = voiceId.trim() ? { provider: "elevenlabs", voiceId: voiceId.trim(), ...(voiceName.trim() ? { name: voiceName.trim() } : {}) } : null;
      const body = { name: name.trim(), description: description.trim(), referenceAssetIds: refs.map((r) => r.id), voice };
      return character ? api.updateCharacter(character.id, body) : api.createCharacter(body);
    },
    onSuccess: () => {
      toast.success(character ? "Character saved" : "Character created");
      void qc.invalidateQueries({ queryKey: qk.characters });
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't save. Try again."),
  });
  const invalid = !name.trim() ? "Give your character a name." : refs.length < 1 ? "Add at least one photo." : null;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg" className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{character ? `Edit ${character.name}` : "New character"}</DialogTitle>
          <DialogDescription>One to ten clear photos from different angles work best.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="Name" htmlFor="ch-name" hint="Used as @mention">
            <Input id="ch-name" value={name} onChange={(e) => setName(e.target.value.slice(0, 40))} placeholder="Mara" autoFocus />
          </Field>
          <Field label="Description" htmlFor="ch-desc" hint="Locks the look">
            <Textarea id="ch-desc" rows={3} value={description} onChange={(e) => setDescription(e.target.value.slice(0, 800))} placeholder="Late 30s, short silver hair, green waxed jacket, calm and watchful." />
          </Field>
          <Field label="Reference photos" hint={`${refs.length}/10`}>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                void addFiles(e.dataTransfer.files);
              }}
              className={cn("grid grid-cols-4 gap-1 rounded-[6px] border border-dashed p-1 sm:grid-cols-5", over ? "border-grade bg-[var(--daylight-soft)]" : "border-border-strong")}
            >
              {refs.map((r) => (
                <div key={r.id} className="group relative aspect-square overflow-hidden rounded-[4px] bg-background">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={r.thumbnailUrl ?? r.url} alt="" className="size-full object-cover" />
                  <button type="button" aria-label="Remove photo" onClick={() => setRefs((x) => x.filter((y) => y.id !== r.id))} className="absolute right-1 top-1 inline-flex size-6 items-center justify-center rounded-[4px] bg-black/75 text-fg opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:opacity-100">
                    <X className="size-3.5" />
                  </button>
                </div>
              ))}
              {Array.from({ length: uploading }, (_, i) => (
                <Skeleton key={i} className="aspect-square rounded-[4px]" />
              ))}
              {refs.length + uploading < 10 ? (
                <button type="button" onClick={() => fileRef.current?.click()} className="grid aspect-square place-items-center rounded-[4px] bg-surface-2/50 text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Add photos">
                  <span className="grid justify-items-center gap-1 text-xs">
                    <ImagePlus className="size-5" aria-hidden /> Add
                  </span>
                </button>
              ) : null}
            </div>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" multiple className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => e.target.files && void addFiles(e.target.files)} />
          </Field>
          <Field label="Voice" htmlFor="ch-voice" hint="Optional">
            <VoicePicker
              id="ch-voice"
              value={voiceId}
              defaultLabel="Let the Director choose"
              onChange={(id, v) => {
                setVoiceId(id);
                setVoiceName(v?.name ?? "");
              }}
              aria-describedby="ch-voice-h"
            />
            <p id="ch-voice-h" className="mt-1.5 text-xs text-subtle">Used for every line this character speaks. Without one, the Director casts a voice from the description.</p>
          </Field>
        </div>
        <DialogFooter className="items-center">
          {invalid ? <span className="mr-auto text-xs text-muted">{invalid}</span> : null}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!!invalid || save.isPending || uploading > 0} onClick={() => save.mutate()}>
            {save.isPending ? "Saving" : character ? "Save changes" : "Create character"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

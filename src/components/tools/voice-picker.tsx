"use client";
/**
 * Searchable voice picker (replaces typing raw voice ids). Lists the voices from
 * GET /api/v1/voices: the account's ElevenLabs voices, else the standard voice set. A pasted
 * id that isn't in the list can still be used ("Use voice id ...") for voices from elsewhere.
 * Models from another voice library (MiniMax) take a typed voice id instead.
 */
import * as React from "react";
import { Command, defaultFilter } from "cmdk";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, Pause, Play, Search } from "lucide-react";
import { Input, Popover, PopoverContent, PopoverTrigger, inputBase } from "@/components/ui";
import { api, qk } from "@/lib/api/client";
import type { VoiceDTO } from "@/lib/api/types";
import { cn } from "@/lib/utils";

const AGE: Record<NonNullable<VoiceDTO["age"]>, string> = { young: "Young", middle_aged: "Middle-aged", old: "Older" };
const NOUN: Record<NonNullable<VoiceDTO["gender"]>, string> = { female: "woman", male: "man", neutral: "voice" };

const titleCase = (s: string) => s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/** "Young American woman, calm, clear" */
export function describeVoice(v: VoiceDTO): string {
  const who = [v.age ? AGE[v.age] : null, v.accent ? titleCase(v.accent) : null, v.gender ? NOUN[v.gender] : null].filter(Boolean).join(" ");
  const head = who ? who.charAt(0).toUpperCase() + who.slice(1) : "";
  return [head, v.description].filter(Boolean).join(", ");
}

/**
 * A pasted provider voice id ("21m00Tcm4TlvDq8ikWAM"), not a search word: id characters only,
 * plus a digit, an underscore or a capital past the first letter ("American" is a search).
 */
export const looksLikeId = (s: string) => /^[A-Za-z0-9_-]{8,64}$/.test(s) && (/[0-9_]/.test(s) || /[A-Z]/.test(s.slice(1)));

const CUSTOM = "__custom ";

/** cmdk's ranking, except the "Use voice id" row: always shown, never counted as a match, last. */
const filterVoices = (value: string, search: string, keywords?: string[]) => (value.startsWith(CUSTOM) ? 0 : defaultFilter(value, search, keywords));

/** The voice list holds ElevenLabs voices; other voice models take their own ids. */
const usesVoiceList = (family?: string | null) => !family || family === "elevenlabs";

const VOICE_ID_EXAMPLE: Record<string, string> = { "minimax-speech": "English_Graceful_Lady" };

/** Help line under the picker for a voice model family. */
export function voiceHelp(family?: string | null): string {
  return usesVoiceList(family)
    ? "Pick a voice, or leave it on the model default. Paste a voice id to use one from your own provider account."
    : "Type a voice id from this model's voice library, or leave it empty for the model default.";
}

const itemCls =
  "flex cursor-pointer select-none items-start gap-2.5 rounded-md px-2.5 py-2 text-[13.5px] outline-none data-[selected=true]:bg-elevated-2 [&_svg]:size-4 [&_svg]:flex-none";

type VoicePickerProps = {
  id?: string;
  /** Selected voice id; "" means the model's default voice. */
  value: string;
  onChange: (voiceId: string, voice: VoiceDTO | null) => void;
  /** Label of the "no voice chosen" option. */
  defaultLabel?: string;
  className?: string;
  "aria-describedby"?: string;
  /** The voice model's family: anything but ElevenLabs takes a typed voice id. */
  family?: string | null;
};

export function VoicePicker(props: VoicePickerProps) {
  const { family, value, onChange } = props;
  // A voice id belongs to one voice library, so moving to another family clears it.
  const library = usesVoiceList(family) ? "elevenlabs" : family!;
  const lastLibrary = React.useRef(library);
  React.useEffect(() => {
    if (lastLibrary.current === library) return;
    lastLibrary.current = library;
    if (value) onChange("", null);
  }, [library, value, onChange]);
  if (usesVoiceList(family)) return <VoiceList {...props} />;
  return (
    <div className={cn("flex min-w-0 items-center gap-1.5", props.className)}>
      <Input
        id={props.id}
        value={value}
        onChange={(e) => onChange(e.target.value.trim(), null)}
        placeholder={VOICE_ID_EXAMPLE[library] ? `e.g. ${VOICE_ID_EXAMPLE[library]}` : "Voice id"}
        aria-describedby={props["aria-describedby"]}
        autoComplete="off"
        spellCheck={false}
        className="h-9"
      />
    </div>
  );
}

function VoiceList({ id, value, onChange, defaultLabel = "Model default", className, "aria-describedby": describedBy }: VoicePickerProps) {
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const q = useQuery({ queryKey: qk.voices, queryFn: () => api.voices(), staleTime: 5 * 60_000, retry: 1 });
  const voices = React.useMemo(() => q.data?.voices ?? [], [q.data]);
  const selected = voices.find((v) => v.id === value) ?? null;
  const term = search.trim();
  const canUseCustom = looksLikeId(term) && !voices.some((v) => v.id === term);

  const pick = (voiceId: string, voice: VoiceDTO | null) => {
    onChange(voiceId, voice);
    setOpen(false);
    setSearch("");
  };

  const label = selected ? selected.name : value ? `Voice id ${value}` : defaultLabel;

  return (
    <div className={cn("flex min-w-0 items-center gap-1.5", className)}>
      <Popover
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setSearch("");
        }}
      >
        <PopoverTrigger asChild>
          <button
            id={id}
            type="button"
            aria-describedby={describedBy}
            aria-haspopup="listbox"
            aria-expanded={open}
            className={cn(inputBase, "flex h-9 min-w-0 flex-1 items-center justify-between gap-2 text-left")}
          >
            <span className="min-w-0 truncate">
              <span className={cn(!value && "text-muted")}>{label}</span>
              {selected ? <span className="text-subtle"> {describeVoice(selected)}</span> : null}
            </span>
            <ChevronDown className="size-4 flex-none opacity-60" aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-[min(92vw,380px)] p-0" align="start">
          <Command label="Choose a voice" shouldFilter filter={filterVoices} loop>
            <div className="flex items-center gap-2 border-b border-border px-3">
              <Search className="size-4 flex-none text-subtle" aria-hidden />
              <Command.Input
                value={search}
                onValueChange={setSearch}
                placeholder="Search by name, accent or tone"
                className="h-10 w-full bg-transparent text-[13.5px] text-fg outline-none placeholder:text-subtle"
              />
            </div>
            <Command.List className="max-h-[min(50vh,340px)] overflow-y-auto p-1">
              {q.isLoading ? (
                <Command.Loading>
                  <p className="px-3 py-4 text-[13px] text-muted">Loading voices</p>
                </Command.Loading>
              ) : null}
              {q.isError ? <p className="px-3 py-3 text-[13px] text-muted">Voices did not load. You can still paste a voice id.</p> : null}
              <Command.Empty>
                <p className="px-3 py-4 text-[13px] text-muted">{canUseCustom ? "No voice with that name." : "No matching voices."}</p>
              </Command.Empty>
              {!term ? (
                <Command.Item value="__default" onSelect={() => pick("", null)} className={itemCls}>
                  <Check className={cn("mt-0.5 text-grade", value ? "invisible" : "")} aria-hidden />
                  <span className="min-w-0">
                    <span className="block font-medium">{defaultLabel}</span>
                    <span className="block text-[12.5px] text-muted">Let the voice model choose</span>
                  </span>
                </Command.Item>
              ) : null}
              {voices.map((v) => (
                <Command.Item key={v.id} value={`${v.name} ${describeVoice(v)} ${v.useCase ?? ""} ${v.id}`} onSelect={() => pick(v.id, v)} className={itemCls}>
                  <Check className={cn("mt-0.5 text-grade", v.id === value ? "" : "invisible")} aria-hidden />
                  <span className="min-w-0">
                    <span className="block font-medium">{v.name}</span>
                    <span className="block truncate text-[12.5px] text-muted">{describeVoice(v) || "Voice"}</span>
                  </span>
                </Command.Item>
              ))}
              {canUseCustom ? (
                <Command.Item value={`${CUSTOM}${term}`} forceMount onSelect={() => pick(term, null)} className={itemCls}>
                  <Check className="invisible mt-0.5" aria-hidden />
                  <span className="min-w-0">
                    <span className="block font-medium">Use voice id {term}</span>
                    <span className="block text-[12.5px] text-muted">For a voice from your own provider account</span>
                  </span>
                </Command.Item>
              ) : null}
            </Command.List>
          </Command>
        </PopoverContent>
      </Popover>
      {selected?.previewUrl ? <PreviewButton key={selected.id} url={selected.previewUrl} name={selected.name} /> : null}
    </div>
  );
}

function PreviewButton({ url, name }: { url: string; name: string }) {
  const audio = React.useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = React.useState(false);
  React.useEffect(() => () => audio.current?.pause(), []);
  const toggle = () => {
    if (!audio.current) {
      audio.current = new Audio(url);
      audio.current.onended = () => setPlaying(false);
      audio.current.onpause = () => setPlaying(false);
    }
    if (playing) {
      audio.current.pause();
    } else {
      audio.current.currentTime = 0;
      void audio.current.play().then(
        () => setPlaying(true),
        () => setPlaying(false),
      );
    }
  };
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={playing ? `Stop ${name} sample` : `Play ${name} sample`}
      className="inline-flex size-9 flex-none items-center justify-center rounded-lg border border-input-border bg-surface text-muted transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
    </button>
  );
}

"use client";
/**
 * /app/voices: talking avatar, lip sync, voiceover, music, sound effects, transcribe.
 * Each tab = inputs + model pill (filtered by kind) + one Generate button + results of that kind.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { AudioLines, FileText, Mic, Music2, Sparkles, UserRound, Volume2, Waves } from "lucide-react";
import { Field, Seg } from "@/components/create/fields";
import { Input, Textarea } from "@/components/ui";
import { api } from "@/lib/api/client";
import type { AssetDTO } from "@/lib/api/types";
import type { InputRef, TaskKind } from "@/lib/types/generation";
import { AssetSlot } from "./asset-slot";
import {
  ModelRow,
  Notice,
  ToolGenerateButton,
  ToolLayout,
  ToolTabs,
  newBatchKey,
  useCreateGenerations,
  useKindModels,
  useTabParam,
  useToolEstimate,
  waitForGeneration,
  type ToolTab,
} from "./kit";
import { ToolResults } from "./results";
import { VoicePicker } from "./voice-picker";

type Tab = "avatar" | "lipsync" | "voiceover" | "music" | "sfx" | "transcribe";
const TABS: ToolTab<Tab>[] = [
  { value: "avatar", label: "Talking avatar", icon: UserRound },
  { value: "lipsync", label: "Lip sync", icon: Mic },
  { value: "voiceover", label: "Voiceover", icon: Volume2 },
  { value: "music", label: "Music", icon: Music2 },
  { value: "sfx", label: "Sound effects", icon: Waves },
  { value: "transcribe", label: "Transcribe", icon: FileText },
];

export function VoicesTool() {
  const [tab, setTab] = useTabParam(TABS, "avatar");
  const tabs = <ToolTabs tabs={TABS} value={tab} onChange={setTab} label="Voice tools" />;
  switch (tab) {
    case "avatar":
      return <SpeechDriven key="avatar" mode="avatar" tabs={tabs} />;
    case "lipsync":
      return <SpeechDriven key="lipsync" mode="lipsync" tabs={tabs} />;
    case "voiceover":
      return <Voiceover key="vo" tabs={tabs} />;
    case "music":
      return <TextToAudio key="music" tabs={tabs} variant="music" />;
    case "sfx":
      return <TextToAudio key="sfx" tabs={tabs} variant="sfx" />;
    default:
      return <Transcribe key="tr" tabs={tabs} />;
  }
}

const VOICE_HELP = "Pick a voice, or leave it on the model default. Paste a voice id to use one from your own provider account.";

/** Avatar / lip sync: a picture or video plus either an audio file or a script that is voiced first. */
function SpeechDriven({ mode, tabs }: { mode: "avatar" | "lipsync"; tabs: React.ReactNode }) {
  const params = useSearchParams();
  const kind: TaskKind = mode === "avatar" ? "talking-avatar" : "lipsync";
  const m = useKindModels([kind]);
  const tts = useKindModels(["text-to-speech"]);
  const create = useCreateGenerations();
  const prefill = params.get("video");
  const prefillQ = useQuery({ queryKey: ["asset", prefill], queryFn: () => api.asset(prefill!), enabled: !!prefill && mode === "lipsync" });
  const [pickedVisual, setVisual] = React.useState<AssetDTO | null | undefined>(undefined);
  const visual = pickedVisual === undefined ? (prefillQ.data ?? null) : pickedVisual;
  const [source, setSource] = React.useState<"script" | "audio">("script");
  const [script, setScript] = React.useState("");
  const [voiceId, setVoiceId] = React.useState("");
  const [audio, setAudio] = React.useState<AssetDTO | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [stage, setStage] = React.useState("");
  const [lipVisual, setLipVisual] = React.useState<"video" | "image">("video");

  const ttsParams = React.useMemo(() => ({ text: script || "Hello", ...(voiceId ? { voiceId } : {}) }), [script, voiceId]);
  const ttsEst = useToolEstimate(source === "script" ? "text-to-speech" : null, tts.model, ttsParams);
  const extra = source === "script" ? (ttsEst.data?.billing === "platform" ? ttsEst.data.credits : 0) : 0;

  const invalid = !visual
    ? mode === "avatar"
      ? "Add a portrait image."
      : lipVisual === "video"
        ? "Add a video to sync."
        : "Add a face image."
    : source === "script"
      ? !script.trim()
        ? "Write what they should say."
        : !tts.model
          ? "No voice model is available."
          : null
      : !audio
        ? "Add an audio file."
        : !m.model
          ? "No model can do this yet."
          : null;

  const run = async () => {
    if (!visual || !m.model) return;
    setBusy(true);
    try {
      let audioId = audio?.id;
      if (source === "script") {
        setStage("Generating voice");
        const made = await create([{ kind: "text-to-speech", modelId: tts.model!.id, params: ttsParams, idempotencyKey: newBatchKey("tts") }]);
        if (!made) return;
        const done = await waitForGeneration(made[0]!.id, { onProgress: (p) => setStage(`Generating voice ${Math.round(p * 100)}%`) });
        audioId = done.outputs.find((o) => o.kind === "audio")?.id;
        if (!audioId) throw new Error("The voice model returned no audio.");
      }
      setStage("");
      const role = visual.kind === "video" ? "source_video" : "source_image";
      const inputs: InputRef[] = [
        { role, assetId: visual.id },
        { role: "source_audio", assetId: audioId! },
      ];
      await create([{ kind, modelId: m.model.id, inputs, params: mode === "avatar" && script ? { prompt: script } : {}, idempotencyKey: newBatchKey(mode) }], mode === "avatar" ? "Animating your avatar" : "Syncing lips");
    } catch (e) {
      const { toast } = await import("@/components/ui");
      toast.error(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
      setStage("");
    }
  };

  return (
    <ToolLayout
      title="Lip sync and voices"
      tabs={tabs}
      panel={
        <>
          <ModelRow m={m} title={mode === "avatar" ? "Talking avatar models" : "Lip sync models"} />
          {mode === "lipsync" ? (
            <Field label="Face">
              <Seg
                aria-label="Face source"
                value={lipVisual}
                onChange={(v) => {
                  setLipVisual(v);
                  setVisual(null);
                }}
                options={[
                  { value: "video", label: "Video" },
                  { value: "image", label: "Image" },
                ]}
              />
            </Field>
          ) : null}
          <AssetSlot
            label={mode === "avatar" ? "Portrait" : lipVisual === "video" ? "Video" : "Face image"}
            accept={mode === "avatar" || lipVisual === "image" ? "image" : "video"}
            value={visual}
            onChange={setVisual}
            aspect={mode === "avatar" ? "1 / 1" : "16 / 9"}
            hint={mode === "avatar" ? "A front-facing photo works best" : undefined}
          />
          <Field label="Voice">
            <Seg
              aria-label="Voice source"
              value={source}
              onChange={setSource}
              options={[
                { value: "script", label: "Write a script" },
                { value: "audio", label: "Upload audio" },
              ]}
            />
          </Field>
          {source === "script" ? (
            <>
              <Field label="Script" htmlFor="sd-script" hint={`${script.length}/2000`}>
                <Textarea id="sd-script" value={script} onChange={(e) => setScript(e.target.value.slice(0, 2000))} rows={5} placeholder="What should they say?" />
              </Field>
              <Field label="Voice" htmlFor="sd-voice" hint="Optional">
                <VoicePicker id="sd-voice" value={voiceId} onChange={(v) => setVoiceId(v)} aria-describedby="sd-voice-h" />
                <p id="sd-voice-h" className="mt-1.5 text-xs text-subtle">{VOICE_HELP}</p>
              </Field>
              <ModelRow m={tts} title="Voice models" />
            </>
          ) : (
            <AssetSlot label="Speech audio" accept="audio" value={audio} onChange={setAudio} />
          )}
        </>
      }
      footer={
        <ToolGenerateButton
          label={mode === "avatar" ? "Animate avatar" : "Sync lips"}
          icon={Sparkles}
          kind={kind}
          model={m.model}
          params={{}}
          extraCredits={extra}
          invalidReason={invalid}
          busy={busy}
          busyLabel={stage || "Working"}
          onClick={() => void run()}
        />
      }
      results={<ToolResults kinds={[kind]} emptyIcon={mode === "avatar" ? UserRound : Mic} emptyTitle={mode === "avatar" ? "Your talking avatars appear here" : "Your lip synced videos appear here"} />}
    />
  );
}

function Voiceover({ tabs }: { tabs: React.ReactNode }) {
  const m = useKindModels(["text-to-speech"]);
  const create = useCreateGenerations();
  const [text, setText] = React.useState("");
  const [voiceId, setVoiceId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const params = React.useMemo(() => ({ text, ...(voiceId ? { voiceId } : {}) }), [text, voiceId]);
  const invalid = !text.trim() ? "Write the line to speak." : !m.model ? "No voice model is available." : null;
  return (
    <ToolLayout
      title="Lip sync and voices"
      tabs={tabs}
      panel={
        <>
          <ModelRow m={m} title="Voice models" />
          <Field label="Text" htmlFor="vo-text" hint={`${text.length}/5000`}>
            <Textarea id="vo-text" value={text} onChange={(e) => setText(e.target.value.slice(0, 5000))} rows={9} placeholder="Type or paste the narration." />
          </Field>
          <Field label="Voice" htmlFor="vo-voice" hint="Optional">
            <VoicePicker id="vo-voice" value={voiceId} onChange={(v) => setVoiceId(v)} aria-describedby="vo-voice-h" />
            <p id="vo-voice-h" className="mt-1.5 text-xs text-subtle">{VOICE_HELP}</p>
          </Field>
        </>
      }
      footer={
        <ToolGenerateButton
          label="Generate voiceover"
          icon={Volume2}
          kind="text-to-speech"
          model={m.model}
          params={params}
          invalidReason={invalid}
          busy={busy}
          onClick={async () => {
            setBusy(true);
            await create([{ kind: "text-to-speech", modelId: m.model!.id, params, idempotencyKey: newBatchKey("vo") }], "Generating voiceover");
            setBusy(false);
          }}
        />
      }
      results={<ToolResults kinds={["text-to-speech"]} emptyIcon={Volume2} emptyTitle="Your voiceovers appear here" />}
    />
  );
}

function TextToAudio({ tabs, variant }: { tabs: React.ReactNode; variant: "music" | "sfx" }) {
  const kind: TaskKind = variant === "music" ? "music" : "sound-effect";
  const m = useKindModels([kind]);
  const create = useCreateGenerations();
  const [prompt, setPrompt] = React.useState("");
  const [duration, setDuration] = React.useState(variant === "music" ? 30 : 5);
  const [busy, setBusy] = React.useState(false);
  const params = React.useMemo(() => ({ prompt, durationSec: duration }), [prompt, duration]);
  const invalid = !prompt.trim() ? (variant === "music" ? "Describe the music." : "Describe the sound.") : !m.model ? "No model can do this yet." : null;
  const durations = variant === "music" ? [15, 30, 60, 120] : [2, 5, 10, 20];
  return (
    <ToolLayout
      title="Lip sync and voices"
      tabs={tabs}
      panel={
        <>
          <ModelRow m={m} title={variant === "music" ? "Music models" : "Sound effect models"} />
          <Field label="Prompt" htmlFor="ta-prompt">
            <Textarea
              id="ta-prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value.slice(0, 1000))}
              rows={6}
              placeholder={variant === "music" ? "Slow cinematic strings building to a swell, minor key" : "Heavy wooden door creaking open in an empty stone hall"}
            />
          </Field>
          <Field label="Length">
            <Seg aria-label="Length" value={duration} onChange={setDuration} options={durations.map((d) => ({ value: d, label: `${d}s` }))} />
          </Field>
        </>
      }
      footer={
        <ToolGenerateButton
          label={variant === "music" ? "Generate music" : "Generate sound"}
          icon={variant === "music" ? Music2 : Waves}
          kind={kind}
          model={m.model}
          params={params}
          invalidReason={invalid}
          busy={busy}
          onClick={async () => {
            setBusy(true);
            await create([{ kind, modelId: m.model!.id, params, idempotencyKey: newBatchKey(variant) }], "Generating");
            setBusy(false);
          }}
        />
      }
      results={<ToolResults kinds={[kind]} emptyIcon={variant === "music" ? Music2 : Waves} emptyTitle={variant === "music" ? "Your music appears here" : "Your sound effects appear here"} />}
    />
  );
}

function Transcribe({ tabs }: { tabs: React.ReactNode }) {
  const m = useKindModels(["speech-to-text"]);
  const create = useCreateGenerations();
  const [src, setSrc] = React.useState<AssetDTO | null>(null);
  const [kind, setKind] = React.useState<"audio" | "video">("audio");
  const [language, setLanguage] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const params = React.useMemo(() => (language ? { language } : {}), [language]);
  const invalid = !src ? "Add audio or video to transcribe." : !m.model ? "No transcription model is available." : null;
  return (
    <ToolLayout
      title="Lip sync and voices"
      tabs={tabs}
      panel={
        <>
          <ModelRow m={m} title="Transcription models" />
          <Field label="Source">
            <Seg
              aria-label="Source type"
              value={kind}
              onChange={(v) => {
                setKind(v);
                setSrc(null);
              }}
              options={[
                { value: "audio", label: "Audio" },
                { value: "video", label: "Video" },
              ]}
            />
          </Field>
          <AssetSlot label={kind === "audio" ? "Audio file" : "Video"} accept={kind} value={src} onChange={setSrc} />
          <Field label="Language" htmlFor="tr-lang" hint="Optional">
            <Input id="tr-lang" value={language} onChange={(e) => setLanguage(e.target.value)} placeholder="en" maxLength={8} />
          </Field>
          <Notice>Transcripts include word timings that the editor uses for subtitles.</Notice>
        </>
      }
      footer={
        <ToolGenerateButton
          label="Transcribe"
          icon={AudioLines}
          kind="speech-to-text"
          model={m.model}
          params={params}
          invalidReason={invalid}
          busy={busy}
          onClick={async () => {
            setBusy(true);
            await create([{ kind: "speech-to-text", modelId: m.model!.id, params, inputs: [{ role: kind === "audio" ? "source_audio" : "source_video", assetId: src!.id }], idempotencyKey: newBatchKey("stt") }], "Transcribing");
            setBusy(false);
          }}
        />
      }
      results={<ToolResults kinds={["speech-to-text"]} emptyIcon={FileText} emptyTitle="Your transcripts appear here" />}
    />
  );
}

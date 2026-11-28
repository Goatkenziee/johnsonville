/**
 * Composer kit (UI-B). Tool pages (UI-D) compose these pieces:
 *   const c = useComposer({ modality: "video" });
 *   <ModelPill model={c.model} onClick={...} /> <ModelPickerDialog ... />
 *   <PromptBox value={c.state.prompt} onChange={(v) => c.set({ prompt: v })} onCastChange={c.setCharacterIds} />
 *   <FrameSlot label="Start frame" value={c.state.startFrame} onChange={(a) => c.set({ startFrame: a })} />
 *   <CameraMoveStrip value={c.state.cameraMotionId} onChange={(id) => c.set({ cameraMotionId: id })} />
 *   <ParamControls composer={c} only={["aspect", "takes"]} />
 *   <GenerateButton composer={c} verb="Upscale" onSubmitted={...} />
 *   <TakesColumn modality="video" />
 */
export * from "./use-composer";
export * from "./fields";
export * from "./model-picker";
export * from "./script-box";
export * from "./frame-slot";
export * from "./presets";
export * from "./params";
export * from "./generate-button";
export * from "./composer";
export * from "./takes-column";

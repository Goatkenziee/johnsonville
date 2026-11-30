/** Job handler: `previews.generate` — style / camera / effect preview renders (src/server/previews). */
import { defineJob } from "@/server/jobs/registry";
import { PREVIEWS_JOB, runPreviewsJob, type PreviewsJobPayload } from "@/server/previews";

defineJob<PreviewsJobPayload>({ type: PREVIEWS_JOB, handler: runPreviewsJob, heavy: true, timeoutMs: 30 * 60_000 });

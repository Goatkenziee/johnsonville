/**
 * Job handlers: formats (owner WP7).
 *   format.analyze   reference URL / uploaded clip / notes -> FormatSpec (re-entrant: waits for
 *                    the speech-to-text generation without holding a worker slot)
 */
import { defineJob } from "@/server/jobs/registry";
import { onFormatAnalyzeFailure, runFormatAnalyze } from "@/server/formats/job";

defineJob<{ formatId: string; nameGiven?: boolean }>({
  type: "format.analyze",
  handler: runFormatAnalyze,
  timeoutMs: 15 * 60_000,
  onFinalFailure: onFormatAnalyzeFailure,
});

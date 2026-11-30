/**
 * Importing this module registers every job type (side-effect imports).
 * The worker (embedded or `pnpm worker`) imports it before starting.
 * Each module below is owned by one subsystem; add new handler modules here.
 */
import "./generation"; // generation.run — src/server/generation
import "./media"; // asset.process (probe, thumbnails, posters, waveforms)
import "./director"; // director.* — src/server/director
import "./director-chat"; // director.chat — src/server/director/chat
import "./render"; // render.timeline, stream.publish — src/server/editor
import "./maintenance"; // maintenance.* (cleanup, stale locks)
import "./formats"; // format.analyze — src/server/formats
import "./previews"; // previews.generate — src/server/previews

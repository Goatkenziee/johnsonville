/**
 * Demo data: `pnpm seed`. Idempotent — run it as often as you like.
 *
 *  - an admin (first ADMIN_EMAILS entry, or admin@example.com) and a demo user
 *    (demo@example.com / demo-password-123), credentials printed at the end
 *  - a project and a character for the demo user
 *  - ~12 public generations (images + videos) for the Explore feed, rendered offline by
 *    the mock provider (MOCK_MODE is forced to "always" for this script: no keys, 0 credits)
 *  - one short one-shot Director production left running for the worker (`pnpm worker`
 *    or the embedded worker of `pnpm dev`) to finish
 */
process.env.MOCK_MODE = "always";

import { randomBytes } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import type { CreateGenerationInput } from "@/lib/types/generation";

interface SeedGen {
  key: string;
  kind: CreateGenerationInput["kind"];
  modelId: string;
  prompt: string;
  aspectRatio: NonNullable<CreateGenerationInput["params"]["aspectRatio"]>;
  durationSec?: number;
  cameraMotionId?: string;
  styleId?: string;
  /** Animate the output of another seed image. */
  startFrom?: string;
}

const IMAGES: SeedGen[] = [
  { key: "lighthouse", kind: "text-to-image", modelId: "nano-banana-2", prompt: "A lonely lighthouse on a basalt cliff at blue hour, storm rolling in, 35mm film still", aspectRatio: "16:9" },
  { key: "diner", kind: "text-to-image", modelId: "seedream-5.5", prompt: "Neon-lit roadside diner at 3am, rain on the window, a waitress reading a paperback", aspectRatio: "3:2" },
  { key: "astronaut", kind: "text-to-image", modelId: "flux-3", prompt: "Portrait of an astronaut in a sunflower field, helmet visor reflecting the sunset", aspectRatio: "4:5" },
  { key: "market", kind: "text-to-image", modelId: "gpt-image-2", prompt: "Floating night market on a canal, paper lanterns, steam from food stalls, cinematic wide shot", aspectRatio: "21:9" },
  { key: "fox", kind: "text-to-image", modelId: "nano-banana-pro", prompt: "A red fox curled up in fresh snow, morning light, shallow depth of field", aspectRatio: "1:1" },
  { key: "skater", kind: "text-to-image", modelId: "qwen-image-3", prompt: "Teen skater mid-kickflip over a drained pool, fisheye, 90s skate video look", aspectRatio: "9:16" },
  { key: "desert", kind: "text-to-image", modelId: "ideogram-4.6", prompt: "Vintage travel poster: 'COME TO MARS' over red dunes and a silver rocket", aspectRatio: "2:3" },
  { key: "library", kind: "text-to-image", modelId: "recraft-4.1", prompt: "Endless spiral library carved into a mountain, warm lamplight, tiny reader on a ladder", aspectRatio: "16:9" },
];

const VIDEOS: SeedGen[] = [
  { key: "lighthouse-move", kind: "image-to-video", modelId: "kling-4", prompt: "Slow push-in as lightning flashes behind the lighthouse", aspectRatio: "16:9", durationSec: 5, startFrom: "lighthouse", cameraMotionId: "dolly-in" },
  { key: "market-move", kind: "image-to-video", modelId: "seedance-2.5", prompt: "Gentle drift along the canal, lanterns swaying", aspectRatio: "21:9", durationSec: 5, startFrom: "market" },
  { key: "waves", kind: "text-to-video", modelId: "veo-3.1-fast", prompt: "Huge turquoise wave curling in slow motion, sun shining through the lip", aspectRatio: "16:9", durationSec: 4 },
  { key: "city", kind: "text-to-video", modelId: "ltx-2.3", prompt: "Timelapse of a rainy Tokyo crossing at night, umbrellas, reflections", aspectRatio: "9:16", durationSec: 4 },
];

async function main() {
  const { boot, shutdown } = await import("@/server/boot");
  await boot({ startWorker: false });
  const { db, closeDb } = await import("@/server/db");
  const schema = await import("@/server/db/schema");
  const { env, adminEmails } = await import("@/server/env");
  const { ensureWallet } = await import("@/server/credits");
  const { newId } = await import("@/lib/ids");
  const { getModel } = await import("@/lib/models");
  const { getPreset } = await import("@/lib/presets");
  const { createGeneration, getGenerationsStatus } = await import("@/server/generation");
  const { startWorker } = await import("@/server/jobs/worker");

  /** Create a password user once; keep the password when it already exists. */
  async function ensureUser(email: string, name: string, password: string, role: "admin" | "user"): Promise<{ id: string; created: boolean }> {
    const [existing] = await db.select({ id: schema.user.id, role: schema.user.role }).from(schema.user).where(eq(schema.user.email, email)).limit(1);
    if (existing) {
      if (role === "admin" && existing.role !== "admin") await db.update(schema.user).set({ role: "admin" }).where(eq(schema.user.id, existing.id));
      await ensureWallet(existing.id);
      return { id: existing.id, created: false };
    }
    const id = newId("usr");
    await db.insert(schema.user).values({ id, name, email, emailVerified: true, role });
    await db.insert(schema.account).values({ id: newId("acc"), accountId: id, providerId: "credential", userId: id, password: await hashPassword(password) });
    await ensureWallet(id);
    return { id, created: true };
  }

  const adminEmail = adminEmails()[0] ?? "admin@example.com";
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || randomBytes(9).toString("base64url");
  const admin = await ensureUser(adminEmail, "Studio Admin", adminPassword, "admin");
  const demo = await ensureUser("demo@example.com", "Demo Director", "demo-password-123", "user");
  console.log(`[seed] users ready (admin ${admin.created ? "created" : "exists"}, demo ${demo.created ? "created" : "exists"})`);

  // Project
  let [project] = await db
    .select()
    .from(schema.projects)
    .where(and(eq(schema.projects.userId, demo.id), eq(schema.projects.name, "Lighthouse Keeper")))
    .limit(1);
  if (!project) {
    const { createProject } = await import("@/server/projects");
    const dto = await createProject(demo.id, { name: "Lighthouse Keeper", description: "Moody coastal short — stills, moves and the Director cut." });
    [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, dto.id)).limit(1);
  }
  console.log(`[seed] project ${project!.id}`);

  // Generations (idempotency keys make re-runs return the existing rows).
  const worker = startWorker({ concurrency: 4, idleIntervalMs: 200 });
  const byKey = new Map<string, string>();
  const outputOf = async (genId: string): Promise<string | undefined> => (await getGenerationsStatus([genId]))[0]?.outputAssetIds[0];

  async function run(items: SeedGen[]) {
    for (const s of items) {
      const model = getModel(s.modelId);
      if (!model || !model.kinds.includes(s.kind)) {
        console.warn(`[seed] skipping ${s.key}: model ${s.modelId} can't do ${s.kind}`);
        continue;
      }
      const inputs: CreateGenerationInput["inputs"] = [];
      if (s.startFrom) {
        const src = byKey.get(s.startFrom);
        const assetId = src ? await outputOf(src) : undefined;
        if (!assetId) {
          console.warn(`[seed] skipping ${s.key}: start frame "${s.startFrom}" has no output`);
          continue;
        }
        inputs.push({ role: "start_frame", assetId });
      }
      const row = await createGeneration(demo.id, {
        kind: s.kind,
        modelId: s.modelId,
        params: {
          prompt: s.prompt,
          aspectRatio: s.aspectRatio,
          durationSec: s.durationSec,
          cameraMotionId: s.cameraMotionId && getPreset(s.cameraMotionId) ? s.cameraMotionId : undefined,
          styleId: s.styleId,
        },
        inputs,
        projectId: project!.id,
        isPublic: true,
        idempotencyKey: `seed:${s.key}`,
      });
      byKey.set(s.key, row.id);
    }
    await waitFor([...byKey.values()]);
  }

  async function waitFor(ids: string[], timeoutMs = 10 * 60_000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const rows = await getGenerationsStatus(ids);
      const pending = rows.filter((r) => r.status === "queued" || r.status === "running");
      if (!pending.length) {
        const failed = rows.filter((r) => r.status !== "succeeded");
        for (const f of failed) console.warn(`[seed] generation ${f.id} ${f.status}: ${f.error ?? ""}`);
        return;
      }
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${pending.length} seed generations`);
      await new Promise((r) => setTimeout(r, 750));
    }
  }

  try {
    console.log(`[seed] rendering ${IMAGES.length} images…`);
    await run(IMAGES);
    console.log(`[seed] rendering ${VIDEOS.length} videos…`);
    await run(VIDEOS);
  } finally {
    await worker.stop(30_000);
  }

  // Character with two reference stills.
  const [existingChar] = await db
    .select({ id: schema.characters.id })
    .from(schema.characters)
    .where(and(eq(schema.characters.userId, demo.id), eq(schema.characters.name, "Mara Quill")))
    .limit(1);
  let characterId = existingChar?.id;
  if (!characterId) {
    const refs = (await Promise.all(["astronaut", "skater"].map((k) => (byKey.get(k) ? outputOf(byKey.get(k)!) : undefined)))).filter((x): x is string => !!x);
    const { createCharacter } = await import("@/server/characters");
    characterId = (
      await createCharacter(demo.id, {
        name: "Mara Quill",
        description: "Lighthouse keeper in her thirties. Freckles, cropped copper hair, oil-stained navy coat, quietly stubborn.",
        referenceAssetIds: refs,
        traits: { age: "34", wardrobe: "navy wool coat, rubber boots", voice: "low, dry, northern accent" },
      })
    ).id;
  }
  console.log(`[seed] character ${characterId}`);

  // One short Director production, left for the worker.
  const [existingProd] = await db
    .select({ id: schema.productions.id, status: schema.productions.status })
    .from(schema.productions)
    .where(and(eq(schema.productions.userId, demo.id), eq(schema.productions.title, "The Last Keeper")))
    .limit(1);
  let productionId = existingProd?.id;
  if (!productionId) {
    const { createProduction } = await import("@/server/director");
    const { createProductionSchema } = await import("@/lib/director/schema");
    productionId = (
      await createProduction(
        demo.id,
        createProductionSchema.parse({
          prompt: "The last lighthouse keeper on a storm-battered island receives a radio call from a ship that sank fifty years ago.",
          title: "The Last Keeper",
          format: "short_film",
          mode: "one_shot",
          aspectRatio: "16:9",
          qualityTier: "draft",
          targetEpisodeSeconds: 20,
          isPublic: true,
          settings: { characterIds: [characterId], concurrency: 2 },
        }),
      )
    ).id;
  }
  console.log(`[seed] production ${productionId} (${existingProd?.status ?? "planning"}) — start the worker to let the Director finish it`);

  const ready = await db
    .select({ id: schema.generations.id })
    .from(schema.generations)
    .where(and(eq(schema.generations.userId, demo.id), eq(schema.generations.isPublic, true), inArray(schema.generations.status, ["succeeded"])));

  await shutdown();
  await closeDb();

  console.log("\nSeed complete.");
  console.log(`  Explore feed:  ${ready.length} public generations`);
  console.log(`  Demo login:    demo@example.com / demo-password-123`);
  console.log(
    admin.created
      ? `  Admin login:   ${adminEmail} / ${adminPassword}${process.env.SEED_ADMIN_PASSWORD ? "" : "  (random — set SEED_ADMIN_PASSWORD to choose)"}`
      : `  Admin login:   ${adminEmail} (already existed; password unchanged)`,
  );
  console.log(`  Open:          ${env.APP_URL}/explore`);
}

main().catch((err) => {
  console.error("[seed] failed:", err);
  process.exit(1);
});

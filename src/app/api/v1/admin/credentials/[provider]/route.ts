import { json, parseBody, route } from "@/server/http";
import { deletePlatformCredential, getPlatformCredentialStatus, platformCredentialSchema, savePlatformCredential } from "@/server/admin";

type P = { provider: string };

/** GET /api/v1/admin/credentials/:provider — platform key status + field definitions (never the secret). */
export const GET = route<P>(async (_req, { params }) => json(await getPlatformCredentialStatus(params.provider)), { admin: true });

/** PUT /api/v1/admin/credentials/:provider `{fields, label?}` — save the platform-wide key (encrypted). */
export const PUT = route<P>(
  async (req, { params }) => {
    const body = await parseBody(req, platformCredentialSchema);
    return json(await savePlatformCredential(params.provider, body));
  },
  { admin: true },
);

/** DELETE /api/v1/admin/credentials/:provider — remove the platform-wide key. */
export const DELETE = route<P>(
  async (_req, { params }) => {
    await deletePlatformCredential(params.provider);
    return json({ ok: true });
  },
  { admin: true },
);

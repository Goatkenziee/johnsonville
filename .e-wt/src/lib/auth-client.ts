"use client";
import { createAuthClient } from "better-auth/react";
import { adminClient } from "better-auth/client/plugins";

/** Browser auth client: signIn.email, signUp.email, signIn.social, signOut, useSession. */
export const authClient = createAuthClient({ plugins: [adminClient()] });
export const { signIn, signUp, signOut, useSession } = authClient;

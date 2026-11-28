"use client";
import * as React from "react";
import Link from "next/link";
import { Button, FieldError, Input, Label } from "@/components/ui";
import { authClient } from "@/lib/auth-client";
import { BRAND } from "@/lib/brand";

type Mode = "login" | "signup";

function plainError(code: string | undefined, message: string | undefined, mode: Mode): string {
  switch (code) {
    case "INVALID_EMAIL_OR_PASSWORD":
    case "INVALID_PASSWORD":
    case "USER_NOT_FOUND":
      return "That email and password don't match. Check both and try again.";
    case "USER_ALREADY_EXISTS":
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return "There is already an account with that email. Sign in instead.";
    case "PASSWORD_TOO_SHORT":
      return "Use at least 8 characters for your password.";
    case "PASSWORD_TOO_LONG":
      return "That password is too long. Use 128 characters or fewer.";
    case "INVALID_EMAIL":
      return "That doesn't look like an email address.";
    case "TOO_MANY_REQUESTS":
      return "Too many attempts. Wait a minute, then try again.";
    default:
      return message || (mode === "login" ? "Couldn't sign you in. Try again in a moment." : "Couldn't create your account. Try again in a moment.");
  }
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-4">
      <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.24 1.4-1.66 4.1-5.5 4.1-3.3 0-6-2.7-6-6.1s2.7-6.1 6-6.1c1.9 0 3.15.8 3.87 1.5l2.64-2.55C16.8 3.4 14.6 2.4 12 2.4 6.7 2.4 2.4 6.7 2.4 12s4.3 9.6 9.6 9.6c5.54 0 9.2-3.9 9.2-9.38 0-.63-.07-1.1-.15-1.6H12z" />
    </svg>
  );
}

function GitHubIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-4" fill="currentColor">
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.56-.29-5.25-1.28-5.25-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.04 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.58.23 2.75.11 3.04.74.81 1.19 1.83 1.19 3.09 0 4.41-2.7 5.38-5.26 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5z" />
    </svg>
  );
}

export function AuthForm({ mode, next, social }: { mode: Mode; next: string; social: { google: boolean; github: boolean } }) {
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<null | "email" | "google" | "github">(null);
  const isSignup = mode === "signup";
  const otherHref = `${isSignup ? "/login" : "/signup"}${next !== "/app" ? `?next=${encodeURIComponent(next)}` : ""}`;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (isSignup && password.length < 8) {
      setError("Use at least 8 characters for your password.");
      return;
    }
    setPending("email");
    try {
      const res = isSignup
        ? await authClient.signUp.email({ name: name.trim() || email.split("@")[0] || "Director", email: email.trim(), password })
        : await authClient.signIn.email({ email: email.trim(), password });
      if (res.error) {
        setError(plainError(res.error.code, res.error.message, mode));
        setPending(null);
        return;
      }
      window.location.assign(next);
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      setPending(null);
    }
  }

  async function onSocial(provider: "google" | "github") {
    setError(null);
    setPending(provider);
    try {
      const res = await authClient.signIn.social({ provider, callbackURL: next });
      if (res?.error) {
        setError(plainError(res.error.code, res.error.message, mode));
        setPending(null);
      }
    } catch {
      setError("Couldn't start that sign-in. Try again, or use email.");
      setPending(null);
    }
  }

  const hasSocial = social.google || social.github;

  return (
    <div className="w-full max-w-[400px] rounded-2xl border border-border-strong bg-surface p-6 shadow-panel md:p-8">
      <h1 className="t-title text-[24px]">{isSignup ? `Create your ${BRAND.name} account` : "Sign in"}</h1>
      <p className="mt-1.5 text-[13.5px] text-muted">
        {isSignup ? "150 free credits every month. No card needed." : "Welcome back. Your productions kept running while you were away."}
      </p>

      {hasSocial ? (
        <div className="mt-6 grid gap-2">
          {social.google ? (
            <Button type="button" variant="outline" size="lg" className="w-full" loading={pending === "google"} disabled={!!pending} onClick={() => void onSocial("google")}>
              {pending === "google" ? null : <GoogleIcon />} Continue with Google
            </Button>
          ) : null}
          {social.github ? (
            <Button type="button" variant="outline" size="lg" className="w-full" loading={pending === "github"} disabled={!!pending} onClick={() => void onSocial("github")}>
              {pending === "github" ? null : <GitHubIcon />} Continue with GitHub
            </Button>
          ) : null}
          <div className="my-2 flex items-center gap-3 text-xs text-subtle" aria-hidden>
            <span className="h-px flex-1 bg-border" /> or with email <span className="h-px flex-1 bg-border" />
          </div>
        </div>
      ) : null}

      <form onSubmit={onSubmit} className={hasSocial ? "grid gap-4" : "mt-6 grid gap-4"} noValidate>
        {isSignup ? (
          <div className="grid gap-1.5">
            <Label htmlFor="auth-name">Name</Label>
            <Input id="auth-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Mara Lind" />
          </div>
        ) : null}
        <div className="grid gap-1.5">
          <Label htmlFor="auth-email">Email</Label>
          <Input
            id="auth-email"
            type="email"
            required
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={!!error || undefined}
            aria-describedby={error ? "auth-error" : undefined}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="auth-password">Password</Label>
          <Input
            id="auth-password"
            type="password"
            required
            minLength={isSignup ? 8 : undefined}
            autoComplete={isSignup ? "new-password" : "current-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={!!error || undefined}
            aria-describedby={error ? "auth-error" : isSignup ? "auth-pw-hint" : undefined}
          />
          {isSignup ? (
            <p id="auth-pw-hint" className="text-xs text-subtle">
              At least 8 characters.
            </p>
          ) : null}
        </div>
        {error ? (
          <FieldError id="auth-error" role="alert">
            {error}
          </FieldError>
        ) : null}
        <Button type="submit" variant="primary" size="lg" className="mt-1 w-full" loading={pending === "email"} disabled={!!pending || !email || !password}>
          {isSignup ? "Create account" : "Sign in"}
        </Button>
      </form>

      <p className="mt-6 text-center text-[13.5px] text-muted">
        {isSignup ? "Already have an account? " : "New here? "}
        <Link href={otherHref} className="rounded-sm font-semibold text-fg underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {isSignup ? "Sign in" : "Create an account"}
        </Link>
      </p>
    </div>
  );
}

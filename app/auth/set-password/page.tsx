"use client";

import { FormEvent, useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { setInvitePassword } from "./action";

export default function SetInvitePassword() {
  const router = useRouter();
  const [serverMessage, action, serverPending] = useActionState(setInvitePassword, "");
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [recoveryReady, setRecoveryReady] = useState(false);
  const [recoveryError, setRecoveryError] = useState("");
  const [recoveryPending, setRecoveryPending] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");

  useEffect(() => {
    const rawHash = window.location.hash.slice(1);
    if (!rawHash) return;

    const params = new URLSearchParams(rawHash);
    const hashError = params.get("error_description") || params.get("error");
    const accessToken = params.get("access_token");
    const refreshToken = params.get("refresh_token");
    const type = params.get("type");

    let cancelled = false;

    if (hashError) {
      window.history.replaceState(null, "", window.location.pathname);
      queueMicrotask(() => {
        if (cancelled) return;
        setRecoveryMode(true);
        setRecoveryError("That password reset link is invalid or has expired. Request a new link from the sign-in page.");
      });
      return () => {
        cancelled = true;
      };
    }

    if (accessToken && refreshToken && (type === "recovery" || type === "invite")) {
      window.history.replaceState(null, "", window.location.pathname);
      const supabase = createSupabaseBrowserClient();
      void (async () => {
        setRecoveryMode(true);
        try {
          const { error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          if (cancelled) return;
          if (error) {
            setRecoveryError("That password reset link is invalid or has expired. Request a new link from the sign-in page.");
          } else {
            setRecoveryReady(true);
          }
        } catch {
          if (!cancelled) {
            setRecoveryError("Could not verify your reset link. Request a new link from the sign-in page.");
          }
        }
      })();

      return () => {
        cancelled = true;
      };
    }
  }, []);

  async function handleRecoverySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setRecoveryError("");

    if (password.length < 12 || new TextEncoder().encode(password).length > 72) {
      setRecoveryError("Use at least 12 characters and at most 72 UTF-8 bytes.");
      return;
    }
    if (password !== confirm) {
      setRecoveryError("The passwords do not match.");
      return;
    }
    if (!recoveryReady) {
      setRecoveryError("This reset session expired. Request a new link from the sign-in page.");
      return;
    }

    setRecoveryPending(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        setRecoveryError("Your password could not be saved. Try a different password or request a new reset link.");
        return;
      }
      router.push("/workspace");
    } catch {
      setRecoveryError("Your password could not be saved right now. Check your connection and try again.");
    } finally {
      setRecoveryPending(false);
    }
  }

  const message = recoveryMode ? recoveryError : serverMessage;
  const pending = recoveryMode ? recoveryPending : serverPending;

  return (
    <main className="setup-shell">
      <section>
        <h1>Set your password</h1>
        <p>Use at least 12 characters. You’ll use this password with your work email to sign in again.</p>
        {recoveryMode ? (
          <form className="onboarding-form" onSubmit={handleRecoverySubmit}>
            <label className="onboarding-field">
              <span>New password</span>
              <input
                name="password"
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={72}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            <label className="onboarding-field">
              <span>Confirm password</span>
              <input
                name="confirm"
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={72}
                required
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
              />
            </label>
            {message && <p className="auth-error" role="alert">{message}</p>}
            <button className="auth-submit" type="submit" disabled={pending || !recoveryReady}>
              {pending ? "Saving…" : "Save password and open workspace"}
            </button>
            <a className="auth-secondary-action" href="/login">Back to sign in</a>
          </form>
        ) : (
          <form className="onboarding-form" action={action}>
            <label className="onboarding-field">
              <span>New password</span>
              <input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={72} required />
            </label>
            <label className="onboarding-field">
              <span>Confirm password</span>
              <input name="confirm" type="password" autoComplete="new-password" minLength={12} maxLength={72} required />
            </label>
            {message && <p className="auth-error" role="alert">{message}</p>}
            <button className="auth-submit" type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save password and open workspace"}
            </button>
          </form>
        )}
      </section>
    </main>
  );
}

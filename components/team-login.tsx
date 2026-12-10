"use client";

import ThemeToggle from "@/components/theme-toggle";
import ArrowIcon from "@/components/arrow-icon";
import { FormEvent, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { resolveAuthenticatedLanding } from "@/lib/supabase/landing";

export default function TeamLogin({ issue }: { issue?: string }) {
  const [view, setView] = useState<"signin" | "reset">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [sending, setSending] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSending(true);
    setError("");
    const cleanEmail = email.trim().toLowerCase();

    try {
      const supabase = createSupabaseBrowserClient();

      if (view === "signin") {
        const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (signInError) {
          setError(
            signInError.message.toLowerCase().includes("invalid login")
              ? "Invalid email or password. Check your credentials or use Reset password below."
              : signInError.message,
          );
          return;
        }
        const target = signInData.user
          ? await resolveAuthenticatedLanding(supabase, signInData.user.id)
          : "/workspace";
        window.location.assign(target);
        return;
      }

      const redirectTo = `${window.location.origin}/auth/callback?next=/auth/set-password`;
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(cleanEmail, { redirectTo });
      if (resetError) {
        const msg = resetError.message.toLowerCase();
        if (msg.includes("rate limit") || msg.includes("too many")) {
          setError("Too many reset requests. Wait a few minutes and try again.");
        } else {
          setError(resetError.message || "Could not send a password reset email right now.");
        }
        return;
      }
      setResetSent(true);
    } catch {
      setError(
        view === "signin"
          ? "Could not sign in right now. Check your connection and try again."
          : "Could not send a password reset email. Check your connection and try again.",
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <main className="auth-shell">
      <div className="auth-theme"><ThemeToggle /></div>
      <section className="auth-story" aria-label="Georgia Technology Systems workspace">
        <a className="auth-brand" href="/login" aria-label="Georgia Technology Systems">
          <img src="/brand/gts-field-wordmark.png" alt="Georgia Technology Systems" width="493" height="105" />
        </a>
        <div className="auth-story-copy">
          <span className="auth-kicker">GEORGIA TECHNOLOGY SYSTEMS / WORKSPACE</span>
          <h2>Proposals, projects, and field delivery in one place.</h2>
          <p>Sign in to manage client proposals, active jobs, team assignments, quality review, and billing.</p>
        </div>
        <ol className="auth-steps" aria-label="Workspace overview">
          <li><span>01</span><strong>Proposals &amp; clients</strong><small>Upload PDFs and record approval</small></li>
          <li><span>02</span><strong>Jobs &amp; field delivery</strong><small>Assign work and verify completion</small></li>
          <li><span>03</span><strong>Closeout &amp; billing</strong><small>Approved handoff and invoicing</small></li>
        </ol>
      </section>
      <section className="auth-panel" aria-labelledby="auth-title">
        <span className="auth-kicker">TEAM ACCESS / INVITE ONLY</span>
        <h1 id="auth-title">{view === "signin" ? "Sign in to GTS Workspace." : "Set or reset your password."}</h1>
        <p>
          {view === "signin"
            ? "Sign in with your approved work email and password."
            : "Enter your work email and we will send a secure link to set a new password."}
        </p>
        {issue === "link" && (
          <p className="auth-error" role="alert">
            That link is invalid or has expired. Sign in with your password or request a new password reset link.
          </p>
        )}
        {resetSent ? (
          <div className="auth-success" role="status">
            <strong>Check your inbox.</strong>
            <span>If this address has an active GTS Field account, a password reset link is on its way.</span>
            <button
              type="button"
              className="auth-secondary-action"
              onClick={() => {
                setView("signin");
                setResetSent(false);
                setError("");
              }}
            >
              Back to password sign-in
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <label htmlFor="team-email">WORK EMAIL</label>
            <input
              id="team-email"
              type="email"
              autoComplete="email"
              inputMode="email"
              maxLength={254}
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@company.com"
            />
            {view === "signin" && (
              <>
                <label htmlFor="team-password">PASSWORD</label>
                <input
                  id="team-password"
                  type="password"
                  autoComplete="current-password"
                  maxLength={128}
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Enter account password"
                />
              </>
            )}
            {error && <p className="auth-error" role="alert">{error}</p>}
            <button className="auth-submit" type="submit" disabled={sending}>
              {sending
                ? view === "signin"
                  ? "Verifying workspace session…"
                  : "Sending password reset link…"
                : view === "signin"
                  ? "Sign in to GTS Workspace"
                  : "Send password reset link"}
              <span aria-hidden="true"><ArrowIcon /></span>
            </button>
            <button
              type="button"
              className="auth-secondary-action"
              onClick={() => {
                setView(view === "signin" ? "reset" : "signin");
                setResetSent(false);
                setError("");
              }}
            >
              {view === "signin" ? "Forgot or need to set a password?" : "Back to password sign-in"}
            </button>
          </form>
        )}
        <div className="auth-footnote">
          <span className="auth-lock" aria-hidden="true">⌑</span>
          <span>Team membership, role grants, and billing boundaries are enforced by the GTS database.</span>
        </div>
      </section>
      <footer className="auth-footer">
        <span>GEORGIA TECHNOLOGY SYSTEMS</span>
        <div className="auth-footer-links">
          <a href="/demo/walkthrough">Workflow Guide <ArrowIcon /></a>
        </div>
      </footer>
    </main>
  );
}

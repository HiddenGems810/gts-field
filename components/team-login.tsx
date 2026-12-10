"use client";

import ThemeToggle from "@/components/theme-toggle";
import ArrowIcon from "@/components/arrow-icon";
import { FormEvent, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

export default function TeamLogin({ issue }: { issue?: string }) {
  const [mode, setMode] = useState<"password" | "magic">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSending(true);
    setError("");
    const cleanEmail = email.trim().toLowerCase();

    try {
      const supabase = createSupabaseBrowserClient();

      if (mode === "password") {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (signInError) {
          setError(
            signInError.message.toLowerCase().includes("invalid login")
              ? "Invalid email or password. Verify your account credentials or switch to Magic link."
              : signInError.message,
          );
          return;
        }
        window.location.assign("/workspace");
        return;
      }

      const { error: requestError } = await supabase.auth.signInWithOtp({
        email: cleanEmail,
        options: { shouldCreateUser: false, emailRedirectTo: `${window.location.origin}/auth/callback` },
      });
      if (requestError) throw requestError;
      setSent(true);
    } catch {
      setError(
        mode === "password"
          ? "Could not sign in right now. Check your connection and try again."
          : "We could not request a sign-in link. Check your connection and try again.",
      );
    } finally {
      setSending(false);
    }
  }

  return <main className="auth-shell">
    <div className="auth-theme"><ThemeToggle /></div>
    <img src="/demo-assets/gts-hero-command.jpg" alt="" className="auth-backdrop-art" aria-hidden="true" />
    <section className="auth-story" aria-label="GTS Field workflow">
      <a className="auth-brand" href="/" aria-label="GTS Field home"><img src="/brand/gts-field-wordmark.png" alt="GTS Field" width="493" height="105" /></a>
      <div className="auth-story-copy"><span className="auth-kicker">FIELD OPERATIONS / TEAM WORKFLOW</span><h2>Every site visit, clear from start to closeout.</h2><p>Keep installation checks, site evidence, project review and final delivery in one accountable record.</p></div>
      <ol className="auth-steps" aria-label="Workflow steps"><li><span>01</span><strong>Field work</strong><small>Checks and evidence</small></li><li><span>02</span><strong>Project review</strong><small>Corrections and approval</small></li><li><span>03</span><strong>Closeout</strong><small>One traceable handoff</small></li></ol>
    </section>
    <section className="auth-panel" aria-labelledby="auth-title">
      <span className="auth-kicker">TEAM ACCESS / INVITE ONLY</span>
      <h1 id="auth-title">Sign in to GTS Workspace.</h1>
      <p>Use your active GTS credentials or request a passwordless sign-in link for your approved work email.</p>
      <div className="auth-mode-switch" role="tablist" aria-label="Sign-in method">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "password"}
          className={mode === "password" ? "is-active" : ""}
          onClick={() => {
            setMode("password");
            setSent(false);
            setError("");
          }}
        >
          Password sign-in
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "magic"}
          className={mode === "magic" ? "is-active" : ""}
          onClick={() => {
            setMode("magic");
            setSent(false);
            setError("");
          }}
        >
          Magic link
        </button>
      </div>
      {issue === "link" && <p className="auth-error" role="alert">That sign-in link is invalid or has expired. Request a new one or use Password sign-in.</p>}
      {sent ? <div className="auth-success" role="status"><strong>Check your inbox.</strong><span>If this address has an active GTS Field account, a secure sign-in link is on its way.</span></div> : <form onSubmit={handleSubmit}>
        <label htmlFor="team-email">WORK EMAIL</label>
        <input id="team-email" type="email" autoComplete="email" inputMode="email" maxLength={254} required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@company.com" />
        {mode === "password" && (
          <>
            <label htmlFor="team-password">PASSWORD</label>
            <input id="team-password" type="password" autoComplete="current-password" maxLength={128} required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter account password" />
          </>
        )}
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button className="auth-submit" type="submit" disabled={sending}>
          {sending
            ? mode === "password"
              ? "Verifying workspace session…"
              : "Sending secure link…"
            : mode === "password"
              ? "Sign in to GTS Workspace"
              : "Send sign-in link"}
          <span aria-hidden="true"><ArrowIcon /></span>
        </button>
      </form>}
      <div className="auth-footnote"><span className="auth-lock" aria-hidden="true">⌑</span><span>Team membership, role grants, and billing boundaries are enforced by the GTS database.</span></div>
    </section>
    <footer className="auth-footer">
      <span>GEORGIA TECHNOLOGY SYSTEMS</span>
      <div className="auth-footer-links">
        <a href="/os">Open GTS OS <ArrowIcon /></a>
        <a href="/demo/walkthrough">Workflow Tour <ArrowIcon /></a>
        <a href="/demo">Field Operations Preview <ArrowIcon /></a>
      </div>
    </footer>
  </main>;
}

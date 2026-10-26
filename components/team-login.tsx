"use client";

import { FormEvent, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

export default function TeamLogin({ issue }: { issue?: string }) {
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  async function requestLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSending(true);
    setError("");
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: requestError } = await supabase.auth.signInWithOtp({
        email: email.trim().toLowerCase(),
        options: { shouldCreateUser: false, emailRedirectTo: `${window.location.origin}/auth/callback` },
      });
      if (requestError) throw requestError;
      setSent(true);
    } catch {
      setError("We could not request a sign-in link. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  return <main className="auth-shell">
    <section className="auth-story" aria-label="GTS Field workflow">
      <a className="auth-brand" href="/" aria-label="GTS Field home"><img src="/brand/gts-field-wordmark.png" alt="GTS Field" width="493" height="105" /></a>
      <div className="auth-story-copy"><span className="auth-kicker">FIELD OPERATIONS / TEAM WORKFLOW</span><h2>Every site visit, clear from start to closeout.</h2><p>Keep installation checks, site evidence, project review and final delivery in one accountable record.</p></div>
      <ol className="auth-steps" aria-label="Workflow steps"><li><span>01</span><strong>Field work</strong><small>Checks and evidence</small></li><li><span>02</span><strong>Project review</strong><small>Corrections and approval</small></li><li><span>03</span><strong>Closeout</strong><small>One traceable handoff</small></li></ol>
    </section>
    <section className="auth-panel" aria-labelledby="auth-title">
      <span className="auth-kicker">TEAM ACCESS / INVITE ONLY</span>
      <h1 id="auth-title">The work starts in the field.</h1>
      <p>Sign in with the email address invited to your GTS Field team. No password is stored on this device.</p>
      {issue === "link" && <p className="auth-error" role="alert">That sign-in link is invalid or has expired. Request a new one.</p>}
      {sent ? <div className="auth-success" role="status"><strong>Check your inbox.</strong><span>If this address has an active GTS Field account, a secure sign-in link is on its way.</span></div> : <form onSubmit={requestLink}>
        <label htmlFor="team-email">WORK EMAIL</label>
        <input id="team-email" type="email" autoComplete="email" inputMode="email" maxLength={254} required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@company.com" />
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button className="auth-submit" type="submit" disabled={sending}>{sending ? "Sending secure link…" : "Send sign-in link"}<span aria-hidden="true">↗</span></button>
      </form>}
      <div className="auth-footnote"><span className="auth-lock" aria-hidden="true">⌑</span><span>Team membership and work-order access are verified by the GTS Field database.</span></div>
    </section>
    <footer className="auth-footer"><span>GEORGIA TECHNOLOGY SYSTEMS</span><a href="/demo">View the synthetic product demo ↗</a></footer>
  </main>;
}

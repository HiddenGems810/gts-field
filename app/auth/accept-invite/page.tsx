"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

export default function AcceptInvite() {
  const [token, setToken] = useState("");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const hash = new URLSearchParams(window.location.hash.slice(1)).get("token");
    window.history.replaceState(null, "", window.location.pathname);
    queueMicrotask(() => {
      if (cancelled) return;
      if (hash) setToken(hash);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="setup-shell">
      <section style={{ display: "grid", gap: 14 }}>
        <span className="auth-kicker">GTS OS · INVITATION-ONLY EMPLOYEE ONBOARDING</span>
        <h1>Accept Your GTS Invitation</h1>
        {token ? (
          <>
            <p style={{ margin: 0, color: "var(--muted)" }}>
              Click below to verify your email address and activate your Georgia Technology Systems account. On the next screen, you will set your password and sign in.
            </p>
            <form action="/auth/callback" method="post">
              <input type="hidden" name="token" value={token} />
              <button className="auth-submit" type="submit">Verify Email &amp; Accept Invitation</button>
            </form>
          </>
        ) : (
          ready && (
            <div style={{ display: "grid", gap: 10 }}>
              <p style={{ margin: 0 }}>
                <strong>Invitation link missing or expired.</strong>
              </p>
              <p style={{ margin: 0, fontSize: 13.5, color: "var(--muted)" }}>
                If your invitation expired, ask your GTS administrator to open <strong>Sales &amp; Ops → Team &amp; Roles → Pending Invitations</strong> and click <strong>Resend Invitation</strong>.
              </p>
              <p style={{ margin: 0, fontSize: 13.5, color: "var(--muted)" }}>
                If you previously had a GTS account that was deactivated, ask your administrator to open <strong>Team &amp; Roles → Deactivated</strong> and click <strong>Reactivate Account</strong> — your existing password will continue to work.
              </p>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 4 }}>
                <Link className="setup-link" href="/login">Go to Sign In →</Link>
              </div>
            </div>
          )
        )}
      </section>
    </main>
  );
}

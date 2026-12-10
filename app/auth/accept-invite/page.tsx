"use client";

import { useEffect, useState } from "react";

export default function AcceptInvite() {
  const [token, setToken] = useState("");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.slice(1)).get("token");
    if (hash) setToken(hash);
    window.history.replaceState(null, "", window.location.pathname);
    setReady(true);
  }, []);

  return (
    <main className="setup-shell">
      <section>
        <h1>Join GTS Field</h1>
        {token ? <form action="/auth/callback" method="post">
          <input type="hidden" name="token" value={token} />
          <button className="auth-submit" type="submit">Accept invitation</button>
        </form> : ready && <p>Open the original invite link or ask your team administrator for a replacement.</p>}
      </section>
    </main>
  );
}

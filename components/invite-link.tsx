"use client";

import { useRef, useState } from "react";

export default function InviteLink({ link }: { link: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setStatus("Invite link copied.");
    } catch {
      input.current?.focus();
      setStatus("Copy the selected link.");
    }
  }

  return (
    <div className="onboarding-field">
      <label htmlFor="team-invite-link">Invite link</label>
      <input ref={input} id="team-invite-link" readOnly value={link} onFocus={(event) => event.currentTarget.select()} />
      <button className="inline-primary" type="button" onClick={copy}>Copy invite link</button>
      <span role="status">{status}</span>
    </div>
  );
}

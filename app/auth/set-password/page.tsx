"use client";

import { useActionState } from "react";
import { setInvitePassword } from "./action";

export default function SetInvitePassword() {
  const [message, action, pending] = useActionState(setInvitePassword, "");
  return (
    <main className="setup-shell">
      <section>
        <h1>Set your password</h1>
        <p>Use at least 12 characters. You’ll use this password with your work email to sign in again.</p>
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
      </section>
    </main>
  );
}

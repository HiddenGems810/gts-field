"use client";

import { useEffect } from "react";

export default function AuthRecoveryListener() {
  useEffect(() => {
    if (window.location.pathname === "/auth/set-password") return;
    const rawHash = window.location.hash.slice(1);
    if (!rawHash) return;

    const params = new URLSearchParams(rawHash);
    const type = params.get("type");
    const hasRecoveryToken = Boolean(params.get("access_token") && params.get("refresh_token"));
    const hasError = Boolean(params.get("error"));

    if ((type === "recovery" && hasRecoveryToken) || (hasError && params.get("error_code") === "otp_expired")) {
      window.location.replace(`/auth/set-password#${rawHash}`);
    }
  }, []);

  return null;
}

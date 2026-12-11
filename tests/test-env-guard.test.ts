import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertDisposableTestEnvironment, isProductionTargetUrl } from "../lib/test-env-guard.mjs";

describe("Fail-closed test environment protection", () => {
  it("blocks production Supabase project ref soyispnlyjaudagosvcv", () => {
    assert.equal(isProductionTargetUrl("https://soyispnlyjaudagosvcv.supabase.co"), true);
    assert.throws(
      () =>
        assertDisposableTestEnvironment({
          supabaseUrl: "https://soyispnlyjaudagosvcv.supabase.co",
          anonKey: "anon",
          serviceKey: "service",
          scriptName: "unit-test",
        }),
      /REFUSED/,
    );
  });

  it("blocks any remote Supabase or non-loopback host", () => {
    for (const url of [
      "https://otherproject.supabase.co",
      "https://api.example.com",
      "http://192.168.1.50:54321",
      "https://gts-field-one.vercel.app",
      "",
      "not-a-url",
    ]) {
      assert.equal(isProductionTargetUrl(url), true, `Expected ${url} to be blocked`);
      assert.throws(
        () =>
          assertDisposableTestEnvironment({
            supabaseUrl: url,
            anonKey: "anon",
            serviceKey: "service",
          }),
        /REFUSED/,
      );
    }
  });

  it("blocks production baseUrl even when Supabase URL is local", () => {
    assert.throws(
      () =>
        assertDisposableTestEnvironment({
          supabaseUrl: "http://127.0.0.1:54321",
          baseUrl: "https://gts-field-one.vercel.app",
          anonKey: "anon",
          serviceKey: "service",
        }),
      /REFUSED/,
    );
  });

  it("blocks execution when VERCEL_ENV=production or GTS_ENV=production", () => {
    assert.throws(
      () =>
        assertDisposableTestEnvironment({
          supabaseUrl: "http://127.0.0.1:54321",
          anonKey: "anon",
          serviceKey: "service",
          env: { VERCEL_ENV: "production" },
        }),
      /REFUSED/,
    );
    assert.throws(
      () =>
        assertDisposableTestEnvironment({
          supabaseUrl: "http://127.0.0.1:54321",
          anonKey: "anon",
          serviceKey: "service",
          env: { GTS_ENV: "production" },
        }),
      /REFUSED/,
    );
  });

  it("blocks production JWT keys even when URL is loopback", () => {
    const fakeProdPayload = Buffer.from(JSON.stringify({ ref: "soyispnlyjaudagosvcv", role: "service_role" })).toString("base64url");
    const fakeProdJwt = `eyJhbGciOiJIUzI1NiJ9.${fakeProdPayload}.sig`;
    assert.throws(
      () =>
        assertDisposableTestEnvironment({
          supabaseUrl: "http://127.0.0.1:54321",
          anonKey: "local-anon",
          serviceKey: fakeProdJwt,
          env: {},
        }),
      /soyispnlyjaudagosvcv/,
    );
  });

  it("allows authorized local loopback disposable environments", () => {
    for (const url of ["http://127.0.0.1:54321", "http://localhost:54321"]) {
      assert.equal(isProductionTargetUrl(url), false);
      const res = assertDisposableTestEnvironment({
        supabaseUrl: url,
        baseUrl: "http://127.0.0.1:3097",
        anonKey: "local-anon",
        serviceKey: "local-service",
        env: {},
      });
      assert.equal(res.supabaseUrl, url);
    }
  });
});

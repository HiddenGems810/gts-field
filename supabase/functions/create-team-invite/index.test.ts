import { handleInvite } from "./index.ts";

type Scenario = {
  actor: string;
  role: string;
  expected: boolean;
  account?: "confirmed" | "unrelated" | "retry";
  existingInvite?: boolean;
  unauthenticated?: boolean;
};

const inviteId = "10000000-0000-0000-0000-000000000001";
const cases: Scenario[] = [
  { actor: "admin", role: "admin", expected: true },
  { actor: "admin", role: "project_manager", expected: true },
  { actor: "admin", role: "technician", expected: true },
  { actor: "project_manager", role: "technician", expected: true },
  { actor: "project_manager", role: "admin", expected: false },
  { actor: "project_manager", role: "project_manager", expected: false },
  { actor: "technician", role: "technician", expected: false },
  { actor: "admin", role: "admin", expected: false, unauthenticated: true },
  { actor: "admin", role: "technician", expected: true, account: "confirmed" },
  { actor: "admin", role: "technician", expected: true, account: "unrelated" },
  { actor: "admin", role: "technician", expected: true, account: "retry", existingInvite: true },
];

for (const test of cases) {
  Deno.test(`${test.actor} -> ${test.role} (${test.account ?? (test.unauthenticated ? "signed out" : "new")})`, async () => {
    Deno.env.set("SUPABASE_URL", "https://example.invalid");
    Deno.env.set("SUPABASE_ANON_KEY", "test-anon");
    Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test-secret");
    const original = globalThis.fetch;
    const calls: string[] = [];
    const email = "invite@example.invalid";
    const created = { id: "new-user", email, app_metadata: { gts_invite_id: inviteId } };
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const method = init?.method ?? "GET";
      calls.push(method + " " + url.pathname);
      if (url.pathname.endsWith("/user")) return Response.json({ id: "actor" });
      if (url.pathname.endsWith("gts_field_members")) return Response.json({ organization_id: "org", role: test.actor });
      if (url.pathname.endsWith("gts_field_invites")) {
        if (method === "POST") return test.existingInvite
          ? Response.json({ code: "42501" }, { status: 403 })
          : Response.json({ id: inviteId });
        if (url.searchParams.get("organization_id")?.startsWith("neq.")) return Response.json([]);
        return Response.json([{ id: inviteId, role: test.role }]);
      }
      if (url.pathname.endsWith("/admin/users")) {
        if (method === "POST") return Response.json(created);
        if (test.account === "confirmed") return Response.json({ users: [{ ...created, email_confirmed_at: "2026-12-10" }] });
        if (test.account === "unrelated") return Response.json({ users: [{ ...created, app_metadata: {} }] });
        return Response.json({ users: test.account === "retry" ? [created] : [] });
      }
      if (url.pathname.endsWith("/admin/generate_link")) {
        const body = JSON.parse(String(init?.body));
        if (body.type !== "invite") throw new Error("Only invite links are allowed");
        return Response.json({ ...created, hashed_token: "a".repeat(56) });
      }
      throw new Error("Unexpected mock endpoint");
    };

    try {
      const result = await handleInvite(new Request("https://example.invalid", {
        method: "POST",
        headers: test.unauthenticated ? {} : { Authorization: "Bearer test-session" },
        body: JSON.stringify({ email, displayName: "Test Invite", role: test.role }),
      }));
      const data = await result.json();
      if (data.ok !== test.expected) throw new Error(JSON.stringify(data));
      const shouldGenerate = test.expected && test.account !== "confirmed" && test.account !== "unrelated";
      if (Boolean(data.token) !== shouldGenerate) throw new Error("Unexpected link result");
      if (!test.expected && calls.some((call) => call.startsWith("POST"))) throw new Error("Denied request mutated data");
      if (!shouldGenerate && calls.some((call) => call.endsWith("/admin/generate_link"))) throw new Error("Unexpected link generation");
      if (test.account === "retry" && calls.includes("POST /auth/v1/admin/users")) throw new Error("Retry created a duplicate user");
    } finally {
      globalThis.fetch = original;
    }
  });
}

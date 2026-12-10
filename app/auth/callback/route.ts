import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";

function buildRedirect(request: NextRequest, path: string, status: 302 | 303 = 302) {
  return NextResponse.redirect(new URL(path, request.url), {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

function setPasswordSetupCookie(response: NextResponse, request: NextRequest, userId: string) {
  response.cookies.set("gts-invite-password", userId, {
    httpOnly: true,
    secure: request.nextUrl.protocol === "https:",
    sameSite: "strict",
    maxAge: 1800,
    path: "/auth/set-password",
  });
}

export async function GET(request: NextRequest) {
  if (!isSupabaseConfigured()) return buildRedirect(request, "/login?setup=required");

  const search = request.nextUrl.searchParams;
  const code = search.get("code");
  const tokenHash = search.get("token_hash");
  const type = search.get("type");
  const nextParam = search.get("next");
  const safeNext = nextParam === "/auth/set-password" ? "/auth/set-password" : "/workspace";

  const supabase = await createSupabaseServerClient();

  if (tokenHash && (type === "recovery" || type === "invite")) {
    const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    if (error || !data.user) return buildRedirect(request, "/login?error=link");

    const response = buildRedirect(request, "/auth/set-password");
    setPasswordSetupCookie(response, request, data.user.id);
    return response;
  }

  if (!code) return buildRedirect(request, "/login?error=link");

  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return buildRedirect(request, "/login?error=link");

  const target = safeNext === "/auth/set-password" || type === "recovery" ? "/auth/set-password" : "/workspace";
  const response = buildRedirect(request, target);
  if (target === "/auth/set-password" && data.user?.id) {
    setPasswordSetupCookie(response, request, data.user.id);
  }
  return response;
}

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin) return buildRedirect(request, "/login?error=link", 303);
  const form = await request.formData().catch(() => null);
  const token = form?.get("token");
  if (typeof token !== "string" || !/^[a-f0-9]{56,64}$/i.test(token)) return buildRedirect(request, "/login?error=link", 303);

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.verifyOtp({ token_hash: token, type: "invite" });
  if (error || !data.user) return buildRedirect(request, "/login?error=link", 303);

  const result = buildRedirect(request, "/auth/set-password", 303);
  setPasswordSetupCookie(result, request, data.user.id);
  return result;
}

import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export async function GET(request: NextRequest) {
  if (!isSupabaseConfigured()) return NextResponse.redirect(new URL("/login?setup=required", request.url));
  const code = request.nextUrl.searchParams.get("code");
  if (!code) return NextResponse.redirect(new URL("/login?error=link", request.url));

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return NextResponse.redirect(new URL("/login?error=link", request.url));

  const response = NextResponse.redirect(new URL("/workspace", request.url));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function POST(request: NextRequest) {
  const redirect = (path: string) =>
    NextResponse.redirect(new URL(path, request.url), { status: 303, headers: { "Cache-Control": "private, no-store" } });
  if (request.headers.get("origin") !== request.nextUrl.origin) return redirect("/login?error=link");
  const form = await request.formData().catch(() => null);
  const token = form?.get("token");
  if (typeof token !== "string" || !/^[a-f0-9]{56,64}$/i.test(token)) return redirect("/login?error=link");

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.verifyOtp({ token_hash: token, type: "invite" });
  if (error || !data.user) return redirect("/login?error=link");
  const result = redirect("/auth/set-password");
  result.cookies.set("gts-invite-password", data.user.id, { httpOnly: true, secure: true, sameSite: "strict", maxAge: 1800, path: "/auth/set-password" });
  return result;
}

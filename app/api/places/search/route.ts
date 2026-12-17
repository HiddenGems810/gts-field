import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type PlaceSuggestion = {
  placeId: string;
  siteName: string;
  address: string;
  displayName: string;
  lat: number | null;
  lng: number | null;
  source: "maps" | "saved";
};

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 30;
const rateBuckets = new Map<string, number[]>();

function isRateLimited(userId: string, now: number): boolean {
  const cutoff = now - RATE_WINDOW_MS;
  const prev = (rateBuckets.get(userId) ?? []).filter((ts) => ts > cutoff);
  if (prev.length >= RATE_MAX_REQUESTS) {
    rateBuckets.set(userId, prev);
    return true;
  }
  prev.push(now);
  rateBuckets.set(userId, prev);
  if (rateBuckets.size > 500) {
    for (const [key, timestamps] of rateBuckets) {
      if (timestamps.every((ts) => ts <= cutoff)) rateBuckets.delete(key);
    }
  }
  return false;
}

/**
 * Policy-compliant Place & Address Autocomplete endpoint.
 * - Requires an authenticated GTS session and enforces per-user rate limiting.
 * - Uses authorized Google Places API (New) when GOOGLE_MAPS_API_KEY is configured.
 * - Falls back to saved customer locations + manual address entry when no key is set.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") ?? "").trim();
  if (q.length < 3 || q.length > 200) {
    return NextResponse.json({ results: [] satisfies PlaceSuggestion[] });
  }

  let userId: string;
  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ results: [], warning: "Sign in required for map lookup." }, { status: 401 });
    }
    userId = user.id;
  } catch {
    return NextResponse.json({ results: [], warning: "Unable to verify session." }, { status: 401 });
  }

  if (isRateLimited(userId, Date.now())) {
    return NextResponse.json(
      { results: [], warning: "Too many map lookups — pause briefly or enter the address manually." },
      { status: 429 },
    );
  }

  const googleKey = process.env.GOOGLE_MAPS_API_KEY?.trim();
  if (!googleKey) {
    return NextResponse.json({
      results: [] satisfies PlaceSuggestion[],
      provider: "manual_only",
      warning: "Saved customer locations & manual address entry active (configure GOOGLE_MAPS_API_KEY for live Google Places search).",
    });
  }

  try {
    const res = await fetch("https://places.googleapis.com/v1/places:autocomplete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": googleKey,
        "X-Goog-FieldMask": "suggestions.placePrediction.placeId,suggestions.placePrediction.text,suggestions.placePrediction.structuredFormat",
      },
      body: JSON.stringify({
        input: q,
        includedRegionCodes: ["us"],
      }),
      signal: AbortSignal.timeout(4500),
      cache: "no-store",
    });

    if (!res.ok) {
      return NextResponse.json({
        results: [],
        warning: "Google Places lookup temporarily unavailable — enter address manually.",
      });
    }

    const json = (await res.json()) as {
      suggestions?: Array<{
        placePrediction?: {
          placeId?: string;
          text?: { text?: string };
          structuredFormat?: { mainText?: { text?: string }; secondaryText?: { text?: string } };
        };
      }>;
    };

    const results: PlaceSuggestion[] = (json.suggestions ?? [])
      .map((s) => s.placePrediction)
      .filter((p): p is NonNullable<typeof p> => Boolean(p?.text?.text))
      .slice(0, 6)
      .map((p) => {
        const full = p.text?.text ?? "";
        const main = p.structuredFormat?.mainText?.text ?? full.split(",")[0] ?? q;
        return {
          placeId: p.placeId ?? full,
          siteName: main,
          address: full,
          displayName: full,
          lat: null,
          lng: null,
          source: "maps",
        };
      });

    return NextResponse.json({ results, provider: "google_places", attribution: "Powered by Google" });
  } catch {
    return NextResponse.json({
      results: [],
      warning: "Map lookup timed out — type any address manually.",
    });
  }
}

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

/**
 * Policy-compliant Place & Address Autocomplete endpoint.
 * - Requires an authenticated GTS session.
 * - NEVER calls public nominatim.openstreetmap.org (in compliance with OSMF usage policy).
 * - Uses authorized Google Places API (New) when GOOGLE_MAPS_API_KEY is configured by the owner.
 * - Falls back cleanly to saved customer locations + manual address entry when no paid provider key is set.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") ?? "").trim();
  if (q.length < 3 || q.length > 200) {
    return NextResponse.json({ results: [] satisfies PlaceSuggestion[] });
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ results: [], warning: "Sign in required for map lookup." }, { status: 401 });
    }
  } catch {
    return NextResponse.json({ results: [] satisfies PlaceSuggestion[] });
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

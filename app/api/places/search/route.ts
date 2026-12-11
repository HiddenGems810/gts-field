import { NextResponse } from "next/server";

export type PlaceSuggestion = {
  placeId: string;
  siteName: string;
  address: string;
  displayName: string;
  lat: number | null;
  lng: number | null;
  source: "maps" | "saved";
};

type NominatimItem = {
  place_id?: number | string;
  name?: string;
  display_name?: string;
  lat?: string;
  lon?: string;
  address?: {
    house_number?: string;
    road?: string;
    city?: string;
    town?: string;
    village?: string;
    state?: string;
    postcode?: string;
  };
};

function formatStructuredAddress(item: NominatimItem): string {
  const a = item.address;
  if (!a) return item.display_name ?? "";
  const street = [a.house_number, a.road].filter(Boolean).join(" ").trim();
  const city = a.city || a.town || a.village || "";
  const stateZip = [a.state, a.postcode].filter(Boolean).join(" ").trim();
  const parts = [street, city, stateZip].filter(Boolean);
  return parts.length >= 2 ? parts.join(", ") : item.display_name ?? "";
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") ?? "").trim();
  if (q.length < 3) {
    return NextResponse.json({ results: [] satisfies PlaceSuggestion[] });
  }

  try {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("limit", "6");
    url.searchParams.set("countrycodes", "us");
    url.searchParams.set("q", q);

    const res = await fetch(url.toString(), {
      headers: {
        "User-Agent": "GTS-OS-Field-Operations/1.0 (Georgia Technology Systems)",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(4500),
      cache: "no-store",
    });

    if (!res.ok) {
      return NextResponse.json(
        { results: [], warning: "Map search temporarily unavailable — enter address manually." },
        { status: 200 },
      );
    }

    const raw = (await res.json()) as NominatimItem[];
    const results: PlaceSuggestion[] = (Array.isArray(raw) ? raw : []).map((item) => {
      const address = formatStructuredAddress(item);
      const siteName = (item.name || address.split(",")[0] || q).trim();
      return {
        placeId: String(item.place_id ?? `${item.lat},${item.lon}`),
        siteName,
        address,
        displayName: item.display_name ?? address,
        lat: item.lat ? Number(item.lat) : null,
        lng: item.lon ? Number(item.lon) : null,
        source: "maps",
      };
    });

    return NextResponse.json({ results });
  } catch {
    return NextResponse.json(
      { results: [], warning: "Map lookup timed out — you can type any address manually." },
      { status: 200 },
    );
  }
}

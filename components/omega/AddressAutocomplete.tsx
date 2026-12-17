"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { PlaceSuggestion } from "@/app/api/places/search/route";

export type SavedLocationOption = {
  id: string;
  label: string;
  address: string;
};

const EMPTY_SAVED_LOCATIONS: SavedLocationOption[] = [];

type Props = {
  name: string;
  defaultValue?: string;
  value?: string;
  onChangeValue?: (val: string) => void;
  onSelectPlace?: (place: PlaceSuggestion) => void;
  savedLocations?: SavedLocationOption[];
  placeholder?: string;
  required?: boolean;
  maxLength?: number;
};

export default function AddressAutocomplete({
  name,
  defaultValue = "",
  value: controlledValue,
  onChangeValue,
  onSelectPlace,
  savedLocations = EMPTY_SAVED_LOCATIONS,
  placeholder = "Search a school, business, or street address (e.g. Banks County Middle School)...",
  required = false,
  maxLength = 240,
}: Props) {
  const [internalVal, setInternalVal] = useState(defaultValue);
  const val = controlledValue !== undefined ? controlledValue : internalVal;
  const [results, setResults] = useState<PlaceSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const listId = useId();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const setVal = (next: string) => {
    if (controlledValue === undefined) setInternalVal(next);
    onChangeValue?.(next);
  };

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const trimmedQuery = val.trim();
  const hasMinQuery = trimmedQuery.length >= 3;
  const visibleResults = hasMinQuery ? results : [];
  const visibleWarning = hasMinQuery ? warning : null;
  const visibleLoading = hasMinQuery ? loading : false;

  useEffect(() => {
    const q = val.trim();
    if (q.length < 3) {
      abortRef.current?.abort();
      return;
    }

    const savedMatches: PlaceSuggestion[] = savedLocations
      .filter((loc) => `${loc.label} ${loc.address}`.toLowerCase().includes(q.toLowerCase()))
      .slice(0, 3)
      .map((loc) => ({
        placeId: `saved:${loc.id}`,
        siteName: loc.label,
        address: loc.address,
        displayName: `${loc.label} — ${loc.address}`,
        lat: null,
        lng: null,
        source: "saved",
      }));

    const timer = setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLoading(true);
      setWarning(null);
      try {
        const res = await fetch(`/api/places/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal });
        const json = (await res.json()) as { results?: PlaceSuggestion[]; warning?: string };
        setResults([...savedMatches, ...(json.results ?? [])]);
        setWarning(json.warning ?? null);
        setActiveIndex(-1);
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setResults(savedMatches);
          setWarning("Map search unavailable — manual address entry is active.");
        }
      } finally {
        setLoading(false);
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [val, savedLocations]);

  const choose = (item: PlaceSuggestion) => {
    setVal(item.address);
    onSelectPlace?.(item);
    setOpen(false);
  };

  return (
    <div ref={wrapRef} style={{ position: "relative", width: "100%" }}>
      <input
        name={name}
        value={val}
        required={required}
        maxLength={maxLength}
        placeholder={placeholder}
        autoComplete="off"
        role="combobox"
        aria-expanded={open && (visibleResults.length > 0 || visibleLoading || !!visibleWarning)}
        aria-controls={listId}
        aria-autocomplete="list"
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setVal(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (!open || visibleResults.length === 0) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActiveIndex((i) => Math.min(i + 1, visibleResults.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActiveIndex((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter" && activeIndex >= 0) {
            e.preventDefault();
            choose(visibleResults[activeIndex]);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {open && (visibleLoading || visibleResults.length > 0 || visibleWarning) && (
        <div
          id={listId}
          role="listbox"
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            right: 0,
            zIndex: 50,
            background: "var(--surface)",
            border: "1px solid var(--border-strong, var(--border))",
            borderRadius: "8px",
            boxShadow: "0 12px 32px rgba(0,0,0,0.18)",
            maxHeight: "260px",
            overflowY: "auto",
          }}
        >
          {visibleLoading && (
            <div style={{ padding: "10px 12px", fontSize: "0.82rem", color: "var(--muted)" }}>
              Searching maps…
            </div>
          )}
          {!visibleLoading && visibleWarning && (
            <div style={{ padding: "8px 12px", fontSize: "0.8rem", color: "var(--muted)" }}>
              {visibleWarning}
            </div>
          )}
          {visibleResults.map((item, idx) => (
            <button
              key={item.placeId}
              type="button"
              role="option"
              aria-selected={idx === activeIndex}
              onClick={() => choose(item)}
              style={{
                display: "block",
                width: "100%",
                textAlign: "left",
                padding: "10px 12px",
                border: "none",
                borderBottom: "1px solid var(--border)",
                background: idx === activeIndex ? "var(--accent-soft, rgba(16,185,129,0.12))" : "transparent",
                color: "var(--ink)",
                cursor: "pointer",
              }}
            >
              <strong style={{ display: "block", fontSize: "0.88rem" }}>
                {item.source === "saved" ? "★ " : "📍 "}
                {item.siteName}
              </strong>
              <small style={{ display: "block", fontSize: "0.78rem", color: "var(--muted)", marginTop: "2px" }}>
                {item.address}
              </small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

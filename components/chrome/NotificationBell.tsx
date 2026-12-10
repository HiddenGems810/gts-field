"use client";

import { useEffect, useRef, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { isSupabaseConfigured } from "@/lib/supabase/config";

type NotificationRow = {
  id: string;
  category: string;
  title: string;
  body: string;
  link_href: string;
  read_at: string | null;
  created_at: string;
};

export default function NotificationBell() {
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    let active = true;
    const supabase = createSupabaseBrowserClient();
    supabase
      .from("gts_os_notifications")
      .select("id,category,title,body,link_href,read_at,created_at")
      .order("created_at", { ascending: false })
      .limit(12)
      .then((res: { data: unknown }) => {
        if (active && Array.isArray(res.data)) {
          setItems(res.data as NotificationRow[]);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && !menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  const unread = items.filter((i) => !i.read_at);

  async function handleMarkAllRead() {
    if (unread.length === 0 || !isSupabaseConfigured()) return;
    const nowIso = new Date().toISOString();
    const ids = unread.map((i) => i.id);
    setItems((prev) => prev.map((i) => (ids.includes(i.id) ? { ...i, read_at: nowIso } : i)));
    await createSupabaseBrowserClient()
      .from("gts_os_notifications")
      .update({ read_at: nowIso })
      .in("id", ids);
  }

  return (
    <div className="gts-menu-anchor">
      <button
        ref={triggerRef}
        type="button"
        className="gts-bell-btn"
        aria-label={unread.length > 0 ? `Notifications (${unread.length} unread)` : "Notifications"}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="gts-notifications-popover"
        onClick={() => setOpen((v) => !v)}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M15 17H5.5a1 1 0 0 1-.8-1.6l1.1-1.5A5 5 0 0 0 6.8 11V9a5.2 5.2 0 1 1 10.4 0v2a5 5 0 0 0 1 2.9l1.1 1.5a1 1 0 0 1-.8 1.6H15Zm0 0a3 3 0 1 1-6 0"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        {unread.length > 0 && <em className="gts-bell-badge">{unread.length > 9 ? "9+" : unread.length}</em>}
      </button>

      {open && (
        <div
          id="gts-notifications-popover"
          ref={menuRef}
          role="menu"
          aria-label="Notifications"
          className="gts-popover-menu gts-notif-popover"
        >
          <div className="gts-notif-head">
            <strong>Notifications</strong>
            {unread.length > 0 && (
              <button type="button" className="gts-notif-clear" onClick={() => void handleMarkAllRead()}>
                Mark all read
              </button>
            )}
          </div>
          {items.length === 0 ? (
            <p className="gts-notif-empty">You&apos;re all caught up.</p>
          ) : (
            items.map((item) => (
              <a
                key={item.id}
                role="menuitem"
                href={item.link_href || "/workspace"}
                className={`gts-notif-item${item.read_at ? "" : " is-unread"}`}
                onClick={() => setOpen(false)}
              >
                <strong>{item.title}</strong>
                {item.body && <span>{item.body}</span>}
              </a>
            ))
          )}
        </div>
      )}
    </div>
  );
}

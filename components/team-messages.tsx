"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { mergeTeamMessages } from "@/lib/workspace-state";

type Role = "technician" | "project_manager" | "admin";
type TeamMember = { user_id: string; role: Role; display_name: string };
type TeamMessage = { id: string; organization_id: string; sender_id: string; recipient_id: string; body: string; created_at: string };

function initials(name: string) { return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "GT"; }
function sentAt(value: string) { return new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }); }

export default function TeamMessages({ userId, organizationId, team, onClose }: { userId: string; organizationId: string; team: TeamMember[]; onClose: () => void }) {
  const contacts = useMemo(() => team.filter((member) => member.user_id !== userId).sort((a, b) => {
    const priority = (role: Role) => role === "project_manager" ? 0 : role === "admin" ? 1 : 2;
    return priority(a.role) - priority(b.role) || a.display_name.localeCompare(b.display_name);
  }), [team, userId]);
  const [selectedId, setSelectedId] = useState(() => contacts[0]?.user_id ?? "");
  const [messages, setMessages] = useState<TeamMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [inboxReady, setInboxReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [syncStatus, setSyncStatus] = useState("Connecting to messages");
  const [online, setOnline] = useState(true);
  const browser = useRef<ReturnType<typeof createSupabaseBrowserClient> | null>(null);
  const feed = useRef<HTMLDivElement>(null);
  const scrollBeforeLoad = useRef<{ height: number; top: number } | null>(null);
  const effectiveSelectedId = selectedId || contacts[0]?.user_id || "";
  const selected = contacts.find((member) => member.user_id === effectiveSelectedId) ?? null;
  const conversation = useMemo(() => effectiveSelectedId ? messages.filter((message) =>
    (message.sender_id === userId && message.recipient_id === effectiveSelectedId)
    || (message.sender_id === effectiveSelectedId && message.recipient_id === userId)
  ) : [], [messages, effectiveSelectedId, userId]);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    queueMicrotask(() => setOnline(navigator.onLine));
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => { window.removeEventListener("online", onOnline); window.removeEventListener("offline", onOffline); };
  }, []);

  useEffect(() => {
    let live = true;
    const client = createSupabaseBrowserClient();
    browser.current = client;

    async function refresh() {
      const { data, error: queryError } = await client.from("gts_field_messages")
        .select("id,organization_id,sender_id,recipient_id,body,created_at")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false })
        .limit(100);
      if (!live) return;
      if (queryError) {
        setError("Could not load messages. Check your connection and confirm the latest workspace migration is applied.");
        setSyncStatus("Messages need attention");
        setLoading(false);
        return;
      }
      setMessages((current) => mergeTeamMessages(current, (data ?? []) as unknown as TeamMessage[]));
      setHasMore((data ?? []).length === 100);
      setInboxReady(true);
      setError("");
      setSyncStatus("Synced with your team");
      setLoading(false);
    }

    void refresh();
    const channel = client.channel(`gts-field-messages:${userId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "gts_field_messages", filter: `organization_id=eq.${organizationId}` }, (payload: { new: TeamMessage }) => {
        const incoming = payload.new;
        if (incoming.organization_id !== organizationId || (incoming.sender_id !== userId && incoming.recipient_id !== userId)) return;
        setMessages((current) => mergeTeamMessages(current, [incoming]));
      })
      .subscribe((status: string) => {
        if (!live) return;
        if (status === "SUBSCRIBED") setSyncStatus("Live team sync");
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") setSyncStatus("Reconnect on focus · checking periodically");
      });
    const timer = window.setInterval(() => void refresh(), 30_000);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => { live = false; window.clearInterval(timer); window.removeEventListener("focus", onFocus); void client.removeChannel(channel); };
  }, [organizationId, userId]);

  useEffect(() => {
    if (!feed.current) return;
    if (scrollBeforeLoad.current) {
      feed.current.scrollTop = scrollBeforeLoad.current.top + feed.current.scrollHeight - scrollBeforeLoad.current.height;
      scrollBeforeLoad.current = null;
    } else feed.current.scrollTop = feed.current.scrollHeight;
  }, [conversation.length, selectedId]);

  async function loadEarlier() {
    const oldest = messages[0];
    if (!oldest || loadingEarlier || !browser.current) return;
    if (feed.current) scrollBeforeLoad.current = { height: feed.current.scrollHeight, top: feed.current.scrollTop };
    setLoadingEarlier(true);
    const { data, error: queryError } = await browser.current.from("gts_field_messages")
      .select("id,organization_id,sender_id,recipient_id,body,created_at")
      .eq("organization_id", organizationId)
      .lt("created_at", oldest.created_at)
      .order("created_at", { ascending: false })
      .limit(100);
    if (queryError) { scrollBeforeLoad.current = null; setError("Earlier messages could not load. Try again when your connection is steady."); }
    else {
      const earlier = (data ?? []) as unknown as TeamMessage[];
      if (!earlier.some((message) => message.sender_id === selectedId || message.recipient_id === selectedId)) scrollBeforeLoad.current = null;
      setMessages((current) => mergeTeamMessages(current, earlier));
      setHasMore((data ?? []).length === 100);
      setError("");
    }
    setLoadingEarlier(false);
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!selected || !body || sending || !browser.current) return;
    setSending(true);
    setError("");
    const { data, error: insertError } = await browser.current.from("gts_field_messages")
      .insert({ organization_id: organizationId, recipient_id: selected.user_id, body })
      .select("id,organization_id,sender_id,recipient_id,body,created_at")
      .single();
    if (insertError || !data) {
      setError("Message not sent. Your text is still here; check the connection and try again.");
    } else {
      setMessages((current) => mergeTeamMessages(current, [data as unknown as TeamMessage]));
      setDraft("");
    }
    setSending(false);
  }

  return <section className="team-messages" aria-labelledby="team-messages-title">
    <header className="team-messages-heading">
      <div><span className="team-kicker">PRIVATE TEAM INBOX</span><h1 id="team-messages-title">Keep the right people in the loop.</h1><p>Send a direct note to any active GTS Field teammate.</p></div>
      <div className={`team-sync${online ? "" : " is-offline"}`}><i aria-hidden="true" />{online ? syncStatus : "Offline · messages need a connection"}</div>
    </header>
    <div className="team-message-columns">
      <nav className="team-contact-list" aria-label="Team conversations">
        <span className="team-kicker">TEAM MEMBERS <i>·</i> {contacts.length}</span>
        {contacts.map((member) => {
          const latest = [...messages].reverse().find((message) =>
            (message.sender_id === userId && message.recipient_id === member.user_id)
            || (message.sender_id === member.user_id && message.recipient_id === userId)
          );
          return <button type="button" className={`team-contact${selectedId === member.user_id ? " is-selected" : ""}`} key={member.user_id} onClick={() => setSelectedId(member.user_id)} aria-pressed={selectedId === member.user_id}>
            <span className="team-avatar" aria-hidden="true">{initials(member.display_name)}</span><span className="team-contact-copy"><strong>{member.display_name}</strong><small>{member.role.replaceAll("_", " ")}</small><span>{latest?.body ?? "Start a conversation"}</span></span>
          </button>;
        })}
        {!contacts.length && <p className="team-contact-empty">No other active teammates are available yet.</p>}
      </nav>
      <section className="team-conversation" aria-label={selected ? `Conversation with ${selected.display_name}` : "Conversation"}>
        <header className="team-conversation-heading">{selected ? <><span className="team-avatar" aria-hidden="true">{initials(selected.display_name)}</span><span><strong>{selected.display_name}</strong><small>{selected.role.replaceAll("_", " ")}</small></span></> : <span><strong>No teammate selected</strong><small>Active team members will appear here.</small></span>}</header>
        <div className="team-message-feed" ref={feed} role="log" aria-live="polite" aria-label={selected ? `Messages with ${selected.display_name}` : "Messages"}>
          {loading && <p className="team-message-state">Loading your recent messages…</p>}
          {!loading && hasMore && <button className="team-load-earlier" type="button" onClick={() => void loadEarlier()} disabled={loadingEarlier}>{loadingEarlier ? "Loading earlier messages…" : "Load earlier messages"}</button>}
          {!loading && !contacts.length && <p className="team-message-state">Once another teammate joins, you can coordinate here.</p>}
          {!loading && selected && !conversation.length && <p className="team-message-state">No messages with {selected.display_name} yet. Start the conversation with the job detail they need.</p>}
          {conversation.map((message) => <article className={`team-message${message.sender_id === userId ? " is-outgoing" : ""}`} key={message.id}><div><p>{message.body}</p><small>{message.sender_id === userId ? `You · ${sentAt(message.created_at)}` : `${selected?.display_name ?? "Teammate"} · ${sentAt(message.created_at)}`}</small></div></article>)}
          <div aria-hidden="true" />
        </div>
        {error && <p className="team-message-error" role="alert">{error}</p>}
        <form className="team-message-composer" onSubmit={sendMessage}><label className="visually-hidden" htmlFor="team-message-draft">Write a message to {selected?.display_name ?? "your teammate"}</label><textarea id="team-message-draft" value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={2000} placeholder={selected ? `Message ${selected.display_name}…` : "Select a teammate to message"} disabled={!selected || !inboxReady} /><div><span>{draft.length} / 2,000</span><button className="inline-primary" type="submit" disabled={!selected || !inboxReady || !draft.trim() || sending || !online}>{sending ? "Sending…" : "Send message"}<span aria-hidden="true">→</span></button></div></form>
      </section>
    </div>
    <footer className="team-message-footer"><span>Messages are visible only to the sender and recipient.</span><button type="button" onClick={onClose}>Return to work <span aria-hidden="true">→</span></button></footer>
  </section>;
}

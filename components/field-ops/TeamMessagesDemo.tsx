"use client";

import ArrowIcon from "@/components/arrow-icon";
import { useState, type FormEvent } from "react";
import type { RoleMode, WorkOrder } from "@/lib/domain/types";

type Contact = { id: string; name: string; role: string; initials: string };
type DemoMessage = {
  id: string;
  contactId: string;
  senderRole: RoleMode;
  senderName: string;
  workOrderCode?: string;
  body: string;
  time: string;
};

const CONTACTS: Contact[] = [
  { id: "maya", name: "Maya Chen", role: "Project manager", initials: "MC" },
  { id: "priya", name: "Priya Nair", role: "Field technician", initials: "PN" },
  { id: "jordan", name: "Jordan Ellis", role: "Field lead", initials: "JE" },
];

const INITIAL_MESSAGES: DemoMessage[] = [
  {
    id: "msg-1",
    contactId: "maya",
    senderRole: "project_manager",
    senderName: "Maya Chen",
    workOrderCode: "DEMO-1048",
    body: "For Public Safety Annex east entrance, confirm CAM-01 clears the canopy overhang before locking gimbal.",
    time: "9:18 AM",
  },
  {
    id: "msg-2",
    contactId: "maya",
    senderRole: "technician",
    senderName: "Jordan Ellis",
    workOrderCode: "DEMO-1048",
    body: "Copy that. Setting standoff bracket height now and will verify live view with dispatch at NVR-01.",
    time: "9:24 AM",
  },
  {
    id: "msg-3",
    contactId: "priya",
    senderRole: "technician",
    senderName: "Priya Nair",
    workOrderCode: "DEMO-1045",
    body: "East Point Municipal Center submitted with all 3 site photos and rack patch verification.",
    time: "2:46 PM",
  },
];

type Props = {
  roleMode: RoleMode;
  workOrders: WorkOrder[];
  activeOrder: WorkOrder | null;
  onOpenOrder: (orderId: string) => void;
};

export default function TeamMessagesDemo({ roleMode, workOrders, activeOrder, onOpenOrder }: Props) {
  const actorName = roleMode === "project_manager" ? "Maya Chen" : "Jordan Ellis";
  const visibleContacts = CONTACTS.filter((c) => c.name !== actorName);
  const [selectedContactId, setSelectedContactId] = useState(visibleContacts[0]?.id ?? "maya");
  const [messages, setMessages] = useState<DemoMessage[]>(INITIAL_MESSAGES);
  const [draft, setDraft] = useState("");
  const [linkedOrderCode, setLinkedOrderCode] = useState(activeOrder?.code ?? "");

  const selectedContact =
    visibleContacts.find((c) => c.id === selectedContactId) ?? visibleContacts[0];
  const conversation = messages.filter((m) => m.contactId === selectedContact?.id);

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const clean = draft.trim();
    if (!clean || !selectedContact) return;
    setMessages((prev) => [
      ...prev,
      {
        id: `msg-${Date.now()}`,
        contactId: selectedContact.id,
        senderRole: roleMode,
        senderName: actorName,
        workOrderCode: linkedOrderCode || undefined,
        body: clean,
        time: new Intl.DateTimeFormat("en-US", {
          hour: "numeric",
          minute: "2-digit",
        }).format(new Date()),
      },
    ]);
    setDraft("");
  }

  return (
    <section className="team-messages demo-message-screen" aria-labelledby="demo-messages-title">
      <header className="team-messages-heading">
        <div>
          <span className="team-kicker">
            TEAM COORDINATION THREAD <i>·</i> LOCAL WORKSPACE
          </span>
          <h1 id="demo-messages-title">Coordinate field &amp; PM handoffs.</h1>
          <p>
            Acting locally as <strong>{actorName}</strong> (
            {roleMode === "project_manager" ? "Project Manager" : "Field Technician"}). Reference a
            work order to keep handoff context explicit.
          </p>
        </div>
        <span className="demo-session-label">LOCAL THREAD · SAVED ON DEVICE</span>
      </header>

      <div className="team-message-columns">
        <nav className="team-contact-list" aria-label="Team conversations">
          <span className="team-kicker">TEAMMATES · {visibleContacts.length}</span>
          {visibleContacts.map((contact) => {
            const latest = [...messages]
              .reverse()
              .find((m) => m.contactId === contact.id);
            return (
              <button
                type="button"
                key={contact.id}
                className={`team-contact${selectedContact?.id === contact.id ? " is-selected" : ""}`}
                onClick={() => setSelectedContactId(contact.id)}
                aria-pressed={selectedContact?.id === contact.id}
              >
                <span className="team-avatar" aria-hidden="true">
                  {contact.initials}
                </span>
                <span className="team-contact-copy">
                  <strong>{contact.name}</strong>
                  <small>{contact.role}</small>
                  <span>{latest?.body ?? "No messages yet"}</span>
                </span>
              </button>
            );
          })}
        </nav>

        <section
          className="team-conversation"
          aria-label={`Conversation with ${selectedContact?.name ?? "teammate"}`}
        >
          <header className="team-conversation-heading">
            <span className="team-avatar" aria-hidden="true">
              {selectedContact?.initials}
            </span>
            <span>
              <strong>{selectedContact?.name}</strong>
              <small>{selectedContact?.role} · Operations roster</small>
            </span>
          </header>

          <div className="team-message-feed" role="log" aria-live="polite">
            {conversation.map((msg) => {
              const outgoing = msg.senderName === actorName;
              const matchedOrder = msg.workOrderCode
                ? workOrders.find((wo) => wo.code === msg.workOrderCode)
                : undefined;
              return (
                <article
                  key={msg.id}
                  className={`team-message${outgoing ? " is-outgoing" : ""}`}
                >
                  <div>
                    {msg.workOrderCode && (
                      <div className="msg-wo-tag">
                        {matchedOrder ? (
                          <button
                            type="button"
                            className="msg-wo-link"
                            onClick={() => onOpenOrder(matchedOrder.id)}
                          >
                            {msg.workOrderCode} · {matchedOrder.siteName} <ArrowIcon />
                          </button>
                        ) : (
                          <span>{msg.workOrderCode}</span>
                        )}
                      </div>
                    )}
                    <p>{msg.body}</p>
                    <small>
                      {msg.senderName} · {msg.time}
                    </small>
                  </div>
                </article>
              );
            })}
          </div>

          <form className="team-message-composer" onSubmit={sendMessage}>
            <div className="composer-meta-row">
              <label className="composer-order-select">
                <span>TAG WORK ORDER</span>
                <select
                  value={linkedOrderCode}
                  onChange={(event) => setLinkedOrderCode(event.target.value)}
                >
                  <option value="">General coordination</option>
                  {workOrders.map((wo) => (
                    <option key={wo.id} value={wo.code}>
                      {wo.code} — {wo.siteName}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="visually-hidden" htmlFor="demo-message-draft">
              Write a message
            </label>
            <textarea
              id="demo-message-draft"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              maxLength={2000}
              placeholder={`Write a handoff note to ${selectedContact?.name ?? "teammate"}…`}
            />
            <div>
              <span>{draft.length} / 2,000 · stays in local session</span>
              <button className="inline-primary" type="submit" disabled={!draft.trim()}>
                Send local note <span aria-hidden="true">→</span>
              </button>
            </div>
          </form>
        </section>
      </div>
    </section>
  );
}

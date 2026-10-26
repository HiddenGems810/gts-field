"use client";

import { useMemo, useState, type FormEvent } from "react";
import { CHECKLIST, type FieldRecord } from "@/lib/field-state";
import { localDateKey } from "@/lib/workspace-state";
import { demoJobFilter, type DemoJobFilter, type DemoJobStatus } from "@/lib/demo-workspace-state";

type DemoOrder = {
  id: string;
  code: string;
  site: string;
  location: string;
  scope: string;
  technician: string;
  manager: string;
  scheduledFor: string;
  status: DemoJobStatus;
  progress: number;
  note: string;
};
type Contact = { id: string; name: string; role: string; initials: string };
type Message = { id: string; contactId: string; senderId: string; body: string; time: string };
type Props = { screen: "work" | "messages"; record: FieldRecord; onOpenField: () => void; onOpenReview: () => void; onOpenCloseout: () => void };

const contacts: Contact[] = [
  { id: "maya", name: "Maya Chen", role: "Project manager", initials: "MC" },
  { id: "priya", name: "Priya Nair", role: "Field technician", initials: "PN" },
];
const filters: { id: DemoJobFilter; label: string }[] = [
  { id: "all", label: "All work" }, { id: "upcoming", label: "Upcoming" }, { id: "active", label: "In progress" },
  { id: "review", label: "For review" }, { id: "completed", label: "Completed" }, { id: "cancelled", label: "Cancelled" },
];
const initialMessages: Message[] = [
  { id: "m1", contactId: "maya", senderId: "maya", body: "For the east entrance, confirm the canopy is clear in the final coverage view. Dispatch is ready to verify live recording.", time: "9:18 AM" },
  { id: "m2", contactId: "maya", senderId: "jordan", body: "Understood. I’ll capture the entrance and verify playback with dispatch before I send the record.", time: "9:24 AM" },
  { id: "m3", contactId: "maya", senderId: "maya", body: "Please include one cabinet label photo for the closeout packet as well.", time: "9:31 AM" },
  { id: "m4", contactId: "priya", senderId: "priya", body: "I finished the Northside equipment count. The work order is ready for tomorrow’s site visit.", time: "8:46 AM" },
  { id: "m5", contactId: "priya", senderId: "jordan", body: "Thanks. I’ll review the schedule before the crew heads out.", time: "8:52 AM" },
];

function dateOffset(days: number) {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + days);
  return localDateKey(date);
}

function dateLabel(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day, 12);
  if (value === localDateKey()) return `Today · ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(date)}`;
  if (value === dateOffset(1)) return `Tomorrow · ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(date)}`;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(date);
}

function sampleOrders(): DemoOrder[] {
  return [
    { id: "wo-1048", code: "DEMO-1048", site: "Public Safety Annex", location: "Cedar Grove, Georgia", scope: "Video surveillance · 12 cameras · 4 zones", technician: "Jordan Ellis", manager: "Maya Chen", scheduledFor: dateOffset(0), status: "active", progress: 0, note: "Confirm the east entrance view is clear of the canopy, then verify recording with dispatch." },
    { id: "wo-1052", code: "DEMO-1052", site: "Northside Community Campus", location: "Cedar Grove, Georgia", scope: "Camera expansion · 8 devices · 2 buildings", technician: "Jordan Ellis", manager: "Maya Chen", scheduledFor: dateOffset(1), status: "upcoming", progress: 0, note: "Equipment is staged. Meet the facilities lead at the main entrance." },
    { id: "wo-1045", code: "DEMO-1045", site: "East Point Municipal Center", location: "East Point, Georgia", scope: "Video surveillance · 9 cameras · 3 zones", technician: "Priya Nair", manager: "Maya Chen", scheduledFor: dateOffset(-1), status: "review", progress: 100, note: "Playback verified with dispatch. East lobby coverage is clear from the reception desk." },
    { id: "wo-1043", code: "DEMO-1043", site: "Westlake County Operations", location: "Westlake, Georgia", scope: "Device replacement · 4 cameras", technician: "Jordan Ellis", manager: "Maya Chen", scheduledFor: dateOffset(-2), status: "correction", progress: 100, note: "Correction requested: add a clear cabinet label photo and confirm the recording channel." },
    { id: "wo-1039", code: "DEMO-1039", site: "Cedar Grove Transit Hub", location: "Cedar Grove, Georgia", scope: "Video surveillance · 16 cameras · 5 zones", technician: "Priya Nair", manager: "Maya Chen", scheduledFor: dateOffset(-5), status: "complete", progress: 100, note: "All views verified with site operations. Closeout package generated and ready for the owner." },
    { id: "wo-1034", code: "DEMO-1034", site: "South County Service Depot", location: "South County, Georgia", scope: "Site refresh · 6 cameras", technician: "Jordan Ellis", manager: "Maya Chen", scheduledFor: dateOffset(-7), status: "cancelled", progress: 0, note: "Visit postponed by the site contact. Work order retained for the audit trail." },
  ];
}

function statusForRecord(phase: FieldRecord["phase"]): DemoJobStatus {
  if (phase === "submitted") return "review";
  if (phase === "changes-requested") return "correction";
  if (phase === "approved") return "approved";
  if (phase === "closed") return "complete";
  return "active";
}

function statusLabel(status: DemoJobStatus) {
  return ({ active: "In progress", upcoming: "Upcoming", review: "Awaiting review", correction: "Correction requested", approved: "Approved for closeout", complete: "Completed", cancelled: "Cancelled" } satisfies Record<DemoJobStatus, string>)[status];
}

function initials(name: string) {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

export default function DemoWorkspace({ screen, record, onOpenField, onOpenReview, onOpenCloseout }: Props) {
  const [orders, setOrders] = useState(sampleOrders);
  const [selectedOrderId, setSelectedOrderId] = useState("wo-1048");
  const [filter, setFilter] = useState<DemoJobFilter>("all");
  const [messages, setMessages] = useState(initialMessages);
  const [selectedContactId, setSelectedContactId] = useState("maya");
  const [draft, setDraft] = useState("");
  const [showNewOrder, setShowNewOrder] = useState(false);
  const [formMessage, setFormMessage] = useState("");

  const visibleOrders = useMemo(() => orders.map((order) => order.id === "wo-1048"
    ? { ...order, status: statusForRecord(record.phase), progress: Math.round(record.checked.length / CHECKLIST.length * 100) }
    : order).filter((order) => filter === "all" || demoJobFilter(order.status) === filter), [orders, record, filter]);
  const selectedOrder = visibleOrders.find((order) => order.id === selectedOrderId) ?? visibleOrders[0] ?? null;
  const selectedContact = contacts.find((contact) => contact.id === selectedContactId) ?? contacts[0];
  const conversation = messages.filter((message) => message.contactId === selectedContactId);
  const counts = useMemo(() => orders.map((order) => order.id === "wo-1048" ? { ...order, status: statusForRecord(record.phase) } : order).reduce((totals, order) => {
    const group = demoJobFilter(order.status);
    totals[group] += 1;
    return totals;
  }, { upcoming: 0, active: 0, review: 0, completed: 0, cancelled: 0 }), [orders, record.phase]);

  function createOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const code = String(form.get("code") ?? "").trim().toUpperCase();
    const site = String(form.get("site") ?? "").trim();
    const location = String(form.get("location") ?? "").trim();
    const scope = String(form.get("scope") ?? "").trim();
    const scheduledFor = String(form.get("scheduled_for") ?? "");
    if (!code || !site || !location || !scope || !scheduledFor) {
      setFormMessage("Add a code, site, location, date and installation scope.");
      return;
    }
    if (orders.some((order) => order.code.toLowerCase() === code.toLowerCase())) {
      setFormMessage("That work order code is already in this demo. Choose another code.");
      return;
    }
    const created: DemoOrder = {
      id: crypto.randomUUID(), code, site, location, scope,
      technician: String(form.get("technician") ?? ""), manager: "Maya Chen", scheduledFor,
      status: scheduledFor > localDateKey() ? "upcoming" : "active", progress: 0,
      note: "New synthetic work order. Confirm site access, the approved coverage plan and equipment before the visit.",
    };
    setOrders((current) => [created, ...current]);
    setSelectedOrderId(created.id);
    setFilter("all");
    setShowNewOrder(false);
    setFormMessage("Work order added to the open demo.");
    event.currentTarget.reset();
  }

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!body) return;
    setMessages((current) => [...current, { id: crypto.randomUUID(), contactId: selectedContactId, senderId: "jordan", body, time: new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(new Date()) }]);
    setDraft("");
  }

  function downloadSampleCloseout(order: DemoOrder) {
    const snapshot = {
      document: "GTS Field synthetic closeout example",
      demo: true,
      workOrder: { code: order.code, site: order.site, location: order.location, scope: order.scope, scheduledFor: order.scheduledFor },
      fieldLead: order.technician,
      projectManager: order.manager,
      decision: "Approved · synthetic demo record",
      checks: CHECKLIST.map((item) => ({ item: item.title, result: "Verified" })),
      fieldNote: order.note,
      packageStatus: "Example only · no customer or live project data",
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${order.code.toLowerCase()}-sample-closeout.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return screen === "messages" ? <section className="team-messages demo-message-screen" aria-labelledby="demo-messages-title">
    <header className="team-messages-heading"><div><span className="team-kicker">SYNTHETIC TEAM INBOX <i>·</i> PRESENTATION DEMO</span><h1 id="demo-messages-title">Keep the right people in the loop.</h1><p>Coordinate with the field lead and project manager alongside the work.</p></div><span className="demo-session-label">LOCAL DEMO · NO MESSAGE IS SENT</span></header>
    <div className="team-message-columns">
      <nav className="team-contact-list" aria-label="Demo team conversations"><span className="team-kicker">GTS FIELD TEAM <i>·</i> {contacts.length}</span>{contacts.map((contact) => {
        const latest = [...messages].reverse().find((message) => message.contactId === contact.id);
        return <button type="button" className={`team-contact${selectedContactId === contact.id ? " is-selected" : ""}`} key={contact.id} onClick={() => setSelectedContactId(contact.id)} aria-pressed={selectedContactId === contact.id}><span className="team-avatar" aria-hidden="true">{contact.initials}</span><span className="team-contact-copy"><strong>{contact.name}</strong><small>{contact.role}</small><span>{latest?.body ?? "Start a conversation"}</span></span></button>;
      })}</nav>
      <section className="team-conversation" aria-label={`Demo conversation with ${selectedContact.name}`}><header className="team-conversation-heading"><span className="team-avatar" aria-hidden="true">{selectedContact.initials}</span><span><strong>{selectedContact.name}</strong><small>{selectedContact.role} · synthetic account</small></span></header>
        <div className="team-message-feed" role="log" aria-live="polite" aria-label={`Messages with ${selectedContact.name}`}>
          {conversation.map((message) => <article className={`team-message${message.senderId === "jordan" ? " is-outgoing" : ""}`} key={message.id}><div><p>{message.body}</p><small>{message.senderId === "jordan" ? "Jordan Ellis · " : `${selectedContact.name} · `}{message.time}</small></div></article>)}<div aria-hidden="true" />
        </div>
        <form className="team-message-composer" onSubmit={sendMessage}><label className="visually-hidden" htmlFor="demo-message-draft">Write a local demo message to {selectedContact.name}</label><textarea id="demo-message-draft" value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={2000} placeholder={`Message ${selectedContact.name}…`} /><div><span>{draft.length} / 2,000 · demo only</span><button className="inline-primary" type="submit" disabled={!draft.trim()}>Send demo message <span aria-hidden="true">→</span></button></div></form>
      </section>
    </div>
    <footer className="team-message-footer"><span>Messages stay in this open demo, disappear on reload or reset, and never reach a real teammate.</span><button type="button" onClick={onOpenField}>Open active field record <span aria-hidden="true">→</span></button></footer>
  </section> : <section className="demo-workspace" aria-labelledby="demo-workspace-title">
    <header className="demo-workspace-heading"><div><span className="team-kicker">FIELD OPERATIONS <i>·</i> COMPANY PRESENTATION DEMO</span><h1 id="demo-workspace-title">Every site visit, in view.</h1><p>Move work from schedule to installation, review and a clear closeout record.</p></div><div className="demo-workspace-person"><span className="team-avatar" aria-hidden="true">JE</span><span><strong>Jordan Ellis</strong><small>Field lead · demo account</small></span></div></header>
    <section className="demo-workspace-stats" aria-label="Synthetic work order totals"><div><strong>{counts.active}</strong><span>IN PROGRESS</span></div><div><strong>{counts.upcoming}</strong><span>UPCOMING</span></div><div><strong>{counts.review}</strong><span>IN REVIEW</span></div><div><strong>{counts.completed}</strong><span>COMPLETED</span></div></section>
    <div className="demo-workspace-layout"><section className="demo-job-register"><div className="demo-register-heading"><div><span className="team-kicker">WORK ORDER REGISTER <i>·</i> SYNTHETIC</span><h2>Work that needs a next step.</h2></div><button type="button" className="demo-new-order-button" onClick={() => { setShowNewOrder((open) => !open); setFormMessage(""); }}>{showNewOrder ? "Close form" : "＋ New work order"}</button></div>
      <div className="demo-job-filters" role="group" aria-label="Filter the demo work order register">{filters.map((item) => <button type="button" key={item.id} aria-pressed={filter === item.id} className={filter === item.id ? "is-active" : ""} onClick={() => setFilter(item.id)}>{item.label}<span>{item.id === "all" ? orders.length : counts[item.id]}</span></button>)}</div>
      {showNewOrder && <form className="onboarding-form demo-order-form" onSubmit={createOrder}><span className="team-kicker">ADD A SYNTHETIC WORK ORDER</span><div className="form-grid"><label className="onboarding-field"><span>WORK ORDER CODE</span><input name="code" required maxLength={40} placeholder="DEMO-1056" /></label><label className="onboarding-field"><span>ASSIGNED TECHNICIAN</span><select name="technician" required defaultValue=""><option value="" disabled>Select technician</option><option>Jordan Ellis</option><option>Priya Nair</option></select></label><label className="onboarding-field"><span>SITE NAME</span><input name="site" required maxLength={120} placeholder="North campus" /></label><label className="onboarding-field"><span>SITE LOCATION</span><input name="location" required maxLength={160} placeholder="City, Georgia" /></label><label className="onboarding-field"><span>SCHEDULE DATE</span><input name="scheduled_for" type="date" required min={localDateKey()} defaultValue={dateOffset(1)} /></label><label className="onboarding-field field-wide"><span>INSTALLATION SCOPE</span><textarea name="scope" required maxLength={300} placeholder="Camera installation and commissioning" /></label></div><button className="inline-primary" type="submit">Add to demo work orders <span>→</span></button>{formMessage && <p className="form-message" role="status">{formMessage}</p>}</form>}
      {formMessage && !showNewOrder && <p className="form-message" role="status">{formMessage}</p>}
      <div className="demo-job-list" role="list" aria-label="Work orders">{visibleOrders.map((order) => <div className="demo-job-list-item" role="listitem" key={order.id}><button type="button" className={`demo-job-row${selectedOrder?.id === order.id ? " is-selected" : ""}`} onClick={() => setSelectedOrderId(order.id)} aria-pressed={selectedOrder?.id === order.id}><span className="demo-job-index" aria-hidden="true">{selectedOrder?.id === order.id ? "●" : "○"}</span><span className="demo-job-copy"><strong>{order.site}</strong><small>{order.code} <i>·</i> {order.location}</small><span>{order.technician} <i>·</i> {order.scope}</span></span><span className={`demo-job-status status-${order.status}`}><i aria-hidden="true" />{statusLabel(order.status)}<small>{dateLabel(order.scheduledFor)}</small></span></button></div>)}{visibleOrders.length === 0 && <div className="team-empty"><strong>No {filter} work orders in this demo.</strong><p>Choose another status or add a synthetic work order to the register.</p></div>}</div>
      <p className="demo-workspace-footnote">New jobs and sent messages last until this page is reloaded or reset. <strong>Reset demo</strong> returns the workspace to these sample records.</p>
    </section>
    <aside className="demo-job-detail" aria-live="polite">{selectedOrder ? <>
      <div className="demo-detail-top"><span className="team-kicker">SELECTED WORK ORDER</span><span className={`demo-job-status status-${selectedOrder.status}`}><i aria-hidden="true" />{statusLabel(selectedOrder.status)}</span></div><span className="demo-detail-code">{selectedOrder.code}</span><h2>{selectedOrder.site}</h2><p className="demo-detail-location">{selectedOrder.location} <i>· synthetic site</i></p>
      <div className="demo-detail-facts"><div><span>SCHEDULE</span><strong>{dateLabel(selectedOrder.scheduledFor)}</strong></div><div><span>FIELD LEAD</span><strong>{selectedOrder.technician}</strong></div><div><span>PROJECT MANAGER</span><strong>{selectedOrder.manager}</strong></div><div><span>SCOPE</span><strong>{selectedOrder.scope}</strong></div></div>
      <div className="demo-job-progress"><div><span>RECORD PROGRESS</span><strong>{selectedOrder.progress}%</strong></div><div><i style={{ width: `${selectedOrder.progress}%` }} /></div><small>{selectedOrder.progress === 100 ? "Installation checks complete" : "Progress updates as the field record is completed"}</small></div>
      {selectedOrder.id === "wo-1048" ? <div className="demo-current-actions"><p>{selectedOrder.note}</p>{record.phase === "approved" || record.phase === "closed" ? <button className="inline-primary" type="button" onClick={onOpenCloseout}>Open print-ready closeout <span aria-hidden="true">→</span></button> : record.phase === "submitted" ? <button className="inline-primary" type="button" onClick={onOpenReview}>Review submitted installation <span aria-hidden="true">→</span></button> : <><button className="inline-primary" type="button" onClick={onOpenField}>{record.phase === "changes-requested" ? "Resolve field correction" : "Open installation workflow"} <span aria-hidden="true">→</span></button><button className="demo-secondary-action" type="button" onClick={onOpenReview}>Open project review <span aria-hidden="true">→</span></button></>}</div>
        : selectedOrder.status === "complete" ? <div className="demo-sample-closeout"><div className="demo-closeout-wordmark"><img src="/brand/gts-field-wordmark.png" alt="GTS Field" width="493" height="105" /></div><span className="team-kicker">SAMPLE CLOSEOUT SNAPSHOT</span><h3>Ready for the project file.</h3><p>{selectedOrder.note}</p><ul>{CHECKLIST.slice(0, 3).map((item) => <li key={item.id}><span aria-hidden="true">✓</span>{item.title}</li>)}</ul><button type="button" className="demo-secondary-action" onClick={() => downloadSampleCloseout(selectedOrder)}>Download sample closeout <span aria-hidden="true">↓</span></button></div>
        : selectedOrder.status === "review" || selectedOrder.status === "correction" || selectedOrder.status === "approved" ? <div className="demo-review-snapshot"><span className="team-kicker">REVIEW TRAIL <i>·</i> EXAMPLE</span><p>{selectedOrder.note}</p><div><span>ASSIGNED REVIEWER</span><strong>{selectedOrder.manager} · Project manager</strong></div><small>Sample record state for presentation. The interactive approval flow uses DEMO-1048.</small></div>
        : selectedOrder.status === "cancelled" ? <div className="demo-review-snapshot"><span className="team-kicker">WORK ORDER HISTORY</span><p>{selectedOrder.note}</p><small>Cancelled jobs remain visible as a synthetic register example.</small></div>
        : selectedOrder.status === "upcoming" ? <div className="demo-review-snapshot"><span className="team-kicker">SCHEDULED WORK ORDER</span><p>{selectedOrder.note}</p><small>Register example only. The interactive field workflow is DEMO-1048.</small></div>
        : <div className="demo-review-snapshot"><span className="team-kicker">REGISTER WORK ORDER</span><p>{selectedOrder.note}</p><small>This synthetic entry is not linked to the interactive DEMO-1048 field record.</small></div>}
    </> : <div className="team-empty"><strong>Select a work order.</strong><p>Assignment details and the next action will appear here.</p></div>}</aside></div>
    <footer className="demo-walkthrough"><div><span className="team-kicker">ONE JOB · FOUR CLEAR HANDOFFS</span><strong>Assignment <i>→</i> Field record <i>→</i> PM review <i>→</i> Closeout</strong><p>Use the workspace, message center and tabs above to walk through the full synthetic product.</p></div><button type="button" className="demo-secondary-action" onClick={onOpenField}>Start the active installation <span aria-hidden="true">→</span></button></footer>
  </section>;
}

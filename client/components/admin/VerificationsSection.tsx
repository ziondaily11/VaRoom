import React, { useEffect, useState } from "react";
import { FileText } from "lucide-react";
import * as api from "../../lib/admin/adminApi";
import type { RightsCheck, VerificationApplication, VerificationHold, VerificationStatus } from "../../lib/admin/adminApi";
import { formatWhen } from "../../lib/admin/format";
import { Card, ConsequentialButton, Empty, Person, Pill, SectionHeader, Tabs } from "./AdminUi";

// Host verification (docs/host-verification/PLAN.md). Step 1, who the host or
// business is, and step 2, a verified host's right to list one listing. Each
// queue shows the oldest waiting first: open each file (recorded), then approve
// (the seal, or the listing's roof mark) or send back with a reason the host
// reads. Approved and sent-back ones load when their tab is opened. Step 3,
// a clean record: the pauses on verified hosts' marks (upheld reports, low
// reviews, a restricted account), which a super admin can lift.

type Step = "identity" | "rights";
type Lift = (id: string, reason: string) => Promise<boolean>;
type Decide = (step: Step, id: string, decision: "approve" | "reject", reason: string) => Promise<unknown>;

const FILE_LABELS: Record<string, string> = {
  id_front: "ID, front", id_back: "ID, back", selfie: "Selfie with the ID",
  registration_certificate: "Certificate of registration", kra_pin: "KRA PIN certificate",
  title_document: "Title, lease certificate or sale agreement", utility_bill: "Utility bill",
  lease_agreement: "Lease or management agreement", owner_consent: "Owner’s consent", business_permit: "County business permit",
};
const ID_LABELS: Record<string, string> = { national_id: "National ID", passport: "Passport", alien_id: "Alien ID" };
const NICHE_LABELS: Record<string, string> = { airbnb: "Airbnb", venue: "Event Venue", hotel: "Hotel", property: "Property", office: "Offices", shop: "Shops" };
const CHECKS: Record<Step, string> = {
  identity: "Check the selfie matches the ID photo and the name matches the ID; for a business, that the certificates name the same business.",
  rights: "Check the documents name this host (or their business), cover this address, and, for a tenant, that the owner allows hosting there.",
};

const CAUSES: Record<VerificationHold["cause"], string> = {
  scam_report: "Fraud or scam report upheld", report: "Report upheld", rating: "Reviews below 4.0", account: "Account restricted",
};

function Hold({ hold, lift, openAccount }: { hold: VerificationHold; lift?: Lift; openAccount: (id: string) => void }) {
  const ends = hold.lifted_at ? `Ended ${formatWhen(hold.lifted_at)}${hold.lift_reason ? `: ${hold.lift_reason}` : ""}`
    : hold.until ? `Ends ${formatWhen(hold.until)}` : hold.cause === "rating" ? "Ends when the reviews average 4.0 again"
      : hold.cause === "account" ? "Ends when the account is restored" : "Until an admin lifts it";
  return (
    <Card title={hold.host?.full_name || hold.host?.username || "Host"} actions={<Pill tone={hold.cause === "scam_report" ? "bad" : "warn"}>{CAUSES[hold.cause]}</Pill>}>
      <div className="adm-stack">
        <Person name={hold.host?.full_name} sub={hold.host?.username ? `@${hold.host.username}` : ""} id={hold.host_id} onOpen={() => openAccount(hold.host_id)} />
        <div className="adm-small">
          <div>{hold.reason}</div>
          <div className="adm-muted">Paused {formatWhen(hold.created_at)} · {ends}</div>
        </div>
        {lift && <div className="adm-inline"><ConsequentialButton label="Lift the pause" onConfirm={(reason) => lift(hold.id, reason)} /></div>}
      </div>
    </Card>
  );
}

function Holds({ lift, openAccount }: { lift: Lift; openAccount: (id: string) => void }) {
  const [tab, setTab] = useState<"active" | "ended">("active");
  const [lists, setLists] = useState<Partial<Record<"active" | "ended", VerificationHold[] | "error">>>({});
  useEffect(() => {
    let cancelled = false;
    api.loadHolds(tab).then((rows) => { if (!cancelled) setLists((l) => ({ ...l, [tab]: rows })); })
      .catch(() => { if (!cancelled) setLists((l) => ({ ...l, [tab]: "error" })); });
    return () => { cancelled = true; };
  }, [tab]);
  const rows = lists[tab];
  const liftOne: Lift = async (id, reason) => {
    const done = await lift(id, reason);
    if (done) setLists((l) => ({ active: Array.isArray(l.active) ? l.active.filter((h) => h.id !== id) : l.active }));
    return done;
  };
  return (
    <>
      <div style={{ marginTop: 12 }}>
        <Tabs label="Pauses" value={tab} onChange={(next) => setTab(next as "active" | "ended")} tabs={[{ key: "active", label: "Paused now" }, { key: "ended", label: "Ended" }]} />
      </div>
      <p className="adm-small adm-muted">A verified host&apos;s seal and roof marks pause on their own: 90 days for an upheld report, until lifted for an upheld fraud or scam report, while 3 or more reviews average below 4.0, and while the account is suspended or disabled. Lifting the last pause brings the marks back.</p>
      <div className="adm-stack" style={{ marginTop: 16 }}>
        {rows === "error" ? <Empty>These could not be loaded. Open the tab again to retry.</Empty>
          : !rows ? <Empty>Loading…</Empty>
            : rows.length === 0 ? <Empty>{tab === "active" ? "No verified host is paused." : "None yet."}</Empty>
              : rows.map((hold) => <Hold key={hold.id} hold={hold} lift={tab === "active" ? liftOne : undefined} openAccount={openAccount} />)}
      </div>
    </>
  );
}

type Row = (VerificationApplication & { step: "identity" }) | (RightsCheck & { step: "rights" });

function Application({ row, decide, openAccount }: { row: Row; decide?: Decide; openAccount: (id: string) => void }) {
  const niches = (row.host?.listing_categories || []).map((n) => NICHE_LABELS[n] || n).join(" · ");
  const title = row.step === "rights" ? row.listing?.title || "Listing"
    : row.subject === "business" ? row.business_name || "Business" : row.legal_name;
  const tag = row.step === "rights" ? (row.holding === "owner" ? "Owner" : "Tenant or manager") : row.subject === "business" ? "Business" : "Person";
  return (
    <Card title={title} actions={<Pill tone={row.step === "rights" || row.subject === "business" ? "info" : "neutral"}>{tag}</Pill>}>
      <div className="adm-stack">
        <Person name={row.host?.full_name} sub={[row.host?.username ? `@${row.host.username}` : null, niches].filter(Boolean).join(" · ")} id={row.host_id} onOpen={() => openAccount(row.host_id)} />
        <div className="adm-small">
          {row.step === "identity"
            ? <div><span className="adm-muted">Name on the ID: </span><strong>{row.legal_name}</strong> ({ID_LABELS[row.id_type] || row.id_type})</div>
            : <>
              <div><span className="adm-muted">Listing: </span><a href={`/booking?id=${row.listing_id}`} target="_blank" rel="noopener noreferrer" className="adm-strong">{row.listing?.title || "Open listing"}</a> ({NICHE_LABELS[row.listing?.category || ""] || row.listing?.category})</div>
              <div><span className="adm-muted">Address sent for: </span>{row.location_text || "None given"}{row.listing && row.listing.location_text !== row.location_text && <strong> (changed since: {row.listing.location_text})</strong>}</div>
            </>}
          <div className="adm-muted">Sent {formatWhen(row.submitted_at)}{row.decided_at ? ` · decided ${formatWhen(row.decided_at)}` : ""}</div>
          {row.reason && row.status !== "submitted" && <div style={{ marginTop: 4 }}><span className="adm-muted">Reason: </span>{row.reason}</div>}
        </div>
        {row.files_deleted_at ? <span className="adm-small adm-muted">Files deleted {formatWhen(row.files_deleted_at)} (90 days after the decision).</span> : (
          <div className="adm-inline" style={{ flexWrap: "wrap", gap: 12 }}>
            {row.files.map((f) => (
              <a key={f.id} href={`/admin/verification-files/${f.id}/open`} target="_blank" rel="noopener noreferrer" className="adm-inline adm-strong">
                <FileText size={16} aria-hidden="true" />{FILE_LABELS[f.kind] || f.kind}
              </a>
            ))}
          </div>
        )}
        {decide && (
          <>
            <p className="adm-small adm-muted" style={{ margin: 0 }}>{CHECKS[row.step]} Opening a file is recorded. A rejection&apos;s reason is sent to the host.</p>
            <div className="adm-inline">
              <ConsequentialButton label="Approve" primary onConfirm={(reason) => decide(row.step, row.id, "approve", reason)} />
              <ConsequentialButton label="Send back to fix" tone="danger" onConfirm={(reason) => decide(row.step, row.id, "reject", reason)} />
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

export function Verifications({ waiting, waitingRights, decide, liftHold, openAccount }: {
  waiting: VerificationApplication[]; waitingRights: RightsCheck[]; decide: Decide; liftHold: Lift; openAccount: (id: string) => void;
}) {
  const [step, setStep] = useState<Step | "record">("identity");
  const [tab, setTab] = useState<VerificationStatus>("submitted");
  const [decided, setDecided] = useState<Partial<Record<string, Row[] | "error">>>({});
  const key = `${step}:${tab}`;
  useEffect(() => {
    if (tab === "submitted" || step === "record") return undefined;
    let cancelled = false;
    const load: Promise<Row[]> = step === "identity"
      ? api.loadVerifications(tab).then((rows) => rows.map((r) => ({ ...r, step: "identity" as const })))
      : api.loadRightsChecks(tab).then((rows) => rows.map((r) => ({ ...r, step: "rights" as const })));
    load.then((rows) => { if (!cancelled) setDecided((d) => ({ ...d, [key]: rows })); })
      .catch(() => { if (!cancelled) setDecided((d) => ({ ...d, [key]: "error" })); });
    return () => { cancelled = true; };
  }, [step, tab, key]);
  const waitingRows: Row[] = step === "identity" ? waiting.map((r) => ({ ...r, step: "identity" as const })) : waitingRights.map((r) => ({ ...r, step: "rights" as const }));
  const rows = tab === "submitted" ? waitingRows : decided[key];
  return (
    <>
      <SectionHeader title="Verifications" description="Airbnb and Event Venue hosts. Who they are gives the seal; the right to list gives that listing the roof mark; a clean record keeps them." />
      <Tabs label="Verification step" value={step} onChange={(next) => setStep(next as Step | "record")}
        tabs={[{ key: "identity", label: "Who they are", count: waiting.length }, { key: "rights", label: "Right to list", count: waitingRights.length }, { key: "record", label: "Clean record" }]} />
      {step === "record" ? <Holds lift={liftHold} openAccount={openAccount} /> : <>
      <div style={{ marginTop: 12 }}>
        <Tabs label="Status" value={tab} onChange={(next) => setTab(next as VerificationStatus)}
          tabs={[{ key: "submitted", label: "Waiting" }, { key: "approved", label: "Approved" }, { key: "rejected", label: "Sent back" }]} />
      </div>
      <div className="adm-stack" style={{ marginTop: 16 }}>
        {rows === "error" ? <Empty>These could not be loaded. Open the tab again to retry.</Empty>
          : !rows ? <Empty>Loading…</Empty>
            : rows.length === 0 ? <Empty>{tab === "submitted" ? "No one is waiting." : "None yet."}</Empty>
              : rows.map((row) => <Application key={row.id} row={row} decide={tab === "submitted" ? decide : undefined} openAccount={openAccount} />)}
      </div>
      </>}
    </>
  );
}

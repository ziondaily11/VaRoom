import React, { useEffect, useState } from "react";
import { FileText } from "lucide-react";
import * as api from "../../lib/admin/adminApi";
import type { VerificationApplication, VerificationStatus } from "../../lib/admin/adminApi";
import { formatWhen } from "../../lib/admin/format";
import { Card, ConsequentialButton, Empty, Person, Pill, SectionHeader, Tabs } from "./AdminUi";

// Host verification, step 1 (docs/host-verification/PLAN.md): who the host or
// business is. Waiting applications, oldest first: open each file (recorded),
// then approve (the seal) or send back with a reason the host reads. Approved
// and rejected ones load when their tab is opened.

const FILE_LABELS: Record<string, string> = {
  id_front: "ID, front", id_back: "ID, back", selfie: "Selfie with the ID",
  registration_certificate: "Certificate of registration", kra_pin: "KRA PIN certificate",
};
const ID_LABELS: Record<string, string> = { national_id: "National ID", passport: "Passport", alien_id: "Alien ID" };
const NICHE_LABELS: Record<string, string> = { airbnb: "Airbnb", venue: "Event Venue", hotel: "Hotel", property: "Property", office: "Offices", shop: "Shops" };

function Application({ a, decide, openAccount }: {
  a: VerificationApplication;
  decide?: (id: string, decision: "approve" | "reject", reason: string) => Promise<unknown>;
  openAccount: (id: string) => void;
}) {
  const niches = (a.host?.listing_categories || []).map((n) => NICHE_LABELS[n] || n).join(" · ");
  return (
    <Card title={a.subject === "business" ? a.business_name || "Business" : a.legal_name}
      actions={<Pill tone={a.subject === "business" ? "info" : "neutral"}>{a.subject === "business" ? "Business" : "Person"}</Pill>}>
      <div className="adm-stack">
        <Person name={a.host?.full_name} sub={[a.host?.username ? `@${a.host.username}` : null, niches].filter(Boolean).join(" · ")} id={a.host_id} onOpen={() => openAccount(a.host_id)} />
        <div className="adm-small">
          <div><span className="adm-muted">Name on the ID: </span><strong>{a.legal_name}</strong> ({ID_LABELS[a.id_type] || a.id_type})</div>
          <div className="adm-muted">Sent {formatWhen(a.submitted_at)}{a.decided_at ? ` · decided ${formatWhen(a.decided_at)}` : ""}</div>
          {a.reason && a.status !== "submitted" && <div style={{ marginTop: 4 }}><span className="adm-muted">Reason: </span>{a.reason}</div>}
        </div>
        {a.files_deleted_at ? <span className="adm-small adm-muted">Files deleted {formatWhen(a.files_deleted_at)} (90 days after the decision).</span> : (
          <div className="adm-inline" style={{ flexWrap: "wrap", gap: 12 }}>
            {a.files.map((f) => (
              <a key={f.id} href={`/admin/verification-files/${f.id}/open`} target="_blank" rel="noopener noreferrer" className="adm-inline adm-strong">
                <FileText size={16} aria-hidden="true" />{FILE_LABELS[f.kind] || f.kind}
              </a>
            ))}
          </div>
        )}
        {decide && (
          <>
            <p className="adm-small adm-muted" style={{ margin: 0 }}>Check the selfie matches the ID photo and the name matches the ID{a.subject === "business" ? ", and that the certificates name the same business" : ""}. Opening a file is recorded. A rejection&apos;s reason is sent to the host.</p>
            <div className="adm-inline">
              <ConsequentialButton label="Approve" primary onConfirm={(reason) => decide(a.id, "approve", reason)} />
              <ConsequentialButton label="Send back to fix" tone="danger" onConfirm={(reason) => decide(a.id, "reject", reason)} />
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

export function Verifications({ waiting, decide, openAccount }: {
  waiting: VerificationApplication[];
  decide: (id: string, decision: "approve" | "reject", reason: string) => Promise<unknown>;
  openAccount: (id: string) => void;
}) {
  const [tab, setTab] = useState<VerificationStatus>("submitted");
  const [decided, setDecided] = useState<Partial<Record<VerificationStatus, VerificationApplication[] | "error">>>({});
  useEffect(() => {
    if (tab === "submitted") return undefined;
    let cancelled = false;
    api.loadVerifications(tab).then((rows) => { if (!cancelled) setDecided((d) => ({ ...d, [tab]: rows })); })
      .catch(() => { if (!cancelled) setDecided((d) => ({ ...d, [tab]: "error" })); });
    return () => { cancelled = true; };
  }, [tab]);
  const rows = tab === "submitted" ? waiting : decided[tab];
  return (
    <>
      <SectionHeader title="Verifications" description="Hosts asking for the Verified by VaRoom seal. Open to Airbnb and Event Venue hosts; this step checks who the host or business is." />
      <Tabs label="Verification status" value={tab} onChange={(key) => setTab(key as VerificationStatus)}
        tabs={[{ key: "submitted", label: "Waiting", count: waiting.length }, { key: "approved", label: "Approved" }, { key: "rejected", label: "Sent back" }]} />
      <div className="adm-stack" style={{ marginTop: 16 }}>
        {rows === "error" ? <Empty>These could not be loaded. Open the tab again to retry.</Empty>
          : !rows ? <Empty>Loading…</Empty>
            : rows.length === 0 ? <Empty>{tab === "submitted" ? "No one is waiting." : "None yet."}</Empty>
              : rows.map((a) => <Application key={a.id} a={a} decide={tab === "submitted" ? decide : undefined} openAccount={openAccount} />)}
      </div>
    </>
  );
}

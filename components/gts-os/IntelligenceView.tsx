"use client";

import ArrowIcon from "@/components/arrow-icon";
import { formatUsdFromCents } from "@/lib/os/finance-engine";
import type { IntelligenceSnapshot } from "@/lib/os/intelligence-engine";

type Props = {
  intelligence: IntelligenceSnapshot;
  onJumpToModule: (moduleId: "pipeline" | "operations" | "finance" | "field") => void;
};

export default function IntelligenceView({ intelligence, onJumpToModule }: Props) {
  const {
    revenueAwaitingInvoicing,
    outstandingArBalances,
    provisionalBilledSurplus,
    estimatedContractPipeline,
    laborUtilizationPercent,
    pendingTimesheetCount,
    bottlenecks,
    projectFinancials,
  } = intelligence;

  const cards = [
    revenueAwaitingInvoicing,
    outstandingArBalances,
    provisionalBilledSurplus,
    estimatedContractPipeline,
  ];

  return (
    <div className="os-stack">
      <section className="os-section-intro">
        <div>
          <span className="os-kicker">GTS INTELLIGENCE · EXECUTIVE OVERVIEW</span>
          <h2>Billing, recorded costs, and active blockers.</h2>
          <p>
            Review approved work, outstanding invoices, and provisional margins based on costs recorded so far.
          </p>
        </div>
        <div className="os-utilization-pill" aria-label="Fleet labor utilization">
          <span>SCHEDULED CREW UTILIZATION</span>
          <strong>{laborUtilizationPercent}%</strong>
          <small>{pendingTimesheetCount} timesheet(s) awaiting PM review</small>
        </div>
      </section>

      <section className="os-showcase-band" aria-label="GTS Field and enterprise platform overview">
        <article className="os-showcase-feature">
          <img
            src="/demo-assets/gts-hero-command.jpg"
            alt="Weatherproof 4K security camera installation with anodized aluminum EMT conduit"
          />
          <div className="os-showcase-overlay">
            <span className="os-kicker">GEORGIA TECHNOLOGY SYSTEMS · OPERATING PLATFORM</span>
            <h3>Commercial quoting, field commissioning, and milestone billing in one company system.</h3>
            <p>
              Manage estimates, dispatch, offline installation checks, crew timekeeping, and client
              invoicing from a single GTS workspace with strict role separation.
            </p>
            <div className="os-showcase-actions">
              <a href="/demo/walkthrough" className="os-primary-btn os-link-btn">
                Platform Walkthrough →
              </a>
              <a href="/login" className="os-ghost-btn os-link-btn">
                Team Workspace Sign-In <ArrowIcon />
              </a>
            </div>
          </div>
        </article>
        <div className="os-showcase-side">
          <figure className="os-showcase-specimen">
            <img
              src="/demo-assets/gts-rack-headend.jpg"
              alt="Structured IDF rack termination with managed PoE switch and NVR chassis"
            />
            <figcaption>
              <span>IDF HEADEND STANDARD</span>
              <strong>PoE+ Switch, NVR &amp; Verified Patch Termination</strong>
            </figcaption>
          </figure>
          <figure className="os-showcase-specimen">
            <img
              src="/demo-assets/gts-field-install-kit.jpg"
              alt="Technician field toolkit with site CAD floor plan tablet, laser meter, and Cat6A tools"
            />
            <figcaption>
              <span>FIELD EXECUTION</span>
              <strong>Approved Plans, Serial Capture &amp; 5-Point QC</strong>
            </figcaption>
          </figure>
        </div>
      </section>

      <section className="os-kpi-grid" aria-label="Executive metrics">
        {cards.map((metric) => (
          <article key={metric.id} className="os-kpi-card">
            <div className="os-kpi-head">
              <span>{metric.label}</span>
              <em className={`os-truth-tag is-${metric.truthTag}`}>
                {metric.truthTag.toUpperCase()}
              </em>
            </div>
            <strong>{metric.amountCents === undefined ? "Unavailable" : formatUsdFromCents(metric.amountCents)}</strong>
            <p>{metric.explanation}</p>
            <div className="os-kpi-trace">
              <span>SOURCES</span>
              <b>
                {metric.contributingProjectCodes.length > 0
                  ? metric.contributingProjectCodes.join(" · ")
                  : "None active"}
              </b>
            </div>
          </article>
        ))}
      </section>

      <div className="os-two-col">
        <section className="os-panel">
          <header className="os-panel-head">
            <div>
              <span>ACTIVE EXCEPTIONS</span>
              <h3>Project &amp; Billing Blockers</h3>
            </div>
            <span className="os-mono-count">{bottlenecks.length} FLAGGED</span>
          </header>

          {bottlenecks.length === 0 ? (
            <p className="os-empty-note">All projects, certifications, docs, and billing gates are clear.</p>
          ) : (
            <div className="os-alert-list">
              {bottlenecks.map((alert) => (
                <div key={alert.id} className={`os-alert-row is-${alert.severity}`}>
                  <div>
                    <div className="os-alert-meta">
                      <span>{alert.severity.toUpperCase()}</span>
                      {alert.projectCode && <b>{alert.projectCode}</b>}
                    </div>
                    <strong>{alert.title}</strong>
                    <p>{alert.detail}</p>
                  </div>
                  <button
                    type="button"
                    className="os-ghost-btn"
                    onClick={() => onJumpToModule(alert.recommendedModule)}
                  >
                    Inspect {alert.recommendedModule} →
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="os-panel">
          <header className="os-panel-head">
            <div>
              <span>JOB COSTING MATRIX</span>
              <h3>Project Financial Health</h3>
            </div>
            <span className="os-mono-count">INTEGER-CENTS LEDGER</span>
          </header>

          <div className="os-table-scroll">
            <table className="os-table">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Field Gate</th>
                  <th>Billed</th>
                  <th>Unbilled Ready</th>
                  <th>Open AR</th>
                  <th>Recorded Cost</th>
                  <th>Provisional Margin</th>
                </tr>
              </thead>
              <tbody>
                {projectFinancials.map((row) => (
                  <tr key={row.projectId}>
                    <td>
                      <strong className="os-code">{row.projectCode}</strong>
                      <small>{row.siteName}</small>
                    </td>
                    <td>
                      <span className={`os-badge is-${row.fieldPhase}`}>{row.fieldPhase}</span>
                    </td>
                    <td className="os-num">{formatUsdFromCents(row.billedSubtotalCents)}</td>
                    <td className="os-num os-lime">{formatUsdFromCents(row.unbilledReadyCents)}</td>
                    <td className="os-num">{formatUsdFromCents(row.arBalanceCents)}</td>
                    <td className="os-num">
                      {row.recordedDirectCostCents === null
                        ? "Awaiting approved costs"
                        : formatUsdFromCents(row.recordedDirectCostCents)}
                    </td>
                    <td className="os-num">
                      {row.provisionalBilledMarginPercent !== null
                        ? `${row.provisionalBilledMarginPercent}% of billed subtotal`
                        : row.estimatedContractMarginPercent !== null
                          ? `${row.estimatedContractMarginPercent}% of contract`
                          : "Unavailable"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

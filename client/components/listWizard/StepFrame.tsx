import React, { useEffect, useRef } from 'react';
import MenuButton from '../shell/MenuButton';

// The listing wizard's frame: the left column (its progress arc and the
// step's form) beside the right column (the step's photo, or the map on the
// location step). Every step stays mounted and CSS shows the active one.

export interface SaveStatus { message: string; state: 'saving' | 'saved' | 'error' | null }

export const INITIAL_SAVE_STATUS: SaveStatus = { message: 'Changes save automatically.', state: null };

/** The steps, in order, as the progress arc names them. */
export const STEP_LABELS = ['Basics', 'Location', 'The space', 'Photos', 'Price & terms', 'Review'] as const;

// The arc: a half circle of one stroke per step, drawn in the 100x56 box the
// SVG keeps whatever size the CSS gives it. Angles run from 180 (left) to 0
// (right), so segment 1 is the left-hand end.
const ARC = { cx: 50, cy: 50, radius: 42, gap: 3 };
const arcPoint = (angle: number): string => {
  const radians = (angle * Math.PI) / 180;
  return `${(ARC.cx + ARC.radius * Math.cos(radians)).toFixed(2)} ${(ARC.cy - ARC.radius * Math.sin(radians)).toFixed(2)}`;
};
const arcSegment = (index: number, total: number): string => {
  const span = 180 / total;
  return `M${arcPoint(180 - index * span - ARC.gap)}A${ARC.radius} ${ARC.radius} 0 0 1 ${arcPoint(180 - (index + 1) * span + ARC.gap)}`;
};

/**
 * Where the host is: an arc of one segment per step with the count inside it,
 * the step's name, and the save status. A segment already reached opens its
 * step; later ones wait.
 */
export function WizardProgress({ step, furthest, saveStatus, onGo }: {
  step: number;
  furthest: number;
  saveStatus: SaveStatus;
  onGo: (step: number) => void;
}) {
  const total = STEP_LABELS.length;
  const go = (target: number, reached: boolean) => { if (reached && target !== step) onGo(target); };
  return (
    <nav className="wz-progress" aria-label="Listing steps">
      <div className="wz-progress-head">
        <div className="wz-progress-title"><MenuButton />
          <div className="wz-arc" role="group" aria-label={`Step ${step} of ${total}: ${STEP_LABELS[step - 1]}`}>
            <svg viewBox="0 0 100 56" focusable="false">
              {STEP_LABELS.map((label, index) => {
                const target = index + 1;
                const reached = target <= furthest;
                const state = target === step ? 'current' : target < step || reached ? 'done' : 'next';
                return (
                  <path
                    key={label} className={`wz-arc-seg is-${state}`} d={arcSegment(index, total)}
                    role="button" tabIndex={reached && target !== step ? 0 : -1}
                    aria-disabled={reached ? undefined : 'true'} aria-current={target === step ? 'step' : undefined}
                    aria-label={`Step ${target}: ${label}${reached ? '' : ' (not reached yet)'}`}
                    onClick={() => go(target, reached)}
                    onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); go(target, reached); } }}
                  >
                    <title>{`Step ${target}: ${label}`}</title>
                  </path>
                );
              })}
            </svg>
            <p className="wz-arc-count" aria-hidden="true">{step}<span>/{total}</span></p>
          </div>
          <p className="wz-progress-label">{STEP_LABELS[step - 1]}</p>
        </div>
        <span className="listing-save-status" role="status" aria-live="polite" data-state={saveStatus.state || undefined}>{saveStatus.message}</span>
      </div>
    </nav>
  );
}

export function StepFrame({ step, active, children, photo, overlay = null }: {
  step: number;
  active: boolean;
  children: React.ReactNode;
  photo: React.ReactNode;
  /** Covers the whole card (the Silver / Gold choice); the step behind it is inert. */
  overlay?: React.ReactNode;
}) {
  const covered = active && Boolean(overlay);
  const panel = useRef<HTMLDivElement>(null);
  // React 18 has no inert prop: set the attribute so focus can't reach the covered form.
  useEffect(() => { panel.current?.toggleAttribute('inert', covered); }, [covered]);
  return (
    <section className={`step-frame${active ? ' active' : ''}`} data-step={step}>
      <div className="step-panel" ref={panel}>{children}</div>
      {photo}
      {covered && overlay}
    </section>
  );
}

/** A step's photo panel with its badge and caption. */
export const StepPhoto = React.forwardRef<HTMLDivElement, { image: number; badge: string; title: string; text: string; children?: React.ReactNode }>(
  function StepPhoto({ image, badge, title, text, children }, ref) {
    return (
      <div className="step-photo" ref={ref} style={{ backgroundImage: `url('/assets/listing-wizard/step-${image}.jpg')` }}>
        {children}
        <div className="step-photo-badge"><span className="check">✓</span> {badge}</div>
        <div className="step-photo-caption">
          <h3>{title}</h3>
          <p>{text}</p>
        </div>
      </div>
    );
  },
);

/** What stops the host moving on, shown in the page (not a browser pop-up). */
export function StepAlert({ text }: { text: string | null }) {
  return <p className={`wz-step-alert${text ? ' show' : ''}`} role="alert">{text || ''}</p>;
}

/** Back and Continue, kept in view at the bottom of the step, with what stops the host moving on just above. */
export function PanelActions({ onBack, next, onNext, alert = null, style }: { onBack?: () => void; next?: string; onNext?: () => void; alert?: string | null; style?: React.CSSProperties }) {
  return (
    <div className="panel-actions" style={style}>
      <StepAlert text={alert} />
      <div className="panel-actions-row">
        {onBack && <button type="button" className="step-btn back" data-back onClick={onBack}>← Back</button>}
        {next && onNext && <button type="button" className="step-btn next" data-next onClick={onNext}>{next}</button>}
      </div>
    </div>
  );
}

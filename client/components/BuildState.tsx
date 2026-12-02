import React from 'react';
import ElieIcon from './ElieIcon';
import { DEV_STATUS, sinceLabel } from '../lib/devStatus';

// The empty state shown while a part of VaRoom is still being built.
//
// It is not a loading skeleton and must not read as one: a skeleton
// promises the content in a second, this says it is on the way. So the
// outline is drawn in travelling dashes, the way a plan is drawn, and Elie
// is in the `working` state — already hopping and spinning, which is the
// build signal. Elie is the avatar the chat already uses, so this adds no
// artwork and keeps its job after launch.
//
// Where it may appear: only where a page is empty because the thing is not
// built or not filled in yet. Never over a failed search, never beside a
// host's real listings or anything touching money, and never as a banner.
// `DEV_STATUS.building` turns every one of them off at once.

export type BuildShape = 'card' | 'bubble' | 'post';

export interface BuildStateProps {
  title: string;
  text: string;
  /** What would have been here, sketched behind the message. */
  shape?: BuildShape;
  /** An action, such as the page's own Clear search button. */
  children?: React.ReactNode;
}

/** Whether a page should use the build treatment at all. */
export const isBuilding = (): boolean => DEV_STATUS.building;

function Sketch({ shape }: { shape: BuildShape }) {
  // Three of whatever the page shows, drawn rather than loaded.
  const ratio = shape === 'bubble' ? '1 / 0.52' : '1 / 0.95';
  const radius = shape === 'bubble' ? '14px 14px 14px 4px' : '8px';
  return (
    <div className="build-sketch" aria-hidden="true">
      {[0, 1, 2].map((index) => (
        <div className="build-sketch-item" key={index} style={{ aspectRatio: ratio, borderRadius: radius }}>
          <svg className="build-sketch-edge" viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
            <rect x="1" y="1" width="98" height="98" rx="3" vectorEffect="non-scaling-stroke" />
          </svg>
          {shape === 'post' && <span className="build-sketch-pic" />}
          <span className="build-sketch-bars">
            <span className="build-sketch-bar w70" />
            <span className="build-sketch-bar w45" />
          </span>
        </div>
      ))}
    </div>
  );
}

export default function BuildState({ title, text, shape = 'card', children }: BuildStateProps) {
  const since = sinceLabel(DEV_STATUS.updated);
  return (
    <div className="build-state">
      <ElieIcon size={76} state="working" className="build-elie" aria-label="Elie, building VaRoom" />
      <h2>{title}</h2>
      <p>{text}</p>
      <span className="build-chip">
        <span className="build-dot" aria-hidden="true" />
        Building VaRoom
        {since ? <>{' · last update '}<b>{since}</b></> : null}
      </span>
      <Sketch shape={shape} />
      {children}
    </div>
  );
}

/** Scoped to the holding page, the way the other shared styles are. */
export const buildStateStyles = (scope: string): string => `
  ${scope} .build-state{ display:flex; flex-direction:column; align-items:center; gap:6px; text-align:center; }
  ${scope} .build-elie{ margin-bottom:4px; }
  ${scope} .build-state h2{ font-size:1.1rem; font-weight:700; }
  ${scope} .build-state p{ max-width:380px; color:var(--muted); font-size:.9rem; line-height:1.45; }
  ${scope} .build-chip{
    display:inline-flex; align-items:center; gap:8px; margin-top:10px; padding:6px 13px 6px 10px;
    border-radius:999px; border:1px solid var(--line-strong); background:var(--soft);
    font-size:.78rem; font-weight:600; color:var(--muted); white-space:nowrap;
  }
  ${scope} .build-chip b{ color:var(--ink); font-weight:700; }
  ${scope} .build-dot{ width:7px; height:7px; border-radius:50%; background:var(--red); flex:none; animation:build-live 2.6s ease-in-out infinite; }
  @keyframes build-live{ 0%,100%{ opacity:1; transform:scale(1); } 50%{ opacity:.45; transform:scale(.78); } }

  /* What would have been here, drawn: dashes that travel, so it reads as
     planned rather than as content that failed to load. */
  ${scope} .build-sketch{ display:flex; gap:10px; margin-top:20px; }
  ${scope} .build-sketch-item{
    position:relative; width:72px; overflow:hidden; background:var(--soft);
    display:flex; flex-direction:column; justify-content:flex-end; padding:7px; gap:4px;
  }
  ${scope} .build-sketch-edge{ position:absolute; inset:0; width:100%; height:100%; }
  ${scope} .build-sketch-edge rect{
    fill:none; stroke:var(--muted); stroke-width:1.5; stroke-dasharray:7 6; opacity:.5;
    animation:build-draw 24s linear infinite;
  }
  @keyframes build-draw{ to{ stroke-dashoffset:-260; } }
  ${scope} .build-sketch-pic{ position:absolute; inset:7px 7px 40%; border-radius:4px; background:var(--muted); opacity:.14; }
  ${scope} .build-sketch-bars{ position:relative; display:flex; flex-direction:column; gap:4px; }
  ${scope} .build-sketch-bar{ height:4px; border-radius:999px; background:var(--muted); opacity:.3; }
  ${scope} .build-sketch-bar.w70{ width:70%; }
  ${scope} .build-sketch-bar.w45{ width:45%; }

  @media (max-width:560px){
    ${scope} .build-sketch-item:nth-child(3){ display:none; }
  }
  @media (prefers-reduced-motion:reduce){
    ${scope} .build-dot, ${scope} .build-sketch-edge rect{ animation:none; }
  }
`;

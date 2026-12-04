// Styles for VideoPlayer, copied unchanged from public/js/varoom-video-player.css
// (host-home still loads that file for the legacy player). Class names are
// unique to the player, so they are injected once, globally.

export const VIDEO_PLAYER_STYLES = `
.varoom-video-player {
  position: relative;
  background: #000;
  overflow: hidden;
}

.varoom-video-viewer {
  position: fixed;
  inset: 0;
  z-index: 10000;
  background: #000;
}

.varoom-video-viewer:fullscreen,
.varoom-video-viewer:-webkit-full-screen {
  width: 100vw;
  height: 100vh;
}

.varoom-video-viewer-track {
  width: 100%;
  height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
  scroll-snap-type: y mandatory;
  scrollbar-width: none;
}

.varoom-video-viewer-track::-webkit-scrollbar {
  display: none;
}

.varoom-video-viewer-slide {
  position: relative;
  width: 100%;
  height: 100vh;
  scroll-snap-align: start;
  scroll-snap-stop: always;
}

.varoom-video-viewer-slide .varoom-video-player {
  width: 100%;
  height: 100%;
}

.varoom-video-viewer-slide .varoom-video-player > video {
  width: 100% !important;
  height: 100% !important;
  object-fit: contain;
}

.varoom-video-viewer-details {
  position: absolute;
  right: 0;
  bottom: 3.1rem;
  left: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: .45rem;
  padding: 1.6rem 1rem .5rem;
  color: #fff;
  background: linear-gradient(transparent, rgba(0, 0, 0, .34) 92%);
  pointer-events: none;
}

.varoom-video-viewer-identity {
  display: flex;
  align-items: center;
  gap: .65rem;
  min-width: 0;
}

.varoom-video-viewer-identity > .card-avatar,
.varoom-video-viewer-identity > .listing-host-avatar,
.varoom-video-viewer-identity > .host-avatar {
  flex: 0 0 2.5rem;
  width: 2.5rem;
  height: 2.5rem;
  border-radius: 50%;
  overflow: hidden;
}

.varoom-video-viewer-identity img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.varoom-video-viewer-identity-text {
  min-width: 0;
}

.varoom-video-viewer-host-name,
.varoom-video-viewer-host-username {
  display: block;
  color: #fff;
}

.varoom-video-viewer-host-name {
  font-weight: 700;
}

.varoom-video-viewer-host-username {
  margin-top: .15rem;
  opacity: .78;
  font-size: .78rem;
}

.varoom-video-viewer-caption {
  max-width: 44rem;
  margin: 0;
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-height: 1.35;
  color: rgba(255, 255, 255, .94);
}

.varoom-video-viewer-actions {
  display: flex;
  flex-wrap: wrap;
  gap: .5rem;
  pointer-events: auto;
}

.varoom-video-viewer-action {
  min-height: 2.2rem;
  padding: .45rem .7rem;
  border: 1px solid rgba(255, 255, 255, .34);
  border-radius: 999px;
  color: #fff;
  background: rgba(0, 0, 0, .45);
}

.varoom-video-viewer-action:hover {
  background: rgba(255, 255, 255, .18);
}

.varoom-video-viewer-close {
  position: absolute;
  top: max(.8rem, env(safe-area-inset-top));
  right: max(.8rem, env(safe-area-inset-right));
  z-index: 3;
  width: 2.4rem;
  height: 2.4rem;
  border-radius: 50%;
  color: #fff;
  background: rgba(0, 0, 0, .5);
  font-size: 1.8rem;
  line-height: 1;
}

.varoom-video-player:fullscreen {
  width: 100vw;
  height: 100vh;
  display: grid;
  place-items: center;
}

.varoom-video-player:fullscreen > video {
  object-fit: cover;
}

.varoom-video-player:-webkit-full-screen {
  width: 100vw;
  height: 100vh;
  display: grid;
  place-items: center;
}

.varoom-video-player:-webkit-full-screen > video {
  object-fit: cover;
}

.varoom-video-player > video {
  position: relative;
  z-index: 1;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  background: transparent;
  transition: opacity .16s ease;
}

/* A video shown whole in a box of another shape stands on a wash of its own
   first frame instead of a black letterbox. The 192px copy is enough under
   this much blur, so it costs no second download. */
.varoom-video-ambient {
  position: absolute;
  z-index: 0;
  /* Only a box of a fixed shape has anything to fill, so the feed's carousel
     turns this on for its slides. A stage sized to the video itself has no
     room around it and keeps none of this. */
  display: none;
  inset: 0;
  background-position: center;
  background-repeat: no-repeat;
  background-size: cover;
  filter: blur(26px) saturate(1.3) brightness(.92);
  transform: scale(1.14);
  pointer-events: none;
}

.varoom-video-player.is-buffering:not(.is-ready) > video {
  opacity: 0;
}

.card-video .varoom-video-player {
  height: clamp(220px, 30vw, 420px);
}

.card-video.single .varoom-video-player {
  height: clamp(260px, 42vw, 540px);
}

.listing-thumb .varoom-video-player {
  height: 100%;
}

.varoom-video-controls {
  position: absolute;
  inset: auto 0 0;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: .45rem;
  padding: 2.2rem .65rem .55rem;
  color: #fff;
  background: linear-gradient(transparent, rgba(0, 0, 0, .72));
  opacity: 0;
  transition: opacity .2s ease;
  pointer-events: none;
}

.varoom-video-player:hover .varoom-video-controls,
.varoom-video-player:focus-within .varoom-video-controls,
.varoom-video-player.is-ended .varoom-video-controls,
.varoom-video-player.is-error .varoom-video-controls,
.varoom-video-player:fullscreen .varoom-video-controls,
.varoom-video-player.controls-visible .varoom-video-controls {
  opacity: 1;
  pointer-events: auto;
}

.varoom-video-viewer .varoom-video-controls {
  padding: .25rem .65rem .35rem;
  background: linear-gradient(transparent, rgba(0, 0, 0, .24));
  transform: translateY(.2rem);
  transition: opacity .2s ease, transform .2s ease;
}

.varoom-video-viewer .varoom-video-player:hover .varoom-video-controls,
.varoom-video-viewer .varoom-video-player:focus-within .varoom-video-controls,
.varoom-video-viewer .varoom-video-player.is-ended .varoom-video-controls,
.varoom-video-viewer .varoom-video-player.is-error .varoom-video-controls,
.varoom-video-viewer .varoom-video-player:fullscreen .varoom-video-controls,
.varoom-video-viewer .varoom-video-player.controls-visible .varoom-video-controls {
  transform: translateY(-.25rem);
}

.varoom-video-viewer .varoom-video-player:not(.is-fullscreen) .varoom-video-controls {
  opacity: 0;
  pointer-events: none;
}

.varoom-video-viewer .varoom-video-player.is-fullscreen {
  z-index: 1;
}

.varoom-video-time {
  flex: 0 0 auto;
  min-width: 5.5rem;
  font-size: .72rem;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.varoom-video-control {
  width: 2.2rem;
  height: 2.2rem;
  flex: 0 0 2.2rem;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 50%;
  color: #fff;
  background: rgba(0, 0, 0, .48);
  cursor: pointer;
}

.varoom-video-control:focus-visible,
.varoom-video-progress:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 2px;
}

.varoom-video-progress {
  min-width: 0;
  width: 100%;
  height: 1.5rem;
  margin: 0;
  appearance: none;
  -webkit-appearance: none;
  background: linear-gradient(to right, #fff var(--video-progress, 0%), rgba(255, 255, 255, .42) var(--video-progress, 0%)) center / 100% 3px no-repeat;
  background-color: transparent !important;
  border: 0;
  box-shadow: none;
  cursor: pointer;
}

.varoom-video-progress::-webkit-slider-runnable-track {
  height: 3px;
  border-radius: 999px;
  background: transparent;
}

.varoom-video-progress::-webkit-slider-thumb {
  width: 12px;
  height: 12px;
  margin-top: -4.5px;
  border: 2px solid #fff;
  border-radius: 50%;
  background: #fff;
  -webkit-appearance: none;
}

.varoom-video-progress::-moz-range-track {
  height: 3px;
  border-radius: 999px;
  background: transparent;
}

.varoom-video-progress::-moz-range-progress {
  height: 3px;
  border-radius: 999px;
  background: transparent;
}

.varoom-video-progress::-moz-range-thumb {
  width: 9px;
  height: 9px;
  border: 2px solid #fff;
  border-radius: 50%;
  background: #fff;
}

.varoom-video-status {
  position: absolute;
  inset: 50% auto auto 50%;
  transform: translate(-50%, -50%);
  display: none;
  width: 2rem;
  height: 2rem;
  padding: 0;
  border-radius: 999px;
  color: transparent;
  background: transparent;
  text-align: center;
  pointer-events: none;
}

.varoom-video-player.is-buffering .varoom-video-status,
.varoom-video-player.is-error .varoom-video-status {
  display: block;
}

.varoom-video-player.is-buffering .varoom-video-status::before {
  content: '';
  display: inline-block;
  width: 1.5rem;
  height: 1.5rem;
  margin: .25rem;
  border: 2px solid rgba(255, 255, 255, .45);
  border-top-color: #fff;
  border-radius: 50%;
  vertical-align: -.15rem;
  animation: varoom-video-spin .8s linear infinite;
}

.varoom-video-player.is-buffering .varoom-video-status-text {
  display: none;
}

.varoom-video-player.is-autoplay-blocked .varoom-video-status {
  inset: 50% auto auto 50%;
  display: flex;
  width: auto;
  height: auto;
  min-width: 7.5rem;
  min-height: 7.5rem;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: .5rem;
  padding: .75rem;
  border-radius: 1rem;
  color: #fff;
  background: rgba(0, 0, 0, .58);
}

.varoom-video-player.is-autoplay-blocked .varoom-video-status::before {
  display: none;
}

.varoom-video-player.is-autoplay-blocked .varoom-video-status-text {
  display: block;
  color: #fff;
  font-size: .82rem;
}

.varoom-video-play-retry {
  display: none;
  width: 3rem;
  height: 3rem;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 50%;
  color: #fff;
  background: rgba(255, 255, 255, .2);
  cursor: pointer;
  pointer-events: auto;
  touch-action: manipulation;
}

.varoom-video-player.is-autoplay-blocked .varoom-video-play-retry {
  display: grid;
}

.varoom-video-play-retry:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 3px;
}

.varoom-video-error-retry {
  display: none;
  margin-top: .45rem;
  padding: .35rem .65rem;
  border: 0;
  border-radius: 999px;
  color: #fff;
  background: var(--red, #c41e3a);
  cursor: pointer;
  pointer-events: auto;
}

.varoom-video-player.is-error .varoom-video-error-retry {
  display: inline-block;
}

@keyframes varoom-video-spin {
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .varoom-video-controls { transition: none; }
  .varoom-video-player.is-buffering .varoom-video-status::before { animation: none; }
}

@media (hover: none) and (pointer: coarse) {
  .varoom-video-controls {
    opacity: 0;
    pointer-events: none;
  }

  .varoom-video-player:fullscreen .varoom-video-controls,
  .varoom-video-player:-webkit-full-screen .varoom-video-controls,
  .varoom-video-player.controls-visible .varoom-video-controls,
  .varoom-video-player.is-ended .varoom-video-controls,
  .varoom-video-player.is-error .varoom-video-controls {
    opacity: 1;
    pointer-events: auto;
  }

  .varoom-video-viewer .varoom-video-player.is-fullscreen .varoom-video-controls {
    display: flex;
  }

  /* Resting on a touch screen, the row collapses to its mute button in the
     corner with no scrim; a tap, the end of the video or a failure opens the
     full row again. One button moved by CSS, rather than a second mute button
     in the markup that could show beside the first. */
  .varoom-video-player:not(:fullscreen):not(:-webkit-full-screen):not(.is-fullscreen):not(.controls-visible):not(.is-ended):not(.is-error) .varoom-video-controls {
    inset: auto .65rem .65rem auto;
    padding: 0;
    background: none;
    opacity: 1;
    pointer-events: auto;
  }

  .varoom-video-player:not(:fullscreen):not(:-webkit-full-screen):not(.is-fullscreen):not(.controls-visible):not(.is-ended):not(.is-error) .varoom-video-controls > :not(.varoom-video-mute) {
    display: none;
  }
}
`;

/**
 * The feed media carousel, shared by Discover on Client Home and on Host
 * Home. Both feeds used to carry their own copy of these rules — one in a CSS
 * module, one in the Host Home style string — and the two drifted: the click
 * target, the dots' markup and the arrow labels all ended up different. This
 * is the only place the feed's media shape, crop and peek are set.
 *
 * Injected once, like VIDEO_PLAYER_STYLES, so one component can serve a page
 * that styles itself with a module and a page that styles itself with a
 * global string.
 */
export const MEDIA_CAROUSEL_STYLES = `
.varoom-media-carousel {
  /* Change these four to change the feed's media. The crop is the feed's
     rhythm; the peek is how much of the next slide shows, as a share of one
     slide. */
  --feed-media-ratio: 4 / 5;
  --feed-media-max-height: 62vh;
  --feed-slide-gap: 0px;
  --feed-slide-peek: 0;
  --feed-slide-width: 100%;
  /* What the stage leaves of the card's width. Client Home's 8px gutter is
     the default; Host Home sets its own content inset. */
  --feed-stage-inset: 8px;
  position: relative;
  width: calc(100% - var(--feed-stage-inset));
  overflow: hidden;
  touch-action: pan-y;
  user-select: none;
  -webkit-user-select: none;
}

/* One step is a slide plus the gutter, not the stage's width: once the next
   slide peeks, those are no longer the same distance. --active is the shown
   index and --drag the finger's offset, both set by the component. */
.varoom-media-slide-track {
  display: flex;
  gap: var(--feed-slide-gap);
  width: 100%;
  transition: transform .28s ease;
  transform: translateX(calc(-1 * var(--active, 0) * (var(--feed-slide-width) + var(--feed-slide-gap)) + var(--drag, 0px)));
}

/* The last slide has nothing after it, so its peek would be an empty strip.
   Park it against the stage's right edge and let the slide before it peek on
   the left instead: {peek}{photo} rather than {photo}{empty}. The shift is the
   stage's spare width, which is zero wherever nothing peeks. */
.varoom-media-carousel.at-end .varoom-media-slide-track {
  transform: translateX(calc(-1 * var(--active, 0) * (var(--feed-slide-width) + var(--feed-slide-gap)) + 100% - var(--feed-slide-width) + var(--drag, 0px)));
}

/* Each slide carries the crop and its own frame. One box around the stage
   would enclose the peek and the gutter along with the picture. */
.varoom-media-slide {
  position: relative;
  display: flex;
  flex: 0 0 var(--feed-slide-width);
  width: var(--feed-slide-width);
  align-items: center;
  justify-content: center;
  aspect-ratio: var(--feed-media-ratio);
  overflow: hidden;
  border-radius: 12px;
  background: transparent;
}

/* The frame follows each picture, not the stage: one box around the stage
   would enclose the peek and the gutter along with the photo. Host Home sets
   --feed-slide-border to its own line colour. */
.varoom-media-slide::after {
  position: absolute;
  z-index: 4;
  border: 1px solid var(--feed-slide-border, #777);
  border-radius: inherit;
  content: "";
  inset: 0;
  pointer-events: none;
}

.varoom-media-slide img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

/* Where there is a lightbox to open, every photo opens it, the peek included. */
.varoom-media-carousel.has-lightbox .varoom-media-slide img { cursor: zoom-in; }

/* The active photo opens the lightbox, so it is a button rather than an image
   with a click handler: it can be reached and operated from the keyboard. */
.varoom-media-open {
  display: block;
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  background: none;
  cursor: zoom-in;
}

/* A video takes one slide of the same stage as the photos. It is cropped to
   that stage like a photo when the crop costs a third or less of either
   dimension — every shape a phone records — and otherwise shown whole over an
   ambient wash of its own first frame, which the player draws. videoCropFits()
   in lib/discover/feedMedia.ts draws that line, for both feeds.

   The wash leaves little of this fill showing, and what does follows the
   theme, where the letterbox it replaces was black in both. */
.varoom-media-slide.is-video { background: var(--va-light, #f7f9f9); }
html[data-theme="dark"] .varoom-media-slide.is-video { background: #000; }

.varoom-media-slide.is-video > * {
  width: 100%;
  height: 100%;
  max-width: none;
  margin: 0;
  border-radius: inherit;
}

/* The player fills the slide exactly, so a video shown whole is centred in it
   and any letterbox is even on both sides. Host Home's own .card-video rule
   gives the player a fixed clamp height, which left the video off-centre in
   the slide; this is more specific, so the slide wins. */
.varoom-media-slide.is-video .varoom-video-player {
  width: 100%;
  height: 100%;
  background: transparent;
}

/* The fit travels as a variable rather than as a rule of its own: each page
   also styles the video inside its own card, and a variable set on the player
   cannot be out-ranked by a more specific selector further down. */
.varoom-media-slide.is-video .varoom-video-player.is-cover { --feed-video-fit: cover; }

/* The slide is a fixed 4:5 box, so a video shown whole has room around it:
   here the wash is what fills it. */
.varoom-media-slide.is-video .varoom-video-ambient { display: block; }

.varoom-media-slide.is-video .varoom-video-player > video {
  width: 100%;
  height: 100%;
  object-fit: var(--feed-video-fit, contain);
  background: transparent;
}

.varoom-media-skeleton {
  position: absolute;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--va-light, #f7f9f9);
  inset: 0;
}

.varoom-media-skeleton::after {
  flex: none;
  width: 36px;
  height: 36px;
  background: var(--varoom-spinner) center / contain no-repeat;
  animation: varoom-media-spin .8s steps(8) infinite;
  content: "";
}

html[data-theme="dark"] .varoom-media-skeleton { background: #000; }

@keyframes varoom-media-spin { to { transform: rotate(360deg); } }

.varoom-media-unavailable {
  position: relative;
  z-index: 2;
  display: grid;
  width: 100%;
  height: 100%;
  place-items: center;
  background: var(--va-light, #f7f9f9);
  color: var(--muted, #536471);
  font-size: .82rem;
}

html[data-theme="dark"] .varoom-media-unavailable { background: #000; }

/* Pinned inside the picture, not the stage: the stage runs on past it to show
   the peek, and the counter belongs to the slide it counts. */
.varoom-media-count {
  position: absolute;
  z-index: 3;
  top: .7rem;
  right: calc(100% - var(--feed-slide-width) + .7rem);
  color: #fff;
  font-size: .72rem;
  font-weight: 700;
  line-height: 1;
  /* The count sits plainly on the picture. A shadow rather than a block keeps
     it readable over a pale photo without putting a dark card on the media. */
  text-shadow: 0 1px 3px rgba(0, 0, 0, .55), 0 0 10px rgba(0, 0, 0, .35);
  pointer-events: none;
}

.varoom-media-carousel.at-end .varoom-media-count { right: .7rem; }

/* Centred on the picture for the same reason, and on the picture itself
   rather than on a block of their own. */
.varoom-media-dots {
  position: absolute;
  z-index: 3;
  bottom: .65rem;
  left: calc(var(--feed-slide-width) / 2);
  display: flex;
  min-height: 16px;
  align-items: center;
  justify-content: center;
  gap: .38rem;
  padding: .3rem .5rem;
  transform: translateX(-50%);
}

.varoom-media-carousel.at-end .varoom-media-dots { left: calc(100% - var(--feed-slide-width) / 2); }

.varoom-media-dots button {
  display: inline-block;
  width: 6px;
  height: 6px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--line, #d4d8da);
  box-shadow: 0 1px 3px rgba(0, 0, 0, .45);
  cursor: pointer;
  transition: transform .2s ease, background-color .2s ease;
}

.varoom-media-dots button[aria-current="true"] {
  background: var(--red, #c41e3a);
  transform: scale(1.2);
}

.varoom-media-arrow {
  position: absolute;
  z-index: 5;
  top: 50%;
  display: none;
  width: 34px;
  height: 34px;
  place-items: center;
  padding: 0;
  transform: translateY(-50%);
  border: 0;
  border-radius: 50%;
  background: rgba(255, 255, 255, .94);
  color: #0f1419;
  font-size: 1.7rem;
  line-height: 1;
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(0, 0, 0, .26);
  transition: background-color .18s ease, transform .18s ease;
}

.varoom-media-arrow:hover { background: #fff; transform: translateY(-50%) scale(1.06); }
.varoom-media-arrow.prev { left: .65rem; }
.varoom-media-arrow.next { right: .65rem; }

@media (hover: hover) and (pointer: fine) {
  .varoom-media-carousel:not(.single-media) .varoom-media-arrow { display: grid; }
}

/* 4:5 across the full column is taller than a laptop viewport, so one listing
   filled more than the screen. Cap the picture against the viewport rather
   than cropping harder: it keeps all of its detail and simply sits narrower,
   with the card's actions and the next listing still in view.

   The cap leaves the column part-empty, which is where the peek goes: it
   costs the picture nothing. Phones have no such slack, so they keep flush
   full-width slides and no peek. */
@media (min-width: 861px) {
  .varoom-media-carousel {
    --feed-slide-gap: 4px;
    --feed-slide-peek: 0.5;
    /* Never wider than the stage that clips it: on a tall, narrow window the
       cap alone comes out larger than the column, and nothing peeks. */
    --feed-slide-width: min(100%, calc(var(--feed-media-max-height) * var(--feed-media-ratio)));
    width: min(calc(100% - var(--feed-stage-inset)), calc(var(--feed-media-max-height) * var(--feed-media-ratio) * (1 + var(--feed-slide-peek)) + var(--feed-slide-gap)));
  }

  /* A lone slide has nothing to peek at: the stage stops at the picture rather
     than leaving an empty strip beside it. */
  .varoom-media-carousel.single-media {
    --feed-slide-gap: 0px;
    --feed-slide-peek: 0;
  }

  /* Centred in the peek, so the arrow points at the slide it brings in instead
     of sitting on the picture. On the last slide the peek is on the left, and
     the arrow that remains goes with it. Phones have no peek, so there the
     arrows stay inside the slide. */
  .varoom-media-carousel .varoom-media-arrow.next {
    right: max(.65rem, calc((100% - var(--feed-slide-width) - var(--feed-slide-gap) - 34px) / 2));
  }

  .varoom-media-carousel.at-end .varoom-media-arrow.prev {
    left: max(.65rem, calc((100% - var(--feed-slide-width) - var(--feed-slide-gap) - 34px) / 2));
  }
}

@media (prefers-reduced-motion: reduce) {
  .varoom-media-slide-track,
  .varoom-media-slide { transition: none; }
}
`;

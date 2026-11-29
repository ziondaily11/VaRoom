import React, { useEffect, useRef, useState } from 'react';

// The selfie with the ID: taken live with the device camera when the browser
// allows it; otherwise (no camera, permission refused) chosen as a photo,
// which on phones opens the front camera. The camera stops when the photo is
// taken, cancelled, or the page is left.

export default function SelfieCapture({ onPhoto }: { onPhoto: (file: File) => void }) {
  const video = useRef<HTMLVideoElement | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const [live, setLive] = useState(false);
  const [fallback, setFallback] = useState(false);

  const stop = () => {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    setLive(false);
  };
  useEffect(() => stop, []);

  const start = async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('No camera API');
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 } }, audio: false });
      setLive(true);
    } catch (error) {
      console.warn('Selfie camera unavailable; choosing a photo instead:', error);
      setFallback(true);
    }
  };
  useEffect(() => {
    if (live && video.current && stream.current) {
      video.current.srcObject = stream.current;
      void video.current.play().catch(() => undefined);
    }
  }, [live]);

  const take = () => {
    const element = video.current;
    if (!element || !element.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = element.videoWidth;
    canvas.height = element.videoHeight;
    canvas.getContext('2d')?.drawImage(element, 0, 0);
    canvas.toBlob((blob) => {
      if (blob) onPhoto(new File([blob], 'selfie.jpg', { type: 'image/jpeg', lastModified: Date.now() }));
      stop();
    }, 'image/jpeg', 0.9);
  };

  const pick = (
    <label className="verify-btn">
      Choose a photo
      <input type="file" accept="image/jpeg,image/png,image/webp" capture="user" onChange={(event) => { const file = event.target.files?.[0]; if (file) onPhoto(file); event.target.value = ''; }} />
    </label>
  );

  if (live) {
    return (
      <div className="verify-camera">
        <video ref={video} playsInline muted aria-label="Camera preview" />
        <div className="verify-camera-actions">
          <button type="button" className="verify-btn verify-btn--primary" onClick={take}>Take photo</button>
          <button type="button" className="verify-btn" onClick={stop}>Cancel</button>
        </div>
      </div>
    );
  }
  return fallback ? pick : <button type="button" className="verify-btn" onClick={() => { void start(); }}>Use camera</button>;
}

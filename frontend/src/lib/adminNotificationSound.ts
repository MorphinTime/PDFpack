/**
 * Synthesized Web Audio notification chime for admin alerts.
 * Zero external audio assets — works completely air-gapped.
 */

export type AdminAlertTone = 'user_request' | 'pin_reset_request' | 'test';

let sharedAudioCtx: AudioContext | null = null;
let unlockBound = false;

function getAudioContextClass(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as typeof window & { webkitAudioContext?: typeof AudioContext };
  return win.AudioContext || win.webkitAudioContext || null;
}

function getOrCreateContext(): AudioContext | null {
  const Ctor = getAudioContextClass();
  if (!Ctor) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    try {
      sharedAudioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

export function bindAdminAudioUnlock(): () => void {
  if (typeof window === 'undefined' || unlockBound) {
    return () => {};
  }
  unlockBound = true;
  const unlock = () => {
    const ctx = getOrCreateContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  };
  window.addEventListener('pointerdown', unlock, { passive: true, capture: true });
  window.addEventListener('keydown', unlock, { passive: true, capture: true });
  return () => {
    window.removeEventListener('pointerdown', unlock, { capture: true });
    window.removeEventListener('keydown', unlock, { capture: true });
    unlockBound = false;
  };
}

/**
 * Plays a calm, crisp two-note chime distinct by request type.
 * Silently no-ops if Web Audio is unavailable or blocked by autoplay policy.
 */
export function playAdminNotificationSound(tone: AdminAlertTone = 'user_request'): void {
  const ctx = getOrCreateContext();
  if (!ctx) return;

  const trigger = () => {
    const now = ctx.currentTime;
    const notes =
      tone === 'pin_reset_request'
        ? [523.25, 659.25, 783.99] // C5 -> E5 -> G5 (gentle triad for PIN reset)
        : tone === 'test'
          ? [587.33, 880] // D5 -> A5
          : [587.33, 880]; // D5 -> A5 (clean two-tone chime for access request)

    const step = tone === 'pin_reset_request' ? 0.09 : 0.11;
    const peakGain = 0.09;

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * step);

      const start = now + idx * step;
      const end = start + 0.36;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peakGain, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(end + 0.02);
    });
  };

  if (ctx.state === 'suspended') {
    void ctx
      .resume()
      .then(() => {
        if (ctx.state === 'running') trigger();
      })
      .catch(() => {});
    return;
  }

  try {
    trigger();
  } catch {
    // Ignore audio errors on restricted devices
  }
}

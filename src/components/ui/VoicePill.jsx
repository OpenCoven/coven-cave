'use client';

import { useEffect, useRef, useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import ArrowLeft01Icon from '@hugeicons/core-free-icons/ArrowLeft01Icon';
import Mic01Icon from '@hugeicons/core-free-icons/Mic01Icon';
import { requestMicrophoneStream } from '@/lib/voice/microphone-access';
import { MEDIA_EXT_BY_MIME, MAX_ATTACHMENT_MEDIA_BYTES } from '@/lib/chat-attachments';
import './VoicePill.css';

const MIC_BINS = [
  [1, 4],
  [4, 11],
  [11, 33]
];
const MIC_GAIN = 2.2;
const DT_MAX = 0.05;
const SLIDE_MIN = 4;
const WAVE_EVERY = 4;
const WAVE_MAX = 80;

const micLevel = (analyser, buf) => {
  analyser.getByteFrequencyData(buf);
  let total = 0;
  for (const [lo, hi] of MIC_BINS) {
    let s = 0;
    for (let i = lo; i < hi; i += 1) s += buf[i];
    total += s / ((hi - lo) * 255);
  }
  return (total / MIC_BINS.length) * MIC_GAIN;
};
const drawWave = (s, canvas, level, color, floor) => {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const rect = canvas.getBoundingClientRect();
  const W = Math.max(1, Math.round(rect.width * dpr));
  const H = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  s.acc = Math.max(s.acc, level);
  s.tick = (s.tick + 1) % WAVE_EVERY;
  if (s.tick === 0) {
    s.hist.push(s.acc);
    s.acc = 0;
    if (s.hist.length > WAVE_MAX) s.hist.shift();
  }
  const bw = 2 * dpr;
  const step = 3 * dpr;
  const shift = (s.tick / WAVE_EVERY) * step;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = color;
  for (let i = 0; i < s.hist.length; i += 1) {
    const v = s.hist[s.hist.length - 1 - i];
    const x = W - (i + 1) * step - shift;
    if (x + bw < 0) break;
    const h = Math.max(bw, (floor + (1 - floor) * v) * H);
    const t = Math.min(1, Math.max(0, (x + bw / 2) / (W * 0.55)));
    const fade = t * t * (3 - 2 * t);
    ctx.globalAlpha = (0.35 + 0.65 * v) * fade;
    ctx.beginPath();
    ctx.roundRect(x, (H - h) / 2, bw, h, bw / 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
};
const clock = ms => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

async function capture(session, onReady, onError, onFile) {
  try {
    const Recorder = window.MediaRecorder;
    const mime = ['audio/webm', 'audio/mp4', 'audio/ogg'].find(type => Recorder?.isTypeSupported(type));
    if (!mime) throw new Error('Voice messages are unavailable in this browser.');
    const stream = await requestMicrophoneStream();
    if (session.ended) { stream.getTracks().forEach(track => track.stop()); return; }
    session.stream = stream;
    const recorder = new Recorder(stream, { mimeType: mime });
    session.recorder = recorder;
    const chunks = [];
    let bytes = 0;
    recorder.ondataavailable = ({ data }) => {
      if (!data.size || session.discard) return;
      bytes += data.size;
      if (bytes > MAX_ATTACHMENT_MEDIA_BYTES) {
        session.discard = true;
        onError('Voice message is too large. Try a shorter recording.');
      } else chunks.push(data);
    };
    recorder.onstop = () => {
      if (!session.ended) onError('Microphone disconnected. Record the message again.');
      if (!session.discard && chunks.length) {
        onFile(new File(chunks, 'Voice message.' + MEDIA_EXT_BY_MIME[mime], { type: mime }));
      }
    };
    recorder.onerror = () => onError('Recording stopped unexpectedly. Try again.');
    recorder.start(500);
    onReady();
    // The waveform taps the same stream as the recording. A missing meter
    // still leaves a playable message and an elapsed timer.
    if (window.AudioContext) {
      try {
        session.ctx = new AudioContext();
        const analyser = session.ctx.createAnalyser();
        analyser.fftSize = 256;
        session.ctx.createMediaStreamSource(stream).connect(analyser);
        session.analyser = analyser;
        session.buf = new Uint8Array(analyser.frequencyBinCount);
        void session.ctx.resume().catch(() => {});
      } catch { /* Recording is already active. */ }
    }
  } catch (error) {
    if (!session.ended) onError(error.hint || error.message || 'Could not record. Check microphone access.');
  }
}

export default function VoicePill({
  accentColor = 'var(--text-primary)',
  iconColor = 'var(--text-secondary)',
  background = 'var(--bg-raised)',
  size = 28,
  shape = 'pill',
  reach = 8,
  showTime = true,
  waveform = true,
  slideToCancel = true,
  cancelDistance = 64,
  attack = 40,
  release = 240,
  sensitivity = 1,
  floor = 0.1,
  openDuration = 200,
  pressScale = 0.95,
  mode = 'auto',
  holdAfter = 300,
  disabled = false,
  ariaLabel = 'Record voice message',
  onFile,
  onError,
  className = ''
}) {
  const [listening, setListening] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [input, setInput] = useState('pointer');
  const mounted = useRef(true);
  const timeRef = useRef(null);
  const rootRef = useRef(null);
  const waveRef = useRef(null);
  const st = useRef({
    listening: false,
    pointerId: null,
    ownPress: false,
    downX: 0,
    sliding: false,
    hist: [],
    tick: 0,
    acc: 0,
    downAt: 0,
    startedAt: 0,
    raf: 0,
    last: 0,
    env: 0,
    audio: null
  });
  const cfg = useRef({});
  cfg.current = {
    attack,
    release,
    sensitivity,
    floor,
    mode,
    holdAfter,
    showTime,
    waveform,
    slideToCancel,
    cancelDistance,
    accentColor,
    onFile,
    onError
  };

  const frame = now => {
    const s = st.current;
    const c = cfg.current;
    const dt = Math.min((now - s.last) / 1000, DT_MAX);
    s.last = now;
    let target = 0;
    if (s.listening) {
      if (s.audio?.analyser) target = micLevel(s.audio.analyser, s.audio.buf);

    }
    target = Math.min(1, target * c.sensitivity);
    const tau = Math.max(1, target > s.env ? c.attack : c.release) / 1000;
    s.env += (target - s.env) * (1 - Math.exp(-dt / tau));
    if (s.listening && c.showTime && timeRef.current) {
      const text = clock(now - s.startedAt);
      if (timeRef.current.textContent !== text) timeRef.current.textContent = text;
    }
    if (s.listening && c.waveform && !s.reduced && waveRef.current) drawWave(s, waveRef.current, s.env, s.ink, c.floor);
    s.raf = s.listening ? requestAnimationFrame(frame) : 0;
  };

  const begin = kind => {
    const s = st.current;
    if (s.listening || disabled) return;
    s.listening = true;
    s.hist = [];
    s.tick = 0;
    s.acc = 0;
    s.env = 0;
    s.startedAt = performance.now();
    s.last = s.startedAt;
    if (timeRef.current) timeRef.current.textContent = '0:00';
    setInput(kind);
    const session = { ended: false, discard: false };
    s.audio = session;
    void capture(session, () => {
      s.startedAt = performance.now();
      s.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      s.ink = getComputedStyle(rootRef.current).getPropertyValue('color');
      setListening(true);
      if (!s.raf) s.raf = requestAnimationFrame(frame);
    }, message => {
      if (mounted.current) cfg.current.onError(message);
      if (s.audio === session) end('error');
    }, file => { if (mounted.current) cfg.current.onFile(file); });
  };
  const end = reason => {
    const s = st.current;
    if (!s.listening) return;
    const session = s.audio;
    s.listening = false;
    s.audio = null;
    session.ended = true;
    session.discard = !['release', 'tap', 'key'].includes(reason);
    if (session.recorder?.state === 'recording') session.recorder.stop();
    session.stream?.getTracks().forEach(track => track.stop());
    if (session.ctx) void session.ctx.close().catch(() => {});
    cancelAnimationFrame(s.raf);
    s.raf = 0;
    s.pointerId = null;
    settleSlide();
    if (mounted.current) {
      setListening(false);
      setPressed(false);
    }
  };

  const settleSlide = () => {
    const s = st.current;
    const root = rootRef.current;
    s.sliding = false;
    if (!root) return;
    delete root.dataset.sliding;
    root.style.setProperty('--vp-slide', '0px');
    root.style.setProperty('--vp-cancel', '0');
  };
  const onPointerMove = e => {
    const s = st.current;
    const c = cfg.current;
    const root = rootRef.current;
    if (!root || s.pointerId !== e.pointerId || !c.slideToCancel || !s.listening || !s.ownPress) return;
    const dx = e.clientX - s.downX;
    if (!s.sliding && dx > -SLIDE_MIN) return;
    s.sliding = true;
    root.dataset.sliding = '';
    const pull = Math.min(c.cancelDistance + 24, Math.max(0, -dx));
    root.style.setProperty('--vp-slide', `${-pull}px`);
    const progress = Math.min(1, pull / c.cancelDistance);
    root.style.setProperty('--vp-cancel', progress.toFixed(3));
    if (progress >= 1) {
      settleSlide();
      end('cancel');
    }
  };
  const onPointerDown = e => {
    const s = st.current;
    if (disabled || e.button !== 0 || !e.isPrimary || s.pointerId !== null) return;
    s.pointerId = e.pointerId;
    s.downX = e.clientX;
    s.downAt = performance.now();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    setPressed(true);
    s.ownPress = !s.listening;
    if (!s.listening) begin('pointer');
  };
  const onPointerUp = e => {
    const s = st.current;
    const c = cfg.current;
    if (e.pointerId !== s.pointerId) return;
    s.pointerId = null;
    setPressed(false);
    if (s.sliding) settleSlide();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    if (!s.listening) return;
    const held = performance.now() - s.downAt;
    const isHold = c.mode === 'hold' || (c.mode === 'auto' && held >= c.holdAfter);
    if (s.ownPress) {
      if (isHold) end('release');
    } else {
      end(held < c.holdAfter ? 'tap' : 'release');
    }
  };
  const onKeyDown = e => {
    if (e.key === 'Escape' && st.current.listening) {
      e.stopPropagation();
      end('escape');
      return;
    }
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      e.preventDefault();
      if (st.current.listening) end('key');
      else begin('key');
    }
  };
  const onClick = e => {
    if (e.detail === 0 && st.current.pointerId === null && !e.nativeEvent.pointerType) {
      if (st.current.listening) end('key');
      else begin('key');
    }
  };

  useEffect(() => {

    const stop = () => end('blur');
    const onVis = () => {
      if (document.hidden) stop();
    };
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('blur', stop);
      document.removeEventListener('visibilitychange', onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (disabled) end('disabled');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      end('unmount');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const radius = shape === 'rounded' ? Math.round(size * 0.29) : size / 2;
  const hit = Math.max(0, Math.min(10, (44 - size) / 2));
  const timeSize = Math.max(10, Math.round(size * 0.36));
  const clockW = showTime ? Math.round(timeSize * 2.5) + 4 : 0;
  const waveW = waveform ? Math.round(size * 1.9) : 0;
  const extra = clockW + waveW;

  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={listening ? 'Finish voice message' : ariaLabel}
      title={listening ? 'Finish recording · Escape to discard' : 'Record voice message · tap or hold'}
      aria-pressed={listening}
      className={`voice-pill${className ? ` ${className}` : ''}`}
      data-state={listening ? 'listening' : 'idle'}
      data-pressed={pressed ? '' : undefined}
      data-input={input}
      data-time={showTime ? '' : undefined}
      ref={rootRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => end('cancel')}
      onLostPointerCapture={e => { if (st.current.pointerId === e.pointerId) end('cancel'); }}
      onKeyDown={onKeyDown}
      onClick={onClick}
      onContextMenu={e => e.preventDefault()}
      style={{
        '--vp-accent': accentColor,
        '--vp-icon': iconColor,
        '--vp-bg': background,
        '--vp-size': `${size}px`,
        '--vp-radius': `${radius}px`,
        '--vp-reach': `${reach}px`,
        '--vp-extra': `${extra}px`,
        '--vp-clock-w': `${clockW}px`,
        '--vp-wave-w': `${waveW}px`,
        '--vp-stop': `${Math.round(size * 0.32)}px`,
        '--vp-icon-size': `${Math.round(size * 0.54)}px`,
        '--vp-time-size': `${timeSize}px`,
        '--vp-open': `${openDuration}ms`,
        '--vp-press': pressScale,
        '--vp-hit': `${hit}px`
      }}
    >
      <span className="voice-pill__capsule" aria-hidden="true" />
      {waveform ? <canvas ref={waveRef} className="voice-pill__wave" aria-hidden="true" /> : null}
      {slideToCancel ? (
        <span className="voice-pill__cancel" aria-hidden="true">
          <HugeiconsIcon icon={ArrowLeft01Icon} size={12} strokeWidth={2.2} />
          <span>Cancel</span>
        </span>
      ) : null}
      {showTime ? (
        <span ref={timeRef} className="voice-pill__time" aria-hidden="true">
          0:00
        </span>
      ) : null}
      <span className="voice-pill__glyph">
        <span className="voice-pill__mic">
          <HugeiconsIcon icon={Mic01Icon} size={Math.round(size * 0.54)} strokeWidth={2} />
        </span>
        <span className="voice-pill__stop" aria-hidden="true" />
      </span>
    </button>
  );
}

"use client";

import { useCallback, useEffect, useRef } from "react";
import dynamic from "next/dynamic";

const Strands = dynamic(() => import("./ui/Strands"), { ssr: false });

export function VoiceStrands({ stream, muted, speaking }) {
  const meter = useRef(null);
  useEffect(() => {
    if (!stream?.getAudioTracks().length || !window.AudioContext) return;
    let context;
    try {
      context = new AudioContext();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      meter.current = { analyser, samples: new Float32Array(analyser.fftSize) };
    } catch {
      // The active call can continue when the optional visual meter is unavailable.
    }
    return () => {
      meter.current = null;
      if (context && context.state !== "closed") void context.close().catch(() => {});
    };
  }, [stream]);
  const readLevel = useCallback(() => {
    if (speaking) return undefined;
    if (muted || !meter.current) return 0;
    const { analyser, samples } = meter.current;
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    return Math.min(1, Math.sqrt(sum / samples.length) * 5);
  }, [muted, speaking]);
  return <div className="voice-call-strands" aria-hidden="true">
    <Strands readLevel={readLevel} listening={speaking} energy={0.08}
      interactive={false} clickPulse={false} maxDevicePixelRatio={1.5} />
  </div>;
}


export function DictationStrands() {
  return <span className="composer-dictation-strands" aria-hidden="true">
    <Strands glass={false} listening energy={0.15} interactive={false} clickPulse={false} />
  </span>;
}

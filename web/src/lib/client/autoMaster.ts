"use client";

import { clipStart, clipsOf } from "./clipEdit";
import { renderMixdown } from "./mixdown";
import { masterToTarget, type LoudnessTarget } from "./mixEngineer";
import { useStudioStore } from "./studioStore";

/** The stretch mastering listens to: the vocal's first chorus, else the middle of the song — 20 seconds of its loudest part. */
function masterSpan() {
  const { lanes, duration } = useStudioStore.getState();
  const length = Math.min(20, Math.max(4, duration));
  const choruses = lanes
    .filter((l) => l.kind === "vocals" && !l.muted)
    .flatMap((l) => clipsOf(l).filter((c) => /chorus/i.test(c.label ?? "") && !c.muted).map((c) => clipStart(l, c)));
  const at = choruses.length ? Math.min(...choruses) : duration * 0.45;
  const start = Math.max(0, Math.min(at, duration - length));
  return { start, end: start + length };
}

/** The master's settings for `target`, found by rendering the loudest part of the mix as it is now and measuring it (see masterToTarget). Changes nothing. */
export function measureMaster(target: LoudnessTarget) {
  const span = masterSpan();
  return masterToTarget(async (master) => {
    const buffer = await renderMixdown({ span, master, tailSeconds: 0 });
    return { channels: Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)), rate: buffer.sampleRate };
  }, target);
}

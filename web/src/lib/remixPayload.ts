import { z } from "zod";
import { STEM_KINDS } from "@/lib/stemKinds";
import { MAX_AUTOMATION_POINTS } from "@/lib/client/automationPatterns";

// What the Studio sends to save a remix — new (POST api/remixes) or over
// the one it is (PUT api/remixes/[id]): its lanes and its mix settings.

// The lane effect rack and the project mix settings are stored as JSON
// blobs (remix_lanes.settings_json / remixes.project_json) rather than a
// column per knob. They're validated loosely on purpose: an older remix
// saved before a control existed just falls back to that control's
// default when the Studio loads it.
const pointsSchema = z.array(z.object({ t: z.number().min(0).max(4 * 3600), v: z.number().min(0).max(1) })).max(MAX_AUTOMATION_POINTS);

export const laneSettingsSchema = z
  .object({
    fx: z.record(z.string(), z.union([z.number(), z.boolean(), z.string()])).optional(),
    bpm: z.number().positive().max(400).nullable().optional(),
    key: z
      .object({ tonic: z.number().int().min(0).max(11), mode: z.enum(["major", "minor"]) })
      .nullable()
      .optional(),
    // A lane arranged into phrases (see LaneClip in the Studio store).
    clips: z
      .array(
        z.object({
          from: z.number().min(0),
          to: z.number().min(0),
          at: z.number().min(0),
          stretch: z.number().min(0.25).max(4).optional(),
          reverse: z.boolean().optional(),
          label: z.string().max(40).optional(),
          gain: z.number().min(0).max(4).optional(),
          muted: z.boolean().optional(),
          fadeIn: z.number().min(0).max(600).optional(),
          fadeOut: z.number().min(0).max(600).optional(),
        })
      )
      .max(2000)
      .nullable()
      .optional(),
    xfade: z.enum(["a", "b"]).nullable().optional(),
    name: z.string().max(40).optional(),
    automation: z
      .object({ volume: pointsSchema.optional(), filter: pointsSchema.optional() })
      .optional(),
  })
  .default({});

export const laneSchema = z.object({
  stemId: z.string(),
  volume: z.number().min(0).max(1.5).default(1),
  muted: z.boolean().default(false),
  offsetSeconds: z.number().min(0).max(3600).default(0),
  pitchSemitones: z.number().min(-24).max(24).default(0),
  tempoRatio: z.number().min(0.25).max(4).default(1),
  settings: laneSettingsSchema,
});

export const projectSchema = z
  .object({
    projectBpm: z.number().min(20).max(300).default(120),
    masterVolume: z.number().min(0).max(1.5).default(1),
    loopEnabled: z.boolean().default(false),
    loopStart: z.number().min(0).default(0),
    loopEnd: z.number().min(0).default(0),
    markers: z
      .array(
        z.object({
          id: z.string().max(64),
          label: z.string().max(40),
          start: z.number().min(0),
          end: z.number().min(0),
        })
      )
      .max(50)
      .default([]),
    crossfader: z.number().min(0).max(1).default(0.5),
    pads: z
      .array(
        z.object({
          id: z.string().max(64),
          stemId: z.string().max(64),
          kind: z.enum(STEM_KINDS),
          label: z.string().max(40),
          from: z.number().min(0),
          to: z.number().min(0),
          tempoRatio: z.number().min(0.25).max(4),
          pitchSemitones: z.number().min(-24).max(24),
          reverse: z.boolean().optional(),
        })
      )
      .max(16)
      .default([]),
    master: z
      .object({ low: z.number().min(-6).max(6), high: z.number().min(-6).max(6), glue: z.number().min(0).max(1) })
      .optional(),
  })
  .default({
    projectBpm: 120,
    masterVolume: 1,
    loopEnabled: false,
    loopStart: 0,
    loopEnd: 0,
    markers: [],
    crossfader: 0.5,
    pads: [],
  });

export const createSchema = z.object({
  title: z.string().min(1).max(100),
  published: z.boolean().default(false),
  lanes: z.array(laneSchema).min(1, "Add at least one stem to save a remix"),
  project: projectSchema,
  /** The remix this one was made from (opened in the Studio and changed). */
  parentId: z.string().max(64).nullable().optional(),
  /** Entered into a challenge. */
  challengeId: z.string().max(64).nullable().optional(),
  tags: z.array(z.string().max(40)).max(20).default([]),
});

/** Saving over a remix: what it is now, whole. Credits (where it came from, a challenge) stay as they were. */
export const replaceSchema = createSchema.omit({ parentId: true, challengeId: true });

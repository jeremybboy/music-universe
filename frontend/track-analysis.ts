export type DrumPart = 'kick' | 'snare' | 'hihat' | 'cymbals' | 'percussion';
export type Stem = 'drums' | 'bass' | 'other' | 'vocals' | DrumPart;
export type Channel = 'mix' | Stem;
export type StemWaveform = { duration: number; lows: number[]; highs: number[] };
export type AnalysisModelId = 'beat_this' | 'demucs' | 'basic_pitch' | 'clap2';
export type AnalysisModelStatus = {
  state: 'waiting' | 'running' | 'complete' | 'partial' | 'skipped' | 'failed' | 'insufficient_signal' | 'cancelled' | 'interrupted';
  model?: string; checkpoint_bytes?: number; processed?: number; total?: number; scored?: number;
  prompts?: number; passes?: number; failed_passes?: number; wall_s?: number; error?: string;
};
export type DrumSplitStatus = {
  installed: boolean; running: boolean; ready: boolean; cancelled: boolean; percent: number; stage: string;
  checkpoint_bytes?: number; processed?: number; total?: number; elapsed_s?: number; wall_s?: number;
  startup_s?: number; peak_rss_mib?: number; error?: string;
};
export type TrackStatus = {
  connected: boolean; source?: string; id?: string; running: boolean; percent: number; stage: string;
  available: Channel[]; usesOriginal: boolean; selected: Stem[]; playing: boolean; position: number; duration: number;
  reportReady?: boolean; error?: string;
  models?: Record<AnalysisModelId, AnalysisModelStatus>; drumSplit?: DrumSplitStatus;
  stemLevels: Partial<Record<Stem, number>>;
};

type NativeHandler = { postMessage: (request: Record<string, unknown>) => Promise<unknown> };
const handler = (window as Window & { webkit?: { messageHandlers?: { trackAnalysis?: NativeHandler } } })
  .webkit?.messageHandlers?.trackAnalysis;

export const hasLocalAnalyst = Boolean(handler && window.location.protocol === 'file:');

export async function analysisAction<T = TrackStatus>(action: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!hasLocalAnalyst || !handler) throw new Error('Track analysis runs in the standalone Mac app.');
  return await handler.postMessage({ ...args, action }) as T;
}

export const stopTrackAudio = () => hasLocalAnalyst ? analysisAction('pause').catch(() => {}) : Promise.resolve();

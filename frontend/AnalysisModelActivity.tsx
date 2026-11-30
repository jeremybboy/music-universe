import type { AnalysisModelId, AnalysisModelStatus, DrumSplitStatus } from './track-analysis.ts';

const stateLabels: Record<AnalysisModelStatus['state'], string> = {
  waiting: 'Waiting',
  running: 'Running',
  complete: 'Complete',
  partial: 'Partial',
  skipped: 'Setup needed',
  failed: 'Failed',
  insufficient_signal: 'Insufficient signal',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
};

const modelRows = [
  ['beat_this', 'Beat This!', 'Beats and downbeats · Up to 24 s'],
  ['demucs', 'Demucs htdemucs', 'Four-stem separation · Full recording'],
  ['basic_pitch', 'Spotify Basic Pitch', 'Note candidates · Up to 24 s'],
  ['clap2', 'LAION CLAP2', 'Song description · Excerpts across the recording'],
] as const;

function memory(mib: number) {
  if (mib < 1) return (mib * 1024).toFixed(1) + ' KiB';
  return mib < 1024 ? mib.toFixed(1) + ' MiB' : (mib / 1024).toFixed(2) + ' GiB';
}

function elapsed(seconds: number) {
  if (seconds < 60) return seconds.toFixed(1) + ' s';
  return Math.floor(seconds / 60) + ' min ' + Math.floor(seconds % 60) + ' s';
}

export function AnalysisModelActivity({ models, drums, analysisRunning, hasDrums }: {
  models?: Record<AnalysisModelId, AnalysisModelStatus>;
  drums?: DrumSplitStatus; analysisRunning: boolean; hasDrums: boolean;
}) {
  return <aside className="model-activity" aria-labelledby="model-activity-heading">
    <div className="model-heading">
      <h3 id="model-activity-heading">Model activity</h3>
      <span className="model-context">Local CPU</span>
    </div>
    {models && modelRows.map(([id, title, purpose]) =>
      <ModelActivity key={id} id={id} title={title} purpose={purpose} status={models[id]} />)}
    {drums && <DrumActivity status={drums} analysisRunning={analysisRunning} hasDrums={hasDrums} />}
  </aside>;
}

function ModelActivity({ id, title, purpose, status }: {
  id: AnalysisModelId; title: string; purpose: string; status: AnalysisModelStatus;
}) {
  const heading = 'model-activity-' + id;
  const metrics = [
    status.model,
    status.checkpoint_bytes !== undefined && memory(status.checkpoint_bytes / 1024 ** 2) + ' checkpoint',
    status.wall_s !== undefined && elapsed(status.wall_s) + ' processing',
  ].filter(Boolean).join(' · ');
  return <section className="model-entry" aria-labelledby={heading}>
    <div className="model-heading">
      <h4 id={heading}>{title}</h4>
      <span className="model-state" data-running={status.state === 'running'} role="status">{stateLabels[status.state]}</span>
    </div>
    <p className="model-context">{purpose}</p>
    {id === 'clap2' && status.state === 'running' &&
      <progress aria-label="CLAP2 excerpts processed" max={status.total} value={status.total ? status.processed : undefined} />}
    {status.total !== undefined && <p>
      {status.processed ?? 0} / {status.total} excerpts processed
      {status.scored !== undefined && status.scored !== status.processed && <> · {status.scored} scored</>}
      {status.prompts !== undefined && <> · {status.prompts} descriptions</>}
    </p>}
    {status.passes !== undefined && <p>
      {status.passes} {status.passes === 1 ? 'pass' : 'passes'} processed
      {Boolean(status.failed_passes) && <> · {status.failed_passes} failed</>}
    </p>}
    {metrics && <p className="model-metrics">{metrics}</p>}
    {status.error && <p role="alert" className="model-error">{status.error}</p>}
  </section>;
}

function DrumActivity({ status, analysisRunning, hasDrums }: {
  status: DrumSplitStatus; analysisRunning: boolean; hasDrums: boolean;
}) {
  let label = 'Ready to split';
  if (status.ready) label = 'Complete';
  else if (status.cancelled) label = status.running ? 'Cancelling' : 'Cancelled';
  else if (status.error) label = 'Failed';
  else if (status.running) label = 'Running';
  else if (!status.installed) label = 'Setup needed';
  else if (!hasDrums) label = analysisRunning ? 'Waiting for Demucs' : 'Drum stem unavailable';
  else if (analysisRunning) label = 'Waiting for analysis';

  return <section className="model-entry" aria-labelledby="mdx-activity-heading">
    <div className="model-heading">
      <h4 id="mdx-activity-heading">MDX23C DrumSep</h4>
      <span className="model-state" data-running={status.running} role="status">{label}</span>
    </div>
    <p className="model-context">Demucs drums → drum parts · 6-stem model</p>
    {label === 'Setup needed' && <p>Install MDX23C in the Audio Analyst workspace to split drums.</p>}
    {status.running && <>
      <progress max={100} value={status.percent} aria-label="Drum split progress" />
      <p>{status.stage} · {status.percent}%
        {status.elapsed_s !== undefined && <> · {elapsed(status.elapsed_s)} elapsed</>}
      </p>
    </>}
    {status.processed !== undefined && status.total !== undefined &&
      <p>{status.processed} / {status.total} windows processed</p>}
    <p className="model-metrics">{[
      status.checkpoint_bytes !== undefined && memory(status.checkpoint_bytes / 1024 ** 2) + ' checkpoint',
      status.wall_s !== undefined && elapsed(status.wall_s) + ' split',
      status.startup_s !== undefined && elapsed(status.startup_s) + ' startup',
      status.peak_rss_mib !== undefined && memory(status.peak_rss_mib) + ' peak RAM',
    ].filter(Boolean).join(' · ')}</p>
    {status.error && <p role="alert" className="model-error">{status.error}</p>}
  </section>;
}

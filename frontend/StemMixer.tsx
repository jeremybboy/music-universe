import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { analysisAction, type Stem, type StemWaveform, type TrackStatus } from './track-analysis.ts';

export const stems = [
  ['drums', 'Drums'], ['bass', 'Bass'], ['other', 'Accompaniment'], ['vocals', 'Vocals'],
] as const;

const drumParts = [
  ['kick', 'Kick'], ['snare', 'Snare'], ['hihat', 'Hi-hat'], ['cymbals', 'Cymbals'],
  ['percussion', 'Percussion remainder'],
] as const;

function clock(time: number) {
  return Math.floor(time / 60) + ':' + String(Math.floor(time % 60)).padStart(2, '0');
}

function waveformPath(waveform: StemWaveform, duration: number) {
  const { lows, highs } = waveform;
  const peak = Math.max(.001, ...highs, ...lows.map(low => -low));
  const width = 1024 * waveform.duration / duration;
  const x = (index: number) => (width * index / Math.max(1, lows.length - 1)).toFixed(2);
  const point = (value: number, index: number) => x(index) + ',' + (16 - 14 * value / peak).toFixed(2);
  return 'M' + highs.map(point).concat(lows.map(point).reverse()).join('L') + 'Z';
}

function StemRow({ name, label, selected, audible, available, busy, waveform, placeholder, duration, level, onToggle, onSeek, onLevel, children }: {
  name: Stem; label: string; selected: boolean | 'mixed'; audible: boolean; available: boolean; busy: boolean; waveform?: StemWaveform | null;
  placeholder: string; duration: number; level?: number; onToggle: () => void; onSeek: (seconds: number) => void;
  onLevel: (level: number) => void; children?: ReactNode;
}) {
  const path = useMemo(() => waveform && duration > 0 ? waveformPath(waveform, duration) : '', [waveform, duration]);
  function seek(event: MouseEvent<HTMLButtonElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const fraction = event.detail === 0 ? .5 : (event.clientX - bounds.left) / bounds.width;
    onSeek(duration * Math.max(0, Math.min(1, fraction)));
  }

  return <div className="stem-row" data-stem={name} data-audible={audible}>
    <div className="stem-label"><span>{label}</span>{children}</div>
    {path ? <button type="button" className="stem-wave" aria-label={'Seek on ' + label + ' waveform'} disabled={busy} onClick={seek}>
      <svg viewBox="0 0 1024 32" preserveAspectRatio="none" aria-hidden="true"><path d={path} /></svg>
    </button> : <div className="stem-wave-placeholder">{placeholder}</div>}
    <button type="button" className="destination-action stem-toggle" aria-label={label} aria-pressed={selected}
      disabled={busy || !available} onClick={onToggle}>
      {selected === 'mixed' ? 'Mixed' : selected ? 'On' : 'Off'}
    </button>
    {level !== undefined && <label className="stem-level">
      <span>Level</span>
      <input type="range" aria-label={label + ' level'} min={0} max={100} value={Math.round(level * 100)}
        onChange={event => onLevel(event.currentTarget.valueAsNumber / 100)} />
      <output>{Math.round(level * 100)}%</output>
    </label>}
  </div>;
}

export function StemMixer({ status, busy, onAction, onPlayback, onError }: {
  status: TrackStatus; busy: boolean; onAction: (action: string, args?: Record<string, unknown>) => void;
  onPlayback: () => void; onError: (message: string) => void;
}) {
  const [openDrums, setOpenDrums] = useState(false);
  const [showLevels, setShowLevels] = useState(false);
  const [levels, setLevels] = useState<Partial<Record<Stem, number>>>({});
  const [waveforms, setWaveforms] = useState<Partial<Record<Stem, StemWaveform | null>>>({});
  const requested = useRef(new Set<Stem>());
  const availableStems = status.available.filter((name): name is Stem => name !== 'mix').join(',');
  const id = status.id;
  useEffect(() => {
    if (!id || !availableStems) return;
    for (const stem of availableStems.split(',') as Stem[]) {
      if (requested.current.has(stem)) continue;
      requested.current.add(stem);
      const store = (waveform: StemWaveform | null) => setWaveforms(previous => ({ ...previous, [stem]: waveform }));
      void analysisAction<StemWaveform | null>('waveform', { id, stem }).then(store, () => store(null));
    }
  }, [id, availableStems]);

  const split = status.drumSplit;
  const hasDrums = status.available.includes('drums');
  const allDrums = status.selected.includes('drums');
  const selectedParts = drumParts.filter(([name]) => status.selected.includes(name)).length;
  const drumSelection = allDrums || selectedParts === drumParts.length ? true : selectedParts ? 'mixed' : false;
  const percent = status.duration > 0 ? status.position / status.duration * 100 : 0;
  const seek = (seconds: number) => onAction('seek', { seconds });
  const levelFor = (stem: Stem) => levels[stem] ?? status.stemLevels[stem] ?? 1;

  function row(name: Stem, label: string) {
    const isPart = drumParts.some(([part]) => part === name);
    const selected = name === 'drums' ? drumSelection : (isPart && allDrums) || status.selected.includes(name);
    const audible = !status.usesOriginal && Boolean(selected) && levelFor(name) > 0 && (!isPart || levelFor('drums') > 0);
    const available = status.available.includes(name);
    const waveform = waveforms[name];
    const placeholder = available ? (waveform === null ? 'Waveform unavailable' : 'Loading waveform…') :
      status.running ? 'Preparing stem…' : 'Unavailable';
    return <StemRow key={name} name={name} label={label} waveform={waveform} placeholder={placeholder}
      selected={selected} audible={audible} available={available} busy={busy}
      duration={status.duration} level={showLevels && available ? levelFor(name) : undefined}
      onToggle={() => onAction('toggleStem', { stem: name })} onSeek={seek}
      onLevel={level => {
        setLevels(previous => ({ ...previous, [name]: level }));
        void analysisAction('stemLevel', { id, stem: name, level }).catch(error => onError(String(error)));
      }}>
      {name === 'drums' && split?.ready && <button type="button" className="destination-action stem-disclosure"
        aria-label="Drum parts" aria-expanded={openDrums} aria-controls="stem-drum-parts"
        onClick={() => setOpenDrums(open => !open)}>{openDrums ? '▾' : '▸'}</button>}
    </StemRow>;
  }

  return <div className="track-mixer" style={{ '--stem-position': percent + '%' } as CSSProperties}>
    <div className="track-actions track-modes" role="group" aria-label="Recording playback">
      <button type="button" className="destination-action"
        disabled={busy || !status.available.includes('mix') || (!status.usesOriginal && !status.selected.length)}
        onClick={onPlayback}>{status.playing ? 'Pause recording' : 'Play recording'}</button>
      <button type="button" className="destination-action" aria-pressed={status.usesOriginal}
        disabled={busy || !status.available.includes('mix')} onClick={() => onAction('selectOriginal')}>Original</button>
      <button type="button" className="destination-action" aria-pressed={!status.usesOriginal}
        disabled={busy || !status.selected.length} onClick={() => onAction('selectStems')}>Stem mix</button>
      <button type="button" className="destination-action stem-level-toggle" aria-pressed={showLevels}
        onClick={() => setShowLevels(show => !show)}>Levels</button>
    </div>
    <div role="group" aria-label="Stem groups to play together">
      {row('drums', 'Drums')}
      {split?.ready && <div className="stem-drum-parts" id="stem-drum-parts" role="group" aria-label="Drum parts" hidden={!openDrums}>
        {openDrums && drumParts.map(([name, label]) => row(name, label))}
      </div>}
      {stems.slice(1).map(([name, label]) => row(name, label))}
    </div>
    {hasDrums && split && !split.ready && <div className="track-drum-split">
      <button type="button" className="destination-action"
        disabled={busy || status.running || (split.running ? split.cancelled : !split.installed)}
        onClick={() => onAction(split.running ? 'cancelDrumSplit' : 'splitDrums')}>
        {split.running ? 'Cancel drum split' : 'Split Drums'}
      </button>
    </div>}
    {status.duration > 0 && <div className="track-seek">
      <span>{clock(status.position)}</span>
      <input type="range" min={0} max={status.duration} step={.01} value={status.position}
        aria-label="Recording position" aria-valuetext={clock(status.position) + ' of ' + clock(status.duration)}
        onChange={event => seek(event.currentTarget.valueAsNumber)} />
      <span>{clock(status.duration)}</span>
    </div>}
  </div>;
}

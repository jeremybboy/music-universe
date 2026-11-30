"""Run the installed Audio Analyst and retain full-length audition files locally."""
import json
import subprocess
import sys
from pathlib import Path

from music_profile import describe

workspace, source, output = map(Path, sys.argv[1:4])
tools = workspace / "work/audio-analyst"
sys.path.insert(0, str(workspace / "outputs/audio-analyst"))

steps = ("Decode the full track", "Tempo and beats", "Key", "Separate the full track",
         "Candidate notes", "Timbre", "Compare the stems", "Describe the song", "Save the report")


def progress(step, *, models=None, error=None):
    status = {"percent": round(step * 100 / len(steps)), "stage": steps[step] if step < len(steps) else "Complete"}
    if models is not None:
        status["models"] = models
    if error:
        status["error"] = error
    temp = output / "progress.tmp"
    temp.write_text(json.dumps(status), encoding="utf8")
    temp.replace(output / "progress.json")


def checkpoint_status(checkpoint, installed, model=None):
    status = {"state": "waiting" if installed else "skipped", "model": model or checkpoint.name}
    if checkpoint.is_file():
        status["checkpoint_bytes"] = checkpoint.stat().st_size
    return status


def record_model_run(status, evidence, seconds):
    state = evidence["status"]
    status["wall_s"] = status.get("wall_s", 0) + seconds
    status["state"] = "complete" if state == "candidate" else state
    if "error" in evidence:
        status["error"] = evidence["error"]


def run(models):
    checkpoints = tools / "checkpoints"
    model = checkpoints / "clap2-xxs-verified"
    options = {
        "beat_this": ("--beat-model", checkpoints / "beat-this-small0.ckpt"),
        "basic_pitch": ("--pitch-model", tools / "deps/basic_pitch/saved_models/icassp_2022/nmp.onnx"),
        "demucs": ("--demucs-model", checkpoints / "955717e8-8726e21a.th"),
    }
    models.update({name: checkpoint_status(path, path.exists()) for name, (_, path) in options.items()})
    clap = models["clap2"] = checkpoint_status(model / "open_clip_model.safetensors", model.is_dir(), model.name)

    def advance(step):
        progress(step, models=models)

    advance(0)
    import audio_analyst as analyst
    import numpy as np
    from scipy.io.wavfile import write

    rate = analyst.features.SAMPLE_RATE
    limit = 15 * 60
    decoded = subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe",
        "-i", str(source), "-t", str(limit + 1), "-map", "0:a:0",
        "-ac", "2", "-ar", str(rate), "-f", "f32le", "pipe:1",
    ], stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    if decoded.returncode:
        raise ValueError("FFmpeg could not decode the selected audio file.")
    audio = np.frombuffer(decoded.stdout, dtype="<f4").reshape(-1, 2)
    if len(audio) < rate // 4 or not np.isfinite(audio).all():
        raise ValueError("The track must contain at least 0.25 seconds of valid audio.")
    if len(audio) > limit * rate:
        raise ValueError("Choose a track up to 15 minutes.")
    def save_audio(name, data):
        path = output / (name + ".tmp")
        write(path, rate, data)
        path.replace(output / (name + ".wav"))

    save_audio("mix", audio)
    excerpt = audio[:24 * rate]
    advance(1)

    # Run the regular analyzer on the excerpt. Reuse full-track separation for that excerpt.
    analyst.features.decode = lambda path, start, duration: excerpt
    separate = analyst.models.separate

    def separate_full(_excerpt, checkpoint, threads):
        evidence, stems = separate(audio, checkpoint, threads)
        for name in ("drums", "bass", "other", "vocals"):
            save_audio(name, stems[name])
        return evidence, {name: data[:len(excerpt)] for name, data in stems.items()}

    analyst.models.separate = separate_full
    timed = analyst.timed
    pitch_audit_stages = {"mix_pitch", "bass_pitch", "other_pitch"}
    stages = {"beat_this": 1, "key_dsp": 2, "demucs": 3, "basic_pitch": 4, "timbre": 5, "drums_timbre": 6,
              **dict.fromkeys(pitch_audit_stages, 6)}

    def report_stage(measurements, name, operation, optional=False):
        model_id = "basic_pitch" if name in pitch_audit_stages else name
        status = models.get(model_id) if name in stages else None
        if status is not None:
            status["state"] = "running"
        if name in stages:
            advance(stages[name])
        result = timed(measurements, name, operation, optional)
        if status is not None:
            record_model_run(status, result[0] if isinstance(result, tuple) else result, measurements[name]["wall_s"])
            if model_id == "basic_pitch":
                status["passes"] = status.get("passes", 0) + 1
                status["failed_passes"] = status.get("failed_passes", 0) + (status["state"] == "failed")
                status["state"] = "waiting"
            advance(stages[name])
        return result

    analyst.timed = report_stage
    sys.argv = [sys.argv[0], "analyze", str(source), "--duration", "24", "--threads", "2"]
    for name, (flag, path) in options.items():
        if models[name]["state"] == "waiting":
            sys.argv.extend((flag, str(path)))
    args = analyst.cli()
    args.stem_audit = args.demucs_model is not None
    report = analyst.analyse(args)
    pitch = models["basic_pitch"]
    if pitch.get("passes"):
        if pitch["failed_passes"] == pitch["passes"]:
            pitch["state"] = "failed"
        elif pitch["failed_passes"]:
            pitch["state"] = "partial"
        else:
            pitch["state"] = "complete"
    if model.is_dir():
        clap["state"] = "running"
        advance(7)

        def update_clap(processed, total, scored, prompts):
            clap.update(processed=processed, total=total, scored=scored, prompts=prompts)
            advance(7)

        profile = timed(
            report["compute"]["stages"], "clap2_song_profile",
            lambda: describe(audio, rate, model, analyst.models.clap2, update_clap),
            optional=True,
        )
        report["song_profile"] = profile
        record_model_run(clap, profile, report["compute"]["stages"]["clap2_song_profile"]["wall_s"])
    else:
        clap["state"] = "skipped"
        report["song_profile"] = {
            "status": "not_requested",
            "reason": "Install the local CLAP2 checkpoint to describe the song.",
        }
    advance(8)
    (output / "report.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf8")
    advance(len(steps))


if __name__ == "__main__":
    models = {}
    try:
        run(models)
    except Exception as error:
        message = str(error).splitlines()[0] if str(error) else type(error).__name__
        if isinstance(error, ImportError):
            message = "Audio Analyst dependencies are missing from the selected installation."
        progress(0, models=models, error=message)
        raise

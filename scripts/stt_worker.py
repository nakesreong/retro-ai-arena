#!/usr/bin/env python3
"""
Persistent local Whisper STT worker for Retro AI Arena (v24).
Keeps faster-whisper loaded hot in VRAM (CUDA float16 on RTX GPUs, or CPU int8 fallback)
and processes newline-delimited JSON requests over stdin/stdout for ~80-150ms latency.
"""

import json
import os
import sys
import time
import glob
import wave


def _bootstrap_windows_cuda_dlls():
    """Ensure pip-installed nvidia-cublas-cu12 / nvidia-cudnn-cu12 DLLs are discoverable by ctranslate2."""
    if os.name != "nt":
        return
    dll_dirs = []
    for base in list(sys.path):
        if not base or not os.path.isdir(base):
            continue
        for sub in ("nvidia/cublas/bin", "nvidia/cudnn/bin", "nvidia/cuda_runtime/bin"):
            cand = os.path.join(base, *sub.split("/"))
            if os.path.isdir(cand):
                dll_dirs.append(cand)
        for cand in glob.glob(os.path.join(base, "nvidia", "*", "bin")):
            if os.path.isdir(cand) and cand not in dll_dirs:
                dll_dirs.append(cand)
    seen = set()
    for d in dll_dirs:
        norm = os.path.normpath(d)
        if norm in seen:
            continue
        seen.add(norm)
        try:
            os.add_dll_directory(norm)
        except Exception:
            pass
        if norm not in os.environ.get("PATH", ""):
            os.environ["PATH"] = norm + os.pathsep + os.environ.get("PATH", "")


HALLUCINATION_EXACT = {
    "you",
    "thank you",
    "thanks for watching",
    "thank you for watching",
    "thanks for listening",
    "bye",
    "субтитры сделал",
    "продолжение следует",
    "спасибо за просмотр",
    "подписывайтесь на канал",
    "редактор субтитров",
}

HALLUCINATION_SUBSTR = (
    "субтитры создавал",
    "субтитры сделал",
    "редактор субтитров",
    "amara.org",
    "подписывайтесь на канал",
)

DEFAULT_MK_PROMPT = (
    "Mortal Kombat Trilogy, постой, стой, не бей, погнали, без фаталити, без спецприёмов, "
    "разобрался с управлением, ах ты, пауза, давай, Шао Кан, Рейн, Скорпион, Саб-Зиро, Сайракс, Сектор, "
    "Нуб Сайбот, Кунг Лао, Мотаро, Кинтаро, Горо, Рептилия, Ермак, Рейден, Джейд, Китана, Милина, Кабал, "
    "фаталити, анималити, апперкот, подсечка, гарпун, блок, телепорт."
)

PROMPT_ECHO_SUBSTR = (
    "mortal kombat trilogy, постой",
    "шао кан, рейн, скорпион",
)


def _clean_transcript(text: str) -> str:
    t = " ".join((text or "").strip().split())
    if not t:
        return ""
    low = t.lower().strip(" .!?,;:-—…\"'()")
    if not low or low in HALLUCINATION_EXACT:
        return ""
    for sub in HALLUCINATION_SUBSTR:
        if sub in low:
            return ""
    for sub in PROMPT_ECHO_SUBSTR:
        if sub in low:
            return ""
    return t


def _decode_wav_fast_16k(audio_path: str, sampling_rate: int = 16000):
    """0ms stdlib WAV fast-path for client-encoded 16kHz mono 16-bit PCM WAV (zero PyAV overhead)."""
    import numpy as np

    with wave.open(audio_path, "rb") as wf:
        ch = wf.getnchannels()
        sw = wf.getsampwidth()
        sr = wf.getframerate()
        nframes = wf.getnframes()
        if sw != 2 or nframes <= 0:
            return None
        raw = wf.readframes(nframes)
    arr = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    if ch > 1:
        arr = arr.reshape(-1, ch).mean(axis=1)
    if sr == sampling_rate:
        return arr
    if sr <= 0:
        return None
    # Clean linear resample for non-16kHz WAVs
    out_len = max(1, int(round(len(arr) * (sampling_rate / float(sr)))))
    x_old = np.linspace(0.0, 1.0, num=len(arr), endpoint=False)
    x_new = np.linspace(0.0, 1.0, num=out_len, endpoint=False)
    return np.interp(x_new, x_old, arr).astype(np.float32)


def _decode_audio_16k(audio_path: str, sampling_rate: int = 16000):
    """
    Decode wav/webm/ogg/mp3/m4a into 16kHz mono float32 numpy array.
    Uses 0ms stdlib WAV fast-path for 16-bit PCM WAVs and PyAV for compressed containers.
    """
    if audio_path.lower().endswith(".wav"):
        try:
            fast = _decode_wav_fast_16k(audio_path, sampling_rate=sampling_rate)
            if fast is not None:
                return fast
        except Exception:
            pass
    import av
    import numpy as np

    resampler = av.AudioResampler(format="s16", layout="mono", rate=sampling_rate)
    chunks = []
    with av.open(audio_path, mode="r") as container:
        audio_streams = [s for s in container.streams if s.type == "audio"]
        if not audio_streams:
            return np.zeros(0, dtype=np.float32)
        stream = audio_streams[0]
        for frame in container.decode(stream):
            for out_frame in resampler.resample(frame):
                arr = out_frame.to_ndarray()
                chunks.append(arr.reshape(-1))
        for out_frame in resampler.resample(None):
            arr = out_frame.to_ndarray()
            chunks.append(arr.reshape(-1))

    if not chunks:
        return np.zeros(0, dtype=np.float32)
    pcm16 = np.concatenate(chunks)
    return pcm16.astype(np.float32) / 32768.0


def _emit(obj: dict):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def main():
    model_name = os.environ.get("STT_MODEL", "large-v3-turbo").strip() or "large-v3-turbo"
    pref_device = os.environ.get("STT_DEVICE", "auto").strip().lower()
    pref_compute = os.environ.get("STT_COMPUTE_TYPE", "auto").strip().lower()

    if pref_device in ("auto", "cuda"):
        _bootstrap_windows_cuda_dlls()

    try:
        from faster_whisper import WhisperModel
        import ctranslate2
    except Exception as exc:
        _emit({"ready": False, "error": f"faster-whisper not installed: {exc}"})
        sys.exit(1)

    t0 = time.perf_counter()
    cuda_count = 0
    if pref_device in ("auto", "cuda"):
        try:
            cuda_count = ctranslate2.get_cuda_device_count()
        except Exception:
            cuda_count = 0

    attempts = []
    if pref_device in ("auto", "cuda") and cuda_count > 0:
        if pref_compute != "auto":
            attempts.append(("cuda", pref_compute))
        else:
            attempts.append(("cuda", "float16"))
            attempts.append(("cuda", "int8_float16"))
    if pref_device in ("auto", "cpu") or not attempts:
        attempts.append(("cpu", "int8" if pref_compute == "auto" else pref_compute))

    cpu_threads = max(4, min(16, os.cpu_count() or 8))
    model = None
    active_device = None
    active_compute = None
    last_err = None

    for dev, ctype in attempts:
        try:
            kwargs = {"device": dev, "compute_type": ctype}
            if dev == "cpu":
                kwargs["cpu_threads"] = cpu_threads
            model = WhisperModel(model_name, **kwargs)
            active_device = dev
            active_compute = ctype
            break
        except Exception as exc:
            last_err = str(exc)

    if model is None:
        _emit({"ready": False, "error": f"Failed to load Whisper model {model_name}: {last_err}"})
        sys.exit(1)

    # Pre-warm CUDA/cuDNN kernels and Silero VAD ONNX on a tiny 0.4s silent buffer so the user's
    # very first Push-to-Talk press never pays cold cuDNN JIT latency (~200-400ms from press #1!).
    try:
        import numpy as np
        dummy = np.zeros(6400, dtype=np.float32)
        w_segs, _ = model.transcribe(
            dummy,
            language="ru",
            beam_size=1,
            best_of=1,
            vad_filter=True,
            condition_on_previous_text=False,
        )
        for _ in w_segs:
            pass
    except Exception:
        pass

    load_ms = round((time.perf_counter() - t0) * 1000)
    _emit({
        "ready": True,
        "model": model_name,
        "device": active_device,
        "computeType": active_compute,
        "loadMs": load_ms,
    })

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            if req.get("cmd") == "ping":
                _emit({"id": req_id, "ok": True, "pong": True, "device": active_device, "model": model_name})
                continue
            if req.get("cmd") == "quit":
                _emit({"id": req_id, "ok": True, "bye": True})
                break

            audio_path = req.get("audioPath")
            if not audio_path or not os.path.isfile(audio_path):
                _emit({"id": req_id, "ok": False, "error": "Audio file missing"})
                continue

            lang = (req.get("language") or "auto").strip().lower()
            lang_arg = None if lang in ("", "auto") else lang[:2]
            prompt = req.get("prompt") or DEFAULT_MK_PROMPT

            st = time.perf_counter()
            audio_np = _decode_audio_16k(audio_path, sampling_rate=16000)
            if audio_np.size < 1600:
                _emit({
                    "id": req_id,
                    "ok": True,
                    "text": "",
                    "language": lang_arg or "unknown",
                    "durationMs": round((time.perf_counter() - st) * 1000),
                    "device": active_device,
                })
                continue

            is_cuda = active_device == "cuda"
            segments, info = model.transcribe(
                audio_np,
                language=lang_arg,
                beam_size=3 if is_cuda else 1,
                best_of=2 if is_cuda else 1,
                vad_filter=True,
                vad_parameters={
                    "threshold": 0.30,
                    "min_speech_duration_ms": 100,
                    "min_silence_duration_ms": 480,
                    "speech_pad_ms": 320,
                },
                condition_on_previous_text=False,
                initial_prompt=prompt,
            )
            pieces = [seg.text.strip() for seg in segments if seg.text and seg.text.strip()]
            raw_text = " ".join(pieces)
            clean_text = _clean_transcript(raw_text)

            # Push-to-Talk Rescue Pass: if VAD clipped a quiet/short utterance that clearly has real audio energy,
            # run one clean pass without VAD so quiet Russian phrases are never swallowed!
            if not clean_text and audio_np.size <= 16000 * 16:
                import numpy as np
                rms = float(np.sqrt(np.mean(audio_np * audio_np)))
                if rms >= 0.012:
                    segments2, info2 = model.transcribe(
                        audio_np,
                        language=lang_arg,
                        beam_size=3 if is_cuda else 1,
                        best_of=1,
                        vad_filter=False,
                        no_speech_threshold=0.72,
                        condition_on_previous_text=False,
                        initial_prompt=prompt,
                    )
                    pieces2 = [seg.text.strip() for seg in segments2 if seg.text and seg.text.strip()]
                    clean_text = _clean_transcript(" ".join(pieces2))
                    if clean_text:
                        info = info2

            dur_ms = round((time.perf_counter() - st) * 1000)

            _emit({
                "id": req_id,
                "ok": True,
                "text": clean_text,
                "language": getattr(info, "language", lang_arg or "unknown"),
                "languageProb": round(float(getattr(info, "language_probability", 0.0)), 3),
                "durationMs": dur_ms,
                "device": active_device,
                "model": model_name,
            })
        except Exception as exc:
            _emit({"id": req_id, "ok": False, "error": str(exc)})


if __name__ == "__main__":
    main()

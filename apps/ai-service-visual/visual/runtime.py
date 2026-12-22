"""Shared device and precision selection for visual models."""

import os


def visual_device_config(torch_module):
    requested = os.getenv("VISUAL_DEVICE", "auto").strip().lower()
    if requested not in {"auto", "cuda", "cpu"}:
        raise ValueError("VISUAL_DEVICE must be 'auto', 'cuda', or 'cpu'")

    cuda_available = bool(torch_module.cuda.is_available())
    if requested == "cuda" and not cuda_available:
        raise RuntimeError("VISUAL_DEVICE=cuda requires an available CUDA device")
    device = "cuda" if requested == "cuda" or (requested == "auto" and cuda_available) else "cpu"
    if device == "cpu":
        return device, torch_module.float32

    supports_bfloat16 = getattr(torch_module.cuda, "is_bf16_supported", lambda: False)()
    return device, torch_module.bfloat16 if supports_bfloat16 else torch_module.float16


def _env_bool(name: str) -> bool | None:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return None
    val = raw.strip().lower()
    if val in {"1", "true", "yes", "on"}:
        return True
    if val in {"0", "false", "no", "off"}:
        return False
    raise ValueError(f"{name} must be a boolean ('true' or 'false')")


def _detect_vram_gb(torch_module) -> float:
    if not torch_module.cuda.is_available():
        return 0.0
    props = torch_module.cuda.get_device_properties(0)
    return props.total_memory / (1024 ** 3)


def resolve_visual_profile(torch_module) -> dict:
    """Select quantization, residency, and default Qwen model based on VRAM.

    Respects explicit env overrides:
      - VISUAL_PROFILE: auto | low | medium | high (default: auto)
      - VISUAL_QUANTIZE_4BIT: true | false
      - VISUAL_KEEP_LOADED: true | false
      - QWEN_MODEL: explicit Hugging Face model ID
    """
    requested = os.getenv("VISUAL_PROFILE", "auto").strip().lower()
    if requested not in {"auto", "low", "medium", "high"}:
        raise ValueError("VISUAL_PROFILE must be 'auto', 'low', 'medium', or 'high'")

    device, dtype = visual_device_config(torch_module)
    vram_gb = _detect_vram_gb(torch_module) if device == "cuda" else 0.0

    if requested == "auto":
        if device == "cpu" or vram_gb < 12:
            profile = "low"
        elif vram_gb < 24:
            profile = "medium"
        else:
            profile = "high"
    else:
        profile = requested

    defaults = {
        "low": {
            "quantize_4bit": device == "cuda",
            "keep_loaded": False,
            "qwen_model": "Qwen/Qwen2-VL-2B-Instruct",
        },
        "medium": {
            "quantize_4bit": False,
            "keep_loaded": True,
            "qwen_model": "Qwen/Qwen2-VL-2B-Instruct",
        },
        "high": {
            "quantize_4bit": False,
            "keep_loaded": True,
            "qwen_model": "Qwen/Qwen2-VL-7B-Instruct",
        },
    }[profile]

    quantize_override = _env_bool("VISUAL_QUANTIZE_4BIT")
    keep_loaded_override = _env_bool("VISUAL_KEEP_LOADED")
    explicit_model = os.getenv("QWEN_MODEL", "").strip()

    return {
        "profile": profile,
        "device": device,
        "dtype": dtype,
        "vram_gb": round(vram_gb, 1),
        "quantize_4bit": defaults["quantize_4bit"] if quantize_override is None else quantize_override,
        "keep_loaded": defaults["keep_loaded"] if keep_loaded_override is None else keep_loaded_override,
        "qwen_model": explicit_model or defaults["qwen_model"],
    }

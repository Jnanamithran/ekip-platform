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

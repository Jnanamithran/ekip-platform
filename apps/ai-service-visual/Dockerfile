FROM python:3.11-slim

WORKDIR /app

COPY requirements.txt .
# ColPali + Qwen2-VL require a GPU, so the CUDA torch build is intentional
# here (compose reserves an NVIDIA device for this service). Pin torch/torchvision
# to the versions resolved in the dev environment (torch 2.6.0, torchvision 0.21.0,
# CUDA 12.4) and use the matching cu124 index so the multi-GB CUDA layer is
# deterministic and is not re-downloaded on every build.
# TODO: verify the cu124 index carries torch==2.6.0 / torchvision==0.21.0 before
# building; adjust versions/index if the local venv changes.
RUN pip install --no-cache-dir \
    torch==2.6.0 \
    torchvision==0.21.0 \
    --index-url https://download.pytorch.org/whl/cu124
RUN pip install --no-cache-dir -r requirements.txt

COPY main.py ./
COPY visual ./visual

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8001"]

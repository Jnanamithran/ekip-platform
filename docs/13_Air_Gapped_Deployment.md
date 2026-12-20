# Air-gapped Compose deployment

Build on a connected staging machine with Docker Compose 2.24.4 or newer and
the same CPU architecture as the target. Install Python 3.11 or newer on both
hosts. Use a dedicated empty build project and a fresh output directory.

    python ops/offline_bundle.py build ./ekip-bundle --project ekip-bundle-build --profile gpu6

The bundle contains Compose application images, Ollama weights, text model
weights, BM25 resources, OCR assets and the tokenizer. The server bundle also
contains visual model assets. Build with the browser-facing API URL and frontend
origin intended for the offline system. The frontend URL is baked into the image.
Set VITE_API_URL before the build if it differs from localhost. The build reads the
normal Compose environment, but exports only the example environment template.

| Profile | Default text / SQL models | Initial sizing target | PDF handling |
| --- | --- | --- | --- |
| cpu | Qwen 4B / coder 3B | 16 GB RAM, 35 GB free disk | Native text and CPU OCR |
| gpu6 | Qwen 4B / coder 3B | NVIDIA GPU with 6 GB VRAM, 16 GB RAM, 35 GB disk | Native text and CPU OCR |
| server | Qwen 9B / coder 7B | NVIDIA GPU with at least 16 GB VRAM, 32 GB RAM, 100 GB disk | Native text, OCR and visual models |

Sizing targets are estimates. The GPU profiles require a compatible host driver
and NVIDIA Container Toolkit. The server profile can contend for memory when
visual and text work overlap. OCI images and model weights must be provisioned
for the target platform before disconnecting.

Transfer the bundle via approved offline media. Set
secrets in an environment file on the target. The installer validates the
bundle files and requires empty model cache volumes.

    python ./ekip-bundle/offline_bundle.py install ./ekip-bundle --project ekip-offline

Run the command printed by the installer from the bundle folder. It starts the
isolated Compose network with builds and pulls disabled. Online connectors are
disabled. Supply missing assets by rebuilding the bundle on a connected machine.
Do not use the normal online Compose command inside the isolated deployment.

On a clean target confirm local signup/login, document upload, OCR if applicable,
a cited question, a preview and restart. Record the profile, image versions,
elapsed time, and any missing asset error. The clean installation must be
verified on the target hardware before release.

## Verify network isolation on Linux

Install the bundle into a fresh verification project and configure its
local environment. Use a static Linux `strace` executable compatible with
the target architecture. Run the verifier before starting this project
manually.

    python ./ekip-bundle/verify_no_egress.py ./ekip-bundle --project ekip-offline-check --strace /path/to/static-strace

The verifier starts the bundled services on their internal Compose network.
It creates a synthetic account, uploads a document, checks a cited answer,
and verifies that Google Drive is disabled. It recreates the text service
with intentionally missing model tags to verify a clear failure without
changing the bundled model files. It then stops the verification containers.
The project volumes are kept for inspection.

The tracer examines IPv4 and IPv6 destination addresses and Docker DNS
queries during the workflow, including failed socket attempts. External
destinations and unrecognized DNS queries fail the check. Use a dedicated
project and review the JSON result from the target host. This check covers
the traced application processes and the tested workflows. Docker-daemon
traffic, external browser extensions and other host processes are outside
its scope.
[Docker internal networks](https://docs.docker.com/reference/compose-file/networks/#internal) |
[strace manual](https://man7.org/linux/man-pages/man1/strace.1.html)

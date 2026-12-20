"""Verify an installed EKIP air-gap bundle on a disposable Linux Compose project."""
import argparse
import ipaddress
import json
from pathlib import Path
import re
import secrets
import subprocess
import sys
from tempfile import TemporaryDirectory


NETWORK_CALL = re.compile(r"\b(connect|sendto|sendmsg|sendmmsg)\(")
SOCKADDR = re.compile(r'inet_addr\("([^"]+)"\)|inet_pton\(AF_INET6, "([^"]+)"')
HEX_STRING = re.compile(r'"((?:\\x[0-9a-fA-F]{2})+)"')
REPLY = re.compile(r'->\[?([\d.a-fA-F:]+?)\]?:(\d+)\]')


def docker(*args, data=None, timeout=600):
    return subprocess.run(
        ["docker", *args], check=True, text=True, input=data, timeout=timeout, stdout=subprocess.PIPE
    ).stdout


def call_json(*args):
    return json.loads(docker(*args))


def address(value):
    if value.startswith(r"\x"):
        value = bytes.fromhex(value.replace(r"\x", "")).decode("ascii")
    ip = ipaddress.ip_address(value)
    return getattr(ip, "ipv4_mapped", None) or ip


def dns_name(packet):
    if len(packet) < 17 or packet[2] & 0x80 or packet[4:6] != b"\x00\x01":
        raise ValueError("unsupported DNS query")
    parts = []
    pos = 12
    while pos < len(packet):
        size = packet[pos]
        pos += 1
        if size == 0:
            if not parts or len(packet) - pos < 4:
                break
            return ".".join(parts).casefold()
        if size > 63 or pos + size > len(packet):
            break
        parts.append(packet[pos:pos + size].decode("ascii"))
        pos += size
    raise ValueError("incomplete DNS query")


def trace_violations(trace, ips, aliases):
    violations = []
    for line in trace.splitlines():
        call = NETWORK_CALL.search(line)
        if not call:
            continue
        call_name = call.group(1)
        destinations = [left or right for left, right in SOCKADDR.findall(line)]
        peers = REPLY.findall(line)
        try:
            addresses = [address(dest) for dest in destinations] or [address(peer) for peer, _ in peers]
        except ValueError:
            violations.append("undecodable socket destination")
            continue
        if "sa_family=AF_INET" in line and not addresses:
            violations.append("unclassified network destination")
        for ip in addresses:
            if ip not in ips and not ip.is_loopback:
                violations.append("outside-network socket to " + str(ip))
        if call_name == "connect" or ("htons(53)" not in line and not any(port == "53" for _, port in peers)):
            continue
        packets = HEX_STRING.findall(SOCKADDR.sub("", line))
        if not packets:
            violations.append("missing DNS query payload")
        for packet in packets:
            try:
                name = dns_name(bytes.fromhex(packet.replace(r"\x", "")))
                if name not in aliases:
                    violations.append("outside-network DNS query for " + name)
            except (UnicodeError, ValueError):
                violations.append("undecodable DNS query")
    return violations


def launcher(service, image, tracer, trace_dir, phase):
    config = image["Config"]
    entrypoint = service.get("entrypoint")
    command = service.get("command")
    entrypoint = config.get("Entrypoint") if entrypoint is None else entrypoint
    command = config.get("Cmd") if command is None else command
    for item in (entrypoint, command):
        if item is not None and not isinstance(item, list):
            raise ValueError("The isolated images must use exec-form commands.")
    return {
        "entrypoint": [
            "/ekip-no-egress/strace", "-f", "-qq", "-xx", "-yy", "-s", "512",
            "-e", "trace=connect,sendto,sendmsg,sendmmsg",
            "-o", "/ekip-no-egress/log/" + phase + ".trace", "--", *(entrypoint or []),
        ],
        "command": command or [],
        "cap_add": ["SYS_PTRACE"],
        "volumes": [
            {"type": "bind", "source": str(tracer), "target": "/ekip-no-egress/strace", "read_only": True},
            {"type": "bind", "source": str(trace_dir), "target": "/ekip-no-egress/log"},
        ],
    }


SMOKE = r"""
const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const { randomUUID } = require('node:crypto');
const base = 'http://127.0.0.1:5000';
async function ask(token, query) {
  return send('/ai/ask', { query, request_id: randomUUID() }, token);
}
async function send(path, data, token) {
  const headers = token ? { Authorization: 'Bearer ' + token } : {};
  const isForm = data instanceof FormData;
  if (data && !isForm) headers['Content-Type'] = 'application/json';
  const response = await fetch(base + path, { method: data ? 'POST' : 'GET',
    headers, ...(data && { body: isForm ? data : JSON.stringify(data) }) });
  return { status: response.status, body: await response.json() };
}
function check(ok, name) {
  if (!ok) throw new Error(name + ' did not meet the verification condition');
}
(async () => {
  if (input.phase === 'missing') {
    let ready = false;
    for (let attempt = 0; attempt < 90; attempt++) {
      try {
        ready = (await fetch('http://ai-service:8000/health')).ok;
      } catch {}
      if (ready) break;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    check(ready, 'Missing asset startup');
    const result = await ask(input.token, input.query);
    check(result.status === 503 && /Ollama model/i.test(result.body.error), 'Missing model error');
    console.log(JSON.stringify({ missing_model_error: true }));
    return;
  }
  check((await send('/health')).status === 200, 'Backend startup');
  check((await fetch('http://frontend:5173')).ok, 'Frontend startup');
  const email = 'offline-' + randomUUID() + '@example.test';
  const started = await send('/organizations', {
    organization_name: 'Offline verification', admin_email: email, admin_password: input.password,
    workspace_name: 'Verification', department_name: 'Operations',
  });
  check(started.status === 201, 'Isolated signup');
  const loggedIn = await send('/auth/login', { email, password: input.password });
  check(loggedIn.status === 200, 'Isolated login');
  const token = loggedIn.body.access_token;
  check((await send('/integrations/google/connect', null, token)).status === 503, 'Disabled online integration');
  const form = new FormData();
  form.append('file', new Blob(['Observatory procedures. The observatory access card is teal.'],
    { type: 'text/plain' }), 'observatory-procedures.txt');
  form.append('department_id', started.body.department.id);
  const upload = await send('/ai/ingest', form, token);
  check(upload.status === 202, 'Document upload');
  const documentId = upload.body.document_id;
  let indexed = false;
  for (let attempt = 0; attempt < 240; attempt++) {
    const documents = await send('/ai/documents', null, token);
    indexed = documents.body.documents?.some((doc) => doc.id === documentId && doc.status === 'Indexed');
    if (indexed) break;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  check(indexed, 'Offline indexing');
  const query = 'What color is the observatory access card?';
  const answer = await ask(token, query);
  check(answer.status === 200 && answer.body.has_answer && /\bteal\b/i.test(answer.body.answer) &&
    answer.body.sources?.some((source) => source.document_id === documentId), 'Cited offline answer');
  console.log(JSON.stringify({ token, query }));
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
"""


def compose_definition(bundle, project):
    parts = ["compose", "--project-directory", str(bundle), "--project-name", project, "--profile", "ai"]
    profile = json.loads((bundle / "manifest.json").read_text(encoding="utf-8"))["profile"]
    names = ["docker-compose.yml", "cache.yml", "isolated.yml"]
    if profile in ("gpu6", "server"):
        names.append("gpu.yml")
    if profile == "server":
        names.append("server.yml")
        parts.extend(["--profile", "visual"])
    for name in names:
        parts.extend(["-f", str(bundle / name)])
    return parts


def network_members(network):
    net = call_json("network", "inspect", network)[0]
    if not net["Internal"]:
        raise ValueError("The Compose network is not internal.")
    container_ids = set(net["Containers"])
    details = call_json("inspect", *sorted(container_ids)) if container_ids else []
    addresses = set()
    for container in details:
        attachments = container["NetworkSettings"]["Networks"]
        if set(attachments) != {network}:
            raise ValueError("A container is attached to an additional network.")
        member = attachments[network]
        addresses.update(address(member[key]) for key in ("IPAddress", "GlobalIPv6Address") if member.get(key))
    return addresses


def verify(bundle, project, tracer):
    compose = compose_definition(bundle, project)
    if docker(*compose, "ps", "-q", "--all").strip():
        raise ValueError("Use a disposable project with no existing containers.")
    existing_volumes = set(docker("volume", "ls", "--format", "{{.Name}}").splitlines())
    if existing_volumes & {project + "_" + name for name in ("postgres_data", "qdrant_data", "document_uploads")}:
        raise ValueError("Use a project with fresh database and source-file volumes.")
    config = call_json(*compose, "config", "--format", "json")
    network = config["networks"]["ekip-net"]["name"]
    if not config["networks"]["ekip-net"].get("internal") or any(
        set(service.get("networks", {})) != {"ekip-net"} or service.get("network_mode")
        for service in config["services"].values()
    ):
        raise ValueError("The selected services must use only the internal EKIP network.")
    aliases = {"localhost"}
    images = {}
    for name, service in config["services"].items():
        aliases.update([name, name + "." + network.casefold()])
        aliases.update((service["networks"].get("ekip-net") or {}).get("aliases", []) or [])
        images[name] = call_json("image", "inspect", service["image"])[0]

    with TemporaryDirectory(prefix="ekip-offline-trace-") as folder:
        root = Path(folder)
        trace_dir = root / "logs"
        trace_dir.mkdir(mode=0o777)
        trace_dir.chmod(0o777)
        positive = root / "trace.json"
        positive.write_text(json.dumps({"services": {
            name: launcher(service, images[name], tracer, trace_dir, name)
            for name, service in config["services"].items()
        }}), encoding="utf-8")
        wrapped = [*compose, "-f", str(positive)]
        try:
            docker(*wrapped, "up", "-d", "--no-build", "--pull", "never", "--wait", "--wait-timeout", "180")
            ips = network_members(network)
            state = json.loads(docker(*wrapped, "exec", "-T", "backend", "node", "-e", SMOKE,
                                      data=json.dumps({"phase": "ready", "password": "Ofl!9-" + secrets.token_hex(20)})))
            missing = launcher(config["services"]["ai-service"], images["ai-service"], tracer, trace_dir, "missing-model")
            missing["environment"] = {
                "LLM_MODEL": "ekip-verifier-missing:text",
                "LLM_FALLBACK_MODEL": "ekip-verifier-missing:fallback",
            }
            negative = root / "missing.json"
            negative.write_text(json.dumps({"services": {"ai-service": missing}}), encoding="utf-8")
            wrapped_missing = [*wrapped, "-f", str(negative)]
            docker(*wrapped_missing, "up", "-d", "--no-build", "--pull", "never",
                   "--force-recreate", "--no-deps", "ai-service")
            ips.update(network_members(network))
            result = json.loads(docker(*wrapped_missing, "exec", "-T", "backend", "node", "-e", SMOKE,
                                       data=json.dumps({"phase": "missing", **state})))
            if not result.get("missing_model_error"):
                raise ValueError("Missing model workflow did not produce the expected error.")
        finally:
            docker(*wrapped, "stop")
        expected = {*config["services"], "missing-model"}
        findings = {}
        for name in sorted(expected):
            path = trace_dir / (name + ".trace")
            if not path.is_file():
                raise ValueError("Missing network trace for " + name)
            failures = trace_violations(path.read_text(encoding="utf-8", errors="replace"), ips, aliases)
            if failures:
                findings[name] = sorted(set(failures))
        print(json.dumps({"startup": "passed", "ingestion": "passed", "cited_answer": "passed",
                          "disabled_drive": "passed", "missing_model": "passed", "egress_attempts": findings}, indent=2))
        return bool(findings)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("--project", required=True)
    parser.add_argument("--strace", required=True, type=Path, help="Path to a compatible static Linux strace executable")
    args = parser.parse_args()
    if sys.platform != "linux":
        parser.error("Use a Linux Docker host with a compatible static strace executable")
    if not args.strace.is_file() or not (args.strace.stat().st_mode & 0o111):
        parser.error("The supplied strace file must be executable")
    raise SystemExit(verify(args.bundle.resolve(), args.project, args.strace.resolve()))


if __name__ == "__main__":
    main()

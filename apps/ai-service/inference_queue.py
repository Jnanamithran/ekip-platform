"""Local Ollama gateway with bounded, cancellable priority queues."""

import asyncio
from collections import deque
from contextlib import asynccontextmanager
import logging
import os
from time import monotonic

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import StreamingResponse
import httpx

log = logging.getLogger("uvicorn.error")
UPSTREAM = os.getenv("OLLAMA_UPSTREAM_URL", "http://127.0.0.1:11434").rstrip("/")
MAX_WAITERS = max(1, int(os.getenv("OLLAMA_QUEUE_DEPTH", "32")))
MAX_BODY = 2 * 1024 * 1024


class Queue:
    def __init__(self):
        self.interactive = deque()
        self.background = deque()
        self.active = False
        self.streak = 0

    @property
    def pending(self):
        return len(self.interactive) + len(self.background)

    def dispatch(self):
        if self.active or not self.pending:
            return
        background = self.background and (not self.interactive or self.streak >= 4)
        queue = self.background if background else self.interactive
        waiter = queue.popleft()
        self.streak = 0 if background else self.streak + 1
        self.active = True
        waiter.set_result(None)

    def release(self):
        self.active = False
        self.dispatch()

    async def acquire(self, request, priority):
        if self.pending >= MAX_WAITERS:
            raise HTTPException(429, "Model queue is full. Try again shortly.", headers={"Retry-After": "3"})
        queue = self.background if priority == "background" else self.interactive
        waiter = asyncio.get_running_loop().create_future()
        queue.append(waiter)
        start = monotonic()
        self.dispatch()
        try:
            while not waiter.done():
                await asyncio.wait({waiter}, timeout=0.25)
                if await request.is_disconnected():
                    raise HTTPException(499, "Request disconnected")
            return round((monotonic() - start) * 1000)
        except BaseException:
            if waiter.done():
                self.release()
            else:
                queue.remove(waiter)
                waiter.cancel()
            log.info("ollama_queue_cancelled priority=%s pending=%d", priority, self.pending)
            raise


@asynccontextmanager
async def lifespan(app):
    async with httpx.AsyncClient(base_url=UPSTREAM, timeout=httpx.Timeout(None, connect=5)) as upstream:
        app.state.upstream = upstream
        app.state.queue = Queue()
        yield


app = FastAPI(lifespan=lifespan)


@app.get("/health")
def health(request: Request):
    queue = request.app.state.queue
    return {"active": queue.active, "queued": queue.pending}


async def relay(request, path, body=None):
    upstream = request.app.state.upstream
    queue = request.app.state.queue
    priority = "background" if request.headers.get("x-ekip-priority") == "background" else "interactive"
    inference = request.method == "POST"
    queued_ms = await queue.acquire(request, priority) if inference else 0
    started = monotonic()
    try:
        upstream_request = upstream.build_request(
            request.method, path, content=body,
            headers={"content-type": "application/json"} if inference else None,
        )
        result = await upstream.send(upstream_request, stream=True)
    except BaseException as error:
        if inference:
            queue.release()
        if isinstance(error, httpx.HTTPError):
            log.warning("ollama_upstream_failed kind=%s", type(error).__name__)
            raise HTTPException(502, "Ollama is unavailable") from error
        raise

    async def content():
        cancelled = True
        try:
            async for fragment in result.aiter_bytes():
                yield fragment
            cancelled = False
        finally:
            try:
                await result.aclose()
            finally:
                if inference:
                    queue.release()
                    log.info(
                        "ollama_inference priority=%s wait_ms=%d runtime_ms=%d status=%d cancelled=%s pending=%d",
                        priority, queued_ms, round((monotonic() - started) * 1000),
                        result.status_code, cancelled, queue.pending,
                    )

    return StreamingResponse(content(), status_code=result.status_code,
                             media_type=result.headers.get("content-type", "application/json"))


@app.get("/api/{operation}")
async def status(operation: str, request: Request):
    if operation not in {"tags", "ps", "version"}:
        raise HTTPException(404)
    return await relay(request, "/api/" + operation)


@app.post("/api/{operation}")
async def infer(operation: str, request: Request):
    if operation not in {"chat", "generate"}:
        raise HTTPException(404)
    body = bytearray()
    async for fragment in request.stream():
        if len(body) + len(fragment) > MAX_BODY:
            raise HTTPException(413, "Model request exceeds the size limit")
        body.extend(fragment)
    return await relay(request, "/api/" + operation, bytes(body))

import base64
import subprocess
import time
from contextlib import contextmanager
from io import BytesIO
from pathlib import Path

import httpx
from PIL import ImageOps


@contextmanager
def vision(root):
    socket = str(Path("qwen.sock").resolve())
    server = subprocess.Popen(
        [
            "llama-server",
            "-m",
            root / "Qwen3.5-2B-Q8_0.gguf",
            "--mmproj",
            root / "mmproj-F16.gguf",
            "--alias",
            "qwen",
            "--jinja",
            "-c",
            "16384",
            "-np",
            "1",
            "-ngl",
            "99",
            "--host",
            socket,
            "--reasoning",
            "off",
        ],
        stdout=subprocess.DEVNULL,
    )
    try:
        with httpx.Client(
            transport=httpx.HTTPTransport(uds=socket), base_url="http://localhost", timeout=15
        ) as client:
            for _ in range(150):
                if server.poll() is not None:
                    raise RuntimeError("Qwen exited before loading")
                try:
                    if client.get("/health").is_success:
                        break
                except httpx.ConnectError:
                    pass
                time.sleep(0.1)
            else:
                raise TimeoutError("Qwen did not load")

            def ask(image, prompt, size=384, tokens=76):
                data = BytesIO()
                ImageOps.contain(image, (size, size)).save(data, format="JPEG", quality=94)
                url = "data:image/jpeg;base64," + base64.b64encode(data.getvalue()).decode()
                content = [
                    {"type": "text", "text": prompt},
                    {"type": "image_url", "image_url": {"url": url}},
                ]
                result = client.post(
                    "/v1/chat/completions",
                    json={
                        "model": "qwen",
                        "messages": [{"role": "user", "content": content}],
                        "temperature": 0,
                        "max_tokens": tokens,
                        "chat_template_kwargs": {"enable_thinking": False},
                    },
                )
                return result.raise_for_status().json()["choices"][0]["message"]["content"].strip()

            yield ask
    finally:
        server.terminate()
        try:
            server.wait(3)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait()

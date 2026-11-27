import json
import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from queue import Empty, Queue
from threading import Thread
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from . import __version__
from .storage import Problem, field, save_json


PROVIDERS = {"codex": "Codex CLI", "openai": "OpenAI API", "compatible": "OpenAI 兼容 API", "ollama": "Ollama"}
DEFAULTS = {
    "default": "codex",
    "codex": {"model": "", "url": ""},
    "openai": {"model": "gpt-5-mini", "url": "https://api.openai.com/v1"},
    "compatible": {"model": "", "url": ""},
    "ollama": {"model": "", "url": "http://127.0.0.1:11434"},
}
KEYS = {"openai": "OPENAI_API_KEY", "compatible": "NOVEL_STUDIO_API_KEY"}
REWRITE = {
    "type": "object", "properties": {"text": {"type": "string"}},
    "required": ["text"], "additionalProperties": False,
}
EVIDENCE = {"type": "object", "additionalProperties": False, "properties": {
    "chapter_id": {"type": "string"}, "paragraph_id": {"type": "string"},
    "quote": {"type": "string"},
    "phase": {"type": "string", "enum": ["setup", "reinforcement", "payoff"]},
}, "required": ["chapter_id", "paragraph_id", "quote", "phase"]}
FINDINGS = {"type": "object", "additionalProperties": False, "properties": {
    "findings": {"type": "array", "items": {
        "type": "object", "additionalProperties": False,
        "properties": {"title": {"type": "string"}, "description": {"type": "string"},
                       "evidence": {"type": "array", "items": EVIDENCE}},
        "required": ["title", "description", "evidence"],
    }},
}, "required": ["findings"]}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def call(url, key="", payload=None, timeout=100):
    headers = {"Accept": "application/json"}
    if key:
        headers["Authorization"] = "Bearer " + key
    if payload is not None:
        headers["Content-Type"] = "application/json"
    data = None if payload is None else json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = Request(url, headers=headers, data=data)
    try:
        with build_opener(NoRedirect()).open(request, timeout=timeout) as response:
            return json.loads(response.read(5_000_001).decode("utf-8"))
    except HTTPError as error:
        messages = {401: "模型服务认证失败。", 403: "模型服务拒绝访问。", 429: "模型服务限流或额度不足。",
                    404: "模型或接口地址不存在。"}
        raise Problem(messages.get(error.code, f"模型服务返回 HTTP {error.code}。"), 502)
    except (URLError, OSError):
        raise Problem("无法连接模型服务或请求超时，请检查服务地址与网络。", 502)
    except (UnicodeError, ValueError):
        raise Problem("模型接口没有返回有效 JSON。", 502)


def endpoint(value):
    value = field(value, "接口地址", 600).rstrip("/")
    if not value:
        return value
    url = urlsplit(value)
    if (url.scheme not in {"http", "https"} or not url.hostname or url.username is not None
            or url.query or url.fragment or any(char.isspace() for char in value)):
        raise Problem("接口地址必须是有效的 HTTP 或 HTTPS 基础地址。")
    if url.scheme == "http" and url.hostname not in {"127.0.0.1", "localhost", "::1"}:
        raise Problem("非本机模型接口需使用 HTTPS。")
    return value


def executable():
    command = shutil.which("codex.exe" if os.name == "nt" else "codex")
    if not command:
        name = "codex.exe" if os.name == "nt" else "codex"
        raise Problem(f"找不到 Codex CLI。请确保 {name} 位于 PATH。", 503)
    return command


class Models:
    def __init__(self, root):
        self.file = root / "providers.json"
        self.config = DEFAULTS.copy()
        if self.file.is_file():
            self.config.update(json.loads(self.file.read_text(encoding="utf-8")))

    def settings(self):
        return {"default": self.config["default"], "providers": [
            dict(self.config[kind], id=kind, name=name, key_env=KEYS.get(kind, ""),
                 key_present=bool(os.getenv(KEYS[kind])) if kind in KEYS else False,
                 external=self.external(kind, self.config[kind]["url"]))
            for kind, name in PROVIDERS.items()
        ]}

    @staticmethod
    def external(kind, url):
        return kind in {"codex", "openai"} or (bool(url) and urlsplit(url).hostname not in {
            "127.0.0.1", "localhost", "::1",
        })

    def save(self, data):
        kind = data.get("provider")
        if not isinstance(kind, str) or kind not in PROVIDERS:
            raise Problem("模型服务无效。")
        config = dict(self.config)
        config[kind] = {"model": field(data.get("model", ""), "模型名称", 160),
                        "url": endpoint(data.get("url", "")) if kind in {"compatible", "ollama"} else DEFAULTS[kind]["url"]}
        if data.get("default") is True:
            config["default"] = kind
        save_json(self.file, config)
        self.config = config
        return self.settings()

    def select(self, kind, model_required=True, url=None):
        if not isinstance(kind, str) or kind not in PROVIDERS:
            raise Problem("请选择模型服务。")
        settings = dict(self.config[kind], kind=kind, key=os.getenv(KEYS.get(kind, ""), ""))
        if url is not None and kind in {"ollama", "compatible"}:
            settings["url"] = endpoint(url)
        if kind == "codex":
            settings["command"] = executable()
        else:
            if not settings["url"] or (model_required and not settings["model"]):
                raise Problem("请先在模型设置中填写接口地址和模型名称。")
            if kind == "openai" and not settings["key"]:
                raise Problem("请设置环境变量 OPENAI_API_KEY，并重启 Novel Studio。")
        return settings

    def check(self, kind):
        settings = self.select(kind, False)
        if kind == "codex":
            try:
                version = subprocess.run([settings["command"], "--version"], stdout=subprocess.PIPE,
                                         stderr=subprocess.DEVNULL, timeout=8, check=True)
                auth = subprocess.run([settings["command"], "login", "status"], stdout=subprocess.DEVNULL,
                                      stderr=subprocess.DEVNULL, timeout=8)
            except (OSError, subprocess.SubprocessError):
                raise Problem("无法检查 Codex CLI，请在终端运行 codex login status。", 502)
            if auth.returncode != 0:
                raise Problem("Codex CLI 未登录。请在终端运行 codex login。", 401)
            return version.stdout.decode("utf-8", errors="replace").strip() + " · 已登录"
        http_catalog(settings)
        return "接口已连接"

    def catalog(self, kind, url=None):
        settings = self.select(kind, model_required=False, url=url)
        if kind == "codex":
            rows = codex_catalog(settings["command"])
            return model_options(rows, "model", "displayName", fallback="id")
        if kind == "ollama":
            return model_options(http_catalog(settings), "model", "name", fallback="name")
        return model_options(http_catalog(settings), "id", "display_name")

    @staticmethod
    def generate(settings, instructions, content, schema, cancelled):
        kind, model, url, key = (settings[name] for name in ("kind", "model", "url", "key"))
        if cancelled.is_set():
            raise Problem("任务已取消。")
        if kind == "codex":
            text = codex(settings, instructions, content, schema, cancelled)
        else:
            messages = [{"role": "system", "content": instructions}, {"role": "user", "content": content}]
            if kind == "openai":
                data = call(url + "/responses", key, {
                    "model": model, "instructions": instructions, "input": content, "store": False,
                    "text": {"format": {"type": "json_schema", "name": "novel_studio", "strict": True, "schema": schema}},
                })
                try:
                    text = "\n".join(part["text"] for item in data["output"] if item["type"] == "message"
                                     for part in item["content"] if part["type"] == "output_text")
                except (KeyError, TypeError):
                    raise Problem("OpenAI 返回的结果格式不正确。", 502)
            elif kind == "ollama":
                data = call(url + "/api/chat", payload={
                    "model": model, "messages": messages, "stream": False, "format": schema,
                })
                text = nested_text(data, "message", "content")
            else:
                data = call(url + "/chat/completions", key, {"model": model, "messages": messages})
                text = nested_text(data, "choices", 0, "message", "content")
        if not isinstance(text, str):
            raise Problem("模型没有返回文本。", 502)
        text = text.strip()
        if text.startswith("```") and text.endswith("```"):
            text = text.partition("\n")[2][:-3].strip()
        try:
            value = json.loads(text)
        except ValueError:
            raise Problem("模型返回的结果无法解析。请重试或更换模型。", 502)
        if not isinstance(value, dict):
            raise Problem("模型返回的结构不正确。", 502)
        return value


def nested_text(data, *keys):
    try:
        for key in keys:
            data = data[key]
        return data
    except (TypeError, KeyError, IndexError):
        raise Problem("模型接口返回的结构不正确。", 502)


def http_catalog(settings):
    ollama = settings["kind"] == "ollama"
    route, key = ("/api/tags", "models") if ollama else ("/models", "data")
    response = call(settings["url"] + route, settings["key"], timeout=10)
    if not isinstance(response, dict) or not isinstance(response.get(key), list):
        raise Problem("模型目录格式不正确。", 502)
    return response[key]


def model_options(rows, key, label_key, fallback=None):
    models = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        model = row.get(key)
        if not model and fallback:
            model = row.get(fallback)
        if not isinstance(model, str) or not 0 < len(model) <= 160 or not model.strip():
            continue
        label = row.get(label_key)
        models.setdefault(model, {"id": model, "label": label[:160] if isinstance(label, str) and label.strip() else model})
    return list(models.values())


def codex_catalog(command):
    timeout = time.monotonic() + 12
    messages = Queue()

    def receive_lines(output):
        for line in output:
            messages.put(line)
        messages.put(None)

    def send(process, method, params, request_id=None):
        message = {"method": method, "params": params}
        if request_id is not None:
            message["id"] = request_id
        process.stdin.write(json.dumps(message).encode("utf-8") + b"\n")
        process.stdin.flush()

    def result(request_id):
        while time.monotonic() < timeout:
            line = messages.get(timeout=max(0, timeout - time.monotonic()))
            if line is None:
                break
            message = json.loads(line)
            if message.get("id") == request_id:
                if "result" in message and isinstance(message["result"], dict):
                    return message["result"]
                break
        raise ValueError("Missing model catalog response")

    try:
        with tempfile.TemporaryDirectory(prefix="novel-models-") as folder, subprocess.Popen(
            [command, "app-server", "-c", 'model_provider="openai"'], cwd=folder,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        ) as process:
            reader = Thread(target=receive_lines, args=(process.stdout,), daemon=True)
            reader.start()
            try:
                send(process, "initialize", {"clientInfo": {"name": "novel_studio", "version": __version__}}, 0)
                result(0)
                send(process, "initialized", {})
                cursor, request_id, rows = None, 1, []
                while True:
                    send(process, "model/list", {"cursor": cursor, "includeHidden": False}, request_id)
                    catalog = result(request_id)
                    if not isinstance(catalog.get("data"), list):
                        raise ValueError("Invalid model catalog")
                    rows.extend(catalog["data"])
                    cursor = catalog.get("nextCursor")
                    if not cursor:
                        return rows
                    request_id += 1
            finally:
                if process.poll() is None:
                    process.kill()
                reader.join(timeout=1)
    except (OSError, ValueError, Empty, AttributeError):
        raise Problem("无法读取 Codex 模型目录。请检查 CLI 版本或登录状态，也可以手工输入模型。", 502)


def codex(settings, instructions, content, schema, cancelled):
    with tempfile.TemporaryDirectory(prefix="novel-studio-") as folder:
        schema_file = Path(folder) / "output-schema.json"
        result_file = Path(folder) / "result.json"
        save_json(schema_file, schema)
        command = [settings["command"], "exec", "--skip-git-repo-check", "--ephemeral",
                   "--ignore-user-config", "--ignore-rules", "--disable", "shell_tool", "--sandbox", "read-only",
                   "-c", 'approval_policy="never"', "--output-schema", str(schema_file),
                   "-o", str(result_file)]
        if settings["model"]:
            command.extend(["--model", settings["model"]])
        payload = (instructions + "\n\n" + content).encode("utf-8")
        try:
            with subprocess.Popen(command + ["-"], cwd=folder, stdin=subprocess.PIPE,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as process:
                started = time.monotonic()
                while True:
                    try:
                        process.communicate(payload, timeout=0.25)
                        break
                    except subprocess.TimeoutExpired:
                        payload = None
                        if cancelled.is_set() or time.monotonic() - started > 150:
                            process.kill()
                            process.communicate()
                            raise Problem("任务已取消。" if cancelled.is_set() else "Codex CLI 执行超时。", 502)
                if process.returncode != 0 or not result_file.is_file():
                    raise Problem("Codex CLI 执行失败，请检查登录、模型访问权限和使用额度。", 502)
        except OSError:
            raise Problem("无法启动 Codex CLI，请检查安装方式及 PATH。", 502)
        return result_file.read_text(encoding="utf-8")

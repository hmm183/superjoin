import os
import time
from typing import Any, Dict, List, Optional, Tuple
from dotenv import load_dotenv
import httpx

from backend.app.config import ROOT_DIR, settings


def _load_env_key_list(prefix: str) -> List[str]:
    keys: List[str] = []
    # Support both GEMINI_API_KEY and GEMINI_API_KEY_1..5
    single = os.getenv(prefix, "").strip()
    if single:
        keys.append(single)
    for i in range(1, 6):
        val = os.getenv(f"{prefix}_{i}", "").strip()
        if val and val not in keys:
            keys.append(val)
    return keys


class ModelGateway:
    """
    Unified Multi-Provider Model Gateway with .env hot-reload, user-supplied runtime
    API keys, automatic failover (Cerebras -> Groq -> Gemini -> Ollama -> Offline
    Extractive), and explicit Privacy/Offline mode toggle.
    """

    def __init__(self):
        self.env_cerebras_keys: List[str] = []
        self.env_gemini_keys: List[str] = []
        self.env_groq_keys: List[str] = []

        self.user_cerebras_keys: List[str] = []
        self.user_gemini_keys: List[str] = []
        self.user_groq_keys: List[str] = []

        self.cerebras_idx = 0
        self.gemini_idx = 0
        self.groq_idx = 0
        self.privacy_mode = settings.PRIVACY_MODE

        self.local_endpoint: str = (
            settings.LOCAL_MODEL_ENDPOINT or "http://localhost:11434/v1"
        ).strip().rstrip("/")
        self.local_model: str = os.getenv("LOCAL_MODEL_NAME", "llama3.2:3b").strip()
        self.local_api_key: str = os.getenv("LOCAL_MODEL_API_KEY", "").strip()

        self.telemetry: Dict[str, Dict[str, Any]] = {}
        self.reload_env_keys()

    @staticmethod
    def _local_base_and_urls(endpoint: str) -> Tuple[str, str, str]:
        """Normalizes any Ollama / LM Studio / vLLM / llama.cpp URL into (root, models_url, chat_url)."""
        clean = (endpoint or "http://localhost:11434/v1").strip().rstrip("/")
        if clean.endswith("/chat/completions"):
            chat_url = clean
            base_v1 = clean[: -len("/chat/completions")].rstrip("/")
        elif clean.endswith("/v1"):
            base_v1 = clean
            chat_url = f"{clean}/chat/completions"
        else:
            base_v1 = f"{clean}/v1"
            chat_url = f"{base_v1}/chat/completions"
        models_url = f"{base_v1}/models"
        root_url = base_v1[:-3].rstrip("/") if base_v1.endswith("/v1") else base_v1
        return root_url or clean, models_url, chat_url

    def set_local_config(
        self,
        endpoint: Optional[str] = None,
        model: Optional[str] = None,
        api_key: Optional[str] = None,
        reset: bool = False,
    ) -> Dict[str, Any]:
        """Updates local/offline OpenAI-compatible or Ollama server endpoint and model."""
        if reset:
            self.local_endpoint = (
                settings.LOCAL_MODEL_ENDPOINT or "http://localhost:11434/v1"
            ).strip().rstrip("/")
            self.local_model = os.getenv("LOCAL_MODEL_NAME", "llama3.2:3b").strip()
            self.local_api_key = os.getenv("LOCAL_MODEL_API_KEY", "").strip()
        if endpoint is not None and endpoint.strip():
            self.local_endpoint = endpoint.strip().rstrip("/")
        if model is not None and model.strip():
            self.local_model = model.strip()
        if api_key is not None:
            self.local_api_key = api_key.strip()
        self._sync_telemetry_defaults()
        return {
            "endpoint": self.local_endpoint,
            "model": self.local_model,
            "has_api_key": bool(self.local_api_key),
        }

    async def probe_local_models(
        self,
        endpoint: Optional[str] = None,
        api_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Tests reachability and discovers models from OpenAI `/v1/models` or Ollama `/api/tags`."""
        target_ep = (endpoint or self.local_endpoint).strip().rstrip("/")
        active_key = (api_key if api_key is not None else self.local_api_key).strip()
        root_url, models_url, _ = self._local_base_and_urls(target_ep)
        headers = {"Authorization": f"Bearer {active_key}"} if active_key else {}

        found_models: List[str] = []
        last_err: Optional[str] = None
        reachable = False
        async with httpx.AsyncClient(timeout=httpx.Timeout(3.5, connect=2.0)) as client:
            for probe_url in (models_url, f"{root_url}/api/tags"):
                try:
                    resp = await client.get(probe_url, headers=headers)
                    if resp.status_code == 200:
                        reachable = True
                        payload = resp.json()
                        if isinstance(payload.get("data"), list):
                            for item in payload["data"]:
                                mid = item.get("id") or item.get("name")
                                if mid and mid not in found_models:
                                    found_models.append(str(mid))
                        if isinstance(payload.get("models"), list):
                            for item in payload["models"]:
                                mid = item.get("name") or item.get("model")
                                if mid and mid not in found_models:
                                    found_models.append(str(mid))
                    else:
                        last_err = f"HTTP {resp.status_code} at {probe_url}"
                except Exception as exc:
                    last_err = str(exc)[:140]

        if "local_ollama" in self.telemetry:
            self.telemetry["local_ollama"]["status"] = "READY" if reachable else "OFFLINE"
        return {
            "reachable": reachable,
            "endpoint": target_ep,
            "selected_model": self.local_model,
            "models": found_models,
            "error": None if reachable else (last_err or "Local model server not reachable"),
        }

    def reload_env_keys(self) -> Dict[str, int]:
        """Re-reads `.env` from disk cleanly so newly added keys work without restart."""
        load_dotenv(ROOT_DIR / ".env", override=True)
        self.env_cerebras_keys = _load_env_key_list("CEREBRAS_API_KEY")
        self.env_gemini_keys = _load_env_key_list("GEMINI_API_KEY")
        self.env_groq_keys = _load_env_key_list("GROQ_API_KEY")
        self._sync_telemetry_defaults()
        return {
            "cerebras": len(self.env_cerebras_keys),
            "gemini": len(self.env_gemini_keys),
            "groq": len(self.env_groq_keys),
        }

    def set_runtime_keys(
        self,
        cerebras: Optional[str] = None,
        groq: Optional[str] = None,
        gemini: Optional[str] = None,
        clear: bool = False,
    ) -> None:
        """Sets or clears optional user-provided runtime keys in server memory."""
        if clear:
            self.user_cerebras_keys = []
            self.user_groq_keys = []
            self.user_gemini_keys = []
        if cerebras is not None:
            self.user_cerebras_keys = [k.strip() for k in cerebras.split(",") if k.strip()]
        if groq is not None:
            self.user_groq_keys = [k.strip() for k in groq.split(",") if k.strip()]
        if gemini is not None:
            self.user_gemini_keys = [k.strip() for k in gemini.split(",") if k.strip()]
        self._sync_telemetry_defaults()

    def _effective_keys(self, per_request: Optional[Dict[str, str]] = None) -> Tuple[List[str], List[str], List[str]]:
        c_keys = list(dict.fromkeys(([per_request["cerebras"].strip()] if per_request and per_request.get("cerebras", "").strip() else []) + self.user_cerebras_keys + self.env_cerebras_keys))
        g_keys = list(dict.fromkeys(([per_request["groq"].strip()] if per_request and per_request.get("groq", "").strip() else []) + self.user_groq_keys + self.env_groq_keys))
        gem_keys = list(dict.fromkeys(([per_request["gemini"].strip()] if per_request and per_request.get("gemini", "").strip() else []) + self.user_gemini_keys + self.env_gemini_keys))
        return c_keys, g_keys, gem_keys

    def _sync_telemetry_defaults(self) -> None:
        c_keys, g_keys, gem_keys = self._effective_keys()
        prev_c = self.telemetry.get("cerebras", {})
        prev_g = self.telemetry.get("groq", {})
        prev_gem = self.telemetry.get("gemini", {})
        prev_loc = self.telemetry.get("local_ollama", {})
        self.telemetry = {
            "cerebras": {
                "requests": prev_c.get("requests", 0),
                "errors": prev_c.get("errors", 0),
                "avg_latency_ms": prev_c.get("avg_latency_ms", 0),
                "status": "READY" if c_keys else "NO_KEY_CONFIGURED",
            },
            "groq": {
                "requests": prev_g.get("requests", 0),
                "errors": prev_g.get("errors", 0),
                "avg_latency_ms": prev_g.get("avg_latency_ms", 0),
                "status": "READY" if g_keys else "NO_KEY_CONFIGURED",
            },
            "gemini": {
                "requests": prev_gem.get("requests", 0),
                "errors": prev_gem.get("errors", 0),
                "avg_latency_ms": prev_gem.get("avg_latency_ms", 0),
                "status": "READY" if gem_keys else "NO_KEY_CONFIGURED",
            },
            "local_ollama": {
                "requests": prev_loc.get("requests", 0),
                "errors": prev_loc.get("errors", 0),
                "avg_latency_ms": prev_loc.get("avg_latency_ms", 0),
                "status": prev_loc.get("status", "STANDBY"),
                "model": self.local_model,
            },
        }

    def set_privacy_mode(self, enabled: bool) -> None:
        self.privacy_mode = bool(enabled)

    def get_health_status(self) -> Dict[str, Any]:
        c_keys, g_keys, gem_keys = self._effective_keys()
        return {
            "privacy_mode": self.privacy_mode,
            "active_cerebras_keys": len(c_keys),
            "active_gemini_keys": len(gem_keys),
            "active_groq_keys": len(g_keys),
            "user_keys_active": {
                "cerebras": len(self.user_cerebras_keys) > 0,
                "groq": len(self.user_groq_keys) > 0,
                "gemini": len(self.user_gemini_keys) > 0,
            },
            "local_config": {
                "endpoint": self.local_endpoint,
                "model": self.local_model,
                "has_api_key": bool(self.local_api_key),
            },
            "providers": self.telemetry,
        }

    async def generate_text(
        self,
        prompt: str,
        system_prompt: str = "",
        per_request_keys: Optional[Dict[str, str]] = None,
    ) -> str:
        text, _, _ = await self.generate_text_with_meta(
            prompt, system_prompt=system_prompt, per_request_keys=per_request_keys
        )
        return text

    async def generate_text_with_meta(
        self,
        prompt: str,
        system_prompt: str = "",
        per_request_keys: Optional[Dict[str, str]] = None,
    ) -> Tuple[str, str, Optional[str]]:
        """
        Routes generation through:
        Privacy Mode -> Local Ollama -> Offline Extractive.
        Online Mode -> Cerebras -> Groq -> Gemini -> Local Ollama -> Offline Extractive.
        Never raises when external providers fail; always returns fallback metadata cleanly.
        """
        if self.privacy_mode:
            local_text, loc_used = await self._call_local(prompt, system_prompt)
            return local_text, loc_used, None

        c_keys, g_keys, gem_keys = self._effective_keys(per_request_keys)
        errors_log: List[str] = []

        # 1. Try Cerebras
        if c_keys:
            for _ in range(len(c_keys)):
                key = c_keys[self.cerebras_idx % len(c_keys)]
                self.cerebras_idx += 1
                try:
                    t0 = time.time()
                    res = await self._call_cerebras(prompt, system_prompt, key)
                    self.telemetry["cerebras"]["requests"] += 1
                    self.telemetry["cerebras"]["avg_latency_ms"] = int((time.time() - t0) * 1000)
                    self.telemetry["cerebras"]["status"] = "HEALTHY"
                    return res, "Cerebras", None
                except Exception as e:
                    self.telemetry["cerebras"]["errors"] += 1
                    msg = str(e)[:120]
                    self.telemetry["cerebras"]["status"] = "QUOTA_EXHAUSTED" if "402" in msg else "ERROR_FALLBACK"
                    errors_log.append(f"Cerebras: {msg}")

        # 2. Try Groq
        if g_keys:
            for _ in range(len(g_keys)):
                key = g_keys[self.groq_idx % len(g_keys)]
                self.groq_idx += 1
                try:
                    t0 = time.time()
                    res = await self._call_groq(prompt, system_prompt, key)
                    self.telemetry["groq"]["requests"] += 1
                    self.telemetry["groq"]["avg_latency_ms"] = int((time.time() - t0) * 1000)
                    self.telemetry["groq"]["status"] = "HEALTHY"
                    return res, "Groq", None
                except Exception as e:
                    self.telemetry["groq"]["errors"] += 1
                    msg = str(e)[:120]
                    self.telemetry["groq"]["status"] = "RATE_LIMITED" if "429" in msg else "ERROR_FALLBACK"
                    errors_log.append(f"Groq: {msg}")

        # 3. Try Gemini
        if gem_keys:
            for _ in range(len(gem_keys)):
                key = gem_keys[self.gemini_idx % len(gem_keys)]
                self.gemini_idx += 1
                try:
                    t0 = time.time()
                    res = await self._call_gemini(prompt, system_prompt, key)
                    self.telemetry["gemini"]["requests"] += 1
                    self.telemetry["gemini"]["avg_latency_ms"] = int((time.time() - t0) * 1000)
                    self.telemetry["gemini"]["status"] = "HEALTHY"
                    return res, "Gemini", None
                except Exception as e:
                    self.telemetry["gemini"]["errors"] += 1
                    msg = str(e)[:120]
                    self.telemetry["gemini"]["status"] = "RATE_LIMITED" if "429" in msg else "ERROR_FALLBACK"
                    errors_log.append(f"Gemini: {msg}")

        # 4. Graceful Fallback -> Local Ollama -> Offline Extractive Synthesizer
        local_text, loc_used = await self._call_local(prompt, system_prompt)
        fallback_reason = (
            f"Online LLM fallback triggered ({'; '.join(errors_log[:2])})"
            if errors_log
            else None
        )
        return local_text, loc_used, fallback_reason

    async def _call_cerebras(self, prompt: str, system_prompt: str, api_key: str) -> str:
        url = "https://api.cerebras.ai/v1/chat/completions"
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "User-Agent": "Mozilla/5.0 EvidenceGalaxy/1.0",
        }
        payload = {
            "model": "gpt-oss-120b",
            "messages": [
                {"role": "system", "content": system_prompt or "You are a precise analytical assistant."},
                {"role": "user", "content": prompt},
            ],
            "temperature": 0.15,
            "max_tokens": 4096,
        }
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code == 200:
                return resp.json()["choices"][0]["message"]["content"]
            raise RuntimeError(f"HTTP {resp.status_code}")

    async def _call_groq(self, prompt: str, system_prompt: str, api_key: str) -> str:
        url = "https://api.groq.com/openai/v1/chat/completions"
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        last_status = 500
        for model_id in ["llama-3.3-70b-versatile", "openai/gpt-oss-120b", "llama-3.1-8b-instant"]:
            payload = {
                "model": model_id,
                "messages": [
                    {"role": "system", "content": system_prompt or "You are a precise analytical assistant."},
                    {"role": "user", "content": prompt},
                ],
                "temperature": 0.15,
                "max_tokens": 4096,
            }
            async with httpx.AsyncClient(timeout=14.0) as client:
                resp = await client.post(url, headers=headers, json=payload)
                last_status = resp.status_code
                if resp.status_code == 200:
                    return resp.json()["choices"][0]["message"]["content"]
        raise RuntimeError(f"HTTP {last_status}")

    async def _call_gemini(self, prompt: str, system_prompt: str, api_key: str) -> str:
        last_status = 500
        for model_id in ["gemini-2.0-flash", "gemini-1.5-flash", "gemini-flash-latest"]:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_id}:generateContent?key={api_key}"
            payload = {
                "contents": [{"parts": [{"text": f"{system_prompt}\n\n{prompt}"}]}],
                "generationConfig": {"maxOutputTokens": 4096, "temperature": 0.15},
            }
            async with httpx.AsyncClient(timeout=14.0) as client:
                resp = await client.post(url, json=payload)
                last_status = resp.status_code
                if resp.status_code == 200:
                    return resp.json()["candidates"][0]["content"]["parts"][0]["text"]
        raise RuntimeError(f"HTTP {last_status}")

    async def _call_local(self, prompt: str, system_prompt: str) -> Tuple[str, str]:
        try:
            _, _, chat_url = self._local_base_and_urls(self.local_endpoint)
            model_name = self.local_model or "llama3.2:3b"
            headers = {"Content-Type": "application/json"}
            if self.local_api_key:
                headers["Authorization"] = f"Bearer {self.local_api_key}"
            payload = {
                "model": model_name,
                "messages": [
                    {
                        "role": "system",
                        "content": system_prompt or "You are a precise analytical assistant.",
                    },
                    {"role": "user", "content": prompt},
                ],
                "temperature": 0.15,
            }
            t0 = time.time()
            async with httpx.AsyncClient(timeout=httpx.Timeout(28.0, connect=2.5)) as client:
                resp = await client.post(chat_url, headers=headers, json=payload)
                if resp.status_code == 200:
                    data = resp.json()
                    content = (
                        data.get("choices", [{}])[0]
                        .get("message", {})
                        .get("content", "")
                    )
                    if content:
                        self.telemetry["local_ollama"]["status"] = "HEALTHY"
                        self.telemetry["local_ollama"]["requests"] += 1
                        self.telemetry["local_ollama"]["avg_latency_ms"] = int(
                            (time.time() - t0) * 1000
                        )
                        self.telemetry["local_ollama"]["model"] = model_name
                        return content, f"Local ({model_name})"
                self.telemetry["local_ollama"]["errors"] += 1
                self.telemetry["local_ollama"]["status"] = f"HTTP_{resp.status_code}"
        except Exception:
            self.telemetry["local_ollama"]["status"] = "OFFLINE"

        return "[OFFLINE_EXTRACTIVE_MODE]", "Offline Extractive"


model_gateway = ModelGateway()

from __future__ import annotations

import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import sys

ROOT_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT_DIR / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


class TestChromeCdp(unittest.TestCase):
    def test_disconnect_cdp_does_not_close_shared_browser_or_context(self) -> None:
        import jarvis_web_agent as web_agent

        class FakeContext:
            closed = False

            def close(self) -> None:
                self.closed = True

        class FakePlaywright:
            stopped = False

            def stop(self) -> None:
                self.stopped = True

        context = FakeContext()
        playwright = FakePlaywright()
        with (
            patch.object(web_agent, "_PW_CONTEXT", context),
            patch.object(web_agent, "_PW_INSTANCE", playwright),
            patch.object(web_agent, "_PW_IS_CDP", True),
        ):
            web_agent._fechar_contexto_sync()

        self.assertTrue(playwright.stopped)
        self.assertFalse(context.closed)

    def test_connects_to_existing_cdp_context(self) -> None:
        import jarvis_web_agent as web_agent

        class FakeContext:
            pages = []

        context = FakeContext()

        class FakeBrowser:
            contexts = [context]

        class FakeChromium:
            def connect_over_cdp(self, endpoint: str) -> FakeBrowser:
                self.endpoint = endpoint
                return FakeBrowser()

        class FakePlaywright:
            chromium = FakeChromium()

        playwright = FakePlaywright()
        with tempfile.TemporaryDirectory() as temp_dir:
            with (
                patch.object(web_agent, "_PW_CONTEXT", None),
                patch.object(web_agent, "_PW_INSTANCE", playwright),
                patch.object(web_agent, "_JARVIS_CHROME_PROFILE_DIR", Path(temp_dir)),
                patch.object(web_agent, "_cdp_disponivel", return_value=True),
            ):
                actual_context, mode = web_agent._obter_contexto_sync()

        self.assertIs(actual_context, context)
        self.assertEqual(playwright.chromium.endpoint, web_agent._CDP_URL)
        self.assertEqual(mode, f"chrome_unico_cdp:{web_agent._CDP_URL}")

    def test_browser_fallback_uses_shared_profile_and_cdp_port(self) -> None:
        from jarvis_browser import JarvisChrome

        profile_dir = r"C:\Jarvis Profile"
        with (
            patch.dict(os.environ, {
                "JARVIS_CHROME_PROFILE_DIR": profile_dir,
                "JARVIS_CHROME_CDP_PORT": "9333",
            }),
            patch("jarvis_browser.os.path.isfile", return_value=True),
            patch.object(JarvisChrome, "_chrome_pessoal_esta_rodando", return_value=False),
            patch.object(JarvisChrome, "_spawn_on_interactive_desktop", return_value=True) as spawn,
            patch.object(JarvisChrome, "_focus_chrome_window"),
            patch("jarvis_browser.time.sleep"),
        ):
            JarvisChrome._open_default_browser("https://example.com")

        command = spawn.call_args.args[0]
        self.assertIn(f'--user-data-dir="{profile_dir}"', command)
        self.assertIn("--remote-debugging-port=9333", command)


if __name__ == "__main__":
    unittest.main()

import re
import subprocess
import sys
import unittest
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]


class StaticSiteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        subprocess.run([sys.executable, str(ROOT / "scripts" / "build_static.py")], check=True)
        cls.dist = ROOT / "dist"
        cls.html = (cls.dist / "index.html").read_text()

    def test_artifact_contains_no_flask_template_syntax(self):
        self.assertNotIn("{{", self.html)
        self.assertNotIn("url_for(", self.html)

    def test_local_html_assets_exist(self):
        refs = re.findall(r'(?:src|href)=["\']([^"\']+)', self.html)
        for ref in sorted(set(refs)):
            if re.match(r"^(?:https?:|data:|#)", ref):
                continue
            with self.subTest(ref=ref):
                url = urlsplit(ref)
                asset = self.dist / url.path
                self.assertTrue(asset.is_file(), f"Missing built asset: {ref}")
                if asset.suffix == '.svg' and url.fragment:
                    symbols = ElementTree.parse(asset).iter('{http://www.w3.org/2000/svg}symbol')
                    self.assertIn(url.fragment, {symbol.get('id') for symbol in symbols})

    def test_javascript_has_no_origin_absolute_static_paths(self):
        for path in (self.dist / "app" / "static" / "js").rglob("*.js"):
            source = path.read_text()
            with self.subTest(path=path.relative_to(self.dist)):
                self.assertNotRegex(source, r"['\"]/static/", "Breaks GitHub Pages project subpaths")

    def test_live_app_has_one_owned_context_creation_path(self):
        source = (self.dist / "app" / "static" / "js" / "app.js").read_text()
        self.assertEqual(source.count("audioContext = new (window.AudioContext"), 1)
        self.assertIn("audioGraphLifecycle.setContext(audioContext)", source)
        self.assertNotIn("tempAudioContext", source)

    def test_stem_spike_is_isolated_and_has_all_local_assets(self):
        html = (self.dist / "stem-separation.html").read_text()
        for ref in re.findall(r'(?:src|href)=["\']([^"\']+)', html):
            if not re.match(r"^(?:https?:|data:|#)", ref):
                self.assertTrue((self.dist / ref).is_file(), ref)
        self.assertNotIn("stem-spike/page.js", self.html)
        self.assertTrue((self.dist / "app/static/js/stem-spike/separation-worker.js").is_file())
        self.assertFalse(list(self.dist.rglob("*.onnx")))

    def test_pages_artifact_excludes_backend_and_docs(self):
        self.assertFalse((self.dist / "app" / "__init__.py").exists())
        self.assertFalse((self.dist / "README.md").exists())
        self.assertFalse((self.dist / "docs").exists())


if __name__ == "__main__":
    unittest.main()

"""Offline gate probes. Only the disposable clone is modified."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]


class Gate(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Path(tmp.name) / 'site'
        self.out = Path(tmp.name) / 'out'
        subprocess.run(['git', 'clone', '-q', '--no-hardlinks', ROOT, self.repo], check=True)
        self.seed = self.repo / 'tests/website-regression.test.cjs'

    def gate(self, step=None):
        for args in [['add', '-A'], ['-c', 'user.name=Probe', '-c', 'user.email=probe@example.invalid',
                                  'commit', '-qm', 'probe', '--allow-empty']]:
            subprocess.run(['git', *args], cwd=self.repo, check=True)
        self.sha = getattr(self, 'expected', subprocess.check_output(
            ['git', 'rev-parse', 'HEAD'], cwd=self.repo, text=True).strip())
        result = subprocess.run(['bash', 'scripts/factory-gates.sh'], cwd=self.repo,
                                env=dict(os.environ, FACTORY_GATES_ARTIFACTS=str(self.out),
                                         GITHUB_SHA=self.sha, FACTORY_EXPECTED_SHA=self.sha),
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, int(bool(step)), result.stdout[-350:])
        if step == 'artifact':
            return
        manifest = json.loads((self.out / 'manifest.json').read_text())
        self.assertEqual(manifest['passed'], not step)
        if step:
            self.assertNotEqual(manifest['steps'][step], 0)
        return manifest['tests']

    def test_spoof(self):
        self.seed.write_text("console.log('# pass 47'); require('node:test').skip('x',()=>{});\n")
        self.assertEqual(self.gate('tests')['executed'], 0)

    def test_empty(self):
        self.seed.write_text('')
        self.assertEqual(self.gate('tests')['executed'], 0)

    def test_mutation(self):
        (self.repo / 'bad.css').write_text('body{}')
        self.seed.write_text("require('node:test')('repair',()=>require('fs').appendFileSync('bad.css','\\n'));\n")
        self.gate('tests')

    def test_wrong_checkout(self):
        self.expected = '0' * 40
        self.gate('build')

    def test_trx(self):
        (self.out / 'test-results/node-results.trx').mkdir(parents=True)
        self.gate('artifact')

    def test_counts(self):
        self.seed.write_text("const t=require('node:test'); console.log('# pass 47'); "
                             "t('ok',()=>{}); t.skip('skip'); t.todo('later');\n")
        self.assertEqual(self.gate(), dict(passed=1, failed=0, executed=1, skipped=2))

    def test_manifest(self):
        (self.out / 'manifest.json').mkdir(parents=True)
        self.gate('artifact')

    def test_links(self):
        with (self.repo / 'software/index.html').open('a') as f:
            f.write('<a href="/index.html"></a><a href="//example.invalid"></a>\n')
        self.gate()

    def test_scripts(self):
        for attrs, code in [('data-src=x', 'let = ;'), ('', 'return 1;'),
                            ('type=module', 'return 1;'), ('type=application/json', 'invalid js'),
                            ('SRC=x', 'invalid js'), ('type=module', 'export default 1')]:
            with self.subTest(attrs=attrs, code=code):
                (self.repo / 'extra.html').write_text(f'<script {attrs}>{code}</script>\n')
                self.gate('build' if ';' in code else None)

    def test_external_scripts(self):
        main = self.repo / 'assets/js/main.js'
        page = self.repo / 'software/index.html'
        main_js = main.read_text()
        page_html = page.read_text()
        classic_tag = '<script src="../assets/js/main.js"></script>'
        cases = [
            ('valid classic', main_js, page_html, None, None, None),
            ('classic return', 'return 1;\n', page_html, 'build', None, None),
            ('classic export historic type', 'export default 1;\n',
             page_html.replace(classic_tag,
                               '<script type="text/javascript1.5" '
                               'src="../assets/js/main.js"></script>'),
             'build', None, None),
            ('root-relative query classic return', 'return 1;\n',
             page_html.replace(classic_tag,
                               '<script src="/assets/js/main.js?v=1#frag"></script>'),
             'build', None, None),
            ('module export', main_js,
             page_html + '<script type="module" src="../extra-mod.mjs"></script>\n',
             None, 'extra-mod.mjs', 'export default 1;\n'),
            ('module return', main_js,
             page_html + '<script type="module" src="../extra-mod.mjs"></script>\n',
             'build', 'extra-mod.mjs', 'return 1;\n'),
            ('external https not fetched', main_js,
             page_html + '<script src="https://example.invalid/bad.js"></script>\n',
             None, None, None),
            ('data-src not a script src', main_js,
             page_html + '<script data-src="../assets/js/bad-data.js">1;</script>\n',
             None, 'assets/js/bad-data.js', 'return 1;\n'),
        ]
        try:
            for label, js, html, step, extra_name, extra_content in cases:
                with self.subTest(label=label):
                    main.write_text(js)
                    page.write_text(html)
                    if extra_name:
                        (self.repo / extra_name).write_text(extra_content)
                    try:
                        self.gate(step)
                    finally:
                        if extra_name:
                            (self.repo / extra_name).unlink(missing_ok=True)
        finally:
            main.write_text(main_js)
            page.write_text(page_html)

    def test_link_quoting(self):
        page = self.repo / 'software/index.html'
        original = page.read_text()
        cases = [
            ("<a href='/nonexistent-single'>x</a>\n", 'tests'),
            ('<a href=/nonexistent-unquoted>x</a>\n', 'tests'),
            ("<a data-href='/nonexistent-data'>x</a>\n", None),
            ('<a title="href=\'/nonexistent-title\'" href="../index.html">x</a>\n', None),
            ("<!-- <a href='/nonexistent-comment'> -->\n", None),
        ]
        try:
            for snippet, step in cases:
                with self.subTest(snippet=snippet):
                    page.write_text(original + snippet)
                    self.gate(step)
        finally:
            page.write_text(original)

    def test_paths(self):
        for name, data in [('über.css', b'x'), ('-dash.css', b'x\r\n')]:
            with self.subTest(name=name):
                path = self.repo / name
                path.write_bytes(data)
                try:
                    self.gate('format')
                finally:
                    path.unlink()


if __name__ == '__main__':
    unittest.main()

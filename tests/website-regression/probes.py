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

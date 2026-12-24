"""Offline gate probes. Only the disposable clone is modified."""
import json
import os
from pathlib import Path
import shutil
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

    def gate(self, step=None, env_updates=None):
        for args in [['add', '-A'], ['-c', 'user.name=Probe', '-c', 'user.email=probe@example.invalid',
                                  'commit', '-qm', 'probe', '--allow-empty']]:
            subprocess.run(['git', *args], cwd=self.repo, check=True)
        self.sha = getattr(self, 'expected', subprocess.check_output(
            ['git', 'rev-parse', 'HEAD'], cwd=self.repo, text=True).strip())
        env = dict(os.environ, FACTORY_GATES_ARTIFACTS=str(self.out),
                   GITHUB_SHA=self.sha, FACTORY_EXPECTED_SHA=self.sha)
        for name in ('FACTORY_GATE_MODE', 'FACTORY_EXPECTED_TREE', 'FACTORY_CONTROLLER_CHECKOUT',
                     'GITHUB_WORKSPACE', 'GITHUB_REPOSITORY', 'GITHUB_ACTIONS'):
            env.pop(name, None)
        for name, value in (env_updates or {}).items():
            if value is None:
                env.pop(name, None)
            else:
                env[name] = value
        result = subprocess.run(['bash', 'scripts/factory-gates.sh'], cwd=self.repo,
                                env=env, capture_output=True, text=True)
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

    def test_native_wrong_github_sha(self):
        self.gate('build', {'GITHUB_SHA': '0' * 40})

    def _git(self, repo, *args):
        subprocess.run(['git', *args], cwd=repo, check=True, capture_output=True)

    def _head(self, repo):
        return subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=repo, text=True).strip()

    def _tree(self, repo):
        return subprocess.check_output(
            ['git', 'rev-parse', 'HEAD^{tree}'], cwd=repo, text=True).strip()

    def _controller(self, remote='https://github.com/AndreasKrieger/agent-factory'):
        controller = self.repo.parent / 'controller'
        if controller.exists():
            shutil.rmtree(controller)
        controller.mkdir(parents=True)
        self._git(controller, 'init', '-q')
        (controller / 'controller.txt').write_text('controller\n')
        self._git(controller, 'add', '-A')
        self._git(controller, '-c', 'user.name=Probe', '-c', 'user.email=probe@example.invalid',
                  'commit', '-qm', 'controller')
        if remote:
            self._git(controller, 'remote', 'add', 'origin', remote)
        return controller

    def _target_remote(self, url='https://github.com/AndreasKrieger/andreaskrieger.github.io'):
        remotes = subprocess.check_output(
            ['git', 'remote'], cwd=self.repo, text=True).split()
        if 'origin' in remotes:
            self._git(self.repo, 'remote', 'set-url', 'origin', url)
        else:
            self._git(self.repo, 'remote', 'add', 'origin', url)

    def cross_gate(self, step=None, env_updates=None):
        controller = self.repo.parent / 'controller'
        env = dict(os.environ, FACTORY_GATES_ARTIFACTS=str(self.out),
                   FACTORY_GATE_MODE='cross-repo', GITHUB_ACTIONS='true',
                   GITHUB_REPOSITORY='AndreasKrieger/agent-factory',
                   GITHUB_SHA=self._head(controller) if (controller / '.git').exists() else '0' * 40,
                   GITHUB_WORKSPACE=str(self.repo.parent),
                   FACTORY_CONTROLLER_CHECKOUT=str(controller),
                   FACTORY_EXPECTED_SHA=self._head(self.repo),
                   FACTORY_EXPECTED_TREE=self._tree(self.repo))
        for name, value in (env_updates or {}).items():
            if value is None:
                env.pop(name, None)
            else:
                env[name] = value
        result = subprocess.run(['bash', 'scripts/factory-gates.sh'], cwd=self.repo,
                                env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, int(bool(step)), result.stdout[-1200:])
        if step == 'artifact':
            return None
        manifest = json.loads((self.out / 'manifest.json').read_text())
        self.assertEqual(manifest['passed'], not step)
        if step:
            self.assertNotEqual(manifest['steps'][step], 0)
        return manifest

    def test_cross_repo_success(self):
        controller = self._controller('https://github.com/AndreasKrieger/agent-factory.git')
        self._target_remote()
        manifest = self.cross_gate(env_updates={'GITHUB_REPOSITORY': 'andreaskrieger/agent-factory'})
        self.assertEqual(manifest['controllerRepo'], 'AndreasKrieger/agent-factory')
        self.assertEqual(manifest['controllerCommitSha'], self._head(controller))
        self.assertEqual(manifest['controllerTreeSha'], self._tree(controller))
        self.assertEqual(manifest['executionMode'], 'cross-repo')
        self.assertEqual(manifest['targetRepo'], 'AndreasKrieger/andreaskrieger.github.io')
        self.assertEqual(manifest['commitSha'], self._head(self.repo))
        self.assertEqual(manifest['treeSha'], self._tree(self.repo))
        self.gate()
        native = json.loads((self.out / 'manifest.json').read_text())
        for field in ('controllerRepo', 'controllerCommitSha', 'controllerTreeSha',
                      'executionMode', 'targetRepo'):
            self.assertNotIn(field, native)

    def test_cross_repo_rejections(self):
        def stage_dirty(controller):
            (controller / 'controller.txt').write_text('dirty\n')
            self._git(controller, 'add', 'controller.txt')

        workspace = self.repo.parent
        cases = [
            ('missing actions', {'GITHUB_ACTIONS': None}, None),
            ('actions not true', {'GITHUB_ACTIONS': 'false'}, None),
            ('wrong repository', {'GITHUB_REPOSITORY': 'AndreasKrieger/andreaskrieger.github.io'}, None),
            ('missing repository', {'GITHUB_REPOSITORY': None}, None),
            ('github sha mismatch', {'GITHUB_SHA': '0' * 40}, None),
            ('missing github sha', {'GITHUB_SHA': None}, None),
            ('missing workspace', {'GITHUB_WORKSPACE': None}, None),
            ('wrong workspace', {'GITHUB_WORKSPACE': str(self.out)}, None),
            ('missing controller checkout', {'FACTORY_CONTROLLER_CHECKOUT': None}, None),
            ('controller is target dir with equal sha',
             {'FACTORY_CONTROLLER_CHECKOUT': str(self.repo), 'GITHUB_SHA': self._head(self.repo)}, None),
            ('controller not direct child',
             {'FACTORY_CONTROLLER_CHECKOUT': str(workspace / 'controller' / 'sub')}, None),
            ('controller dir missing',
             {'FACTORY_CONTROLLER_CHECKOUT': str(workspace / 'missing-controller')}, None),
            ('controller remote wrong repo', {},
             lambda c: self._git(c, 'remote', 'set-url', 'origin',
                                 'https://github.com/AndreasKrieger/andreaskrieger.github.io')),
            ('controller remote ssh', {},
             lambda c: self._git(c, 'remote', 'set-url', 'origin',
                                 'git@github.com:AndreasKrieger/agent-factory.git')),
            ('controller remote missing', {}, lambda c: self._git(c, 'remote', 'remove', 'origin')),
            ('target remote wrong repo', {},
             lambda c: self._target_remote('https://github.com/AndreasKrieger/agent-factory')),
            ('target remote missing', {}, lambda c: self._git(self.repo, 'remote', 'remove', 'origin')),
            ('controller dirty worktree', {}, lambda c: (c / 'controller.txt').write_text('dirty\n')),
            ('controller dirty index', {}, stage_dirty),
            ('missing expected sha', {'FACTORY_EXPECTED_SHA': None}, None),
            ('missing expected tree', {'FACTORY_EXPECTED_TREE': None}, None),
            ('expected sha mismatch', {'FACTORY_EXPECTED_SHA': '0' * 40}, None),
            ('expected tree mismatch', {'FACTORY_EXPECTED_TREE': '0' * 40}, None),
            ('expected sha short', {'FACTORY_EXPECTED_SHA': self._head(self.repo)[:39]}, None),
            ('expected tree malformed', {'FACTORY_EXPECTED_TREE': 'z' * 40}, None),
            ('expected sha uppercase', {'FACTORY_EXPECTED_SHA': self._head(self.repo).upper()}, None),
            ('expected tree uppercase', {'FACTORY_EXPECTED_TREE': self._tree(self.repo).upper()}, None),
            ('unknown mode', {'FACTORY_GATE_MODE': 'bogus'}, None),
            ('unknown mode spelling', {'FACTORY_GATE_MODE': 'cross_repo'}, None),
        ]
        for label, updates, mutate in cases:
            with self.subTest(label=label):
                controller = self._controller()
                self._target_remote()
                if mutate:
                    mutate(controller)
                self.cross_gate('build', updates)

    def test_cross_repo_noncanonical_remote_authorities(self):
        for remote in ("https://github.com:0/AndreasKrieger/agent-factory",
                       "https://@github.com/AndreasKrieger/agent-factory"):
            with self.subTest(remote=remote):
                self._controller(remote)
                self._target_remote()
                self.cross_gate('build')

    def test_cross_repo_controller_untracked_file(self):
        controller = self._controller()
        self._target_remote()
        (controller / 'untracked.txt').write_text('unexpected\n')
        self.cross_gate('build')

    def test_cross_repo_artifacts_overlap_controller(self):
        controller = self._controller()
        self._target_remote()
        self.out = controller / 'results'
        self.cross_gate('artifact')
        self.assertFalse(self.out.exists())

    def test_explicit_empty_mode_fails_closed(self):
        self.gate('build', {'FACTORY_GATE_MODE': ''})

    def test_cross_repo_target_mutation_during_tests(self):
        self._controller()
        self._target_remote()
        self.seed.write_text("require('node:test')('mutate target',()=>require('fs').appendFileSync('index.html','x'));\n")
        self._git(self.repo, 'add', '-A')
        self._git(self.repo, '-c', 'user.name=Probe', '-c', 'user.email=probe@example.invalid',
                  'commit', '-qm', 'probe')
        self.cross_gate('tests')

    def test_cross_repo_controller_mutation_during_tests(self):
        controller = self._controller()
        self._target_remote()
        victim = controller / 'controller.txt'
        self.seed.write_text(
            "require('node:test')('mutate controller',()=>require('fs').appendFileSync("
            + json.dumps(str(victim)) + ",'x'));\n")
        self._git(self.repo, 'add', '-A')
        self._git(self.repo, '-c', 'user.name=Probe', '-c', 'user.email=probe@example.invalid',
                  'commit', '-qm', 'probe')
        self.cross_gate('tests')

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

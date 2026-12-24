#!/usr/bin/env bash
# Linux gate entry point. Python's standard library handles HTML, paths and
# evidence serialization. Node parses JS and runs the isolated test suite.
set -eu
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
exec python3 - <<'PY'
import datetime
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import subprocess
import sys
import traceback
from urllib.parse import unquote, urljoin, urlsplit


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds')


GIT_ENV = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
GIT_ENV.update(GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull,
               GIT_CONFIG_SYSTEM=os.devnull, GIT_NO_REPLACE_OBJECTS='1')
GIT_COMMAND = ['git', '--no-replace-objects', '-c', 'core.fsmonitor=false',
               '-c', 'core.untrackedCache=false']


def git(*args):
    return subprocess.check_output([*GIT_COMMAND, *args], env=GIT_ENV)


def paths(*args):
    return {Path(os.fsdecode(p)) for p in git('ls-files', '-z', *args).split(b'\0') if p}


root = Path.cwd()
started = now()
commit = git('rev-parse', 'HEAD').decode().strip()
tree = git('rev-parse', commit + '^{tree}').decode().strip()
tracked = {Path(os.fsdecode(p)) for p in git('ls-tree', '-rz', '--name-only', commit).split(b'\0') if p}
out = Path(os.environ.get('FACTORY_GATES_ARTIFACTS') or 'factory-gates-artifacts').absolute()
results = out / 'test-results'
manifest = out / 'manifest.json'
outputs = [manifest, out / 'gate.log', results / 'node-results.trx', results / 'node-test.log']
GATE_MODE = os.environ.get('FACTORY_GATE_MODE', 'native')
CONTROLLER_REPO = 'AndreasKrieger/agent-factory'
TARGET_REPO = 'AndreasKrieger/andreaskrieger.github.io'
controller_identity = None


def check_destination():
    if out.resolve() != out or results.resolve() != results or out == root:
        raise ValueError('unsafe artifact directory')
    if out.is_relative_to(root / '.git') or any((root / p).is_relative_to(out) for p in tracked | paths()):
        raise ValueError('artifact directory overlaps repository data')
    if GATE_MODE == 'cross-repo':
        checkout_raw = os.environ.get('FACTORY_CONTROLLER_CHECKOUT')
        workspace_raw = os.environ.get('GITHUB_WORKSPACE')
        if checkout_raw:
            checkout = Path(checkout_raw)
            if not checkout.is_absolute() and workspace_raw:
                checkout = Path(workspace_raw) / checkout
            if checkout.is_absolute():
                controller = checkout.resolve()
                if out.is_relative_to(controller) or controller.is_relative_to(out):
                    raise ValueError('artifact directory overlaps controller data')
    for p in outputs:
        if p.is_symlink() or (p.exists() and (not p.is_file() or p.stat().st_nlink != 1)):
            raise ValueError(f'unsafe artifact file: {p}')


check_destination()
results.mkdir(parents=True, exist_ok=True)
for p in outputs:
    p.unlink(missing_ok=True)
log = []
steps = dict(build=None, tests=None, format=None)
counts = None
sdk = None


def _required_env(name):
    value = os.environ.get(name)
    if not value:
        raise RuntimeError(f'missing gate metadata: {name}')
    return value


def _is_object_id(value):
    return len(value) == 40 and all(c in '0123456789abcdef' for c in value)


def _git_in(repo_path, *args):
    return subprocess.check_output([*GIT_COMMAND, '-C', str(repo_path), *args], env=GIT_ENV)


def _check_remote(repo_path, expected_repo):
    urls = _git_in(repo_path, 'config', '--local', '--get-all', 'remote.origin.url').decode().splitlines()
    if len(urls) != 1:
        raise RuntimeError('checkout must have exactly one origin remote')
    expected = ('https://github.com/' + expected_repo).lower()
    if urls[0].lower() not in (expected, expected + '.git'):
        raise RuntimeError('unexpected checkout origin remote')


def verify_cross_repo():
    global controller_identity
    if os.environ.get('GITHUB_ACTIONS') != 'true':
        raise RuntimeError('cross-repo gate requires GITHUB_ACTIONS=true')
    if _required_env('GITHUB_REPOSITORY').lower() != CONTROLLER_REPO.lower():
        raise RuntimeError('unexpected GITHUB_REPOSITORY')
    workspace = Path(_required_env('GITHUB_WORKSPACE')).resolve()
    checkout = Path(_required_env('FACTORY_CONTROLLER_CHECKOUT'))
    controller = (checkout if checkout.is_absolute() else workspace / checkout).resolve()
    target = root.resolve()
    if (controller == target or controller.parent != workspace
            or target.parent != workspace or not workspace.is_dir()
            or not controller.is_dir()):
        raise RuntimeError('checkouts must be distinct direct children of GITHUB_WORKSPACE')
    if Path(os.fsdecode(_git_in(controller, 'rev-parse', '--show-toplevel').rstrip(b'\n'))).resolve() != controller:
        raise RuntimeError('controller checkout toplevel mismatch')
    _check_remote(controller, CONTROLLER_REPO)
    _check_remote(target, TARGET_REPO)
    controller_commit = _git_in(controller, 'rev-parse', 'HEAD').decode().strip()
    controller_tree = _git_in(
        controller, 'rev-parse', controller_commit + '^{tree}').decode().strip()
    if not _is_object_id(controller_commit) or not _is_object_id(controller_tree):
        raise RuntimeError('controller identity mismatch')
    if _required_env('GITHUB_SHA') != controller_commit:
        raise RuntimeError('GITHUB_SHA does not match controller HEAD')
    expected_sha = _required_env('FACTORY_EXPECTED_SHA')
    expected_tree = _required_env('FACTORY_EXPECTED_TREE')
    if not _is_object_id(expected_sha) or not _is_object_id(expected_tree):
        raise RuntimeError('expected target identity malformed')
    if expected_sha != commit or expected_tree != tree:
        raise RuntimeError('expected target identity mismatch')
    if controller_identity is None:
        controller_identity = (controller_commit, controller_tree)
    elif controller_identity != (controller_commit, controller_tree):
        raise RuntimeError('controller identity changed during gate')
    if _git_in(controller, 'write-tree').decode().strip() != controller_tree:
        raise RuntimeError('controller index mismatch')
    if _git_in(controller, 'status', '--porcelain=v1', '--untracked-files=all').strip():
        raise RuntimeError('controller working tree is dirty')
    if any(entry and not entry.startswith(b"H ")
           for entry in _git_in(controller, 'ls-files', '-v', '-z').split(b"\0")):
        raise RuntimeError('controller index has unverifiable flags')


def verify():
    if GATE_MODE not in ('native', 'cross-repo'):
        raise RuntimeError('unknown gate mode')
    if GATE_MODE == 'cross-repo':
        verify_cross_repo()
        mismatch = (Path(os.fsdecode(git('rev-parse', '--show-toplevel').rstrip(b'\n'))) != root
                    or commit != os.environ.get('FACTORY_EXPECTED_SHA')
                    or git('rev-parse', 'HEAD').decode().strip() != commit
                    or git('write-tree').decode().strip() != tree)
    else:
        mismatch = (Path(os.fsdecode(git('rev-parse', '--show-toplevel').rstrip(b'\n'))) != root
                    or commit != os.environ.get('FACTORY_EXPECTED_SHA', commit)
                    or commit != os.environ.get('GITHUB_SHA', commit)
                    or git('rev-parse', 'HEAD').decode().strip() != commit
                    or git('write-tree').decode().strip() != tree)
    if mismatch:
        raise RuntimeError('checkout identity mismatch')
    if any(entry and not entry.startswith(b"H ") for entry in git("ls-files", "-v", "-z").split(b"\0")):
        raise RuntimeError("unverifiable index flags")
    git('diff', '--exit-code', '--quiet', '--no-ext-diff', commit, '--')
    # Evidence is buffered until all checks finish. No path exclusions.
    if paths('--others', '--exclude-standard'):
        raise RuntimeError('unexpected untracked files')


def node(*args, source=None):
    run = subprocess.run(['node', *args], input=source, capture_output=True, text=True,
                         errors='replace')
    if run.stderr:
        log.append(run.stderr)
    run.check_returncode()
    return run.stdout.strip()


JS_MIME_TYPES = frozenset((
    'application/ecmascript', 'application/javascript',
    'application/x-ecmascript', 'application/x-javascript',
    'text/ecmascript', 'text/javascript', 'text/javascript1.0',
    'text/javascript1.1', 'text/javascript1.2', 'text/javascript1.3',
    'text/javascript1.4', 'text/javascript1.5', 'text/jscript',
    'text/livescript', 'text/x-ecmascript', 'text/x-javascript'))


def script_kind(raw_type):
    if raw_type is None:
        return 'classic'
    value = raw_type.strip().lower()
    if not value:
        return 'classic'
    if value == 'module':
        return 'module'
    essence = value.split(';', 1)[0].strip()
    return 'classic' if essence in JS_MIME_TYPES else None


class Scripts(HTMLParser):
    def __init__(self, page):
        super().__init__()
        self.page = page
        self.mode = None

    def check_external(self, src, kind):
        if src is None:
            return
        src = ''.join(ch for ch in src if ch not in '\t\r\n').strip()
        if not src:
            return
        parsed = urlsplit(src)
        if parsed.scheme or parsed.netloc or not parsed.path:
            return
        joined = urljoin('/' + self.page.as_posix(), src)
        raw = unquote(urlsplit(joined).path)
        if not raw:
            return
        candidate = root / raw.lstrip('/')
        resolved_root = root.resolve()
        resolved = candidate.resolve()
        if resolved != resolved_root and not resolved.is_relative_to(resolved_root):
            raise ValueError(f'external script escapes repository: {src}')
        if not resolved.is_file():
            return
        data = resolved.read_text(encoding='utf8')
        if kind == 'module':
            node('--input-type=module', '--check', source=data)
        else:
            node('-e', "new (require('node:vm').Script)(require('fs').readFileSync(0,'utf8'))",
                 source=data)

    def handle_starttag(self, tag, attrs):
        if tag != 'script':
            return
        attrs = dict(reversed(attrs))
        kind = script_kind(attrs.get('type'))
        self.mode = None
        if 'src' in attrs:
            if kind is not None:
                self.check_external(attrs.get('src'), kind)
            return
        self.mode = kind

    def handle_data(self, data):
        if self.cdata_elem != 'script':
            return
        if self.mode == 'module':
            node('--input-type=module', '--check', source=data)
        elif self.mode == 'classic':
            node('-e', "new (require('node:vm').Script)(require('fs').readFileSync(0,'utf8'))",
                 source=data)


def build():
    global sdk
    sdk = node('--version')
    for page in ('index.html', 'software/index.html', 'vlip/index.html',
                 'stepshot/index.html', 'datenschutz.html', 'impressum.html'):
        if Path(page) not in tracked or not Path(page).read_bytes().strip():
            raise ValueError(f'missing or empty: {page}')
    for p in sorted(tracked):
        if p.suffix in ('.js', '.cjs', '.mjs'):
            log.append(f'checking {p}')
            node('--check', '--', str(p.absolute()))
        elif p.suffix == '.html':
            log.append(f'checking {p}')
            parser = Scripts(p)
            parser.feed(p.read_text(encoding='utf8'))
            parser.close()
            if parser.cdata_elem == 'script':
                raise ValueError(f'unclosed script in {p}')


def tests():
    global counts, test_log
    run = subprocess.run(['node', '--test', '--test-reporter=./tests/website-regression/reporter.cjs',
                          'tests/website-regression.test.cjs'], capture_output=True, text=True,
                         errors='replace')
    if run.stderr:
        log.append(run.stderr)
    check_destination()
    test_log = run.stderr
    data = json.loads(run.stdout)
    if set(data) != {'passed', 'failed', 'skipped'} or any(
            type(n) is not int or n < 0 for n in data.values()):
        raise ValueError('invalid test counters')
    counts = data
    counts['executed'] = data['passed'] + data['failed']
    log.append(str(counts))
    run.check_returncode()
    if not counts['executed'] or counts['failed']:
        raise ValueError('no executed tests or failed tests')


def formatting():
    for p in sorted(tracked):
        code = p.suffix in ('.html', '.css', '.js', '.cjs', '.mjs', '.sh', '.yml', '.yaml', '.py')
        if code or p.suffix == '.md' or p.name == 'CNAME':
            data = p.read_bytes()
            if b'\r' in data or (code and data and not data.endswith(b'\n')):
                raise ValueError(f'invalid line endings: {p}')


for name, action in [('build', build), ('tests', tests), ('format', formatting)]:
    log.append(f'== {name} ==')
    try:
        verify()
        action()
        verify()
        steps[name] = 0
    except Exception:
        steps[name] = 1
        log.append(traceback.format_exc())
        break

passed = all(rc == 0 for rc in steps.values())
check_destination()
if counts is not None:
    outputs[3].write_text(test_log)
    outcome = 'Completed' if steps['tests'] == 0 else 'Failed'
    total = counts['executed'] + counts['skipped']
    outputs[2].write_text(f'''<?xml version="1.0" encoding="UTF-8"?>
<TestRun xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010" name="node-test">
  <ResultSummary outcome="{outcome}">
    <Counters total="{total}" executed="{counts['executed']}" passed="{counts['passed']}" failed="{counts['failed']}" notExecuted="{counts['skipped']}" />
  </ResultSummary>
</TestRun>
''')
log.append(str(steps))
outputs[1].write_text('\n'.join(log) + '\n')
print('\n'.join(log))
manifest_data = dict(commitSha=commit, treeSha=tree, sdkVersion=sdk,
                     target='node: static website', steps=steps, tests=counts,
                     passed=passed, startedAtUtc=started, finishedAtUtc=now())
if GATE_MODE == 'cross-repo':
    # Null controller hashes on early failure mean no verified controller identity;
    # never manufacture an authenticated-looking hash for a failed checkout.
    manifest_data.update(controllerRepo=CONTROLLER_REPO,
                         controllerCommitSha=controller_identity[0] if controller_identity else None,
                         controllerTreeSha=controller_identity[1] if controller_identity else None,
                         executionMode='cross-repo', targetRepo=TARGET_REPO)
manifest.write_text(json.dumps(manifest_data, indent=2) + '\n')
sys.exit(0 if passed else 1)
PY

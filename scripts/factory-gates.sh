#!/usr/bin/env bash
# factory-gates.sh — Website (andreaskrieger.github.io) mirror of the
# dispatcher's gate contract.
#
# Same manifest contract as the factory-gates.sh scripts in
# agent-factory (.NET) and vlip (Rust): writes gate.log,
# test-results/*.trx and manifest.json into the artifact directory
# ($FACTORY_GATES_ARTIFACTS, default ./factory-gates-artifacts),
# manifest always written (EXIT trap), passed = build/tests/format
# exits all zero AND test counts consistent (executed == passed +
# failed, executed > 0, failed == 0). Prints no credentials.
#
# Step mapping for a static, no-build website (Node is the runtime):
#   build  = static integrity: the entry pages exist and are
#            non-empty, and every JavaScript the pages ship parses —
#            standalone .js/.cjs/.mjs files and inline <script> blocks
#            (classic/module only; external src= and non-JS types are
#            skipped) are syntax-checked with `node --check`.
#            Known limit: a literal "</script>" inside a JS string
#            would truncate one extracted block; the site is
#            machine-generated and carries no such block today.
#   tests  = the contract test command of website issue #2, run
#            verbatim: node --test tests/website-regression.test.cjs
#            Counts are parsed from the runner's summary lines
#            (TAP "# pass N" up to node 22, spec-reporter "ℹ pass N"
#            from node 24) and
#            mirrored into a TRX counters report (the transport
#            format the verifier reads). A missing test file yields
#            no counts and a non-zero tests exit: fail-closed, never
#            an uncounted pass.
#   format = text hygiene of the tracked sources: no CRLF in any
#            tracked text file, and a final newline in the tracked
#            code files (*.html, *.css, *.js, *.cjs, *.mjs, *.sh,
#            *.yml). Prose files (README.md, CNAME) predate the rule
#            and are covered by the CRLF check only.
set -uo pipefail

STARTED_AT_UTC="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

ARTIFACTS=""
TEST_RESULTS_DIR=""
GATE_LOG=""
MANIFEST_PATH=""
MANIFEST_WRITTEN=0
BUILD_EXIT=""
TESTS_EXIT=""
FORMAT_EXIT=""
TESTS_PASSED=""
TESTS_FAILED=""
TESTS_SKIPPED=""
TESTS_EXECUTED=""
COMMIT_SHA=""
TREE_SHA=""
SDK_VERSION=""
TARGET="node: static website (index, software, vlip, stepshot, datenschutz, impressum)"
PASSED=0
PASSED_STR="false"
FINISHED_AT_UTC=""
INLINE_TMP=""

REQUIRED_PAGES=("index.html" "software/index.html" "vlip/index.html" "stepshot/index.html" "datenschutz.html" "impressum.html")

log_line() {
    printf '%s\n' "$*" | tee -a "$GATE_LOG"
}

compute_passed() {
    PASSED=0
    if [ "${BUILD_EXIT:-}" = "0" ] \
        && [ "${TESTS_EXIT:-}" = "0" ] \
        && [ "${FORMAT_EXIT:-}" = "0" ] \
        && [ "${TESTS_FAILED:-}" = "0" ] \
        && [ "${TESTS_EXECUTED:-0}" -gt 0 ] 2>/dev/null \
        && [ "${TESTS_EXECUTED:-}" = "$(( ${TESTS_PASSED:-0} + ${TESTS_FAILED:-0} ))" ] 2>/dev/null; then
        PASSED=1
    fi
    if [ "$PASSED" = "1" ]; then
        PASSED_STR="true"
    else
        PASSED_STR="false"
    fi
}

capture_identity() {
    COMMIT_SHA="$(git rev-parse HEAD 2>/dev/null || true)"
    TREE_SHA="$(git rev-parse 'HEAD^{tree}' 2>/dev/null || true)"
    SDK_VERSION="$(node --version 2>/dev/null || true)"
}

write_manifest() {
    if [ "${MANIFEST_WRITTEN:-0}" = "1" ]; then
        return 0
    fi
    if [ -z "${MANIFEST_PATH:-}" ]; then
        # Early exit before the artifacts setup ran (repo-root or
        # mkdir failure): still leave a manifest where the workflow
        # uploads from, so the failure keeps its diagnostics. Step
        # exits stay null and passed stays false - the verifier
        # escalates a counts-missing, non-proven failure instead of
        # ever treating it as a verdict.
        local fallback_dir="${FACTORY_GATES_ARTIFACTS:-./factory-gates-artifacts}"
        case "$fallback_dir" in
            /*) ;;
            *) fallback_dir="$PWD/${fallback_dir#./}" ;;
        esac
        ARTIFACTS="$fallback_dir"
        MANIFEST_PATH="$ARTIFACTS/manifest.json"
    fi
    mkdir -p "$ARTIFACTS" 2>/dev/null || true
    FINISHED_AT_UTC="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    capture_identity
    compute_passed

    if command -v python3 >/dev/null 2>&1; then
        if FG_COMMIT_SHA="$COMMIT_SHA" \
            FG_TREE_SHA="$TREE_SHA" \
            FG_SDK_VERSION="$SDK_VERSION" \
            FG_TARGET="$TARGET" \
            FG_BUILD_EXIT="$BUILD_EXIT" \
            FG_TESTS_EXIT="$TESTS_EXIT" \
            FG_FORMAT_EXIT="$FORMAT_EXIT" \
            FG_TESTS_PASSED="$TESTS_PASSED" \
            FG_TESTS_FAILED="$TESTS_FAILED" \
            FG_TESTS_SKIPPED="$TESTS_SKIPPED" \
            FG_TESTS_EXECUTED="$TESTS_EXECUTED" \
            FG_PASSED="$PASSED_STR" \
            FG_STARTED_AT_UTC="$STARTED_AT_UTC" \
            FG_FINISHED_AT_UTC="$FINISHED_AT_UTC" \
            python3 - >"$MANIFEST_PATH" <<'PYEOF'
import json
import os

def text_or_none(value):
    return value if value else None

def int_or_none(value):
    try:
        return int(value) if value else None
    except ValueError:
        return None

env = os.environ
if env.get("FG_TESTS_PASSED", "") != "":
    tests = {
        "passed": int_or_none(env.get("FG_TESTS_PASSED", "")),
        "failed": int_or_none(env.get("FG_TESTS_FAILED", "")),
        "skipped": int_or_none(env.get("FG_TESTS_SKIPPED", "")),
        "executed": int_or_none(env.get("FG_TESTS_EXECUTED", "")),
    }
else:
    tests = None

manifest = {
    "commitSha": text_or_none(env.get("FG_COMMIT_SHA", "")),
    "treeSha": text_or_none(env.get("FG_TREE_SHA", "")),
    "sdkVersion": text_or_none(env.get("FG_SDK_VERSION", "")),
    "target": text_or_none(env.get("FG_TARGET", "")),
    "steps": {
        "build": int_or_none(env.get("FG_BUILD_EXIT", "")),
        "tests": int_or_none(env.get("FG_TESTS_EXIT", "")),
        "format": int_or_none(env.get("FG_FORMAT_EXIT", "")),
    },
    "tests": tests,
    "passed": env.get("FG_PASSED", "") == "true",
    "startedAtUtc": env.get("FG_STARTED_AT_UTC", ""),
    "finishedAtUtc": env.get("FG_FINISHED_AT_UTC", ""),
}
print(json.dumps(manifest, indent=2))
PYEOF
        then
            MANIFEST_WRITTEN=1
            return 0
        fi
    fi

    # Fallback without python3: hand-rolled JSON (values are SHAs,
    # integers and a node version string; quotes escaped minimally).
    esc() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }
    jstr() { if [ -z "${1:-}" ]; then printf 'null'; else printf '"%s"' "$(esc "$1")"; fi; }
    jint() { if [ -z "${1:-}" ]; then printf 'null'; else printf '%s' "$1"; fi; }
    {
        printf '{\n'
        printf '  "commitSha": %s,\n' "$(jstr "$COMMIT_SHA")"
        printf '  "treeSha": %s,\n' "$(jstr "$TREE_SHA")"
        printf '  "sdkVersion": %s,\n' "$(jstr "$SDK_VERSION")"
        printf '  "target": %s,\n' "$(jstr "$TARGET")"
        printf '  "steps": {"build": %s, "tests": %s, "format": %s},\n' \
            "$(jint "$BUILD_EXIT")" "$(jint "$TESTS_EXIT")" "$(jint "$FORMAT_EXIT")"
        if [ -n "$TESTS_PASSED" ]; then
            printf '  "tests": {"passed": %s, "failed": %s, "skipped": %s, "executed": %s},\n' \
                "$(jint "$TESTS_PASSED")" "$(jint "$TESTS_FAILED")" \
                "$(jint "$TESTS_SKIPPED")" "$(jint "$TESTS_EXECUTED")"
        else
            printf '  "tests": null,\n'
        fi
        printf '  "passed": %s,\n' "$PASSED_STR"
        printf '  "startedAtUtc": "%s",\n' "$(esc "$STARTED_AT_UTC")"
        printf '  "finishedAtUtc": "%s"\n' "$(esc "$FINISHED_AT_UTC")"
        printf '}\n'
    } >"$MANIFEST_PATH"
    MANIFEST_WRITTEN=1
    return 0
}

write_trx() {
    # Counters-only TRX mirror of the node test sums (same counter
    # semantics the .NET script reads: executed = passed + failed,
    # skipped carried as notExecuted).
    local total=$(( ${TESTS_PASSED:-0} + ${TESTS_FAILED:-0} + ${TESTS_SKIPPED:-0} ))
    {
        printf '<?xml version="1.0" encoding="UTF-8"?>\n'
        printf '<TestRun xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010" name="node-test">\n'
        printf '  <ResultSummary outcome="%s">\n' "$([ "${TESTS_FAILED:-0}" = "0" ] && [ "${TESTS_EXIT:-1}" = "0" ] && printf 'Completed' || printf 'Failed')"
        printf '    <Counters total="%s" executed="%s" passed="%s" failed="%s" notExecuted="%s" />\n' \
            "$total" "${TESTS_EXECUTED:-0}" "${TESTS_PASSED:-0}" "${TESTS_FAILED:-0}" "${TESTS_SKIPPED:-0}"
        printf '  </ResultSummary>\n'
        printf '</TestRun>\n'
    } >"$TEST_RESULTS_DIR/node-results.trx"
}

finalize() {
    compute_passed
    write_manifest
    if [ "$PASSED" = "1" ]; then
        exit 0
    fi
    exit 1
}

on_exit() {
    if [ "${MANIFEST_WRITTEN:-0}" != "1" ]; then
        write_manifest || true
    fi
    if [ -n "${INLINE_TMP:-}" ] && [ -d "$INLINE_TMP" ]; then
        rm -rf "$INLINE_TMP" || true
    fi
}

# The trap goes in before every exit path below (repo-root and
# artifacts failures included) so a manifest is always attempted.
trap on_exit EXIT

# --- Repo root -----------------------------------------------------------
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" >/dev/null 2>&1 && pwd -P)"
SCRIPT_ROOT="$(cd -- "$SCRIPT_DIR/.." >/dev/null 2>&1 && pwd -P)"
REPO_ROOT="$SCRIPT_ROOT"
if command -v git >/dev/null 2>&1; then
    GIT_TOP="$(git -C "$SCRIPT_ROOT" rev-parse --show-toplevel 2>/dev/null || true)"
    if [ -n "$GIT_TOP" ] && [ -d "$GIT_TOP" ]; then
        REPO_ROOT="$GIT_TOP"
    fi
    unset GIT_TOP
fi
cd "$REPO_ROOT" || {
    printf 'factory-gates: cannot cd to repo root: %s\n' "$REPO_ROOT" >&2
    exit 1
}

# --- Artifacts -----------------------------------------------------------
ARTIFACTS_RAW="${FACTORY_GATES_ARTIFACTS:-./factory-gates-artifacts}"
case "$ARTIFACTS_RAW" in
    /*) ARTIFACTS="$ARTIFACTS_RAW" ;;
    *) ARTIFACTS="$PWD/${ARTIFACTS_RAW#./}" ;;
esac
if ! mkdir -p "$ARTIFACTS/test-results"; then
    printf 'factory-gates: cannot create artifact directory: %s\n' "$ARTIFACTS" >&2
    exit 1
fi
TEST_RESULTS_DIR="$ARTIFACTS/test-results"
GATE_LOG="$ARTIFACTS/gate.log"
MANIFEST_PATH="$ARTIFACTS/manifest.json"
: >"$GATE_LOG" || true

log_line "gate target: $TARGET"

# --- Build (static integrity + JS syntax) --------------------------------
log_line "== build =="
BUILD_EXIT=0
if ! command -v node >/dev/null 2>&1; then
    log_line "node is not on PATH - the gate runtime is missing"
    BUILD_EXIT=127
else
    log_line "node: $(node --version)"
    for page in "${REQUIRED_PAGES[@]}"; do
        if [ -s "$page" ]; then
            log_line "-- page present: $page"
        else
            log_line "-- page MISSING or empty: $page"
            BUILD_EXIT=1
        fi
    done

    # Temp space for the file lists and the extracted inline blocks.
    # A failure here must fail the build step, never silently skip
    # the checks that depend on it.
    INLINE_TMP="$(mktemp -d 2>/dev/null || true)"
    if [ -z "$INLINE_TMP" ] || [ ! -d "$INLINE_TMP" ]; then
        log_line "mktemp failed - cannot prepare the build checks"
        BUILD_EXIT=1
        INLINE_TMP=""
    fi

    # Standalone JS files shipped by the site or the tests.
    JS_FILES="$(git ls-files '*.js' '*.cjs' '*.mjs' 2>/dev/null)" || BUILD_EXIT=1
    while IFS= read -r jsfile; do
        [ -n "$jsfile" ] || continue
        node --check "$jsfile" 2>&1 | tee -a "$GATE_LOG"
        rc=${PIPESTATUS[0]}
        log_line "-- node --check $jsfile (exit $rc)"
        if [ "$rc" != "0" ]; then BUILD_EXIT=$rc; fi
    done <<< "${JS_FILES:-}"

    # Inline <script> blocks: extract the classic/module ones (no src=,
    # no non-JS type) and syntax-check each with node --check.
    HTML_FILES="$(git ls-files '*.html' 2>/dev/null)" || BUILD_EXIT=1
    if [ -z "${HTML_FILES:-}" ]; then
        log_line "no tracked html files - the gate cannot verify the site"
        BUILD_EXIT=1
    fi
    if [ -n "$INLINE_TMP" ] && [ -n "${HTML_FILES:-}" ]; then
        cat >"$INLINE_TMP/extract-inline.cjs" <<'JSEOF'
const fs = require('fs');
const path = require('path');
const outDir = process.argv[2];
const files = process.argv.slice(3);
let n = 0;
for (const file of files) {
    const html = fs.readFileSync(file, 'utf8');
    const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
        const attrs = m[1] || '';
        if (/\bsrc\s*=/.test(attrs)) continue;
        const typeM = attrs.match(/\btype\s*=\s*"([^"]*)"/i) || attrs.match(/\btype\s*=\s*'([^']*)'/i);
        const type = typeM ? typeM[1].trim().toLowerCase() : '';
        const isModule = type === 'module';
        if (!(type === '' || isModule || type === 'text/javascript' || type === 'application/javascript')) continue;
        const out = path.join(outDir, 'inline-' + n + (isModule ? '.mjs' : '.js'));
        fs.writeFileSync(out, m[2]);
        console.log(out);
        n++;
    }
}
JSEOF
        mapfile -t HTML_ARR <<< "$HTML_FILES"
        node "$INLINE_TMP/extract-inline.cjs" "$INLINE_TMP" "${HTML_ARR[@]}" >"$INLINE_TMP/blocks.txt" 2>"$INLINE_TMP/extract.err"
        rc=$?
        if [ -s "$INLINE_TMP/extract.err" ]; then
            cat "$INLINE_TMP/extract.err" | tee -a "$GATE_LOG"
        fi
        if [ "$rc" != "0" ]; then
            log_line "-- inline script extraction failed (exit $rc)"
            BUILD_EXIT=$rc
        else
            while IFS= read -r blockfile; do
                [ -n "$blockfile" ] || continue
                node --check "$blockfile" 2>&1 | tee -a "$GATE_LOG"
                rc=${PIPESTATUS[0]}
                log_line "-- node --check inline block $blockfile (exit $rc)"
                if [ "$rc" != "0" ]; then BUILD_EXIT=$rc; fi
            done < "$INLINE_TMP/blocks.txt"
        fi
    fi
fi
log_line "== build (exit $BUILD_EXIT) =="

# --- Tests (contract command, counted from the TAP summary) --------------
log_line "== tests =="
TEST_LOG="$TEST_RESULTS_DIR/node-test.log"
node --test tests/website-regression.test.cjs 2>&1 | tee -a "$GATE_LOG" >"$TEST_LOG"
TESTS_EXIT=${PIPESTATUS[0]}
tap_count() {
    # TAP summary (node <= 22 when piped): "# pass 5". Spec reporter
    # summary (node >= 24 default): "ℹ pass 5". Both are unambiguous
    # whole-line summary fields; TAP is tried first.
    local key="$1" v
    v="$(sed -nE "s/^# ${key} ([0-9]+)\$/\1/p" "$TEST_LOG" | tail -n 1)"
    if [ -z "$v" ]; then
        v="$(sed -nE "s/^ℹ ${key} ([0-9]+)\$/\1/p" "$TEST_LOG" | tail -n 1)"
    fi
    printf '%s' "$v"
}
P="$(tap_count pass)"; F="$(tap_count fail)"; S="$(tap_count skipped)"
if [ -n "$P" ] && [ -n "$F" ]; then
    TESTS_PASSED="$P"
    TESTS_FAILED="$F"
    TESTS_SKIPPED="${S:-0}"
    TESTS_EXECUTED=$(( TESTS_PASSED + TESTS_FAILED ))
    log_line "tests counted: $TESTS_PASSED passed, $TESTS_FAILED failed, $TESTS_SKIPPED skipped, $TESTS_EXECUTED executed"
    if [ "$TESTS_EXECUTED" -eq 0 ]; then
        log_line "test run executed 0 tests - a green exit code without executed tests is not evidence"
        if [ "$TESTS_EXIT" = "0" ]; then TESTS_EXIT=1; fi
    fi
    write_trx
else
    log_line "no TAP summary counts - the test command produced no counted tests (missing or unrunnable test file); fail-closed"
    if [ "$TESTS_EXIT" = "0" ]; then TESTS_EXIT=1; fi
fi
log_line "== tests (exit $TESTS_EXIT) =="

# --- Format (text hygiene of the tracked sources) -------------------------
log_line "== format =="
FORMAT_EXIT=0
CRLF_FILES="$(git ls-files '*.html' '*.css' '*.js' '*.cjs' '*.mjs' '*.sh' '*.yml' '*.yaml' '*.md' 'CNAME' 2>/dev/null)" || FORMAT_EXIT=1
while IFS= read -r f; do
    [ -n "$f" ] && [ -f "$f" ] || continue
    if grep -q $'\r' "$f" 2>/dev/null; then
        log_line "-- CRLF line endings: $f"
        FORMAT_EXIT=1
    fi
done <<< "${CRLF_FILES:-}"
NL_FILES="$(git ls-files '*.html' '*.css' '*.js' '*.cjs' '*.mjs' '*.sh' '*.yml' '*.yaml' 2>/dev/null)" || FORMAT_EXIT=1
while IFS= read -r f; do
    [ -n "$f" ] && [ -f "$f" ] || continue
    if [ -s "$f" ] && [ -n "$(tail -c 1 "$f" 2>/dev/null)" ]; then
        log_line "-- no final newline: $f"
        FORMAT_EXIT=1
    fi
done <<< "${NL_FILES:-}"
log_line "== format (exit $FORMAT_EXIT) =="

finalize

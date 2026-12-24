"""Open, update or close the refresh alarm: the one GitHub issue about a refresh's problems.

Run by the refresh workflow after the fetch and the data check. A problem is a
fetch failure (data/_status.json), any finding of the data check
(data/_check.json), or a fetch or check that didn't finish.

- With problems, the open alarm's text is replaced by the current ones; without
  an open alarm, a new issue is opened.
- The check reports a jump only in the refresh that brings it in, so the alarm
  keeps the jumps of earlier runs until a person closes it.
- Without problems, the alarm is closed, unless it holds such a jump.
- A jump in rejected data wasn't published, so the next refresh reports it again
  by itself: it is listed, but not kept.

Only an issue the workflow itself opened counts, as anyone can open one.

Standard library only.

Usage (the workflow's own variables name the run, the repository and the API):
    GITHUB_TOKEN=... python pipeline/alarm.py --fetch-exit STATUS

--fetch-exit is the exit status of pipeline/fetch.py. Unless it says that the
fetch finished, the errors in data/_status.json are an earlier run's.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import re
import sys
import urllib.error
import urllib.request
import zlib
from pathlib import Path

from check import JUMP, REPORT
from fetch import SOME_FAILED
from indicator_data import STATUS, load_indicators

ROOT = Path(__file__).resolve().parent.parent
TITLE = "Refresh problems"
LABEL = "refresh-alarm"
# Who opens an issue with a workflow's own token. Nobody else can be this user.
WORKFLOW = "github-actions[bot]"
# The line of the issue's text that keeps the jumps for the next run: compressed JSON in base64, in
# an HTML comment. Text from elsewhere is always inside a table row, so it can't start such a line.
KEPT = "<!-- refresh-alarm-jumps: {} -->"
KEPT_LINE = re.compile(r"^" + KEPT.format("(.*)") + r"\s*$", re.MULTILINE)

# GitHub takes 65,536 characters. In bytes this is on the safe side, whatever the text.
MAX_BODY = 60_000
# The most of it that the kept jumps may take.
MAX_STATE = 30_000
# The longest text of a table cell, in characters.
MAX_MESSAGE = 500


def decide(data: Path, indicators: Path, fetch_exit: str, run: str, alarm: dict | None) -> dict:
    """What to do after a refresh, as {"action": "none" | "open" | "update" | "close", ...}.

    "open" comes with a "title" and a "body", "update" with a "body", "close" with a "comment".
    run is the link to this run; alarm is the open alarm issue, or None.
    """
    sources = read_sources(indicators)
    report = read_json(data / REPORT)
    problems = fetch_problems(data, fetch_exit, sources) + check_problems(report)
    kept, incomplete = read_kept(alarm["body"]) if alarm else ({}, False)
    if not problems and not alarm:
        return {"action": "none"}
    if not problems and not kept and not incomplete:
        return {"action": "close", "comment": f"The latest refresh was clean: {run}"}

    rejected = (report or {}).get("rejected", [])
    current = {jump_id(p): p for p in problems if p["check"] == JUMP}
    for key, p in current.items():
        if p["indicator"] not in rejected:
            kept[key] = {**{k: p[k] for k in ("indicator", "geo", "series", "years")},
                         "message": scrub(p["message"][:10 * MAX_MESSAGE])[:MAX_MESSAGE], "run": run}
    earlier = [j for key, j in kept.items() if key not in current]
    body = write_body(problems, earlier, kept, incomplete, rejected, sources, run)
    if alarm:
        return {"action": "update", "body": body}
    return {"action": "open", "title": TITLE, "body": body}


# ---------------------------------------------------------------- problems

def read_json(path: Path) -> dict | None:
    """The JSON object in a file; None if it is missing or was cut short."""
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return value if isinstance(value, dict) else None


def read_sources(indicators: Path) -> dict[str, str]:
    """The name of each indicator's source; none if the definitions can't be read, which stops the fetch too."""
    try:
        return {ind["id"]: ind["source"]["name"]["en"] for ind in load_indicators(indicators)}
    except (OSError, ValueError, KeyError, TypeError):
        return {}


def fetch_problems(data: Path, fetch_exit: str, sources: dict[str, str]) -> list[dict]:
    """This run's fetch failures. An indicator that is no longer defined keeps its old error forever, so it is left out."""
    status = read_json(data / STATUS)
    if fetch_exit not in ("0", str(SOME_FAILED)) or status is None:
        return [{"indicator": "", "check": "fetch", "message": "the fetch didn't finish: see the run's log"}]
    return [{"indicator": ind_id, "check": "fetch", "message": entry["last_error"]}
            for ind_id, entry in sorted(status.items()) if ind_id in sources and entry.get("last_error")]


def check_problems(report: dict | None) -> list[dict]:
    """The data check's findings, errors first."""
    if report is None:
        return [{"indicator": "", "check": "data check",
                 "message": "the data check didn't finish, so nothing was published: see the run's log"}]
    return sorted(report["findings"], key=lambda f: f["severity"] != "error")


# ---------------------------------------------------------------- kept jumps

def jump_id(jump: dict) -> tuple:
    """Which jump it is. A later revision can change its values, and so its message."""
    return (jump["indicator"], jump["geo"], jump["series"], *jump["years"])


def read_kept(body: str | None) -> tuple[dict[tuple, dict], bool]:
    """The jumps kept in the alarm's text, by jump_id, and whether some may be missing."""
    lines = KEPT_LINE.findall(body or "")
    try:
        state = json.loads(zlib.decompress(base64.b64decode(lines[-1], validate=True)))
        return {jump_id(j): j for j in state["jumps"]}, state["incomplete"]
    except (IndexError, ValueError, KeyError, TypeError, zlib.error):
        return {}, True


def write_kept(kept: dict[tuple, dict], incomplete: bool) -> str:
    state = json.dumps({"jumps": list(kept.values()), "incomplete": incomplete})
    return KEPT.format(base64.b64encode(zlib.compress(state.encode())).decode())


# ---------------------------------------------------------------- the issue's text

def write_body(problems: list[dict], earlier: list[dict], kept: dict[tuple, dict], incomplete: bool,
               rejected: list[str], sources: dict[str, str], run: str) -> str:
    """The issue's text, in at most MAX_BODY bytes: rows that don't fit are counted, not shown."""
    state = write_kept(kept, incomplete)
    while len(state) > MAX_STATE:  # far more jumps than there is data today; the note below says so
        kept, incomplete = dict(list(kept.items())[:len(kept) // 2]), True
        state = write_kept(kept, incomplete)
    room = MAX_BODY - len(state) - 2000  # for the fixed texts

    parts = [f"The [latest refresh]({run}) {'had problems' if problems else 'was clean'}."]
    if problems:
        rows = [[code(p["indicator"]), code(sources.get(p["indicator"])), code(p["check"]),
                 code(p["message"], " (rejected, so not published)" if p["check"] == JUMP and p["indicator"] in rejected else "")]
                for p in problems]
        parts.append(table(["Indicator", "Source", "Check", "Message"], rows, room * 2 // 3 if earlier else room))
        room -= len(parts[-1].encode())
    if earlier:
        rows = [[code(j["indicator"]), code(sources.get(j["indicator"])), code(JUMP), code(j["message"]), f"[run]({j['run']})"]
                for j in earlier]
        parts.append("## Jumps from earlier refreshes")
        parts.append("The data check reports a jump only once, in the refresh that brings it in. "
                     "Close this issue once you have looked at them.")
        parts.append(table(["Indicator", "Source", "Check", "Message", "Run"], rows, room))
    if incomplete:
        parts.append("Jumps from earlier refreshes may be missing here: see this issue's edit history and the "
                     "earlier runs. Close this issue once you have looked at them.")
    parts.append(state)
    return "\n\n".join(parts) + "\n"


def table(head: list[str], rows: list[list[str]], room: int) -> str:
    """A Markdown table with as many of the rows as fit in room bytes."""
    lines = ["| " + " | ".join(row) + " |" for row in [head, ["---"] * len(head), *rows]]
    used = 0
    for i, line in enumerate(lines):
        used += len(line.encode()) + 1
        if used > room:
            return "\n".join(lines[:i]) + f"\n\n… and {len(lines) - i} more: see the run."
    return "\n".join(lines)


def code(text: str | None, note: str = "") -> str:
    """Text from elsewhere as a table cell: one code span, in which GitHub shows no links, images
    or HTML and notifies nobody. The characters that could end the span or the cell are replaced."""
    text = scrub((text or "")[:10 * MAX_MESSAGE])
    text = " ".join("".join(c if c.isprintable() else " " for c in text).split())
    if len(text) > MAX_MESSAGE:
        text = text[:MAX_MESSAGE] + "…"
    text = text.replace("`", "'").replace("|", "¦")
    return f"`{text}`{note}" if text else "–"


# What looks like a credential, and what to put in its place. Rather too much than too little.
REMOVED = "[removed]"
CREDENTIALS = [(re.compile(pattern, re.IGNORECASE), REMOVED if keep is None else keep + REMOVED) for pattern, keep in [
    # Python quotes a header's value when it holds a line break, for example from a badly pasted secret.
    (r"(invalid header value).*", r"\1 "),
    # A header's whole value, to the end of the line.
    (r"\b(authorization|cookie|x-[\w-]*(?:key|token|auth))\b[\\\"']*\s*[:=].*", r"\1: "),
    # A URL's user and password; also when the URL was cut off before the @.
    (r"(://)[^\s/]*@", r"\1"),
    (r"(://)[^\s/:]+:(?!\d+(?:[/?#\s\"']|$))\S+", r"\1"),
    # name=value and "name": "value", quoted (also cut off, or escaped) or not.
    (r"((?:token|passw|pwd|kennwort|secret|api[_-]?key|access[_-]?key|credential|signature|user(?:name)?\b|benutzer|kennung)"
     r"[\w-]*)[\\\"']*\s*[:=]\s*(?:\\*\"[^\"]*\"?|\\*'[^']*'?|[^\s&]+)", r"\1="),
    (r"\b(bearer|basic)\s+[\w.~+/=-]{6,}", r"\1 "),
    # Known token shapes, and any long run of letters and digits.
    (r"\b(?:gh[a-z]_|github_pat_)\w+", None),
    (r"\beyJ[\w-]+\.[\w-]+(?:\.[\w-]*)?", None),
    (r"(?<![a-z0-9])(?=[a-z]*\d)(?=\d*[a-z])[a-z0-9]{24,}", None),
]]


def scrub(text: str) -> str:
    """The text without anything that looks like a credential."""
    for pattern, replacement in CREDENTIALS:
        text = pattern.sub(replacement, text)
    return text


# ---------------------------------------------------------------- GitHub

def github(method: str, path: str, send: dict | None = None) -> dict | list | None:
    """One call to the repository's GitHub API; None if there is no such thing (404 on a GET)."""
    request = urllib.request.Request(
        f"{os.environ['GITHUB_API_URL']}/repos/{os.environ['GITHUB_REPOSITORY']}/{path}", method=method,
        data=None if send is None else json.dumps(send).encode(),
        headers={"Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}", "Accept": "application/vnd.github+json",
                 "Content-Type": "application/json", "X-GitHub-Api-Version": "2022-11-28"})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return json.load(response)
    except urllib.error.HTTPError as exc:
        if method == "GET" and exc.code == 404:
            return None
        raise RuntimeError(f"{method} {path}: {exc} {exc.read().decode('utf-8', 'replace')[:500]}") from None


def find_alarm() -> dict | None:
    """The newest open issue with the label that the workflow itself opened."""
    page = 1
    while issues := github("GET", f"issues?state=open&labels={LABEL}&per_page=100&page={page}"):
        for issue in issues:
            if issue["user"]["login"] == WORKFLOW and "pull_request" not in issue:
                return issue
        page += 1
    return None


def act(todo: dict, alarm: dict | None) -> str:
    """Do on GitHub what decide() said; returns what was done, for the log."""
    if todo["action"] == "open":
        if github("GET", f"labels/{LABEL}") is None:
            github("POST", "labels", {"name": LABEL, "color": "b60205",
                                      "description": "Problems of the data refresh; opened by the workflow"})
        issue = github("POST", "issues", {"title": todo["title"], "body": todo["body"], "labels": [LABEL]})
        return f"opened #{issue['number']}"
    if todo["action"] == "update":
        github("PATCH", f"issues/{alarm['number']}", {"body": todo["body"]})
        return f"updated #{alarm['number']}"
    if todo["action"] == "close":
        github("POST", f"issues/{alarm['number']}/comments", {"body": todo["comment"]})
        github("PATCH", f"issues/{alarm['number']}", {"state": "closed", "state_reason": "completed"})
        return f"closed #{alarm['number']}"
    return "no problems, and no open alarm"


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Open, update or close the refresh alarm issue.")
    parser.add_argument("--fetch-exit", required=True, metavar="STATUS",
                        help="the exit status of pipeline/fetch.py; empty if it never ran")
    parser.add_argument("--data", type=Path, default=ROOT / "data")
    parser.add_argument("--indicators", type=Path, default=ROOT / "indicators")
    args = parser.parse_args(argv)
    run = "{GITHUB_SERVER_URL}/{GITHUB_REPOSITORY}/actions/runs/{GITHUB_RUN_ID}".format_map(os.environ)

    alarm = find_alarm()
    print("Refresh alarm:", act(decide(args.data, args.indicators, args.fetch_exit, run, alarm), alarm))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

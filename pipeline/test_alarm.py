"""Tests for pipeline/alarm.py, the refresh alarm, run by `npm test` (test/pipeline.test.ts).

Most tests write what a refresh leaves behind (the refresh status file and the
check report) and look at what alarm.decide says to do with the alarm issue.
The rest run the whole command against a small GitHub on localhost.
"""

import http.server
import json
import os
import random
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import alarm  # noqa: E402

RUN = "https://github.com/o/r/actions/runs/{}"
STALE = {"severity": "warning", "indicator": "wind", "check": "stale", "message": "the newest year is 2020"}
WRONG = {"severity": "error", "indicator": "wind", "check": "geo", "message": "unknown geo codes: XX"}


def jump(message="DE onshore went from 1 in 2023 to 9 in 2024", **where) -> dict:
    return {"severity": "warning", "indicator": "wind", "check": "jump", "message": message,
            "geo": "DE", "series": "onshore", "years": [2023, 2024], "values": [1, 9], **where}


class Refreshes(unittest.TestCase):
    """What a refresh leaves behind, for the tests to fill in."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data, self.indicators = Path(tmp.name) / "data", Path(tmp.name) / "indicators"
        self.data.mkdir()
        self.indicators.mkdir()
        (self.indicators / "energy.json").write_text(json.dumps({"topic": {"id": "energy"}, "indicators": [
            {"id": "wind", "source": {"name": {"de": "Windamt", "en": "Wind Office"}}},
            {"id": "solar", "source": {"name": {"de": "Solaramt", "en": "Solar Office"}}}]}), encoding="utf-8")

    def refresh(self, findings=(), failed=None, rejected=()):
        """The files of a refresh: check findings, fetch errors by indicator, rejected indicators."""
        status = {ind: {"updated": "2026-12-21"} for ind in ("wind", "solar")}
        for ind, error in (failed or {}).items():
            status[ind] = {**status.get(ind, {}), "last_error": error}
        (self.data / "_status.json").write_text(json.dumps(status), encoding="utf-8")
        (self.data / "_check.json").write_text(json.dumps(
            {"findings": list(findings), "rejected": list(rejected)}), encoding="utf-8")

    def decide(self, run=1, body=None, fetch_exit="0"):
        """What to do after a refresh, given the open alarm's body (None: no alarm is open)."""
        return alarm.decide(self.data, self.indicators, fetch_exit, RUN.format(run),
                            None if body is None else {"number": 7, "body": body})


class Decision(Refreshes):
    def test_a_clean_refresh_without_an_open_alarm_does_nothing(self):
        self.refresh()
        self.assertEqual(self.decide(), {"action": "none"})

    def test_a_problem_opens_an_alarm_that_names_indicator_source_check_and_message(self):
        self.refresh([STALE])
        todo = self.decide()
        self.assertEqual((todo["action"], todo["title"]), ("open", "Refresh problems"))
        row = next(line for line in todo["body"].splitlines() if "wind" in line)
        for part in ("wind", "Wind Office", "stale", "the newest year is 2020"):
            self.assertIn(part, row)
        self.assertIn(RUN.format(1), todo["body"])

    def test_a_problem_updates_the_open_alarm_with_the_current_problems_only(self):
        self.refresh([STALE])
        first = self.decide()["body"]
        self.refresh([WRONG], rejected=["wind"])
        todo = self.decide(run=2, body=first)
        self.assertEqual(todo["action"], "update")
        self.assertIn("unknown geo codes: XX", todo["body"])
        self.assertIn(RUN.format(2), todo["body"])
        self.assertNotIn("the newest year is 2020", todo["body"])
        self.assertNotIn(RUN.format(1), todo["body"])

    def test_a_clean_refresh_closes_the_open_alarm_with_a_link_to_the_run(self):
        self.refresh([STALE])
        first = self.decide()["body"]
        self.refresh()
        todo = self.decide(run=2, body=first)
        self.assertEqual(todo["action"], "close")
        self.assertIn(RUN.format(2), todo["comment"])

    # ---------------------------------------------------------------- what is a problem

    def test_a_fetch_failure_is_a_problem(self):
        self.refresh(failed={"solar": "HTTP Error 503"})
        body = self.decide(fetch_exit="3")["body"]
        self.assertIn("Solar Office", body)
        self.assertIn("HTTP Error 503", body)

    def test_an_old_error_of_an_indicator_that_no_longer_exists_is_not_a_problem(self):
        self.refresh(failed={"removed-last-year": "HTTP Error 503"})
        self.assertEqual(self.decide()["action"], "none")

    def test_a_fetch_that_did_not_finish_is_a_problem_and_old_errors_are_not_repeated(self):
        self.refresh(failed={"solar": "an error of last week"})
        for fetch_exit in ("1", "137", ""):  # a crash, a kill, never ran
            with self.subTest(fetch_exit=fetch_exit):
                todo = self.decide(fetch_exit=fetch_exit)
                self.assertEqual(todo["action"], "open")
                self.assertIn("fetch didn't finish", todo["body"])
                self.assertNotIn("an error of last week", todo["body"])

    def test_a_check_that_did_not_finish_is_a_problem(self):
        self.refresh()
        for how in ("cut short", "missing"):
            with self.subTest(how):
                report = self.data / "_check.json"
                report.write_text('{"findings": [') if how == "cut short" else report.unlink()
                todo = self.decide()
                self.assertEqual(todo["action"], "open")
                self.assertIn("data check didn't finish", todo["body"])

    def test_indicator_definitions_that_cannot_be_read_do_not_stop_the_alarm(self):
        (self.indicators / "energy.json").write_text("{")
        todo = self.decide(fetch_exit="1")
        self.assertIn("fetch didn't finish", todo["body"])
        self.assertIn("data check didn't finish", todo["body"])

    def test_a_source_without_a_name_costs_only_that_name(self):
        for source in ({"name": {"de": "Windamt"}}, {"name": {"en": 5}}, {"name": "Windamt"}, None):
            with self.subTest(source=source):
                (self.indicators / "energy.json").write_text(json.dumps({"topic": {"id": "energy"}, "indicators": [
                    {"id": "wind", "source": source},
                    {"id": "solar", "source": {"name": {"en": "Solar Office"}}}]}), encoding="utf-8")
                self.refresh(failed={"wind": "HTTP Error 503", "solar": "HTTP Error 404", "removed": "HTTP Error 410"})
                body = self.decide(fetch_exit="3")["body"]
                self.assertIn("| `wind` | – | `fetch` | `HTTP Error 503` |", body)
                self.assertIn("| `solar` | `Solar Office` | `fetch` | `HTTP Error 404` |", body)
                self.assertNotIn("HTTP Error 410", body)

    def test_fetch_failures_are_listed_even_if_the_definitions_cannot_be_read(self):
        self.refresh([STALE])
        first = self.decide()["body"]
        self.refresh(failed={"solar": "HTTP Error 503"})
        for definitions in ("{", "[]", '{"topic": {"id": "energy"}, "indicators": [{}]}'):
            with self.subTest(definitions):
                (self.indicators / "energy.json").write_text(definitions)
                todo = self.decide(fetch_exit="3", body=first)
                self.assertEqual(todo["action"], "update")
                self.assertIn("HTTP Error 503", todo["body"])

    # ---------------------------------------------------------------- jumps

    def test_a_jump_of_an_earlier_run_is_still_listed_once_with_its_run(self):
        self.refresh([jump()])
        body = self.decide(run=1)["body"]
        for run in (2, 3):
            self.refresh([STALE])
            body = self.decide(run=run, body=body)["body"]
            self.assertEqual(body.count("onshore went from"), 1)
            self.assertIn("the newest year is 2020", body)
        row = next(line for line in body.splitlines() if "onshore went from" in line)
        self.assertIn(RUN.format(1), row)

    def test_a_clean_refresh_leaves_an_alarm_with_a_jump_open(self):
        self.refresh([jump()])
        body = self.decide(run=1)["body"]
        for run in (2, 3):
            self.refresh()
            todo = self.decide(run=run, body=body)
            body = todo["body"]
            self.assertEqual(todo["action"], "update")
            self.assertIn("clean", body)
            self.assertIn(RUN.format(run), body)
            self.assertIn("onshore went from", body)

    def test_a_jump_reported_again_with_other_values_is_listed_once(self):
        self.refresh([jump("DE onshore went from 1 in 2023 to 9 in 2024")])
        first = self.decide(run=1)["body"]
        self.refresh([jump("DE onshore went from 1 in 2023 to 8 in 2024", values=[1, 8])])
        second = self.decide(run=2, body=first)["body"]
        self.assertEqual(second.count("onshore went from"), 1)
        self.assertIn("to 8 in 2024", second)
        self.refresh()
        third = self.decide(run=3, body=second)["body"]
        self.assertEqual(third.count("onshore went from"), 1)

    def test_jumps_that_differ_in_geo_series_or_years_are_all_kept(self):
        self.refresh([jump(), jump(geo="DE1"), jump(series="offshore"), jump(years=[2022, 2023]),
                      jump(indicator="solar")])
        first = self.decide()["body"]
        self.refresh()
        self.assertEqual(self.decide(run=2, body=first)["body"].count("onshore went from"), 5)

    def test_a_jump_in_rejected_data_is_a_problem_now_but_is_not_kept(self):
        self.refresh([WRONG, jump()], rejected=["wind"])
        first = self.decide()["body"]
        self.assertIn("onshore went from", first)
        self.assertIn("not published", first)
        self.refresh()
        self.assertEqual(self.decide(run=2, body=first)["action"], "close")

    def test_a_new_alarm_does_not_list_the_jumps_of_a_closed_one(self):
        self.refresh([jump()])
        self.decide(run=1)
        self.refresh([STALE])
        self.assertNotIn("onshore went from", self.decide(run=2)["body"])

    def test_an_edit_on_github_does_not_lose_the_jumps(self):
        self.refresh([jump()])
        edited = "Looking at it.\n\n" + self.decide()["body"] + "\n\nAsked the source."
        self.refresh()
        body = self.decide(run=2, body=edited.replace("\n", "\r\n"))["body"]
        self.assertIn("onshore went from", body)

    def test_an_alarm_whose_jumps_cannot_be_read_is_never_closed_by_a_clean_refresh(self):
        self.refresh([jump()])
        good = self.decide()["body"]
        marker = next(line for line in good.splitlines() if line.startswith("<!--"))
        self.refresh()
        for body in ("", "somebody wrote over it", good.replace(marker, marker[:-14] + " -->")):
            with self.subTest(body=body[-60:]):
                for run in (2, 3):
                    todo = self.decide(run=run, body=body)
                    self.assertEqual(todo["action"], "update")
                    self.assertIn("may be missing", todo["body"])
                    body = todo["body"]


class PublicText(Refreshes):
    """The issue is public, and messages quote answers from elsewhere."""

    def message(self, error: str) -> str:
        """The message cell of a fetch failure with this error."""
        self.refresh(failed={"solar": error})
        rows = [line for line in self.decide(fetch_exit="3")["body"].splitlines() if line.startswith("| `solar`")]
        self.assertEqual(len(rows), 1, rows)
        cells = rows[0].split(" | ")
        self.assertEqual(len(cells), 4, cells)
        return cells[3]

    def test_credentials_are_removed_from_messages(self):
        for error in (
            "https://hunter:S3cret@example.org/data failed",
            "https://S3cret@example.org/data failed",
            "GET https://hunter:S3cret",  # cut off before the @
            "https://example.org/data?name=1&token=S3cret&x=1 failed",
            "https://example.org/data?api_key=S3cret failed",
            "DESTATIS_TOKEN=S3cret",
            "password: S3cret",
            'password = "a long S3cret"',
            "Passwort: S3cret",
            "{'username': 'S3cret', 'password': ''}",
            '{\\"access_token\\": \\"S3cret\\"}',
            "Authorization: Basic S3cret==",
            "Authorization: Digest username=x, response=S3cret",
            "{'Authorization': 'Bearer S3cret'}",
            "sent Bearer S3cret-abcdef",
            "Cookie: a=b; session=S3cret",
            "X-Api-Key: S3cret",
            "Invalid header value b'S3cret\\n'",
            "rejected ghp_S3cret7890123456789012345678901234",
            "rejected 0a1b2c3d4e5f60718293a4b5c6S3cret",
            "rejected eyJhbGciOi.eyJzdWIiOi.S3cret",
            "GET https://example.org/data?key=S3cret failed",
            "GET https://example.org/data?a=1&auth=S3cret failed",
            "GET https://example.org/data?a=1&pass=S3cret failed",
            "GET https://example.org/data?a=1&sig=S3cret failed",
            "GET https://example.org/data?session=S3cret failed",
            "GET https://example.org/data?session_id=S3cret failed",
            "GET https://example.org/data?next=%2Fdata%3Fkey%3DS3cret failed",
            "password S3cret",
            "wrong password 'S3cret'",
            "the password is S3cret",
            "password 'my S3cret'",
            "Token abcdefS3cret",
            "DESTATIS_PASSWORD S3cret",
            "invalid API key S3cret",
            "Authorization Basic S3cret=",
            "password%3DS3cret",
            "password%253DS3cret",
            "%22password%22%3A%22S3cret%22",
            "password: my S3cret",
            "password=my very S3cret",
            "password: my, S3cret",
        ):
            with self.subTest(error):
                shown = self.message(error)
                self.assertNotIn("S3cret", shown)
                self.assertIn("[removed]", shown)

    def test_short_credentials_and_ones_without_a_digit_are_removed_too(self):
        for error, secret in (("Authorization Basic S3c=", "S3c="), ("password hunter2", "hunter2"),
                              ("Token abcdefGhijk", "abcdefGhijk"), ("password: correct horse", "horse"),
                              ("https://example.org/?key=abc failed", "abc")):
            with self.subTest(error):
                shown = self.message(error)
                self.assertNotIn(secret, shown)
                self.assertIn("[removed]", shown)

    def test_what_follows_a_url_with_a_credential_stays(self):
        for query in ("token=S3cret", "key=S3cret&geo=DE", "a=1&password=S3cret", "next=x%26token%3DS3cret"):
            with self.subTest(query):
                shown = self.message(f"GET https://example.org/data?{query} failed: HTTP Error 404: Not Found")
                self.assertNotIn("S3cret", shown)
                self.assertIn("failed: HTTP Error 404: Not Found", shown)

    def test_ordinary_messages_stay_as_they_are(self):
        for error in (
            "GET https://ec.europa.eu:443/eurostat/api/data/une_rt_a?format=JSON&geo=DE1 failed: HTTP Error 404: Not Found",
            "GET https://www.bundeswahlleiterin.de/dam/jcr/ce2d2b6a-f211-4355-8eea-355c98cd4e47/btw_ab49.csv failed",
            "no Destatis credentials (DESTATIS_TOKEN not set)",
            "GENESIS 23211-0001: 104 Es gibt keine Objekte zum angegebenen Selektionskriterium",
            "GENESIS 23211-0001: 15 Benutzername oder Passwort falsch, siehe Tabelle 23211-0001",
            'GET https://ec.europa.eu/eurostat/api/data/ilc_li02?geo=DE&unit=PC failed: HTTP Error 400: Bad Request | '
            '{ "error": [{"status": 400,"id": 150,"label": "INVALID_QUERY_DIMENSION: Dimension \\"INDIC_IL\\" is not defined"}]}',
            "GET https://example.org/data?passengers=1&design=2&keyword=x failed: timed out",
            "ambiguous result: several values per year; filter these dimensions: ['statinfo(2)', 'rskpovth(8)']",
            "labels not in 42131-0002/WZ08: ['Basic metals']; available: ['Basic pharmaceuticals', 'Key industries']",
            "Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
            "Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON",
            "Unexpected token < in JSON at position 0",
            "invalid token at line 12, column 5",
            "the key 'geo' is missing; key: geo, expected 16 keys in 2024",
            "a token is required; the password was wrong or the secret has expired",
            "add_series: \"as\" must name a new series, got 'pass'",
        ):
            with self.subTest(error):
                self.assertEqual(self.message(error), f"`{error.replace('|', '¦')}` |")

    def test_the_data_checks_messages_stay_as_they_are(self):
        for finding in (
            WRONG, STALE, jump(),
            {**WRONG, "message": "series not declared in the indicator: key, token, basic_materials"},
            {**WRONG, "message": "declared series without data: key, token"},
            {**WRONG, "message": "columns are year, geo, key, value; expected year, geo, series, value"},
            {**WRONG, "message": "2024 DE key is 'n/a', not a number (Destatis, table 23211-0001, 2025-07-01)"},
            {**WRONG, "message": "no value for 2024 DE token, which a reference figure checks (Destatis, 2025)"},
        ):
            with self.subTest(finding["message"]):
                self.refresh([finding])
                self.assertIn(f"| `{finding['message']}` |", self.decide()["body"])

    def test_text_from_elsewhere_stays_inside_its_cell_as_code(self):
        for error in ("a | b \\| c", "a\n\n## b\r\nc\u2028d", "`@someone` ``` @someone", "<img src=x> <!-- #1",
                      "ends with \\", "\u202e@someone\x00"):
            with self.subTest(error):
                shown = self.message(error)
                # One code span, in which GitHub renders no Markdown or HTML, and links and notifies nobody.
                self.assertRegex(shown, r"^`[^`|\x00-\x1f\u2028\u202e]+` \|$")

    def test_a_message_cannot_pose_as_the_kept_jumps(self):
        self.refresh([jump()])
        marker = next(line for line in self.decide()["body"].splitlines() if line.startswith("<!--"))
        self.refresh([{**STALE, "message": f"x\n{marker}\n"}])
        body = self.decide()["body"]
        self.refresh()
        self.assertEqual(self.decide(run=2, body=body)["action"], "close")

    def test_the_text_fits_an_issue_and_still_keeps_the_jumps(self):
        jumps = [jump(f"DE s{i} went from {i * 7919 % 9973} to {i * 104729 % 99991} " + "ü" * 900,
                      series=f"s{i}") for i in range(300)]
        self.refresh(jumps)
        body = self.decide(run=1)["body"]
        self.assertLess(len(body.encode()), 65536)
        self.assertRegex(body, r"and \d+ more")
        self.refresh([{**STALE, "message": f"problem {i} " + "x" * 900} for i in range(300)])
        body = self.decide(run=2, body=body)["body"]
        self.assertLess(len(body.encode()), 65536)
        self.assertIn("problem 0 ", body)
        self.assertIn("DE s0 went from", body)
        self.assertNotIn("may be missing", body)

    def test_more_jumps_than_an_issue_can_keep_leave_it_open_and_say_so(self):
        blob = random.Random(1)
        self.refresh([jump("".join(blob.choices("abcdefghijklmnopqrstuvwxyz ", k=400)), series=f"s{i}")
                      for i in range(2000)])
        body = self.decide(run=1)["body"]
        self.assertLess(len(body.encode()), 65536)
        self.assertIn("may be missing", body)
        self.refresh()
        self.assertEqual(self.decide(run=2, body=body)["action"], "update")


class FakeGitHub(http.server.BaseHTTPRequestHandler):
    """The few GitHub endpoints for issues, comments and labels of o/r, answering from the server's lists."""

    def answer(self):
        hub, url = self.server, urllib.parse.urlparse(self.path)
        length = int(self.headers.get("Content-Length") or 0)
        sent = json.loads(self.rfile.read(length)) if length else {}
        parts = url.path.removeprefix("/repos/o/r/").split("/")
        status, out = 404, {"message": "Not Found"}
        if self.headers["Authorization"] != "Bearer the-token":
            status, out = 401, {"message": "Bad credentials"}
        elif self.command == "GET" and parts == ["issues"]:
            q = dict(urllib.parse.parse_qsl(url.query))
            found = [i for i in hub.issues if i["state"] == q.get("state", "open")
                     and (q.get("labels") is None or q["labels"] in [label["name"] for label in i["labels"]])]
            size, page = int(q.get("per_page", 30)), int(q.get("page", 1))
            status, out = 200, found[::-1][(page - 1) * size:page * size]  # newest first
        elif self.command == "GET" and parts[0] == "labels" and parts[1] in hub.labels:
            status, out = 200, {"name": parts[1]}
        elif self.command == "POST" and parts == ["labels"]:
            hub.labels.append(sent["name"])
            status, out = 201, sent
        elif self.command == "POST" and parts == ["issues"]:
            status, out = 201, hub.add_issue(sent["title"], sent["body"], sent["labels"])
        elif self.command == "POST" and parts[2:] == ["comments"]:
            hub.issues[int(parts[1]) - 1]["comments"].append(sent["body"])
            status, out = 201, {}
        elif self.command == "PATCH" and parts[0] == "issues":
            hub.issues[int(parts[1]) - 1].update(sent)
            status, out = 200, hub.issues[int(parts[1]) - 1]
        self.send_response(status)
        self.end_headers()
        self.wfile.write(json.dumps(out).encode())

    do_GET = do_POST = do_PATCH = answer

    def log_message(self, *args):
        pass


class Command(Refreshes):
    def setUp(self):
        super().setUp()
        self.hub = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FakeGitHub)
        self.hub.issues, self.hub.labels, self.hub.add_issue = [], [], self.add_issue
        threading.Thread(target=self.hub.serve_forever, daemon=True).start()
        self.addCleanup(self.hub.server_close)
        self.addCleanup(self.hub.shutdown)

    def add_issue(self, title, body, labels, author="github-actions[bot]", **fields):
        issue = {"number": len(self.hub.issues) + 1, "title": title, "body": body, "state": "open", "comments": [],
                 "labels": [{"name": name} for name in labels], "user": {"login": author}, **fields}
        self.hub.issues.append(issue)
        return issue

    def run_alarm(self, run=1, fetch_exit="0", token="the-token"):
        env = {**os.environ, "GITHUB_API_URL": f"http://127.0.0.1:{self.hub.server_port}", "NO_PROXY": "127.0.0.1",
               "no_proxy": "127.0.0.1", "GITHUB_SERVER_URL": "https://github.com", "GITHUB_REPOSITORY": "o/r",
               "GITHUB_RUN_ID": str(run), "GITHUB_TOKEN": token}
        return subprocess.run([sys.executable, str(Path(alarm.__file__)), "--fetch-exit", fetch_exit,
                               "--data", str(self.data), "--indicators", str(self.indicators)],
                              env=env, capture_output=True, text=True)

    def test_an_alarm_is_opened_updated_and_closed_and_the_next_one_is_new(self):
        self.refresh([STALE])
        self.assertEqual(self.run_alarm(run=1).returncode, 0)
        self.assertEqual(self.hub.labels, ["refresh-alarm"])
        [issue] = self.hub.issues
        self.assertEqual((issue["title"], issue["labels"]), ("Refresh problems", [{"name": "refresh-alarm"}]))
        self.assertIn(RUN.format(1), issue["body"])

        self.run_alarm(run=2)
        self.assertEqual(len(self.hub.issues), 1)
        self.assertIn(RUN.format(2), issue["body"])

        self.refresh()
        self.run_alarm(run=3)
        self.assertEqual(issue["state"], "closed")
        self.assertEqual(len(issue["comments"]), 1)
        self.assertIn(RUN.format(3), issue["comments"][0])

        self.refresh([STALE])
        self.run_alarm(run=4)
        self.assertEqual([i["state"] for i in self.hub.issues], ["closed", "open"])
        self.assertEqual(self.hub.labels, ["refresh-alarm"])

    def test_issues_the_workflow_did_not_open_are_left_alone(self):
        for author, fields in (("someone", {}), ("github-actions[bot]", {"pull_request": {}})):
            self.add_issue("Refresh problems", "mine", ["refresh-alarm"], author, **fields)
        self.add_issue("Something else", "mine", ["bug"])
        self.refresh()
        self.run_alarm()
        self.refresh([STALE])
        self.run_alarm()
        self.assertEqual([(i["body"], i["state"], i["comments"]) for i in self.hub.issues[:3]], [("mine", "open", [])] * 3)
        self.assertEqual(len(self.hub.issues), 4)

    def test_the_alarm_is_found_behind_many_other_issues_with_its_label(self):
        self.refresh([STALE])
        self.run_alarm()
        for _ in range(120):
            self.add_issue("Refresh problems", "mine", ["refresh-alarm"], "someone")
        self.run_alarm(run=2)
        self.assertEqual(len(self.hub.issues), 121)
        self.assertIn(RUN.format(2), self.hub.issues[0]["body"])

    def test_an_answer_that_is_an_error_fails_the_command_with_githubs_message(self):
        self.refresh([STALE])
        done = self.run_alarm(token="wrong")
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("Bad credentials", done.stderr)
        self.assertNotIn("wrong", done.stderr)


if __name__ == "__main__":
    unittest.main()

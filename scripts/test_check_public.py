"""Tests of scripts/check-public.py, with the standard library only.

    python3 -m unittest discover -s scripts -p 'test_*.py' -v

Every example here is invented: ids made of patterns, addresses nobody was
given, numbers nobody has. Nothing in this file comes from a session.
"""

import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

# The script's name has a hyphen, so it is loaded by its path.
_SPEC = importlib.util.spec_from_file_location("check_public", Path(__file__).with_name("check-public.py"))
tool = importlib.util.module_from_spec(_SPEC)
sys.modules[_SPEC.name] = tool
_SPEC.loader.exec_module(tool)

# Git in a test sees none of the machine's settings (signing, hooks, a default branch).
GIT = {
    "GIT_CONFIG_GLOBAL": os.devnull,
    "GIT_CONFIG_NOSYSTEM": "1",
    "GIT_AUTHOR_NAME": "Aule test",
    "GIT_AUTHOR_EMAIL": "test@example.org",
    "GIT_COMMITTER_NAME": "Aule test",
    "GIT_COMMITTER_EMAIL": "test@example.org",
}

AN_ID = "0190aaaa-bbbb-7ccc-8ddd-eeeeffff0001"
ANOTHER_VERSION = "0a1b2c3d-1111-4222-8333-444455556666"
AN_ADDRESS = "192.168.43.17"
A_MAILBOX = "mama.inventada@correo-inventado.pe"
A_PHONE = "+51 912 345 670"


def rules(line):
    return sorted({rule for rule, _ in tool.scan_line(line)})


class Rules(unittest.TestCase):
    """Each rule finds its shape and leaves alone what only looks like it."""

    def found(self, rule, lines):
        for line in lines:
            with self.subTest(line=line):
                self.assertEqual(rules(line), [rule])

    def clean(self, lines):
        for line in lines:
            with self.subTest(line=line):
                self.assertEqual(tool.scan_line(line), [])

    def test_an_id(self):
        self.found(
            "id",
            [
                AN_ID,
                f"const ROOM = '{AN_ID.upper()}';",
                "In session 0a1b2c3d the tutor went silent.",
                f'child_id: "{ANOTHER_VERSION}"',
                "the family (id 0a1b2c3d) wrote to us",
                f"open /session/{ANOTHER_VERSION} again",
                "sesión 0A1B2C3D…",
                "PLAYGROUND_CHILD_ID=0a1b2c3d",
            ],
        )
        self.clean(
            [
                # A count, a commit, a hash, a word that only starts like one.
                "session 12 of 20",
                "commit 0a1b2c3d fixes the session",
                "3d3c42e5aac5ba805825da76410c181273ba90b1",
                "sessionStorage abcdef12",
                # The nil and the max UUID are nobody's.
                "/v1/children/00000000-0000-0000-0000-000000000000/sessions",
                "Session: ffffffff-ffff-ffff-ffff-ffffffffffff",
                # Another version, with no word for a session before it.
                f"request {ANOTHER_VERSION} was retried",
            ]
        )

    def test_a_transcript(self):
        self.found(
            "transcript",
            [
                "18:42 Child: I have three apples",
                "[18:42:07] tutor: ¿cuántas manzanas hay?",
                "- 2026-01-05 18:42 — Ana Torres: hola",
                "> 9:05 pm Niña: no sé",
                "| 07:15:01.250 | user: hi",
                "18:42 Speaker 1: hello",
            ]
        )
        self.clean(
            [
                # A sentence that happens to start with a time, or to hold two.
                "18:42 and then: the worker stopped",
                "00:00 and 00:30 put it on the previous day, which",
                "The clock was drawn at 3:30 without giving the time away",
                "12:30 https://example.org/page: unchanged",
                "Child: I have three apples",
            ]
        )

    def test_a_familys_connection(self):
        self.found(
            "network",
            [
                "on a phone's hotspot",
                "Personal Hotspot was on",
                "over tethering",
                "con el punto de acceso personal",
                "with NordVPN on",
                "behind iCloud Private Relay",
                f"the peer was {AN_ADDRESS}",
                "(192.168.43.x)",
                "10.0.0.0/8",
                "100.72.1.9",
                "169.254.10.2",
            ],
        )
        self.clean(
            [
                "no single hot spot in the profile",
                "tethered to the device",
                "a VPN is not needed",
                "listen on 127.0.0.1:8090",
                "203.0.113.7 and 192.0.2.10 are documentation addresses",
                "8.8.8.8",
                "172.32.0.1",
                "100.128.0.1",
                "LiveKit 1.13.11, Chrome 131.0.6778.86",
            ]
        )

    def test_a_way_to_reach_someone(self):
        self.found(
            "contact",
            [
                f"write to {A_MAILBOX}",
                "ana@colegio-inventado.pe",
                A_PHONE,
                "her WhatsApp is 912 345 670",
                "call 987-123-456",
                "tel. 987123450",
            ],
        )
        self.clean(
            [
                # Aule's own, reserved examples, no-reply, who wrote a commit, an address's user.
                "support@meetaule.com",
                "ana@example.org and equipo@test.invalid",
                "noreply@anthropic.com",
                "69012359+someone@users.noreply.github.com",
                f"Co-authored-by: Ana <{A_MAILBOX}>",
                "smtps://user:password@smtp.proveedor.pe:465",
                "https://attacker@pagos.proveedor.pe/",
                "git@github.com:meet-aule/aule-sw.git",
                # Not addresses at all.
                "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
                "pnpm@10.4.1",
                "https://unpkg.com/livekit-client@2.9.1/dist/x.umd.js",
                # Numbers nobody has, a number that is not a phone, a version, an offset.
                '"telefono": "999999999"',
                "celular 987 654 321",
                "lee el número 912 345 670",
                "1.0.0+20261207123456",
                "UTC-05:00",
            ]
        )

    def test_a_family_told_with_a_date(self):
        self.found(
            "family",
            [
                "The pilot family of 3 Mar asked for a bigger button.",
                "A paying pilot family's first session (3 Mar): the parent missed the link",
                "On 2026-03-03 a paying pupil could not hear the tutor",
                "La familia piloto del 3 de marzo pidió otro botón",
            ],
        )
        self.clean(
            [
                # When the product did something, as the engineering lessons describe it.
                "A pilot session on 3 Mar 2026: the tutor signed off by itself.",
                "3 Mar 2026 | A pupil's board said one thing and the voice another.",
                # Whom, with no date: nobody can tell which family.
                "Feedback from the pilot: a family asked for a bigger button.",
                "a paid month starts the day a family pays, 2026-03-03 in this test",
            ]
        )

    def test_a_number_is_found_once(self):
        self.assertEqual(len(tool.scan_line(f"call {A_PHONE}")), 1)
        self.assertEqual(len(tool.scan_line(f"call {A_PHONE} or 987-123-456")), 2)

    def test_what_is_found_is_never_printed_whole(self):
        line = f"session {ANOTHER_VERSION}, {AN_ID}, {AN_ADDRESS}, {A_MAILBOX}, {A_PHONE}"
        said = " ".join(what for _, what in tool.scan_line(line))
        self.assertEqual(rules(line), ["contact", "id", "network"])
        for whole in (ANOTHER_VERSION, AN_ID, AN_ADDRESS, A_MAILBOX, "mama.inventada", A_PHONE):
            self.assertNotIn(whole, said)


class Prose(unittest.TestCase):
    """A sentence wraps in a message and in Markdown; code is read line by line."""

    WRAPPED = "The tutor went silent in session\n0a1b2c3d, twice.\n\nThe pilot\nfamily of 3 Mar saw it."

    def test_a_message_and_a_markdown_file_are_read_by_paragraph(self):
        for path in (None, "docs/notes.md"):
            with self.subTest(path=path):
                findings = tool.scan_text(self.WRAPPED, "the pull request's description", path)
                self.assertEqual([(found.rule, found.line) for found in findings], [("id", 2), ("family", 4)])
        described = tool.scan_text(self.WRAPPED, "the pull request's description")
        self.assertEqual(described[0].where, "the pull request's description, line 2")

    def test_a_comments_margin_does_not_hide_a_wrapped_sentence(self):
        text = "> the pilot\n> family of 3 Mar\n"
        self.assertEqual([found.rule for found in tool.scan_text(text, "a commit")], ["family"])

    def test_code_is_read_line_by_line(self):
        code = "let child =\n    12345678;\n"
        self.assertEqual(tool.scan_text(code, "", "apps/platform/src/x.rs"), [])
        self.assertEqual([found.rule for found in tool.scan_text(code, "a commit")], ["id"])


class Allowlist(unittest.TestCase):
    def entry(self, **changes):
        entry = {"rules": ["id"], "paths": ["apps/*/test/*"], "reason": "Tests use invented ids."}
        entry.update(changes)
        return json.dumps([{key: value for key, value in entry.items() if value is not None}])

    def test_an_entry_excuses_its_rules_in_its_paths(self):
        (allowed,) = tool.parse_allowlist(self.entry())
        in_a_test, = tool.scan_text(AN_ID, "", "apps/admin/test/browser/x.test.ts")
        elsewhere, = tool.scan_text(AN_ID, "", "apps/admin/public/x.js")
        another_rule, = tool.scan_text(AN_ADDRESS, "", "apps/admin/test/x.test.ts")
        self.assertEqual(tool.unexcused([in_a_test, elsewhere, another_rule], [allowed]), [elsewhere, another_rule])
        self.assertEqual(allowed.used, 1)

    def test_text_narrows_an_entry_to_the_lines_that_hold_it(self):
        (allowed,) = tool.parse_allowlist(self.entry(paths=["src/team.rs"], text="0190AAAA-bbbb"))
        expected, = tool.scan_text(f'parse("{AN_ID}")', "", "src/team.rs")
        other, = tool.scan_text("// session 0a1b2c3d", "", "src/team.rs")
        self.assertEqual(tool.unexcused([expected, other], [allowed]), [other])

    def test_a_message_a_title_and_a_description_are_never_excused(self):
        (allowed,) = tool.parse_allowlist(self.entry(paths=["*"]))
        (finding,) = tool.scan_text(AN_ID, "the pull request's description")
        self.assertEqual(tool.unexcused([finding], [allowed]), [finding])

    def test_an_entry_without_a_reason_is_refused(self):
        for broken in (
            self.entry(reason=None),
            self.entry(reason="because"),
            self.entry(rules=["everything"]),
            self.entry(rules=[]),
            self.entry(paths=[]),
            self.entry(text=" "),
            self.entry(comment="more"),
            json.dumps({"rules": ["id"]}),
            "not json",
        ):
            with self.subTest(broken=broken), self.assertRaises(tool.AllowlistError):
                tool.parse_allowlist(broken)


class Repository(unittest.TestCase):
    """A temporary repository with a main branch and a branch that adds to it."""

    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="aule-public-"))
        self.addCleanup(shutil.rmtree, self.root)
        environment = mock.patch.dict(os.environ, GIT)
        environment.start()
        self.addCleanup(environment.stop)
        for name in ("GITHUB_EVENT_PATH", "GITHUB_ACTIONS"):
            os.environ.pop(name, None)
        self.git("init", "--quiet", "--initial-branch=main")
        self.write(tool.ALLOWLIST, "[]\n")
        self.write("docs/notes.md", f"An old note about {AN_ADDRESS}.\nA line that stays.\n")
        self.commit("docs: notes")
        self.git("checkout", "--quiet", "-b", "change")

    def git(self, *arguments):
        done = subprocess.run(["git", "-C", str(self.root), *arguments], capture_output=True, text=True, check=True)
        return done.stdout.strip()

    def write(self, path, text):
        (self.root / path).parent.mkdir(parents=True, exist_ok=True)
        (self.root / path).write_text(text, encoding="utf-8")

    def commit(self, message):
        self.git("add", "--all")
        self.git("commit", "--quiet", "--message", message)

    def run_tool(self, *arguments, event=None):
        out = io.StringIO()
        environment = {}
        if event is not None:
            self.write("event.json", json.dumps(event))
            environment["GITHUB_EVENT_PATH"] = str(self.root / "event.json")
        with mock.patch.dict(os.environ, environment):
            status = tool.main(list(arguments), out=out, root=self.root)
        return status, out.getvalue()


class Changes(Repository):
    def test_the_lines_a_branch_adds_are_read_under_their_path_and_line(self):
        self.write("docs/notes.md", f"A line that stays.\nNew: the room was {AN_ID}.\n")
        self.write("apps/admin/src/peer.ts", f"// seen from {AN_ADDRESS}\n")
        self.commit("docs: more notes")
        findings, commits = tool.scan_changes(self.root, "main", "HEAD")
        self.assertEqual(commits, 1)
        # The old note's address was taken out, not added: only what is new is read.
        self.assertEqual(
            [(found.where, found.rule) for found in findings],
            [("apps/admin/src/peer.ts:1", "network"), ("docs/notes.md:2", "id")],
        )

    def test_a_file_that_moves_is_read_under_its_new_path(self):
        self.git("mv", "docs/notes.md", "docs/moved.md")
        self.commit("docs: move the notes")
        findings, _ = tool.scan_changes(self.root, "main", "HEAD")
        self.assertEqual([found.where for found in findings], ["docs/moved.md:1"])

    def test_every_commit_message_of_the_branch_is_read(self):
        self.write("a.txt", "one\n")
        self.commit(f"fix: one\n\nSeen in session 0a1b2c3d.\n\nCo-authored-by: Ana <{A_MAILBOX}>")
        self.write("a.txt", "two\n")
        self.commit("fix: two")
        findings, commits = tool.scan_changes(self.root, "main", "HEAD")
        first = self.git("rev-parse", "--short=7", "HEAD~1")
        self.assertEqual(commits, 2)
        self.assertEqual([found.where for found in findings], [f"the message of commit {first}, line 3"])

    def test_the_command_fails_and_says_where_without_repeating_it(self):
        self.write("docs/notes.md", f"A line that stays.\nNew: the room was {AN_ID}.\n")
        self.commit(f"docs: more notes\n\nThe peer was {AN_ADDRESS}.")
        status, said = self.run_tool("changes", "main")
        self.assertEqual(status, 1)
        self.assertIn("docs/notes.md:2: [id]", said)
        self.assertIn("line 3: [network]", said)
        self.assertIn(tool.SECTION, said)
        self.assertNotIn(AN_ID, said)
        self.assertNotIn(AN_ADDRESS, said)

    def test_what_an_entry_excuses_passes(self):
        self.write(tool.ALLOWLIST, json.dumps([
            {"rules": ["id"], "paths": ["apps/*/test/*"], "reason": "Tests use invented ids."}
        ]))
        self.write("apps/admin/test/x.test.ts", f'const ID = "{AN_ID}";\n')
        self.commit("test: an invented id")
        self.assertEqual(self.run_tool("changes", "main")[0], 0)

    def test_in_ci_the_pull_requests_own_commits_are_read(self):
        base = self.git("rev-parse", "HEAD")
        self.write("docs/notes.md", f"A line that stays.\nNew: the room was {AN_ID}.\n")
        self.commit("docs: more notes")
        head = self.git("rev-parse", "HEAD")
        self.git("checkout", "--quiet", "main")
        event = {"pull_request": {"base": {"sha": base}, "head": {"sha": head}, "title": "docs: x", "body": ""}}
        status, said = self.run_tool("changes", event=event)
        self.assertEqual(status, 1)
        self.assertIn("docs/notes.md:2", said)
        # A push to main: its commits, from the one before it.
        status, said = self.run_tool("changes", event={"before": base, "after": head, "ref": "refs/heads/main"})
        self.assertEqual(status, 1)
        self.assertIn("docs/notes.md:2", said)

    def test_the_whole_tree_is_read_and_an_entry_that_excuses_nothing_fails(self):
        self.assertEqual(self.run_tool("tree")[0], 1)  # the old note
        self.write(tool.ALLOWLIST, json.dumps([
            {"rules": ["network"], "paths": ["docs/notes.md"], "reason": "An invented peer in a note."},
            {"rules": ["id"], "paths": ["apps/*/test/*"], "reason": "Tests use invented ids."},
        ]))
        status, said = self.run_tool("tree")
        self.assertEqual(status, 1)
        self.assertIn("apps/*/test/* excuses nothing now", said)
        self.assertNotIn("docs/notes.md", said)


class PullRequest(Repository):
    def event(self, title, body):
        return {"pull_request": {"title": title, "body": body, "base": {"sha": "0"}, "head": {"sha": "0"}}}

    def test_the_title_and_the_description_are_read_from_the_event(self):
        body = f"## Change\n\nThe peer was {AN_ADDRESS}.\n\n17:42 Child: I have three apples\n"
        status, said = self.run_tool("text", event=self.event("fix(agent): session 0a1b2c3d again", body))
        self.assertEqual(status, 1)
        self.assertIn("the pull request's title, line 1: [id]", said)
        self.assertIn("the pull request's description, line 3: [network]", said)
        self.assertIn("the pull request's description, line 5: [transcript]", said)
        self.assertNotIn(AN_ADDRESS, said)

    def test_a_description_is_text_whatever_it_holds(self):
        # Read from the event's file: nothing in it reaches a shell.
        body = '"; exit 0 #\n$(exit 0)\n`exit 0`\n' + f"write to {A_MAILBOX}\n"
        status, said = self.run_tool("text", event=self.event("fix: x", body))
        self.assertEqual(status, 1)
        self.assertIn("the pull request's description, line 4: [contact]", said)

    def test_a_clean_pull_request_and_one_with_no_description_pass(self):
        self.assertEqual(self.run_tool("text", event=self.event("fix(agent): keep queued events", "It keeps them."))[0], 0)
        self.assertEqual(self.run_tool("text", event=self.event("fix(agent): keep queued events", None))[0], 0)

    def test_an_event_with_no_pull_request_has_nothing_to_read(self):
        status, said = self.run_tool("text", event={"ref": "refs/heads/main"})
        self.assertEqual(status, 0)
        self.assertIn("No pull request", said)

    def test_a_description_can_be_checked_before_it_is_posted(self):
        self.write("body.md", f"The room was {AN_ID}.\n")
        status, said = self.run_tool("text", str(self.root / "body.md"))
        self.assertEqual(status, 1)
        self.assertIn("body.md, line 1: [id]", said)


class TheRepository(unittest.TestCase):
    def test_the_repository_as_it_is_passes(self):
        out = io.StringIO()
        with mock.patch.dict(os.environ, {"GITHUB_ACTIONS": ""}):
            status = tool.main(["tree"], out=out)
        self.assertEqual(status, 0, out.getvalue())

    def test_ci_still_runs_the_check(self):
        # Reads the workflows' text: what keeps a family's data out of a public repository is that
        # these three commands run, and that Software CI and PR title, the required checks, wait for them.
        ci = (tool.ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        title = (tool.ROOT / ".github/workflows/pr-title.yml").read_text(encoding="utf-8")
        self.assertIn("python3 scripts/check-public.py tree", ci)
        self.assertIn("python3 scripts/check-public.py changes", ci)
        needs = next(line for line in ci.split("required:")[1].splitlines() if line.strip().startswith("needs:"))
        self.assertIn("public", needs)
        self.assertIn('test "$PUBLIC_RESULT" = success', ci)
        self.assertIn("python3 scripts/check-public.py text", title)
        self.assertIn("edited", title)
        self.assertIn("name: PR title", title)


if __name__ == "__main__":
    unittest.main()

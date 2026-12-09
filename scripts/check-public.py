#!/usr/bin/env python3
"""Keeps real sessions out of this public repository.

AGENTS.md, «What stays out of this repository», has the rule. This script
looks for the shapes a family's data takes when it is pasted into a file, a
commit message or a pull request:

    id          a UUID version 7; or a word for a session, a child or a family
                followed by an id or by the first eight characters of one
    transcript  a line that starts with a clock time and a speaker
    network     a family's connection: «hotspot» or tethering, a VPN product
                by name, a private or carrier-range address
    contact     an e-mail address that is not Aule's own, a reserved example
                or a no-reply one; a phone number
    family      a pilot or paying family, child or parent told with a date,
                which says who they are

    python3 scripts/check-public.py tree             every tracked file
    python3 scripts/check-public.py changes [BASE]   what HEAD adds to BASE (origin/main
                                                     unless given): its lines and its commit
                                                     messages. In CI, the pull request's or
                                                     the push's own commits.
    python3 scripts/check-public.py text [FILE ...]  a title and a description before they
                                                     are posted (- is standard input). With
                                                     no file, in CI, the pull request's.

It exits 1 and says the kind of thing it found and where, never the thing
itself: a workflow's log is public too. scripts/check-public.allow.json lists
the paths where a finding is expected, each with its reason; a commit message,
a title and a description have no such list.

It cannot know what aule-content holds. Curated text copied from there is
found by that repository's own check (scripts/check-boundary.py), which reads
this one. Python 3 standard library only.
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ALLOWLIST = "scripts/check-public.allow.json"
SECTION = "AGENTS.md, «What stays out of this repository»"
RULES = ("id", "transcript", "network", "contact", "family")
# Where a sentence wraps from one line to the next: there a paragraph is read as one line.
PROSE = (".md", ".txt", ".rst")

# --- id ---------------------------------------------------------------------

_UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
# The platform's ids are UUIDs version 7: the version is the 13th digit.
UUID7 = re.compile(
    r"(?<![0-9a-f-])[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?![0-9a-f-])",
    re.IGNORECASE,
)
_WHO = (
    r"sessions?|child(?:ren)?|famil(?:y|ies)|guardians?|parents?|students?|pupils?|learners?|rooms?"
    r"|sesi[oó]n(?:es)?|ni[ñn][oa]s?|familias?|alumn[oa]s?|estudiantes?|apoderad[oa]s?"
)
# The word, then «id», «_id» or a few joining words, any punctuation (a quote, a slash of an
# address, a bracket) and the id: a whole UUID of any version, or eight characters of one.
NAMED_ID = re.compile(
    rf"(?<![a-z])(?:{_WHO})(?:'s)?(?:[ _-]?(?:ids?|uuid))?"
    rf"(?:[^\w\n]{{1,3}}(?:ids?|uuid|with|is|was|of|de|con|number|n[uú]mero)){{0,3}}"
    rf"[^\w\n]{{1,6}}(?P<id>{_UUID}|[0-9a-f]{{8}})(?!\w)",
    re.IGNORECASE,
)

# --- transcript -------------------------------------------------------------

_CLOCK = r"(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:[.,]\d{1,3})?"
_ROLE = (
    r"child|kid|girl|boy|student|pupil|tutor|teacher|parent|mother|father|mom|mum|dad|guardian|user|assistant"
    r"|agent|human|speaker|aule|ni[ñn][oa]|alumn[oa]|estudiante|tutora|profesora?|mam[aá]|pap[aá]|madre|padre"
    r"|apoderad[oa]|usuari[oa]|asistente"
)
_WORD = r"[^\W\d_]+"
# A clock time (in brackets, after a date, after a list mark), then who speaks and a colon. The
# speaker is a role, in any case, or one to three capitalised words: a sentence that happens to
# start with a time is not a transcript.
TRANSCRIPT = re.compile(
    rf"^[\s>*|+\-•·]*[\[(]?(?:\d{{4}}-\d{{2}}-\d{{2}}[T ])?{_CLOCK}"
    rf"(?:\s?[aApP]\.?\s?[mM]\.?|Z|[+-]\d{{2}}:?\d{{2}})?[\])]?\s*(?:[-–—|]\s*)?"
    rf"(?:(?i:{_ROLE})(?: \d)?|[A-ZÁÉÍÓÚÑ]{_WORD[:-1]}*(?: {_WORD}){{0,2}})\s?:(?!//)\s*\S"
)

# --- network ----------------------------------------------------------------

# One word: «hot spot», in two, is what a profiler finds.
HOTSPOT = re.compile(
    r"\bhot-?spots?\b|\btethering\b|\bpunto de acceso personal\b|\bzona wi-?fi\b|\bcompartir internet\b",
    re.IGNORECASE,
)
VPN = re.compile(
    r"\b(?:tailscale|wireguard|nordvpn|expressvpn|proton ?vpn|mullvad|surfshark|zerotier|openvpn"
    r"|cyberghost|tunnelbear|windscribe|psiphon|hamachi|cloudflare warp|private relay)\b",
    re.IGNORECASE,
)
_OCTET = r"(?:25[0-5]|2[0-4]\d|1?\d?\d|[xX*])"
# RFC 1918, the carriers' shared range (RFC 6598) and link-local. An x or a * may stand for a number.
PRIVATE_ADDRESS = re.compile(
    rf"(?<![\w.])(?:10\.{_OCTET}|172\.(?:1[6-9]|2\d|3[01])|192\.168|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])"
    rf"|169\.254)\.{_OCTET}\.{_OCTET}(?!\w|\.\d)"
)

# --- contact ----------------------------------------------------------------

EMAIL = re.compile(
    r"(?<![\w.+/-])(?P<local>[a-z0-9][a-z0-9._%+-]*)@(?P<domain>(?:[a-z0-9-]+\.)+[a-z]{2,})(?![\w-])",
    re.IGNORECASE,
)
OWN_DOMAINS = ("meetaule.com", "aule.school")
# RFC 2606 and RFC 6761: names kept for examples and tests.
EXAMPLE_DOMAINS = ("example.com", "example.net", "example.org")
EXAMPLE_ENDINGS = (".example", ".test", ".invalid", ".localhost", ".local")
NO_REPLY = re.compile(r"^(?:no-?reply|do-?not-?reply)$", re.IGNORECASE)
# A trailer that ends in «-by:» names who wrote or reviewed a commit, as git itself records.
TRAILER = re.compile(r"^\s*[A-Za-z]+(?:-[A-Za-z]+)*-by:\s", re.IGNORECASE)
# What comes before the @ of an address with a scheme is its user and password, not a mailbox.
URL_USER = re.compile(r"[a-z][a-z0-9+.-]*://[^\s/@]*$", re.IGNORECASE)

# Any country's: a plus sign and 9 to 15 digits, spaced or not.
PHONE_INTERNATIONAL = re.compile(r"(?<![\w+.])\+(?:\d[ ().-]{0,2}){8,14}\d(?!\d)")
# A Peruvian mobile without its prefix, nine digits from a 9: only next to a word for a phone.
PHONE_MOBILE = re.compile(r"(?<![\w.,/+-])9\d{2}[ .-]?\d{3}[ .-]?\d{3}(?!\w|[.,-]\d)")
PHONE_WORD = re.compile(
    r"\b(?:tel[eé]fonos?|celular(?:es)?|m[oó]vil|phones?|mobile|whats?app|wsp|sms|ll[aá]m[ae]\w*|call(?:ed|ing)?)\b"
    r"|\b(?:tel|cel)\.|wa\.me",
    re.IGNORECASE,
)

# --- family -------------------------------------------------------------------

_MONTH = (
    r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?"
    r"|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|ene(?:ro)?|feb(?:rero)?|marzo|abr(?:il)?|mayo|jun(?:io)?"
    r"|jul(?:io)?|ago(?:sto)?|set(?:iembre)?|sep(?:tiembre)?|oct(?:ubre)?|nov(?:iembre)?|dic(?:iembre)?)"
)
_DATE = rf"(?:\d{{4}}-\d{{2}}-\d{{2}}|\b\d{{1,2}}(?:st|nd|rd|th)?(?: de)? {_MONTH}\b|\b{_MONTH} \d{{1,2}}\b)"
_KIND = r"(?:pilot|paying|paid)"
_PEOPLE = (
    r"(?:famil(?:y|ies)|pupils?|child(?:ren)?|students?|parents?|guardians?|customers?|girls?|boys?"
    r"|familias?|ni[ñn][oa]s?|alumn[oa]s?|apoderad[oa]s?|clientes?)"
)
# «a pilot family», «the paying pilot child»; in Spanish the other way round, «la familia piloto».
_WHOM = (
    rf"(?:\b{_KIND}(?:'s)?(?: {_KIND})? {_PEOPLE}\b|\b{_PEOPLE} (?:del? )?(?:piloto|pago|pilot)\b)"
)
# Whom, and a date, in one sentence. A date alone says when the product did something, and stays:
# The engineering lessons use them. Next to whom, it says which family it was.
DATED = re.compile(rf"{_WHOM}[^.\n]{{0,60}}{_DATE}|{_DATE}[^.\n]{{0,60}}{_WHOM}", re.IGNORECASE)
# What starts a line of a comment, a quotation, a list or a table, before its words.
_MARGIN = re.compile(r"^\s*(?:[#/*>|!+-]+\s*)*")


@dataclass(frozen=True)
class Finding:
    rule: str
    # The kind of thing found and a hint of it, never all of it.
    what: str
    # A path and a line, or the commit message, title or description it is in.
    where: str
    path: str | None = None
    line: int = 0
    # The whole line, for the allowlist only: it is never printed.
    text: str = field(default="", compare=False, repr=False)


def _hint(found: str, keep: int = 4) -> str:
    return f"{found[:keep]}…"


def _placeholder(digits: str) -> bool:
    """One digit repeated, or a run up or down: a number nobody has."""
    tail = digits[-8:]
    steps = {int(b) - int(a) for a, b in zip(tail, tail[1:])}
    return steps in ({0}, {1}, {-1})


def _mailbox(match: re.Match[str], line: str) -> bool:
    """Whether an address could be a person's."""
    local, domain = match["local"], match["domain"].lower()
    if domain in OWN_DOMAINS or domain.endswith(tuple(f".{own}" for own in OWN_DOMAINS)):
        return False
    if domain in EXAMPLE_DOMAINS or domain.endswith(tuple(f".{name}" for name in EXAMPLE_DOMAINS)):
        return False
    if domain.endswith(EXAMPLE_ENDINGS) or domain.endswith("noreply.github.com"):
        return False
    if NO_REPLY.match(local) or local.lower() == "git":
        return False
    return not URL_USER.search(line[: match.start()])


def _tokens(line: str) -> list[tuple[str, str]]:
    """What one line holds that no line break can split, as (rule, what was found)."""
    found: list[tuple[str, str]] = []
    for match in UUID7.finditer(line):
        found.append(("id", f"a UUID version 7 ({_hint(match[0])})"))
    if TRANSCRIPT.match(line):
        found.append(("transcript", "a line that starts with a clock time and a speaker, as a transcript does"))
    for match in HOTSPOT.finditer(line):
        found.append(("network", f"a family's connection («{match[0]}»)"))
    for match in VPN.finditer(line):
        found.append(("network", f"a VPN product by name («{match[0]}»)"))
    for match in PRIVATE_ADDRESS.finditer(line):
        found.append(("network", f"a private or carrier-range address ({_hint(match[0])})"))
    if not TRAILER.match(line):
        for match in EMAIL.finditer(line):
            if _mailbox(match, line):
                found.append(("contact", f"an e-mail address (…@{match['domain'].lower()})"))
    prefixed = [match.span() for match in PHONE_INTERNATIONAL.finditer(line)]
    for start, end in prefixed:
        if not _placeholder(re.sub(r"\D", "", line[start:end])):
            found.append(("contact", f"a phone number ({_hint(line[start:end])})"))
    if PHONE_WORD.search(line):
        for match in PHONE_MOBILE.finditer(line):
            # Not the same number again, without its prefix.
            inside = any(start <= match.start() < end for start, end in prefixed)
            if not inside and not _placeholder(re.sub(r"\D", "", match[0])):
                found.append(("contact", f"a phone number ({_hint(match[0], 2)})"))
    return found


def _phrases(text: str) -> list[tuple[int, str, str]]:
    """What takes several words to say, as (where it starts in `text`, rule, what was found)."""
    found = []
    for match in NAMED_ID.finditer(text):
        # A UUID version 7 is found on its own; the nil and the max UUID (RFC 9562) are nobody's.
        if not UUID7.fullmatch(match["id"]) and len(set(match["id"].lower()) - {"-"}) > 1:
            what = f"an id after a word for a session, a child or a family ({_hint(match['id'])})"
            found.append((match.start("id"), "id", what))
    for match in DATED.finditer(text):
        found.append((match.start(), "family", "a pilot or paying family, child or parent, told with a date"))
    return found


def scan_lines(lines: list[str], prose: bool) -> list[tuple[int, str, str]]:
    """What consecutive lines hold, as (index of the line, rule, what was found).

    In prose a sentence wraps, so the lines of a paragraph are also read as one.
    """
    found = [(index, rule, what) for index, line in enumerate(lines) for rule, what in _tokens(line)]
    if not prose:
        return found + [(index, rule, what) for index, line in enumerate(lines) for _, rule, what in _phrases(line)]
    # Each line of the paragraph in hand: its index, and where its words start in the joined text.
    paragraph: list[tuple[int, int]] = []
    joined = ""
    for index, line in enumerate([*lines, ""]):
        words = _MARGIN.sub("", line).strip()
        if words:
            paragraph.append((index, len(joined)))
            joined += words + " "
            continue
        for start, rule, what in _phrases(joined):
            found.append((max(at for at, offset in paragraph if offset <= start), rule, what))
        paragraph, joined = [], ""
    return sorted(found)


def scan_line(line: str) -> list[tuple[str, str]]:
    """What one line holds, as (rule, what was found)."""
    return [(rule, what) for _, rule, what in scan_lines([line], prose=False)]


def scan_text(text: str, where: str, path: str | None = None) -> list[Finding]:
    """Every finding in `text`. `where` names it; with a `path`, each line is `path:line`.

    A commit message, a title and a description have no path, and are prose.
    """
    lines = text.split("\n")
    findings = []
    for index, rule, what in scan_lines(lines, prose=path is None or path.endswith(PROSE)):
        place = f"{path}:{index + 1}" if path else f"{where}, line {index + 1}"
        findings.append(Finding(rule, what, place, path, index + 1, lines[index]))
    return findings


# --- the allowlist ------------------------------------------------------------


@dataclass
class Allowed:
    """One entry: these rules may find something in these paths, for this reason."""

    rules: tuple[str, ...]
    paths: tuple[str, ...]
    reason: str
    text: str | None = None
    used: int = 0

    def covers(self, finding: Finding) -> bool:
        if finding.path is None or finding.rule not in self.rules:
            return False
        if not any(fnmatch.fnmatchcase(finding.path, pattern) for pattern in self.paths):
            return False
        return self.text is None or self.text.casefold() in finding.text.casefold()


class AllowlistError(ValueError):
    pass


def parse_allowlist(text: str) -> list[Allowed]:
    """The entries of the allowlist. One without a reason is refused."""
    try:
        entries = json.loads(text)
    except json.JSONDecodeError as error:
        raise AllowlistError(f"{ALLOWLIST} is not JSON: {error}") from error
    if not isinstance(entries, list):
        raise AllowlistError(f"{ALLOWLIST} must be a list of entries")
    allowed = []
    for number, entry in enumerate(entries, 1):
        name = f"{ALLOWLIST}, entry {number}"
        if not isinstance(entry, dict) or set(entry) - {"rules", "paths", "text", "reason"}:
            raise AllowlistError(f"{name}: an entry has rules, paths, a reason and, optionally, text")
        rules, paths, reason, part = entry.get("rules"), entry.get("paths"), entry.get("reason"), entry.get("text")
        if not isinstance(rules, list) or not rules or any(rule not in RULES for rule in rules):
            raise AllowlistError(f"{name}: rules must be a list of {', '.join(RULES)}")
        if not isinstance(paths, list) or not paths or not all(isinstance(path, str) and path for path in paths):
            raise AllowlistError(f"{name}: paths must be a list of paths; * stands for any characters, slashes too")
        if not isinstance(reason, str) or len(reason.split()) < 4:
            raise AllowlistError(f"{name}: say in a sentence why a finding is expected there (reason)")
        if part is not None and (not isinstance(part, str) or not part.strip()):
            raise AllowlistError(f"{name}: text is what the line must contain")
        allowed.append(Allowed(tuple(rules), tuple(paths), reason, part))
    return allowed


def unexcused(findings: list[Finding], allowed: list[Allowed]) -> list[Finding]:
    """The findings no entry covers. Counts each entry's use on the way."""
    left = []
    for finding in findings:
        entry = next((entry for entry in allowed if entry.covers(finding)), None)
        if entry is None:
            left.append(finding)
        else:
            entry.used += 1
    return left


# --- what is read -----------------------------------------------------------------


def git(root: Path, *arguments: str) -> str:
    done = subprocess.run(
        ["git", "-C", str(root), "-c", "core.quotePath=false", *arguments], capture_output=True, check=False
    )
    if done.returncode != 0:
        raise RuntimeError(f"git {' '.join(arguments)}: {done.stderr.decode('utf-8', 'replace').strip()}")
    return done.stdout.decode("utf-8", "replace")


def scan_tree(root: Path = ROOT) -> tuple[list[Finding], int]:
    """Every tracked text file, as it is on disk, and how many there were."""
    findings, files = [], 0
    for path in filter(None, git(root, "ls-files", "-z").split("\0")):
        file = root / path
        if file.is_symlink() or not file.is_file():
            continue
        data = file.read_bytes()
        if b"\0" in data[:8000]:
            continue
        files += 1
        findings += scan_text(data.decode("utf-8", "replace"), path, path)
    return findings, files


def scan_diff(diff: str) -> list[Finding]:
    """The lines a `git diff --unified=0` adds, each under its new path and line."""
    findings: list[Finding] = []
    path, number, in_hunk = None, 0, False
    # Added lines that follow one another, read together as a file's lines are.
    run: list[str] = []

    def close() -> None:
        if path is not None:
            first = number - len(run)
            for index, rule, what in scan_lines(run, prose=path.endswith(PROSE)):
                findings.append(Finding(rule, what, f"{path}:{first + index}", path, first + index, run[index]))
        run.clear()

    for line in diff.split("\n"):
        if in_hunk and line.startswith("+"):
            run.append(line[1:])
            number += 1
            continue
        close()
        if line.startswith("diff --git "):
            path, in_hunk = None, False
        elif not in_hunk and line.startswith("+++ "):
            # Git quotes a name with a quote, a backslash or a control character in it.
            name = line[4:].split("\t")[0].strip('"')
            path = name[2:] if name.startswith("b/") else None
        elif line.startswith("@@ "):
            in_hunk = True
            number = int(re.match(r"@@ -\S+ \+(\d+)", line)[1])
    close()
    return findings


def scan_changes(root: Path, base: str, head: str) -> tuple[list[Finding], int]:
    """What `head` adds to `base`: the lines of its files and its commit messages, and how many commits."""
    diff = git(
        root, "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--unified=0", f"{base}...{head}"
    )
    findings = scan_diff(diff)
    log = git(root, "log", "--format=%H%x1f%B%x1e", f"{base}..{head}")
    commits = [record.strip("\n").partition("\x1f") for record in log.split("\x1e") if record.strip()]
    for commit, _, message in commits:
        findings += scan_text(message, f"the message of commit {commit[:7]}")
    return findings, len(commits)


def scan_pull_request(event: dict) -> list[Finding]:
    """A pull request's title and description. Squashed, they are the commit on main."""
    pull = event["pull_request"]
    findings = scan_text(pull.get("title") or "", "the pull request's title")
    return findings + scan_text(pull.get("body") or "", "the pull request's description")


def read_event() -> dict:
    """The event GitHub Actions hands the workflow, read as a file: never through a shell."""
    path = os.environ.get("GITHUB_EVENT_PATH")
    if not path:
        return {}
    with open(path, encoding="utf-8") as file:
        return json.load(file)


def range_of(event: dict, base: str | None) -> tuple[str, str]:
    """The commits to read: BASE's if given, else the pull request's or the push's, else HEAD's over main."""
    if base:
        return base, "HEAD"
    if "pull_request" in event:
        return event["pull_request"]["base"]["sha"], event["pull_request"]["head"]["sha"]
    before, after = event.get("before"), event.get("after")
    if before and after and set(before) != {"0"}:
        return before, after
    return "origin/main", "HEAD"


# --- the command ------------------------------------------------------------------

HOW_TO_FIX = f"""\
Take it out, or put invented data in its place, and say what happened in general terms.
- In a file: if the finding is expected there (an invented id in a test), give it an entry
  with its reason in {ALLOWLIST}.
- In a commit message: reword the commit on your own branch.
- In a title or a description: edit it; that runs this check again.
If it was real, it is already public: tell a maintainer."""


def _short(revision: str) -> str:
    """A commit by its first characters; a branch by its name."""
    return revision[:9] if re.fullmatch(r"[0-9a-f]{40}", revision) else revision


def _annotation(finding: Finding) -> str:
    """One GitHub Actions error, on the file's line when there is one."""

    def escape(value: str, more: str = "") -> str:
        for character in "%\r\n" + more:
            value = value.replace(character, f"%{ord(character):02X}")
        return value

    place = [f"file={escape(finding.path, ':,')}", f"line={finding.line}"] if finding.path else []
    properties = ",".join([*place, "title=Public repository"])
    return f"::error {properties}::{escape(f'{finding.where}: {finding.what}. See {SECTION}.')}"


def report(findings: list[Finding], problems: list[str], read: str, out) -> int:
    for problem in problems:
        print(problem, file=out)
    if findings:
        print(f"{read}: {len(findings)} found that must not be in this public repository.", file=out)
        for finding in findings:
            print(f"  {finding.where}: [{finding.rule}] {finding.what}", file=out)
        if os.environ.get("GITHUB_ACTIONS") == "true":
            for finding in findings[:10]:
                print(_annotation(finding), file=out)
        print(f"The rule is in {SECTION}.\n{HOW_TO_FIX}", file=out)
    elif not problems:
        print(f"{read}: nothing of a real session found.", file=out)
    return 1 if findings or problems else 0


def main(arguments: list[str] | None = None, out=None, root: Path = ROOT) -> int:
    out = out or sys.stdout
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("tree", help="every tracked file")
    changes = commands.add_parser("changes", help="what HEAD adds to BASE: its lines and its commit messages")
    changes.add_argument("base", nargs="?", help="by default the event's commits in CI, else origin/main")
    text = commands.add_parser("text", help="a title and a description: files, or the pull request's in CI")
    text.add_argument("files", nargs="*", help="- is standard input")
    options = parser.parse_args(arguments)

    try:
        allowed = parse_allowlist((root / ALLOWLIST).read_text(encoding="utf-8"))
    except (OSError, AllowlistError) as error:
        print(error, file=out)
        return 2
    problems: list[str] = []
    if options.command == "tree":
        found, files = scan_tree(root)
        findings = unexcused(found, allowed)
        read = f"{files} tracked files"
        problems = [
            f"{ALLOWLIST}: the entry for {', '.join(entry.paths)} excuses nothing now: remove it."
            for entry in allowed
            if not entry.used
        ]
    elif options.command == "changes":
        base, head = range_of(read_event(), options.base)
        try:
            found, commits = scan_changes(root, base, head)
        except RuntimeError as error:
            print(f"{error}\nThis needs the commits of both sides (in CI, fetch-depth: 0).", file=out)
            return 2
        findings = unexcused(found, allowed)
        messages = "the message of 1 commit" if commits == 1 else f"the messages of {commits} commits"
        read = f"What {_short(head)} adds to {_short(base)} (its lines, and {messages})"
    elif options.files:
        findings = []
        for name in options.files:
            content = sys.stdin.read() if name == "-" else Path(name).read_text(encoding="utf-8")
            findings += scan_text(content, "standard input" if name == "-" else name)
        read = ", ".join(options.files)
    else:
        event = read_event()
        if "pull_request" not in event:
            print("No pull request in this event: nothing to read.", file=out)
            return 0
        findings = scan_pull_request(event)
        read = "The pull request's title and description"
    return report(findings, problems, read, out)


if __name__ == "__main__":
    raise SystemExit(main())

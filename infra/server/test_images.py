"""CI's images from the server's side, and the CI jobs that publish them.

aule-images.sh verifies the five images CI published for a commit and pins their digests;
aule-compose.sh then runs each at its digest, and pulls or starts nothing by a tag alone. Both
scripts run from copies whose /etc/aule, /opt/aule-sw and /var/lib/aule/images are temporary
folders, with a `docker` and a `gh` that answer from files and write down what they were asked:
no registry, no GitHub. What compose.yaml makes of the digests is asked of Compose itself, where
it is installed (CI's machines).

The jobs that publish and sign run only on a push to main, so no pull request shows them run.
Their order and permissions are read from ci.yml instead (with yq, also on CI's machines): what
the workflow lets publish, and what it signs, is what the server will run."""

import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
APPS = ("admin", "agent", "device-bridge", "playground", "platform")
# Invented commits.
COMMIT = "0123456789abcdef0123456789abcdef01234567"
TAG = COMMIT[:12]
OTHER = "fedcba9876543210fedcba9876543210fedcba98"
REGISTRY = "ghcr.io/meet-aule"
# What the server asks of each attestation: this repository's CI, on a push to main.
VERIFY = (
    "--repo meet-aule/aule-sw --signer-workflow meet-aule/aule-sw/.github/workflows/ci.yml"
    " --source-ref refs/heads/main --source-digest {commit} --deny-self-hosted-runners"
)

# The stand-in registry serves each image's manifest as a short text naming it, unless the
# reference is listed in `missing`; the digest is that text's SHA-256, as for any manifest.
DOCKER = r"""#!/bin/sh
if [ "$1" = buildx ]; then
  [ "$2 $3 $4" = "imagetools inspect --raw" ] || { echo "unexpected: $*" >&2; exit 99; }
  if grep -qxF "$5" "$STANDIN/missing" 2>/dev/null; then echo "$5: not found" >&2; exit 1; fi
  printf '{"synthetic manifest": "%s"}' "$5"
  exit 0
fi
# Anything else comes from aule-compose.sh: the digests it set, then what it was given.
env | grep '^AULE_IMAGE_DIGEST_' | LC_ALL=C sort
printf 'compose: %s\n' "$*"
"""
# The stand-in GitHub CLI finds an attestation for every image but those listed in `refused`.
GH = r"""#!/bin/sh
printf '%s\n' "$*" >>"$STANDIN/gh.log"
if grep -qxF "$3" "$STANDIN/refused" 2>/dev/null; then echo "no attestation matched" >&2; exit 1; fi
echo "Verification succeeded"
"""


def variable(app: str) -> str:
    return "AULE_IMAGE_DIGEST_" + app.upper().replace("-", "_")


def digest(reference: str) -> str:
    """The digest the stand-in registry gives a reference."""
    served = '{"synthetic manifest": "%s"}' % reference
    return "sha256:" + hashlib.sha256(served.encode()).hexdigest()


def clean_env(**settings: str) -> dict[str, str]:
    """This process's environment without any Aule or Compose setting, plus the ones given."""
    env = {k: v for k, v in os.environ.items() if not k.startswith(("AULE_", "COMPOSE_"))}
    env.update(settings)
    return env


class ServerTestCase(unittest.TestCase):
    """Both scripts as installed on the server, in temporary folders."""

    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        self.etc, self.checkout, self.pins, self.standin = (root / name for name in ("etc", "checkout", "pins", "standin"))
        bin_dir = root / "bin"
        for path in (self.etc, self.checkout, self.pins, self.standin, bin_dir):
            path.mkdir()
        for script in ("aule-images.sh", "aule-compose.sh"):
            text = (ROOT / "infra" / "server" / script).read_text()
            self.assertIn("/var/lib/aule/images", text)
            (root / script).write_text(
                text.replace("/etc/aule/", f"{self.etc}/")
                .replace("/opt/aule-sw", str(self.checkout))
                .replace("/var/lib/aule/images", str(self.pins))
            )
        self.images_script, self.wrapper = root / "aule-images.sh", root / "aule-compose.sh"
        for name, text in (("docker", DOCKER), ("gh", GH)):
            (bin_dir / name).write_text(text)
            (bin_dir / name).chmod(0o755)
        self.path = f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"

    def verify(self, *args: str) -> subprocess.CompletedProcess[str]:
        env = clean_env(PATH=self.path, STANDIN=str(self.standin))
        return subprocess.run(["bash", str(self.images_script), *args], capture_output=True, text=True, timeout=30, env=env)

    def compose(self, *args: str, **settings: str) -> subprocess.CompletedProcess[str]:
        # The checkout's commit, as git would give it.
        env = clean_env(PATH=self.path, STANDIN=str(self.standin), AULE_COMMIT=TAG, **settings)
        return subprocess.run(["bash", str(self.wrapper), *args], capture_output=True, text=True, timeout=30, env=env)

    def asked(self) -> list[str]:
        log = self.standin / "gh.log"
        return log.read_text().splitlines() if log.exists() else []

    def pinned(self, tag: str = TAG) -> dict[str, str]:
        lines = (self.pins / f"{tag}.env").read_text().splitlines()
        return dict(line.split("=", 1) for line in lines if not line.startswith("#"))


class VerifyTests(ServerTestCase):
    def test_it_pins_the_five_digests_once_each_is_verified(self) -> None:
        result = self.verify(COMMIT)
        self.assertEqual(result.returncode, 0, result.stderr)
        references = {app: f"{REGISTRY}/aule-{app}" for app in APPS}
        self.assertEqual(self.pinned(), {variable(app): digest(f"{ref}:{TAG}") for app, ref in references.items()})
        # Each by its digest, never its tag, and only as built by main's CI from this commit.
        self.assertEqual(
            self.asked(),
            [f"attestation verify oci://{ref}@{digest(f'{ref}:{TAG}')} " + VERIFY.format(commit=COMMIT) for ref in references.values()],
        )
        self.assertEqual(sorted(path.name for path in self.pins.iterdir()), [f"{TAG}.env"])

    def test_one_image_without_its_attestation_pins_none(self) -> None:
        # What a tag pointed at an image built anywhere else looks like: no attestation matches.
        (self.pins / f"{TAG}.env").write_text("# pinned before\n")
        agent = f"{REGISTRY}/aule-agent"
        (self.standin / "refused").write_text(f"oci://{agent}@{digest(f'{agent}:{TAG}')}\n")
        result = self.verify(COMMIT)
        self.assertEqual(result.returncode, 1)
        self.assertIn("no attestation", result.stderr)
        self.assertEqual((self.pins / f"{TAG}.env").read_text(), "# pinned before\n")
        self.assertEqual(sorted(path.name for path in self.pins.iterdir()), [f"{TAG}.env"])

    def test_an_image_the_registry_does_not_serve_pins_none(self) -> None:
        (self.standin / "missing").write_text(f"{REGISTRY}/aule-playground:{TAG}\n")
        result = self.verify(COMMIT)
        self.assertEqual(result.returncode, 1)
        self.assertIn("could not be read", result.stderr)
        self.assertFalse((self.pins / f"{TAG}.env").exists())
        self.assertNotIn("aule-playground", "".join(self.asked()))

    def test_the_registry_images_env_names(self) -> None:
        (self.etc / "images.env").write_text("AULE_IMAGE_REGISTRY=registry.example/aule\n")
        result = self.verify(OTHER)
        self.assertEqual(result.returncode, 0, result.stderr)
        agent = "registry.example/aule/aule-agent"
        self.assertEqual(self.pinned(OTHER[:12])[variable("agent")], digest(f"{agent}:{OTHER[:12]}"))
        # A copy elsewhere keeps its digest, and the attestation is still asked of main's CI.
        self.assertIn(f"attestation verify oci://{agent}@{digest(f'{agent}:{OTHER[:12]}')} " + VERIFY.format(commit=OTHER), self.asked())

    @unittest.skipUnless(shutil.which("git"), "needs git")
    def test_the_checkout_s_commit_when_none_is_given(self) -> None:
        git = ["git", "-c", "user.name=Aule", "-c", "user.email=ci@example.invalid", "-C", str(self.checkout)]
        subprocess.run([*git, "init", "--quiet"], check=True)
        subprocess.run([*git, "commit", "--quiet", "--allow-empty", "--message", "synthetic"], check=True)
        head = subprocess.run([*git, "rev-parse", "HEAD"], check=True, capture_output=True, text=True).stdout.strip()
        for args in ((), (head[:9],)):
            result = self.verify(*args)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(len(self.pinned(head[:12])), len(APPS))
            self.assertTrue(self.asked()[-1].endswith(VERIFY.format(commit=head)), self.asked()[-1])

    def test_what_is_not_a_commit_is_refused(self) -> None:
        result = self.verify("not-a-commit")
        self.assertEqual(result.returncode, 2)
        self.assertEqual(self.asked(), [])
        self.assertEqual(list(self.pins.iterdir()), [])


class PinnedWrapperTests(ServerTestCase):
    """aule-compose.sh with CI's images: each at the digest verified for its tag."""

    def setUp(self) -> None:
        super().setUp()
        (self.etc / "images.env").write_text("")

    def test_a_verified_tag_runs_each_image_at_its_digest(self) -> None:
        self.assertEqual(self.verify(COMMIT).returncode, 0)
        result = self.compose("pull", "platform", "worker")
        self.assertEqual(result.returncode, 0, result.stderr)
        expected = [f"{variable(app)}={digest(f'{REGISTRY}/aule-{app}:{TAG}')}" for app in APPS]
        self.assertEqual(result.stdout.splitlines(), sorted(expected) + ["compose: compose -p aule-sw pull platform worker"])

    def test_an_unverified_tag_pulls_and_starts_nothing(self) -> None:
        # The checkout moved to a commit nobody verified here yet.
        refused = (("pull",), ("up", "-d", "--no-build", "agent"), ("create", "--no-build", "admin"), ("run", "--rm", "playground"))
        for settings in ({}, {"AULE_IMAGE_TAG": OTHER[:12]}):
            for args in refused:
                result = self.compose(*args, **settings)
                self.assertEqual(result.returncode, 2, (args, settings))
                self.assertIn("aule-images.sh", result.stderr)
                self.assertEqual(result.stdout, "")
        # What neither fetches nor starts an image still works.
        for args in (("logs", "agent"), ("ps",), ("restart", "playground"), ("stop", "agent")):
            result = self.compose(*args)
            self.assertEqual(result.returncode, 0, (args, result.stderr))

    def test_an_incomplete_or_malformed_pin_is_not_verified(self) -> None:
        lines = [f"{variable(app)}=sha256:{'a' * 64}" for app in APPS]
        for broken in (lines[:-1], [*lines[:-1], f"{variable(APPS[-1])}=sha256:short"], [*lines[:-1], f"{variable(APPS[-1])}=main"]):
            (self.pins / f"{TAG}.env").write_text("\n".join(broken) + "\n")
            result = self.compose("up", "-d", "--no-build", "agent")
            self.assertEqual(result.returncode, 2, broken)

    def test_a_digest_from_the_caller_counts_for_nothing(self) -> None:
        mine = f"sha256:{'f' * 64}"
        result = self.compose("pull", "agent", AULE_IMAGE_DIGEST_AGENT=mine)
        self.assertEqual(result.returncode, 2)
        self.assertEqual(self.verify(COMMIT).returncode, 0)
        result = self.compose("pull", "agent", AULE_IMAGE_DIGEST_AGENT=mine)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn(mine, result.stdout)
        self.assertIn(f"{variable('agent')}={digest(f'{REGISTRY}/aule-agent:{TAG}')}", result.stdout.splitlines())

    def test_building_here_is_as_before(self) -> None:
        (self.etc / "images.env").unlink()
        result = self.compose("up", "-d", "--build", "playground")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "compose: compose -p aule-sw up -d --build playground\n")


@unittest.skipUnless(
    shutil.which("docker") and subprocess.run(["docker", "compose", "version"], capture_output=True).returncode == 0,
    "needs Docker Compose",
)
class ComposePinnedTests(unittest.TestCase):
    def test_each_service_runs_its_app_s_image_at_its_digest(self) -> None:
        digests = {variable(app): "sha256:" + hashlib.sha256(app.encode()).hexdigest() for app in APPS}
        result = subprocess.run(
            ["docker", "compose", "--project-name", "aule-sw", "--env-file", os.devnull]
            + ["--file", str(ROOT / "compose.yaml"), "config", "--format", "json"],
            capture_output=True,
            text=True,
            timeout=60,
            env=clean_env(AULE_ENV_FILE=os.devnull, AULE_IMAGE_TAG=TAG, **digests),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        images = {name: service.get("image", "") for name, service in json.loads(result.stdout)["services"].items()}
        app_of = {"agent": "agent", "platform": "platform", "worker": "platform", "playground": "playground"}
        app_of.update({"admin": "admin", "device-bridge": "device-bridge"})
        for name, app in app_of.items():
            self.assertEqual(images[name], f"{REGISTRY}/aule-{app}:{TAG}@{digests[variable(app)]}", name)


def workflow() -> dict[str, Any]:
    """ci.yml as data. The standard library reads no YAML; yq, on CI's machines, does."""
    result = subprocess.run(
        ["yq", "--output-format=json", ".", str(ROOT / ".github" / "workflows" / "ci.yml")],
        capture_output=True,
        text=True,
        timeout=30,
        check=True,
    )
    return json.loads(result.stdout)


def needs(job: dict[str, Any]) -> list[str]:
    value = job.get("needs", [])
    return [value] if isinstance(value, str) else list(value)


def step(job: dict[str, Any], name: str) -> dict[str, Any]:
    return next(s for s in job["steps"] if s.get("name") == name)


# Read from the workflow's text: publishing only after every test passed, and with the least
# permission, is a rule no pull request's run can show, since only a push to main publishes.
@unittest.skipUnless(shutil.which("yq") or os.environ.get("GITHUB_ACTIONS"), "needs yq")
class PublishJobTests(unittest.TestCase):
    ci: dict[str, Any]
    jobs: dict[str, Any]

    @classmethod
    def setUpClass(cls) -> None:
        cls.ci = workflow()
        cls.jobs = cls.ci["jobs"]

    def test_publishing_waits_for_every_test_and_image_build_and_only_on_main(self) -> None:
        publish, required = self.jobs["publish"], self.jobs["required"]
        # Beside the tests, only the platform's compiling, whose cache publish reads.
        self.assertEqual(needs(publish), ["required", "compile"])
        self.assertEqual(publish["if"], "github.event_name == 'push' && github.ref == 'refs/heads/main'")
        # Software CI needs every other job but the manual smoke test and what comes after it:
        # pull requests are gated as before, and publish needs every test through it.
        after = {"runner-smoke", "required", "compile", "publish", "published"}
        self.assertEqual(set(needs(required)), set(self.jobs) - after)
        self.assertIn("images", needs(required))
        self.assertEqual(required["if"], "${{ always() }}")
        self.assertEqual(self.ci["on"]["push"]["branches"], ["main"])
        published = self.jobs["published"]
        self.assertEqual(needs(published), ["publish"])
        self.assertEqual(published["if"], publish["if"])

    def test_the_platform_is_compiled_beside_the_tests_and_never_published_from_there(self) -> None:
        job, publish = self.jobs["compile"], self.jobs["publish"]
        self.assertEqual(needs(job), [])
        self.assertEqual(job["if"], publish["if"])
        # What it writes is the cache of what is published: on GitHub's own machines, as publish.
        self.assertEqual(job["runs-on"], "ubuntu-latest")
        self.assertNotIn("permissions", job)
        for s in job["steps"]:
            self.assertNotIn("login-action", s.get("uses", ""))
            self.assertNotIn("push", s.get("with", {}))
        compiled, pushed = step(job, "Compile")["with"], step(publish, "Publish")["with"]
        self.assertEqual(compiled["context"], pushed["context"])
        self.assertEqual(compiled["file"], pushed["file"].replace("${{ matrix.app }}", "platform"))
        self.assertEqual(compiled["cache-from"], pushed["cache-from"].replace("${{ matrix.app }}", "platform"))

    def test_only_the_publish_job_may_write_packages_or_sign(self) -> None:
        self.assertEqual(self.ci["permissions"], {"contents": "read"})
        writers = {name for name, job in self.jobs.items() if "write" in job.get("permissions", {}).values()}
        self.assertEqual(writers, {"publish"})
        self.assertEqual(
            self.jobs["publish"]["permissions"],
            {"contents": "read", "packages": "write", "id-token": "write", "attestations": "write"},
        )
        self.assertNotIn("write", self.jobs["published"]["permissions"].values())
        # The images job, which runs on pull requests too, neither signs in nor pushes.
        for s in self.jobs["images"]["steps"]:
            self.assertNotIn("login-action", s.get("uses", ""))
            self.assertNotIn("push", s.get("with", {}))

    def test_what_is_published_is_the_tested_build_with_its_provenance(self) -> None:
        images, publish = self.jobs["images"], self.jobs["publish"]
        self.assertEqual(images["strategy"]["matrix"]["app"], list(APPS))
        self.assertEqual(publish["strategy"]["matrix"]["app"], list(APPS))
        built, pushed = step(images, "Build")["with"], step(publish, "Publish")["with"]
        # The same inputs as the build already tested.
        for key in ("context", "file", "build-args", "labels"):
            self.assertEqual(pushed[key], built[key], key)
        # On GitHub's own machines: aule-images.sh refuses what any other built.
        for job in ("publish", "published"):
            self.assertEqual(self.jobs[job]["runs-on"], "ubuntu-latest", job)
        self.assertIs(pushed["push"], True)
        provenance = step(publish, "Provenance")
        action, _, version = provenance["uses"].partition("@")
        self.assertEqual(action, "actions/attest-build-provenance")
        self.assertRegex(version, r"^[0-9a-f]{40}$")
        # Signed is the push that went through: the second one's, where there was one.
        digest = "${{ steps.again.outputs.digest || steps.push.outputs.digest }}"
        self.assertEqual(provenance["with"]["subject-digest"], digest)
        self.assertEqual(step(publish, "Provenance in Artifact Registry")["with"]["subject-digest"], digest)
        self.assertEqual(provenance["with"]["subject-name"], "${{ steps.image.outputs.name }}")
        self.assertIs(provenance["with"]["push-to-registry"], True)
        # Right after, the server's own check runs on what was published.
        runs = " ".join(s.get("run", "") for s in self.jobs["published"]["steps"])
        self.assertIn('bash infra/server/aule-images.sh "$GITHUB_SHA"', runs)

    def test_a_refused_push_is_made_once_more_and_no_other_failure_passes(self) -> None:
        publish = self.jobs["publish"]
        first, again = step(publish, "Publish"), step(publish, "Publish again")
        self.assertEqual((first["id"], again["id"]), ("push", "again"))
        self.assertEqual(again["if"], "steps.push.outcome == 'failure'")
        # The same image by the same action, and its second failure is the job's.
        self.assertEqual((again["uses"], again["with"]), (first["uses"], first["with"]))
        self.assertEqual([s.get("name") for s in publish["steps"] if s.get("continue-on-error")], ["Publish"])


if __name__ == "__main__":
    unittest.main()

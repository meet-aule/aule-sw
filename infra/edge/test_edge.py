"""The Workers' settings, read as wrangler reads them: no line per request in
Cloudflare's logs, and no traces. A sign-in's way back carries its code. The
code each one deploys takes the analytics cookies out the same way, and the
team's console is reached only at its own address."""

import json
import re
import unittest
from pathlib import Path

HERE = Path(__file__).parent


def without_comments(text: str) -> str:
    """JSONC without its // and /* */ comments, leaving strings as they are."""
    kept: list[str] = []
    at = 0
    in_string = False
    while at < len(text):
        char = text[at]
        if in_string and char == "\\":
            # An escaped character, a quote included, is part of the string.
            kept.append(text[at : at + 2])
            at += 2
        elif in_string:
            in_string = char != '"'
            kept.append(char)
            at += 1
        elif char == '"':
            in_string = True
            kept.append(char)
            at += 1
        elif text.startswith("//", at):
            end = text.find("\n", at)
            at = len(text) if end == -1 else end
        elif text.startswith("/*", at):
            at = text.index("*/", at) + 2
        else:
            kept.append(char)
            at += 1
    return "".join(kept)


def config(name: str) -> dict:
    return json.loads(without_comments((HERE / name).read_text()))


class EdgeLogsTests(unittest.TestCase):
    def test_comments_go_and_addresses_stay(self) -> None:
        text = '{\n  // a note\n  "url": "http://x/y", /* another */ "s": "a\\"//b"\n}'
        self.assertEqual(
            json.loads(without_comments(text)), {"url": "http://x/y", "s": 'a"//b'}
        )

    def test_no_worker_logs_a_line_per_request_or_traces_one(self) -> None:
        names = sorted(path.name for path in HERE.glob("wrangler.*.jsonc"))
        self.assertEqual(
            names,
            [
                "wrangler.admin.jsonc",
                "wrangler.agent.jsonc",
                "wrangler.device.jsonc",
                "wrangler.ota.jsonc",
                "wrangler.playground.jsonc",
            ],
        )
        for name in names:
            with self.subTest(name):
                observability = config(name)["observability"]
                self.assertIs(observability["logs"]["invocation_logs"], False)
                # Off unless asked for; a span would carry the address too.
                self.assertIsNot(observability.get("traces", {}).get("enabled"), True)


class EdgeCookiesTests(unittest.TestCase):
    def test_every_worker_deploys_the_same_cookie_rule_and_uses_it(self) -> None:
        # apps/playground/test/edge.test.ts runs both Workers through the cases;
        # this checks that the file each wrangler config deploys has the same
        # copy of the function, and calls it.
        definition = "\nfunction stripAnalyticsCookies("
        functions = set()
        for path in sorted(HERE.glob("wrangler.*.jsonc")):
            if path.name in (
                "wrangler.ota.jsonc",
                "wrangler.device.jsonc",
                "wrangler.agent.jsonc",
            ):
                # The agent's Worker names the headers it forwards, and no cookie.
                # OTA never forwards incoming headers at all; a device has no
                # cookies, so the devices' Worker drops them all (DeviceEdgeTests).
                continue
            with self.subTest(path.name):
                source = (HERE / config(path.name)["main"]).read_text()
                self.assertIn(definition, source)
                start = source.index(definition)
                functions.add(source[start : source.index("\n}\n", start)])
                self.assertGreaterEqual(source.count("stripAnalyticsCookies("), 2)
        self.assertEqual(len(functions), 1)


class EdgeHttpsTests(unittest.TestCase):
    """apps/playground/test/edge.test.ts runs these; this keeps them in the
    files wrangler deploys."""

    @staticmethod
    def function(source: str, name: str) -> str:
        start = source.index(f"\nfunction {name}(")
        return source[start : source.index("\n}\n", start)]

    def sources(self, *names: str) -> dict[str, str]:
        return {name: (HERE / config(name)["main"]).read_text() for name in names}

    def test_every_forwarding_worker_says_https_only_the_same_way(self) -> None:
        sources = self.sources("wrangler.admin.jsonc", "wrangler.playground.jsonc")
        functions = {self.function(source, "withTransportSecurity") for source in sources.values()}
        self.assertEqual(len(functions), 1)
        (function,) = functions
        # A year, for the host alone: the zone's other hosts are not committed.
        self.assertIn('"Strict-Transport-Security", "max-age=31536000"', function)
        self.assertNotIn("includeSubDomains", function)
        self.assertNotIn("preload", function)
        # A WebSocket's answer goes back as it came.
        self.assertIn("if (response.status === 101) return response;", function)
        for name, source in sources.items():
            with self.subTest(name):
                # Defined, and used.
                self.assertGreaterEqual(source.count("withTransportSecurity("), 2)

    def test_plain_http_is_answered_at_the_edge(self) -> None:
        source = (HERE / config("wrangler.playground.jsonc")["main"]).read_text()
        self.assertIn('if (url.protocol !== "https:")', source)
        self.assertIn("toHttps(url)", source)
        self.assertIn("status: 301", self.function(source, "toHttps"))
        # The updater and the console refuse plain http themselves, with no redirect.
        ota = (HERE / "src" / "ota.ts").read_text()
        self.assertIn('if (url.protocol !== "https:") return json(426', ota)
        self.assertIn('"Strict-Transport-Security": "max-age=31536000"', ota)


class EdgeTunnelTests(unittest.TestCase):
    """The page's and the console's Workers reach the server through the
    Cloudflare Tunnel that runs there (a Workers VPC service bound as ORIGIN)
    and by no other way; apps/playground/test/edge.test.ts runs them."""

    # Each Worker's service, and the port it leads to on the server itself.
    SERVICES = {
        "wrangler.playground.jsonc": ("01a22d16-9160-7431-b11e-d180427bcbcf", 8090),
        "wrangler.admin.jsonc": ("01a22d1b-3fe9-7600-aff3-534ae67cc77b", 8092),
    }

    @staticmethod
    def to_server(source: str) -> str:
        start = source.index("\nfunction toServer(")
        return source[start : source.index("\n}\n", start)]

    def test_every_forwarding_worker_has_the_tunnel_and_no_other_way_to_the_server(self) -> None:
        for name, (service, port) in self.SERVICES.items():
            with self.subTest(name):
                settings = config(name)
                self.assertEqual(
                    settings["vpc_services"],
                    [{"binding": "ORIGIN", "service_id": service, "remote": True}],
                )
                source = (HERE / settings["main"]).read_text()
                # The server's own port, on that machine: no other address is built.
                self.assertIn(f'const INSIDE = "http://127.0.0.1:{port}";', source)
                self.assertEqual(source.count("127.0.0.1"), 1)
                self.assertEqual(source.count("origin.fetch("), 1)
                # The earlier way, the server's address in plain http, is in neither the code nor its notes.
                self.assertNotIn("ORIGIN_URL", source)
                self.assertNotIn("ORIGIN_URL", (HERE / name).read_text())
                # A Worker deployed without the binding answers for itself.
                self.assertIn("!env.ORIGIN", source)

    def test_the_page_and_the_console_pass_a_request_on_the_same_way(self) -> None:
        functions = {
            self.to_server((HERE / config(name)["main"]).read_text())
            for name in ("wrangler.playground.jsonc", "wrangler.admin.jsonc")
        }
        self.assertEqual(len(functions), 1)
        (function,) = functions
        self.assertIn('redirect: "manual"', function)
        self.assertIn("body: request.body", function)
        self.assertNotIn("request.url", function)

    def test_the_updater_reaches_no_server(self) -> None:
        settings = config("wrangler.ota.jsonc")
        self.assertNotIn("vpc_services", settings)
        self.assertNotIn("env.ORIGIN.", (HERE / settings["main"]).read_text())


class AdminRoutingTests(unittest.TestCase):
    def test_the_console_has_its_own_address_and_no_other(self) -> None:
        admin = config("wrangler.admin.jsonc")
        self.assertEqual(admin["main"], "src/admin.ts")
        # No workers.dev name and no preview address: nothing else reaches it.
        self.assertIs(admin["workers_dev"], False)
        self.assertIs(admin["preview_urls"], False)
        self.assertEqual(
            admin["routes"], [{"pattern": "admin.meetaule.com", "custom_domain": True}]
        )

    def test_the_console_worker_forwards_every_address_and_follows_no_redirect(self) -> None:
        source = (HERE / "src" / "admin.ts").read_text()
        self.assertNotIn("Response.redirect", source)
        self.assertIn('redirect: "manual"', source)
        self.assertIn("origin.fetch(", source)

    def test_the_console_worker_proves_itself_and_names_the_client_only_over_https(self) -> None:
        # apps/playground/test/edge.test.ts runs these; this keeps them in the
        # file wrangler deploys.
        source = (HERE / "src" / "admin.ts").read_text()
        self.assertIn('url.protocol !== "https:"', source)
        self.assertIn('headers.set("X-Edge-Secret", env.EDGE_SECRET)', source)
        self.assertIn('request.headers.get("cf-connecting-ip")', source)
        self.assertIn('headers.delete("X-Client-IP")', source)


class OtaRoutingTests(unittest.TestCase):
    def test_all_assets_pass_the_route_allowlist_and_have_no_preview(self) -> None:
        ota = config("wrangler.ota.jsonc")
        self.assertIs(ota["assets"]["run_worker_first"], True)
        self.assertIs(ota["workers_dev"], False)
        self.assertIs(ota["preview_urls"], False)


class SignInLimitTests(unittest.TestCase):
    """The page's Worker counts a sign-in's two steps for each client address;
    apps/playground/test/edge-signin-limit.test.ts runs them."""

    def test_the_page_worker_has_one_count_for_codes_asked_and_one_for_codes_tried(self) -> None:
        limits = {limit["name"]: limit for limit in config("wrangler.playground.jsonc")["ratelimits"]}
        self.assertEqual(sorted(limits), ["CAPTURE", "SIGNIN", "SIGNIN_CHECK"])
        # Five codes a minute asked for, ten tried: the bindings count in 10 or 60 seconds.
        self.assertEqual(limits["SIGNIN"]["simple"], {"limit": 5, "period": 60})
        self.assertEqual(limits["SIGNIN_CHECK"]["simple"], {"limit": 10, "period": 60})
        # Six photos a minute from a phone, which sends each with a code and no sign-in.
        self.assertEqual(limits["CAPTURE"]["simple"], {"limit": 6, "period": 60})
        # A namespace is one count: each step has its own, written as a string of digits.
        namespaces = [limit["namespace_id"] for limit in limits.values()]
        self.assertEqual(len(set(namespaces)), 3)
        for namespace in namespaces:
            self.assertRegex(namespace, r"^[1-9][0-9]*$")
        source = (HERE / "src" / "playground.ts").read_text()
        for route, binding in (
            ("/session/api/signin/email/start", "SIGNIN"),
            ("/session/api/v1/auth/start", "SIGNIN"),
            ("/session/api/signin/email/verify", "SIGNIN_CHECK"),
            ("/session/api/v1/auth/verify", "SIGNIN_CHECK"),
            ("/session/api/capture/photo", "CAPTURE"),
        ):
            self.assertIn(f'["{route}", "{binding}"]', source)
        # By the address Cloudflare saw, and the wait a refused client is told is the counting period.
        self.assertIn('request.headers.get("cf-connecting-ip")', source)
        self.assertIn("const SIGN_IN_WAIT_SECONDS = 60;", source)

    def test_no_other_worker_counts_sign_ins(self) -> None:
        # The console keeps its own limits, by the client address its Worker passes on.
        for name in ("wrangler.admin.jsonc", "wrangler.ota.jsonc"):
            with self.subTest(name):
                self.assertNotIn("ratelimits", config(name))


class DeviceEdgeTests(unittest.TestCase):
    """The devices' Worker: the platform's sign-in routes and the bridge's
    socket, each through its own tunnel binding; apps/playground/test/device-edge.test.ts
    runs it."""

    def setUp(self) -> None:
        self.settings = config("wrangler.device.jsonc")
        self.source = (HERE / self.settings["main"]).read_text()

    def test_it_has_its_own_address_and_no_other(self) -> None:
        self.assertEqual(self.settings["main"], "src/device.ts")
        self.assertIs(self.settings["workers_dev"], False)
        self.assertIs(self.settings["preview_urls"], False)
        self.assertEqual(
            self.settings["routes"], [{"pattern": "device.meetaule.com", "custom_domain": True}]
        )

    def test_it_reaches_the_platform_and_the_bridge_through_the_tunnel_only(self) -> None:
        services = self.settings["vpc_services"]
        self.assertEqual([service["binding"] for service in services], ["PLATFORM", "BRIDGE"])
        # The services made for them: aule-device-platform (8091) and aule-device-bridge (8095).
        self.assertEqual(
            [service["service_id"] for service in services],
            ["01a23136-542b-77c3-94a8-86f6ffc7f86c", "01a23136-5c36-70d1-8e1a-fe7b7fe13468"],
        )
        for service in services:
            self.assertIs(service["remote"], True)
            # Not another Worker's service: each leads to a port of its own.
            self.assertNotIn(
                service["service_id"], [id for id, _ in EdgeTunnelTests.SERVICES.values()]
            )
        self.assertIn('const PLATFORM = "http://127.0.0.1:8091";', self.source)
        self.assertIn('const BRIDGE = "http://127.0.0.1:8095";', self.source)
        self.assertEqual(self.source.count("127.0.0.1"), 2)
        self.assertEqual(self.source.count(".fetch(forwarded)"), 1)
        self.assertNotIn("ORIGIN", self.source)
        self.assertNotIn("globalThis.fetch", self.source)
        # A Request built from the device's carries a socket's upgrade; cookies
        # go and the Worker's own secret is set over whatever came.
        self.assertIn("new Request(target.toString(), request)", self.source)
        self.assertIn('forwarded.headers.delete("cookie");', self.source)
        self.assertIn('forwarded.headers.set("X-Edge-Secret", secret);', self.source)
        self.assertIn("!env.EDGE_SECRET", self.source)
        self.assertIn("toServer(request, url, binding, env.EDGE_SECRET, route)", self.source)

    def test_it_counts_each_client_as_the_page_does(self) -> None:
        limits = {limit["name"]: limit for limit in self.settings["ratelimits"]}
        self.assertEqual(sorted(limits), ["DEVICE_CHECKIN", "DEVICE_SESSION"])
        self.assertEqual(limits["DEVICE_CHECKIN"]["simple"], {"limit": 30, "period": 60})
        self.assertEqual(limits["DEVICE_SESSION"]["simple"], {"limit": 10, "period": 60})
        # A namespace is one count: none is shared with the page's Worker.
        page = {limit["namespace_id"] for limit in config("wrangler.playground.jsonc")["ratelimits"]}
        namespaces = [limit["namespace_id"] for limit in limits.values()]
        self.assertEqual(len(set(namespaces)), 2)
        self.assertFalse(page & set(namespaces))
        playground = (HERE / "src" / "playground.ts").read_text()
        self.assertEqual(
            EdgeHttpsTests.function(self.source, "clientKey"),
            EdgeHttpsTests.function(playground, "clientKey"),
        )
        self.assertIn('request.headers.get("cf-connecting-ip")', self.source)

    def test_no_answer_is_kept_and_plain_http_is_refused(self) -> None:
        function = EdgeHttpsTests.function(self.source, "uncached")
        self.assertIn('secured.headers.set("Cache-Control", "no-store");', function)
        self.assertIn("if (response.status === 101) return response;", function)
        self.assertIn('if (url.protocol !== "https:") return uncached(answer(426', self.source)


class AgentEdgeTests(unittest.TestCase):
    """The hosted tutor's Worker; apps/playground/test/agent-edge.test.ts runs it."""

    def test_it_reaches_only_the_platform_and_only_through_the_tunnel(self) -> None:
        settings = config("wrangler.agent.jsonc")
        self.assertIs(settings["workers_dev"], False)
        self.assertIs(settings["preview_urls"], False)
        self.assertEqual(
            settings["routes"], [{"pattern": "agent.meetaule.com", "custom_domain": True}]
        )
        platform = config("wrangler.device.jsonc")["vpc_services"][0]
        self.assertEqual(settings["vpc_services"], [platform])
        source = (HERE / settings["main"]).read_text()
        self.assertEqual(source.count("127.0.0.1"), 1)
        self.assertEqual(source.count(".fetch(forwarded("), 1)
        self.assertNotIn("globalThis.fetch", source)

    def test_it_lets_through_every_address_of_the_agent_api_and_no_other(self) -> None:
        # One the platform gains and the Worker lacks works for the server's tutor alone.
        root = HERE.parents[1]
        router = (root / "apps/platform/src/http.rs").read_text()
        served = {
            path: method.upper()
            for path, method in re.findall(r'\.route\(\s*"(/v1/agent/[^"]+)",\s*(get|post)\(', router)
        }
        self.assertEqual(len(served), router.count('"/v1/agent/'))
        source = (HERE / "src/agent.ts").read_text()
        [listed] = re.findall(r"\n  \.\.\.\[([^\]]+)\]\.map\(", source)
        passed = {f"/v1/agent/session/{path}": "POST" for path in re.findall(r'"([^"]+)"', listed)}
        self.assertEqual({"/v1/agent/session": "GET", **passed}, served)


if __name__ == "__main__":
    unittest.main()

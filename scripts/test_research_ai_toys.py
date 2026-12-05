import json
import unittest
from unittest.mock import patch

from research_ai_toys import OBJECTIVE, QUERIES, SearchError, search, sources_from


class ResearchAiToysTests(unittest.TestCase):
    @patch("research_ai_toys.HTTPSConnection")
    def test_search_sends_a_public_query_with_highlights(self, connect):
        connection = connect.return_value
        response = connection.getresponse.return_value.__enter__.return_value
        response.status = 200
        response.read.return_value = json.dumps({
            "results": [{
                "title": "Toy manual",
                "url": "https://example.org/manual",
                "publishedDate": "2025-01-01",
                "highlights": ["A physical microphone switch."],
            }],
        }).encode()
        self.assertEqual(search("privacy", "test-key"), [{
            "title": "Toy manual",
            "url": "https://example.org/manual",
            "published_date": "2025-01-01",
            "highlights": ["A physical microphone switch."],
        }])
        connect.assert_called_once_with("api.exa.ai", timeout=20)
        args, kwargs = connection.request.call_args
        self.assertEqual(args, ("POST", "/search"))
        self.assertEqual(kwargs["headers"]["x-api-key"], "test-key")
        self.assertEqual(json.loads(kwargs["body"]), {
            "query": QUERIES["privacy"],
            "type": "auto",
            "objective": OBJECTIVE,
            "contents": {"highlights": True},
        })

    @patch("research_ai_toys.HTTPSConnection")
    def test_search_reports_status_without_reading_a_provider_error(self, connect):
        response = connect.return_value.getresponse.return_value.__enter__.return_value
        response.status = 401
        with self.assertRaisesRegex(SearchError, "HTTP 401"):
            search("overview", "test-key")
        response.read.assert_not_called()

    def test_a_source_can_lack_optional_metadata(self):
        self.assertEqual(
            sources_from({"results": [{"url": "https://example.org/manual"}]}),
            [{
                "title": None,
                "url": "https://example.org/manual",
                "published_date": None,
                "highlights": [],
            }],
        )

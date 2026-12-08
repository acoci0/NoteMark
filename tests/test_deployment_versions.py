import unittest
from scripts.deployment_versions import (
    snapshot, timestamp, markdown
)

REPO = "acoci0/NoteMark"
A = "a" * 40
B = "b" * 40
C = "c" * 40


def run(number, sha, minute, conclusion="success",
        attempt=1, status="completed", name=None):
    return {
        "id": number,
        "head_sha": sha,
        "updated_at": f"2026-12-08T20:{minute:02d}:00Z",
        "conclusion": conclusion,
        "run_attempt": attempt,
        "status": status,
        "name": name,
    }


class DeploymentVersionTests(unittest.TestCase):

    def report(self, frontend, api, event=None):
        return snapshot(
            {"frontend": frontend, "api": api},
            timestamp("2026-12-08T20:30:00Z"),
            REPO,
            event
        )

    def test_frontend_only_keeps_api(self):
        report = self.report(
            [run(1, A, 10), run(3, B, 20)],
            [run(2, A, 11)]
        )
        self.assertEqual(
            report["lastSuccessful"]["frontend"]["sha"], B
        )
        self.assertEqual(
            report["lastSuccessful"]["api"]["sha"], A
        )

    def test_failed_api_keeps_last_success(self):
        report = self.report(
            [run(1, A, 10)],
            [run(2, A, 11), run(3, B, 20, "failure")]
        )
        self.assertEqual(
            report["lastSuccessful"]["api"]["sha"], A
        )

    def test_failed_rerun_keeps_successful_attempt(self):
        report = self.report([], [
            run(1, A, 10),
            run(2, B, 20, attempt=1),
            run(2, B, 25, "failure", attempt=2)
        ])
        self.assertEqual(
            report["lastSuccessful"]["api"]["sha"], B
        )
        self.assertEqual(
            report["lastSuccessful"]["api"]["attempt"], 1
        )

    def test_in_progress_does_not_replace_success(self):
        report = self.report([], [
            run(1, A, 10),
            run(2, B, 20, None, status="in_progress")
        ])
        self.assertEqual(
            report["lastSuccessful"]["api"]["sha"], A
        )

    def test_future_deployment_not_in_historical_report(self):
        report = self.report([], [
            run(1, A, 10),
            run(2, B, 40)
        ])
        self.assertEqual(
            report["lastSuccessful"]["api"]["sha"], A
        )

    def test_initial_failure_returns_unknown(self):
        report = self.report([], [
            run(1, A, 10, "failure")
        ])
        self.assertIsNone(
            report["lastSuccessful"]["api"]
        )

    def test_event_report_contains_attempt_and_previous_sha(self):
        event = run(
            3, C, 20, "failure",
            name="NotMark Backend Production"
        )
        report = self.report(
            [run(1, A, 10)],
            [run(2, B, 11)],
            event
        )
        self.assertEqual(report["trigger"]["sha"], C)
        self.assertEqual(
            report["trigger"]["conclusion"], "failure"
        )
        self.assertEqual(
            report["lastSuccessful"]["api"]["sha"], B
        )
        self.assertIn(
            "/actions/runs/2/attempts/1",
            markdown(report)
        )


if __name__ == "__main__":
    unittest.main()

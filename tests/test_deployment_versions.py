import unittest
from unittest.mock import patch
from scripts.deployment_versions import (
    snapshot, timestamp, markdown, assessment, attach_jobs,
    load_history, STEPS, gh_json, paginated,
)

REPO = "acoci0/NoteMark"
A = "a" * 40
B = "b" * 40
C = "c" * 40


def step(name, number, conclusion="success", status="completed", **extra):
    return dict(name=name, number=number, conclusion=conclusion, status=status, **extra)


def run(number, sha, minute, conclusion="success", attempt=1,
        status="completed", name=None, component="api", scenario=None):
    # Original tests now supply real-shaped step evidence, not green run labels.
    upload, checks = STEPS[component]
    scenario = scenario or ("success" if conclusion == "success" else "before")
    steps = [step("Build", 1), step(upload, 2)] + [step(n, i + 3) for i, n in enumerate(checks)]
    if scenario == "before":
        steps[0]["conclusion"] = "failure"
        for s in steps[1:]:
            s["conclusion"] = "skipped"
    elif scenario == "upload":
        steps[1]["conclusion"] = "failure"
        for s in steps[2:]:
            s["conclusion"] = "skipped"
    elif scenario == "after":
        steps[2]["conclusion"] = "failure"
        for s in steps[3:]:
            s["conclusion"] = "skipped"
    elif scenario == "missing":
        steps = steps[:-1]
    elif scenario == "no_jobs":
        steps = None
    elif scenario == "running":
        steps[1].update(status="in_progress", conclusion=None)
        for s in steps[2:]:
            s.update(status="queued", conclusion=None)
    return {
        "id": number, "head_sha": sha,
        "updated_at": f"2026-12-08T20:{minute:02d}:00Z",
        "conclusion": conclusion, "run_attempt": attempt,
        "status": status, "name": name, "head_branch": "main",
        "jobs": None if steps is None else [dict(id=number * 100 + attempt,
            name="deploy", run_id=number, run_attempt=attempt, steps=steps)],
    }


def fe(number, sha, minute, *args, **kwargs):
    return run(number, sha, minute, *args, component="frontend", **kwargs)


class DeploymentVersionTests(unittest.TestCase):
    def report(self, frontend, api, event=None):
        return snapshot({"frontend": frontend, "api": api},
                        timestamp("2026-12-08T20:30:00Z"), REPO, event)

    def test_frontend_only_keeps_api(self):
        report = self.report([fe(1, A, 10), fe(3, B, 20)], [run(2, A, 11)])
        self.assertEqual(report["lastSuccessful"]["frontend"]["sha"], B)
        self.assertEqual(report["lastSuccessful"]["api"]["sha"], A)
        self.assertEqual(report["latestAttempt"]["api"]["sha"], A)

    def test_failed_api_keeps_last_success(self):
        report = self.report([fe(1, A, 10)], [run(2, A, 11), run(3, B, 20, "failure")])
        self.assertEqual(report["lastSuccessful"]["api"]["sha"], A)
        self.assertEqual(report["latestAttempt"]["api"]["sha"], B)

    def test_failed_rerun_keeps_successful_attempt(self):
        report = self.report([], [run(1, A, 10), run(2, B, 20, attempt=1),
                                  run(2, B, 25, "failure", attempt=2)])
        self.assertEqual(report["lastSuccessful"]["api"]["sha"], B)
        self.assertEqual(report["lastSuccessful"]["api"]["attempt"], 1)
        self.assertEqual(report["latestAttempt"]["api"]["attempt"], 2)

    def test_in_progress_does_not_replace_success(self):
        report = self.report([], [run(1, A, 10), run(2, B, 20, None, status="in_progress", scenario="running")])
        self.assertEqual(report["lastSuccessful"]["api"]["sha"], A)
        self.assertEqual(report["latestAttempt"]["api"]["state"], "deployment_unconfirmed")

    def test_future_deployment_not_in_historical_report(self):
        report = self.report([], [run(1, A, 10), run(2, B, 40)])
        self.assertEqual(report["lastSuccessful"]["api"]["sha"], A)
        self.assertEqual(report["latestAttempt"]["api"]["sha"], A)

    def test_started_before_cutoff_but_later_result_unknown(self):
        r = run(2, B, 40)
        r["run_started_at"] = "2026-12-08T20:20:00Z"
        report = self.report([], [run(1, A, 10), r])
        self.assertEqual(report["lastSuccessful"]["api"]["sha"], A)
        self.assertEqual(report["latestAttempt"]["api"]["sha"], B)
        self.assertEqual(report["latestAttempt"]["api"]["state"], "unknown")

    def test_initial_failure_returns_unknown(self):
        report = self.report([], [run(1, A, 10, "failure")])
        self.assertIsNone(report["lastSuccessful"]["api"])
        self.assertIsNone(report["lastSuccessful"]["frontend"])
        self.assertIn("Bilinmiyor", markdown(report))

    def test_event_report_contains_attempt_and_previous_sha(self):
        event = run(3, C, 20, "failure", name="NotMark Backend Production")
        report = self.report([fe(1, A, 10)], [run(2, B, 11)], event)
        self.assertEqual(report["trigger"]["sha"], C)
        self.assertEqual(report["trigger"]["conclusion"], "failure")
        self.assertEqual(report["lastSuccessful"]["api"]["sha"], B)
        self.assertIn("/actions/runs/2/attempts/1", markdown(report))

    def assert_history_preserved(self, component, scenario, state, aggregate="failure"):
        history = {"frontend": [fe(1, A, 10)], "api": [run(2, B, 11)]}
        before = self.report(**history)
        history[component].append(run(3, C, 20, aggregate, component=component, scenario=scenario))
        after = self.report(**history)
        self.assertEqual(after["latestAttempt"][component]["state"], state)
        self.assertEqual(after["latestAttempt"][component]["sha"], C)
        self.assertEqual(after["lastSuccessful"], before["lastSuccessful"])
        other = "api" if component == "frontend" else "frontend"
        self.assertEqual(after["latestAttempt"][other], before["latestAttempt"][other])
        self.assertFalse(after["runtimeCertified"])
        return markdown(after)

    def test_before_upload_both_components(self):
        for c in STEPS:
            with self.subTest(component=c):
                self.assertIn("Bu denemede yayın başlamadı.", self.assert_history_preserved(c, "before", "not_started"))

    def test_upload_failure_both_components(self):
        for c in STEPS:
            with self.subTest(component=c):
                text = self.assert_history_preserved(c, "upload", "deployment_unconfirmed")
                self.assertIn("Canlı sürüm doğrulanamadı", text)
                self.assertNotIn("Yükleme tamamlandı ama", text)

    def test_postdeploy_failure_both_components(self):
        for c in STEPS:
            with self.subTest(component=c):
                text = self.assert_history_preserved(c, "after", "verification_failed")
                self.assertIn("Yükleme tamamlandı ama canlı kontrol geçmedi", text)
                self.assertNotIn("Bu denemede yayın başlamadı", text)

    def test_missing_steps_even_green_run(self):
        for c in STEPS:
            with self.subTest(component=c):
                self.assertIn("Bilinmiyor", self.assert_history_preserved(c, "missing", "unknown", "success"))

    def test_missing_job_evidence_even_green_run(self):
        self.assert_history_preserved("api", "no_jobs", "unknown", "success")

    def test_api_only_keeps_frontend(self):
        before = self.report([fe(1, A, 10)], [run(2, B, 11)])
        after = self.report([fe(1, A, 10)], [run(2, B, 11), run(3, C, 20)])
        for key in ("lastSuccessful", "latestAttempt"):
            self.assertEqual(before[key]["frontend"], after[key]["frontend"])
            self.assertEqual(after[key]["api"]["sha"], C)

    def test_second_frontend_verification_failure(self):
        r = fe(3, C, 20, "failure", scenario="success")
        r["jobs"][0]["steps"][-1]["conclusion"] = "failure"
        self.assertEqual(assessment("frontend", r)["state"], "verification_failed")

    def test_post_cleanup_failure_does_not_erase_verified_steps(self):
        r = run(3, C, 20, "failure", scenario="success")
        r["jobs"][0]["steps"].append(step("Post Checkout", 9, "failure"))
        self.assertEqual(assessment("api", r)["state"], "verified")

    def test_aggregate_failure_without_deploy_step_unknown(self):
        r = run(3, C, 20, "failure")
        r["jobs"][0]["steps"].pop(1)
        self.assertEqual(assessment("api", r)["state"], "unknown")

    def test_skipped_deploy_without_prior_failure_unknown(self):
        r = run(3, C, 20, "failure")
        r["jobs"][0]["steps"][0]["conclusion"] = "success"
        self.assertEqual(assessment("api", r)["state"], "unknown")

    def test_bad_verification_step_order_unknown(self):
        r = run(3, C, 20)
        r["jobs"][0]["steps"][-1]["number"] = 1
        self.assertEqual(assessment("api", r)["state"], "unknown")

    def test_partial_rerun_does_not_borrow_old_steps(self):
        first = run(3, C, 20)
        second = run(3, C, 25, attempt=2, scenario="no_jobs")
        report = self.report([], [first, second])
        self.assertEqual(report["lastSuccessful"]["api"]["attempt"], 1)
        self.assertEqual(report["latestAttempt"]["api"]["state"], "unknown")

    def test_empty_history(self):
        report = self.report([], [])
        self.assertEqual(report["lastSuccessful"], {"api": None, "frontend": None})
        self.assertEqual(report["latestAttempt"], report["lastSuccessful"])

    def test_success_without_complete_run_not_certified(self):
        r = run(3, C, 20, status="in_progress")
        self.assertEqual(assessment("api", r)["state"], "unknown")


class HistoryEvidenceTests(unittest.TestCase):
    @patch("scripts.deployment_versions.paginated")
    def test_exact_attempt_endpoint(self, load):
        r = run(12, A, 10, attempt=2)
        load.return_value = r["jobs"]
        enriched = attach_jobs(REPO, r)
        load.assert_called_once_with(f"repos/{REPO}/actions/runs/12/attempts/2/jobs?per_page=100", "jobs")
        self.assertEqual(assessment("api", enriched)["state"], "verified")

    @patch("scripts.deployment_versions.paginated")
    def test_wrong_attempt_job_rejected(self, load):
        r = run(12, A, 10, attempt=2)
        load.return_value = run(12, A, 9, attempt=1)["jobs"]
        self.assertEqual(assessment("api", attach_jobs(REPO, r))["state"], "unknown")

    @patch("scripts.deployment_versions.paginated")
    def test_attempt_endpoint_without_optional_job_attempt_field(self, load):
        r = run(12, A, 10, attempt=2)
        del r["jobs"][0]["run_attempt"]
        load.return_value = r["jobs"]
        self.assertEqual(assessment("api", attach_jobs(REPO, r))["state"], "verified")

    @patch("scripts.deployment_versions.paginated", side_effect=RuntimeError("incomplete"))
    def test_unavailable_job_records_unknown(self, load):
        self.assertEqual(assessment("api", attach_jobs(REPO, run(12, A, 10)))["state"], "unknown")

    @patch("scripts.deployment_versions.attach_jobs", side_effect=lambda repo, r: r)
    @patch("scripts.deployment_versions.attempt_record")
    @patch("scripts.deployment_versions.paginated")
    def test_load_previous_attempts(self, paged, metadata, attach):
        paged.return_value = [run(12, A, 20, "failure", attempt=2)]
        metadata.return_value = run(12, A, 10, attempt=1)
        rows = load_history(REPO, "deploy-backend.yml")
        metadata.assert_called_once_with(REPO, 12, 1)
        self.assertEqual({r["run_attempt"] for r in rows}, {1, 2})
        self.assertEqual(attach.call_count, 2)

    @patch("scripts.deployment_versions.gh_json")
    def test_incomplete_pagination_refused(self, gh):
        gh.return_value = [{"total_count": 2, "jobs": [{"id": 1}]}]
        with self.assertRaises(RuntimeError):
            paginated("test", "jobs")

    @patch("scripts.deployment_versions.subprocess.check_output", return_value='{}')
    def test_gh_requests_read_only(self, call):
        gh_json("repos/test")
        self.assertEqual(call.call_args.args[0], ["gh", "api", "--method", "GET", "repos/test"])


if __name__ == "__main__":
    unittest.main()

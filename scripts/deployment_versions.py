"""Read-only, attempt-specific production deployment evidence reporting."""

import datetime as dt
import json
import os
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

WORKFLOWS = {"frontend": "deploy-frontend.yml", "api": "deploy-backend.yml"}
WORKFLOW_NAMES = {
    "NotMark Frontend Production": "frontend",
    "NotMark Backend Production": "api",
}
# Exact names in the current production workflows. Older or renamed steps
# without this evidence are unknown, not inferred from a green run.
STEPS = {
    "frontend": ("Deploy frontend", (
        "Verify Not Iste and Talep Panosu assets",
        "Verify Not Iste, Talep Panosu and login DOM after deployment",
    )),
    "api": ("Deploy backend", ("Health check",)),
}
FAILED = {"failure", "cancelled", "timed_out", "action_required", "startup_failure", "stale"}
MESSAGES = {
    "verified": "Yayın ve yayın sonrası kontroller başarılı.",
    "not_started": "Bu denemede yayın başlamadı.",
    "deployment_unconfirmed": "Yayın başladı; tamamlandığı kanıtlanamadı. Canlı sürüm doğrulanamadı.",
    "verification_failed": "Yükleme tamamlandı ama canlı kontrol geçmedi. Canlı sürüm doğrulanamadı.",
    "unknown": "Bilinmiyor — adım kanıtı eksik veya kesin değil. Canlı sürüm doğrulanamadı.",
}


def timestamp(value):
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))


def run_key(run):
    return int(run["id"]), int(run["run_attempt"])


def completed_step(step, conclusion):
    return step.get("status") == "completed" and step.get("conclusion") == conclusion


def assessment(component, run):
    """Never substitute aggregate workflow conclusion for step evidence."""
    upload_name, check_names = STEPS[component]
    jobs = run.get("jobs")
    evidence = {"deploymentStep": None, "verificationSteps": [], "reason": None}

    def result(state, reason):
        return {"state": state, "message": MESSAGES[state],
                "evidence": {**evidence, "reason": reason}}

    if run.get("jobs_error") or not isinstance(jobs, list):
        return result("unknown", "Attempt-specific job records unavailable")
    candidates = [j for j in jobs if j.get("name") == "deploy"]
    if len(candidates) != 1:
        return result("unknown", "Unique deployment job not found")
    job = candidates[0]
    if not isinstance(job.get("steps"), list):
        return result("unknown", "Missing step list")
    steps = job["steps"]

    def unique(name):
        matches = [s for s in steps if s.get("name") == name]
        return matches[0] if len(matches) == 1 else None

    def brief(s):
        if s is None:
            return None
        return {k: s.get(k) for k in ("name", "number", "status", "conclusion", "started_at", "completed_at")}

    upload = unique(upload_name)
    checks = [unique(name) for name in check_names]
    evidence["jobId"] = job.get("id")
    evidence["deploymentStep"] = brief(upload)
    evidence["verificationSteps"] = [brief(s) for s in checks]
    if upload is None or not isinstance(upload.get("number"), int):
        return result("unknown", "Deployment step missing or ambiguous")
    number = upload["number"]
    if completed_step(upload, "skipped"):
        earlier = [s for s in steps if isinstance(s.get("number"), int)
                   and s["number"] < number and s.get("status") == "completed"
                   and s.get("conclusion") in FAILED]
        if earlier and run.get("status") == "completed":
            evidence["preDeploymentFailure"] = [brief(s) for s in earlier]
            return result("not_started", "Deployment explicitly skipped after an earlier failure")
        return result("unknown", "Skipped deployment without sufficient preceding failure evidence")
    if not completed_step(upload, "success"):
        # A failed/cancelled action with no start evidence is ambiguous.
        # An explicit failure or an in-progress step proves attempted execution;
        # cancellation without a timestamp alone does not.
        started = upload.get("status") == "in_progress" or bool(upload.get("started_at")) or completed_step(upload, "failure")
        if started:
            return result("deployment_unconfirmed", "Deployment execution observed without successful completion")
        return result("unknown", "Deployment execution not established")
    valid_checks = [s for s in checks if s is not None and isinstance(s.get("number"), int) and s["number"] > number]
    if any(s.get("status") == "completed" and s.get("conclusion") in FAILED for s in valid_checks):
        return result("verification_failed", "Deployment succeeded; a later verification step failed")
    if len(valid_checks) != len(check_names):
        return result("unknown", "Deployment succeeded but required later verification records are missing")
    if any(a["number"] >= b["number"] for a, b in zip(valid_checks, valid_checks[1:])):
        return result("unknown", "Verification step order is inconsistent")
    if all(completed_step(s, "success") for s in valid_checks) and run.get("status") == "completed":
        return result("verified", "Deployment and every required subsequent verification succeeded")
    return result("unknown", "Deployment succeeded but subsequent checks are not established as successful")


def attempt_time(run):
    # run_started_at is attempt-specific where available. The update time is
    # the conservative fallback for historical fixture/API records.
    return timestamp(run.get("run_started_at") or run["updated_at"])


def eligible_history(runs, cutoff):
    # For an event-time report, do not use later observations as though they
    # were known at the cutoff. Manual reports include in-progress attempts.
    return [r for r in runs if timestamp(r["updated_at"]) <= cutoff and attempt_time(r) <= cutoff]


def latest_success(runs, cutoff, component):
    eligible = [r for r in eligible_history(runs, cutoff)
                if assessment(component, r)["state"] == "verified"]
    return max(eligible, key=lambda r: (timestamp(r["updated_at"]), *run_key(r)), default=None)


def latest_attempt(runs, cutoff):
    candidates = [r for r in runs if attempt_time(r) <= cutoff]
    latest = max(candidates, key=lambda r: (attempt_time(r), timestamp(r["updated_at"]), *run_key(r)), default=None)
    if latest is not None and timestamp(latest["updated_at"]) > cutoff:
        # At the event cutoff this attempt had started, but its later result
        # is not historical evidence. Keep the attempt visible as unknown.
        return {**latest, "updated_at": cutoff.isoformat(), "status": "unknown",
                "conclusion": None, "jobs": None, "jobs_error": True}
    return latest


def describe(run, repo, component):
    if run is None:
        return None
    sha = run.get("head_sha")
    if not isinstance(sha, str) or not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise RuntimeError("Invalid attempt SHA")
    run_id, attempt = run_key(run)
    return {"sha": sha, "runId": run_id, "attempt": attempt,
            "conclusion": run.get("conclusion"), "status": run.get("status"),
            "recordedAt": run["updated_at"],
            "startedAt": run.get("run_started_at"),
            "url": f"https://github.com/{repo}/actions/runs/{run_id}/attempts/{attempt}",
            **assessment(component, run)}


def snapshot(histories, cutoff, repo, event=None):
    histories = {name: list(histories[name]) for name in WORKFLOWS}
    trigger = None
    if event is not None:
        component = WORKFLOW_NAMES[event["name"]]
        key = run_key(event)
        # The event payload contains metadata, not step records. Only replace
        # with the enriched exact-attempt object passed by main().
        histories[component] = [r for r in histories[component] if run_key(r) != key] + [event]
        trigger = {"component": component, **describe(event, repo, component)}
    return {"environment": "production", "asOf": cutoff.isoformat(), "trigger": trigger,
            "lastSuccessful": {c: describe(latest_success(histories[c], cutoff, c), repo, c) for c in WORKFLOWS},
            "latestAttempt": {c: describe(latest_attempt(histories[c], cutoff), repo, c) for c in WORKFLOWS},
            "runtimeCertified": False}


def gh_json(*args):
    # GET only; no request data or mutation flags are accepted from callers.
    return json.loads(subprocess.check_output(["gh", "api", "--method", "GET", *args], text=True, timeout=90))


def paginated(endpoint, field):
    pages = gh_json("--paginate", "--slurp", endpoint)
    if not isinstance(pages, list) or not pages:
        raise RuntimeError("Missing paginated data")
    rows = [row for page in pages for row in page[field]]
    if len(rows) != pages[0]["total_count"] or len({r["id"] for r in rows}) != len(rows):
        raise RuntimeError("Incomplete or unstable paginated data")
    return rows


def attempt_record(repo, run_id, number):
    run = gh_json(f"repos/{repo}/actions/runs/{run_id}/attempts/{number}")
    if run_key(run) != (int(run_id), int(number)):
        raise RuntimeError("Attempt identity mismatch")
    return run


def attach_jobs(repo, run):
    run_id, number = run_key(run)
    try:
        jobs = paginated(f"repos/{repo}/actions/runs/{run_id}/attempts/{number}/jobs?per_page=100", "jobs")
        for job in jobs:
            # Never fetch /runs/{id}/jobs (latest-attempt alias).
            if int(job.get("run_id", -1)) != run_id:
                raise RuntimeError("Job run identity missing or mismatched")
            # Some historical job records omit this optional field. The
            # attempt-scoped endpoint is itself the attempt identity.
            if job.get("run_attempt") is not None and int(job["run_attempt"]) != number:
                raise RuntimeError("Job attempt identity mismatched")
            if job.get("head_sha") and job["head_sha"] != run["head_sha"]:
                raise RuntimeError("Job SHA mismatched")
        return {**run, "jobs": jobs}
    except (subprocess.SubprocessError, ValueError, KeyError, TypeError, RuntimeError):
        # Missing evidence cannot invalidate an independently proven earlier success.
        return {**run, "jobs": None, "jobs_error": True}


def load_history(repo, workflow):
    runs = paginated(f"repos/{repo}/actions/workflows/{workflow}/runs?branch=main&per_page=100", "workflow_runs")
    attempts = []
    for run in runs:
        if run.get("head_branch") != "main":
            raise RuntimeError("Unexpected branch in production history")
        run_id, number = run_key(run)
        if number < 1:
            raise RuntimeError("Invalid attempt number")
        attempts.append(run)
        for previous in range(1, number):
            # An unavailable attempt metadata record makes chronology incomplete.
            # Refuse the report instead of silently deleting historical evidence.
            attempts.append(attempt_record(repo, run_id, previous))
    with ThreadPoolExecutor(max_workers=4) as pool:
        return list(pool.map(lambda r: attach_jobs(repo, r), attempts))


def markdown(report):
    lines = ["# NotMark production deployment versions", "", f"Record cutoff: {report['asOf']}", ""]
    if report["trigger"]:
        t = report["trigger"]
        lines += [f"Trigger: {t['component']} — `{t['sha']}` — [run {t['runId']} / attempt {t['attempt']}]({t['url']})", f"{t['message']}", ""]
    lines += ["| Bileşen | Son doğrulanmış başarılı yayın (geçmiş kayıt) | En son yayın denemesi | Deneme sonucu |", "|---|---|---|---|"]
    def cell(r):
        if not r:
            return "Bilinmiyor — kayıt yok"
        return f"`{r['sha']}` · {r['recordedAt']} · [Run {r['runId']} / attempt {r['attempt']}]({r['url']})"
    for c in WORKFLOWS:
        last = report["lastSuccessful"][c]
        attempt = report["latestAttempt"][c]
        outcome = (f"{attempt['message']} (workflow: {attempt['conclusion'] or attempt['status']})"
                   if attempt else "Bilinmiyor")
        lines.append(f"| {c} | {cell(last)} | {cell(attempt)} | {outcome} |")
    lines += ["", "Son başarılı kayıt tarihsel kanıttır; şu anda çalışan runtime SHA'sını ispatlamaz.", "Bu rapor canlı sürüm tespiti, deployment veya rollback yapmaz. Eksik veya eski isimli adımlar için başarı varsayılmaz."]
    return "\n".join(lines) + "\n"


def main():
    repo = os.environ["GITHUB_REPOSITORY"]
    if not re.fullmatch(r"[\w.-]+/[\w.-]+", repo):
        raise RuntimeError("Invalid repository")
    event_data = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    event = event_data.get("workflow_run")
    if event:
        if (event["head_branch"] != "main" or event["status"] != "completed"
                or event["head_repository"]["full_name"] != repo or event["name"] not in WORKFLOW_NAMES):
            raise RuntimeError("Unexpected deployment event")
        cutoff = timestamp(event["updated_at"])
    histories = {name: load_history(repo, workflow) for name, workflow in WORKFLOWS.items()}
    if not event:
        cutoff = dt.datetime.now(dt.timezone.utc)
    if event:
        # Preserve event-time metadata, including its attempt number and cutoff.
        # The exact attempt jobs endpoint remains valid after a rerun.
        event = attach_jobs(repo, event)
    report = snapshot(histories, cutoff, repo, event)
    print(json.dumps(report, indent=2))
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
        summary.write(markdown(report))


if __name__ == "__main__":
    main()

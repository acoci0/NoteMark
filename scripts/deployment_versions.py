"""Read-only production deployment history reporting."""

import datetime as dt
import json
import os
import re
import subprocess
from pathlib import Path

WORKFLOWS = {
    "frontend": "deploy-frontend.yml",
    "api": "deploy-backend.yml",
}

WORKFLOW_NAMES = {
    "NotMark Frontend Production": "frontend",
    "NotMark Backend Production": "api",
}


def timestamp(value):
    return dt.datetime.fromisoformat(
        value.replace("Z", "+00:00")
    )


def run_key(run):
    return int(run["id"]), int(run.get("run_attempt", 1))


def latest_success(runs, cutoff):
    eligible = [
        r for r in runs
        if r.get("status") == "completed"
        and r.get("conclusion") == "success"
        and timestamp(r["updated_at"]) <= cutoff
    ]

    if not eligible:
        return None

    return max(
        eligible,
        key=lambda r: (
            timestamp(r["updated_at"]),
            *run_key(r)
        )
    )


def describe(run, repo):
    if run is None:
        return None

    sha = run["head_sha"]
    assert re.fullmatch(r"[0-9a-f]{40}", sha)

    run_id, attempt = run_key(run)

    return {
        "sha": sha,
        "runId": run_id,
        "attempt": attempt,
        "conclusion": run["conclusion"],
        "recordedAt": run["updated_at"],
        "url": (
            f"https://github.com/{repo}/actions/"
            f"runs/{run_id}/attempts/{attempt}"
        ),
    }


def snapshot(histories, cutoff, repo, event=None):
    histories = {
        name: list(rows)
        for name, rows in histories.items()
    }

    trigger = None

    if event is not None:
        component = WORKFLOW_NAMES[event["name"]]
        key = run_key(event)

        histories[component] = [
            r for r in histories[component]
            if run_key(r) != key
        ] + [event]

        trigger = {
            "component": component,
            **describe(event, repo)
        }

    return {
        "environment": "production",
        "asOf": cutoff.isoformat(),
        "trigger": trigger,
        "lastSuccessful": {
            component: describe(
                latest_success(histories[component], cutoff),
                repo
            )
            for component in WORKFLOWS
        },
    }


def gh_json(*args):
    return json.loads(subprocess.check_output(
        ["gh", "api", *args], text=True
    ))


def load_history(repo, workflow):
    endpoint = (
        f"repos/{repo}/actions/workflows/{workflow}/runs"
        "?branch=main&per_page=100"
    )

    pages = gh_json("--paginate", "--slurp", endpoint)

    runs = [
        run
        for page in pages
        for run in page["workflow_runs"]
    ]

    if not pages:
        raise RuntimeError("Missing workflow history")

    if len(runs) != pages[0]["total_count"]:
        raise RuntimeError(
            "Incomplete workflow history; report refused"
        )

    if len({r["id"] for r in runs}) != len(runs):
        raise RuntimeError("Unstable history pagination")

    attempts = []

    for run in runs:
        if run.get("head_branch") != "main":
            continue

        attempts.append(run)

        # A failed rerun must not erase a successful
        # previous attempt of the same workflow run.
        for number in range(
            1, int(run.get("run_attempt", 1))
        ):
            previous = gh_json(
                f"repos/{repo}/actions/runs/"
                f"{run['id']}/attempts/{number}"
            )

            if run_key(previous) != (run["id"], number):
                raise RuntimeError("Attempt identity mismatch")

            attempts.append(previous)

    return attempts


def markdown(report):
    lines = [
        "# NotMark production deployment versions",
        "",
        f"Record cutoff: {report['asOf']}",
        "",
    ]

    trigger = report["trigger"]

    if trigger:
        lines.extend([
            f"Completed component: {trigger['component']}",
            f"Attempted SHA: `{trigger['sha']}`",
            f"Conclusion: {trigger['conclusion']}",
            f"[Triggering deployment]({trigger['url']})",
            "",
        ])

    lines.extend([
        "| Component | Last successful SHA | Evidence |",
        "|---|---|---|",
    ])

    for name, run in report["lastSuccessful"].items():
        if run:
            lines.append(
                f"| {name} | `{run['sha']}` | "
                f"[Run {run['runId']}]({run['url']}) |"
            )
        else:
            lines.append(f"| {name} | Unknown | — |")

    lines.extend([
        "",
        "Successful workflow records only. "
        "This report does not certify the currently "
        "running runtime version or perform rollback.",
    ])

    return "\n".join(lines) + "\n"


def main():
    repo = os.environ["GITHUB_REPOSITORY"]

    if not re.fullmatch(
        r"[\w.-]+/[\w.-]+", repo
    ):
        raise RuntimeError("Invalid repository")

    event_data = json.loads(
        Path(os.environ["GITHUB_EVENT_PATH"]).read_text()
    )

    event = event_data.get("workflow_run")

    if event:
        if (
            event["head_branch"] != "main"
            or event["status"] != "completed"
            or event["head_repository"]["full_name"] != repo
            or event["name"] not in WORKFLOW_NAMES
        ):
            raise RuntimeError("Unexpected deployment event")

        cutoff = timestamp(event["updated_at"])
    else:
        cutoff = dt.datetime.now(dt.timezone.utc)

    histories = {
        name: load_history(repo, workflow)
        for name, workflow in WORKFLOWS.items()
    }

    report = snapshot(histories, cutoff, repo, event)

    print(json.dumps(report, indent=2))

    with open(
        os.environ["GITHUB_STEP_SUMMARY"], "a",
        encoding="utf-8"
    ) as summary:
        summary.write(markdown(report))


if __name__ == "__main__":
    main()

"""CI regression gate. Exit 1 if the candidate is clearly worse than the committed baseline.

  uv run python -m evals.gate evals/results/candidate.json evals/baselines/support-triage.json

Fails on any of:
  - schema compliance below FLOORS (a model that breaks the output contract never ships)
  - category accuracy below FLOORS
  - category accuracy significantly worse than baseline (paired exact McNemar, p < 0.05)
A drop inside the noise passes: at n=50 a 4-point swing is not evidence (see docs/adr/0001).

Optional, separate from all of the above:

  uv run python -m evals.gate cand.json base.json --regression evals/results/regression.json

The regression file is `evals.run` output on evals/datasets/support-triage.regression.jsonl: masked tickets a human
corrected after a production miss. Any of them failing valid, category or needs_human fails the gate. No floor, no
McNemar: each one is a case that must not flip back. No file, or no tickets in it, means no check.
"""

import argparse
import json
import sys
from pathlib import Path

from evals.compare import ALPHA, paired

FLOORS = {"schema_compliance": 0.95, "category_accuracy": 0.70}
# priority stays out until ADR 0001 lets it into the gate; an invalid reply fails all three
REGRESSION_FIELDS = ("valid", "category_ok", "needs_human_ok")


def check_regression(reg: dict | None, model: str) -> list[str]:
    """One failure per flipped ticket. Never mixed into FLOORS or the McNemar test above.
    The result must come from the candidate's model, or a stale file would judge the wrong one."""
    rows = reg["metrics"]["per_ticket"] if reg else []
    if not rows:
        return []
    if reg["model"] != model:
        return [f"regression result is from {reg['model']}, candidate is {model}: re-run the slice"]
    return [
        f"regression {r['id']}: {', '.join(k for k in REGRESSION_FIELDS if not r[k])}"
        for r in rows
        if not all(r[k] for k in REGRESSION_FIELDS)
    ]


def check(cand: dict, base: dict, regression: dict | None = None) -> list[str]:
    fails = []
    for k, floor in FLOORS.items():
        v = cand["metrics"][k]["value"]
        if v < floor:
            fails.append(f"{k} {v:.2f} below floor {floor}")
    base_only, cand_only, p = paired(base, cand)
    if p < ALPHA and base_only > cand_only:
        fails.append(
            f"category regression vs baseline: baseline-only-right={base_only} "
            f"candidate-only-right={cand_only} p={p:.3f}"
        )
    return fails + check_regression(regression, cand["model"])


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("candidate", type=Path)
    ap.add_argument("baseline", type=Path)
    ap.add_argument("--regression", type=Path, help="evals.run result on the regression dataset (optional)")
    a = ap.parse_args()
    reg = json.loads(a.regression.read_text()) if a.regression else None
    fails = check(json.loads(a.candidate.read_text()), json.loads(a.baseline.read_text()), reg)
    for f in fails:
        print("FAIL:", f)
    print("gate:", "FAILED" if fails else "passed")
    sys.exit(1 if fails else 0)

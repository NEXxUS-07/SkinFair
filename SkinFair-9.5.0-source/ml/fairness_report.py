"""Prompt 5C — auto-generated fairness evaluation report (baseline vs balanced).

    python ml/fairness_report.py

Inputs : results/baseline_metrics.json, results/balanced_metrics.json,
         results/<run>/predictions.csv, results/fairness_report.json
Outputs: results/fairness_report.html (plots embedded), results/fairness_report.pdf
         (WeasyPrint), results/summary.json
"""
from __future__ import annotations

import base64
import io
import json
import sys
from datetime import datetime
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import seaborn as sns  # noqa: E402
from jinja2 import Environment, FileSystemLoader  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402
from fairness_metrics import mcnemar  # noqa: E402

C = config.CLASSES
R = config.RESULTS_DIR
GREY, BLUE = "#9CA3AF", "#1A56B0"


def fig_b64(fig) -> str:
    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=110, bbox_inches="tight")
    plt.close(fig)
    return base64.b64encode(buf.getvalue()).decode()


def grouped_bars(base: dict, bal: dict) -> str:
    fig, axes = plt.subplots(1, 2, figsize=(12, 4))
    x = np.arange(len(C))
    for ax, k in zip(axes, ("recall", "f1")):
        ax.bar(x - 0.2, [base["per_class"][c][k] for c in C], 0.4, color=GREY, label="baseline")
        ax.bar(x + 0.2, [bal["per_class"][c][k] for c in C], 0.4, color=BLUE, label="balanced")
        ax.set_xticks(x, C)
        ax.set_ylim(0, 1)
        ax.set_title(f"Per-class {k}")
        ax.legend()
        ax.grid(axis="y", alpha=0.3)
    return fig_b64(fig)


def radar(base: dict, bal: dict) -> str:
    ang = np.linspace(0, 2 * np.pi, len(C), endpoint=False).tolist()
    ang += ang[:1]
    fig = plt.figure(figsize=(5.5, 5.5))
    ax = plt.subplot(polar=True)
    for m, col, lab in ((base, GREY, "baseline"), (bal, BLUE, "balanced")):
        v = [m["per_class"][c]["recall"] for c in C]
        v += v[:1]
        ax.plot(ang, v, color=col, lw=2, label=lab)
        ax.fill(ang, v, color=col, alpha=0.15)
    ax.set_xticks(ang[:-1], C)
    ax.set_ylim(0, 1)
    ax.set_title("Recall per class (fairness radar)")
    ax.legend(loc="lower right", bbox_to_anchor=(1.15, -0.05))
    return fig_b64(fig)


def pies(fr: dict) -> str:
    fig, axes = plt.subplots(1, 2, figsize=(11, 4.6))
    colors = sns.color_palette("Blues_r", len(C))
    for ax, key, title in ((axes[0], "before_balancing", "Before balancing"),
                           (axes[1], "after_balancing", "After balancing (per epoch)")):
        d = fr[key]["class_distribution"]
        ax.pie([d[c] for c in C], labels=C, autopct="%1.0f%%", colors=colors, startangle=90,
               wedgeprops={"linewidth": 1, "edgecolor": "white"})
        ax.set_title(f"{title}\nimbalance {fr[key]['imbalance_ratio']:.1f}:1")
    return fig_b64(fig)


def confusions(base: dict, bal: dict) -> str:
    fig, axes = plt.subplots(1, 2, figsize=(13, 5))
    for ax, m, t in ((axes[0], base, "Baseline"), (axes[1], bal, "Fairness-balanced")):
        cm = np.array(m["confusion_matrix"])
        sns.heatmap(cm / cm.sum(1, keepdims=True), annot=cm, fmt="d", cmap="Blues", xticklabels=C, yticklabels=C,
                    ax=ax, cbar=False, vmin=0, vmax=1)
        ax.set(title=f"{t} (colour = row %)", xlabel="Predicted", ylabel="Actual")
    return fig_b64(fig)


def grade(score: float) -> str:
    return "A" if score >= 0.85 else "B" if score >= 0.75 else "C" if score >= 0.65 else "D"


def main() -> dict:
    base = json.loads((R / "baseline_metrics.json").read_text())
    bal = json.loads((R / "balanced_metrics.json").read_text())
    fr = json.loads((R / "fairness_report.json").read_text())
    pa = pd.read_csv(R / "baseline" / "predictions.csv")
    pb = pd.read_csv(R / "balanced" / "predictions.csv")
    ca, cb = (pa.pred == pa.label).to_numpy(), (pb.pred == pb.label).to_numpy()

    rows = []
    for i, c in enumerate(C):
        m = (pa.label == i).to_numpy()
        t = mcnemar(ca[m], cb[m])
        b0, b1 = base["per_class"][c], bal["per_class"][c]
        rows.append({
            "class": c, "name": config.CLASS_NAMES[c], "support": b1["support"],
            "recall_before": b0["recall"], "recall_after": b1["recall"], "recall_diff": b1["recall"] - b0["recall"],
            "f1_before": b0["f1"], "f1_after": b1["f1"], "f1_diff": b1["f1"] - b0["f1"],
            "auc_before": b0["auc_roc"], "auc_after": b1["auc_roc"],
            "eod_before": b0["equal_opportunity_diff"], "eod_after": b1["equal_opportunity_diff"],
            "mcnemar_p": t["p_value"], "significant": t["p_value"] < 0.05, "b": t["b"], "c": t["c"],
        })
    overall = mcnemar(ca, cb)

    def fair(m, k, attr="sex"):
        return m["fairness"][k][attr]["mean"]

    fair_rows = [
        {"metric": "Demographic parity difference (sex)", "before": fair(base, "demographic_parity_difference"),
         "after": fair(bal, "demographic_parity_difference")},
        {"metric": "Equal opportunity difference (sex)", "before": fair(base, "equal_opportunity_difference"),
         "after": fair(bal, "equal_opportunity_difference")},
        {"metric": "Demographic parity difference (age)", "before": fair(base, "demographic_parity_difference",
                                                                        "age_group"),
         "after": fair(bal, "demographic_parity_difference", "age_group")},
        {"metric": "Equal opportunity difference (age)", "before": fair(base, "equal_opportunity_difference",
                                                                       "age_group"),
         "after": fair(bal, "equal_opportunity_difference", "age_group")},
        {"metric": "Recall gap across classes", "before": base["fairness"]["recall_gap"],
         "after": bal["fairness"]["recall_gap"]},
    ]
    for r in fair_rows:
        r["change_pct"] = (r["before"] - r["after"]) / r["before"] * 100 if r["before"] else 0.0

    df = pd.DataFrame(rows)
    summary = {
        "improvement_pct": (bal["balanced_accuracy"] - base["balanced_accuracy"]) / base["balanced_accuracy"] * 100,
        "improvement_metric": "balanced accuracy (mean per-class recall), relative %",
        "macro_f1_change_pct": (bal["macro_f1"] - base["macro_f1"]) / base["macro_f1"] * 100,
        "accuracy_change_pp": (bal["accuracy"] - base["accuracy"]) * 100,
        "recall_gap_reduction_pct": fair_rows[4]["change_pct"],
        "best_improved_class": df.loc[df.recall_diff.idxmax(), "class"],
        "best_improved_class_recall_gain": float(df.recall_diff.max()),
        "worst_class": df.loc[df.recall_after.idxmin(), "class"],
        "worst_class_recall": float(df.recall_after.min()),
        "fairness_score_before": base["fairness"]["fairness_score"],
        "fairness_score_after": bal["fairness"]["fairness_score"],
        "overall_fairness_grade": grade(bal["fairness"]["fairness_score"]),
        "baseline_grade": grade(base["fairness"]["fairness_score"]),
        "mcnemar_overall_p": overall["p_value"],
        "significant_classes": df.loc[df.significant, "class"].tolist(),
        "generated_at": datetime.now().isoformat(timespec="seconds"),
    }
    (R / "summary.json").write_text(json.dumps(summary, indent=2))

    env = Environment(loader=FileSystemLoader(Path(__file__).parent / "templates"), autoescape=True)
    html = env.get_template("report.html.j2").render(
        s=summary, rows=rows, fair_rows=fair_rows, base=base, bal=bal, fr=fr, overall=overall,
        diffusion=(json.loads((R / "metrics.json").read_text()).get("diffusion") if (R / "metrics.json").exists()
                   else None),
        img={"bars": grouped_bars(base, bal), "radar": radar(base, bal), "pies": pies(fr),
             "cm": confusions(base, bal)},
        backbone=config.BACKBONE, date=datetime.now().strftime("%d %B %Y"),
    )
    (R / "fairness_report.html").write_text(html)
    try:
        from weasyprint import HTML

        HTML(string=html, base_url=str(R)).write_pdf(R / "fairness_report.pdf")
    except Exception as e:  # noqa: BLE001  (missing system libs for weasyprint)
        print(f"PDF skipped: {e}")
    print(json.dumps(summary, indent=2))
    return summary


if __name__ == "__main__":
    main()

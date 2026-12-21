"""Plan two equal independent groups (normal approximation, not a small-n t solver)."""

from math import ceil, isfinite
from statistics import NormalDist


def per_group(delta, sd, alpha=0.05, target=0.8):
    """Two-sided test, common known SD; delta and SD must use the same units."""
    if not all(map(isfinite, (delta, sd, alpha, target))):
        raise ValueError("finite parameters required")
    if delta <= 0 or sd <= 0 or not 0 < alpha < target < 1:
        raise ValueError("positive meaningful difference and SD; 0 < alpha < target < 1")
    z = NormalDist().inv_cdf
    return max(1, ceil(2 * ((z(1 - alpha / 2) + z(target)) * sd / delta) ** 2))


if __name__ == "__main__":
    print("Illustrative planning assumptions only; not observed results.")
    for difference in (4, 5, 6):
        print(f"difference={difference}, sd=10, planned n/group={per_group(difference, 10)}")

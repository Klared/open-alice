"""Co-authorship counts between Nordic/Baltic universities and countries.

Sketch-stage script (belongs in open-alice-data once the view settles).
Reads the app's own data: person -> university from people_viz.json, and
person -> paper ids from person_papers/*.json. A paper links two universities
when it has in-corpus authors from both; each paper counts once per pair.

Output public/data/coauthor_links.json:
  {"universities": [[a, b, total, {year: [n, sensing, communication, computing]}], ...],
   "countries":    [... same ...]}
The three domain values are the papers' domain shares summed (so they add up to n).
"""

from __future__ import annotations

import json
import sys
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path

NORDIC = {"SE", "NO", "DK", "IS", "FI", "EE", "LV", "LT"}


def university_countries(people: list[dict]) -> dict[str, str]:
    """Majority country among a university's people (mirrors universityCountryMap)."""
    votes: dict[str, Counter] = defaultdict(Counter)
    for p in people:
        votes[p["university"]][p["country"]] += 1
    out = {}
    for uni, counts in votes.items():
        cc = counts.most_common(1)[0][0]
        if cc in NORDIC:
            out[uni] = cc
    return out


def pair_rows(pairs: dict[tuple[str, str], dict[str, list[float]]]) -> list:
    rows = []
    for (a, b), years in pairs.items():
        cells = {y: [int(v[0])] + [round(x, 2) for x in v[1:]] for y, v in sorted(years.items())}
        rows.append([a, b, sum(c[0] for c in cells.values()), cells])
    rows.sort(key=lambda r: -r[2])
    return rows


def main(data_dir: Path) -> None:
    people = json.loads((data_dir / "people_viz.json").read_text())["people"]
    uni_cc = university_countries(people)
    uni_of = {p["id"]: p["university"] for p in people if p["university"] in uni_cc}

    paper_unis: dict[int, set[str]] = defaultdict(set)
    paper_year: dict[int, int] = {}
    paper_dom: dict[int, tuple[float, float, float]] = {}
    for shard in sorted((data_dir / "person_papers").glob("*.json")):
        for pid, rows in json.loads(shard.read_text()).items():
            uni = uni_of.get(pid)
            if not uni:
                continue
            for row in rows:
                paper_unis[row[0]].add(uni)
                paper_year[row[0]] = row[1]
                paper_dom[row[0]] = (row[4] / 1000, row[5] / 1000, row[6] / 1000)

    def cell() -> dict[str, list[float]]:
        return defaultdict(lambda: [0, 0.0, 0.0, 0.0])

    uni_pairs: dict[tuple[str, str], dict[str, list[float]]] = defaultdict(cell)
    cc_pairs: dict[tuple[str, str], dict[str, list[float]]] = defaultdict(cell)

    def add(c: list[float], dom: tuple[float, float, float]) -> None:
        c[0] += 1
        for k in range(3):
            c[k + 1] += dom[k]

    for wid, unis in paper_unis.items():
        if len(unis) < 2:
            continue
        year = str(paper_year[wid])
        dom = paper_dom[wid]
        for a, b in combinations(sorted(unis), 2):
            add(uni_pairs[(a, b)][year], dom)
        for a, b in combinations(sorted({uni_cc[u] for u in unis}), 2):
            add(cc_pairs[(a, b)][year], dom)

    out = {"universities": pair_rows(uni_pairs), "countries": pair_rows(cc_pairs)}
    target = data_dir / "coauthor_links.json"
    target.write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False))
    print(f"{len(out['universities'])} university pairs, {len(out['countries'])} country pairs -> {target}")


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else Path("public/data"))

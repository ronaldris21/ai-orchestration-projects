#!/usr/bin/env python3
"""Pool the three pages' verdicts so score.mjs can rank all of them at once. Usage: pool.py <empty folder>
Comparison ids get the page in front, and each judge lens counts once per page."""
import glob, json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = sys.argv[1]; key = {}
if os.path.isdir(OUT) and os.listdir(OUT): sys.exit(f"{OUT} is not empty")
os.makedirs(OUT, exist_ok=True)
for page in ("projects", "team", "reports"):
    for i, v in json.load(open(f"{HERE}/verdicts/key-{page}.json"))["key"].items(): key[f"{page}-{i}"] = v
    for f in sorted(glob.glob(f"{HERE}/verdicts/{page}-*-batch*.json")):
        d = json.load(open(f)); lens, _, rest = d["judge"].partition("/"); d["judge"] = f"{lens}-{page}/{rest}"
        for r in d["results"]: r["id"] = f"{page}-{r['id']}"
        json.dump(d, open(f"{OUT}/{os.path.basename(f)}", "w"))
json.dump({"key": key}, open(f"{OUT}/key.json", "w"))

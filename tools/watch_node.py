#!/usr/bin/env python3
"""Print the node's state for every Sextant registration: slug, activation status, validation state and reason.

    python3 tools/watch_node.py            one reading
    python3 tools/watch_node.py --loop     a reading every 5 minutes for 6 hours
"""
import json
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NODE = "https://devnode.telegraphprotocol.com"


def get(path):
    req = urllib.request.Request(NODE + path, headers={"User-Agent": "sextant-watch/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def reading():
    rows, done = [], True
    for m in json.loads((ROOT / "public" / "d" / "manifest.json").read_text()):
        try:
            miner = get(f"/api/miners/{m['registration_id']}")["miner"]
            v = get(f"/api/miners/{m['registration_id']}/validation")
        except Exception as e:  # noqa: BLE001
            rows.append(f"{m['registration_id']} read failed: {e}")
            done = False
            continue
        i = (v.get("intents") or [{}])[0]
        state = i.get("state")
        if state not in ("approved", "rejected") or miner.get("slug") != m["slug"]:
            done = False
        reason = (i.get("reason") or miner.get("rejection_reason") or "")[:140]
        rows.append(f"{m['registration_id']} {miner.get('slug')} {miner.get('activation_status')} {state} "
                    f"{i.get('position', '')} {reason}")
    return rows, done


def main():
    end = time.time() + 6 * 3600
    while True:
        rows, _ = reading()
        print(time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime()))
        print("\n".join(rows), flush=True)
        if "--loop" not in sys.argv or time.time() > end:
            return
        time.sleep(300)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Point a registration at a Sextant descriptor with updateMiner on the Telegraph Diamond (Ethereum Sepolia).

    python3 tools/update_miner.py <registration_id> [--send]

Reads public/d/manifest.json for the descriptor URL, its SHA-256 and the Intent. Checks that the served YAML has the
same hash, dry-runs the call with eth_call and sends it only with --send. The key comes from TELEGRAPH_PRIVATE_KEY
(run through `hq secret run --`) and is never printed.
"""
import hashlib
import json
import os
import sys
import time
import urllib.request
from pathlib import Path

from eth_abi import decode, encode
from eth_account import Account
from eth_utils import keccak, to_checksum_address

ROOT = Path(__file__).resolve().parent.parent
RPC = "https://ethereum-sepolia-rpc.publicnode.com"
DIAMOND = to_checksum_address("0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b")
ME = to_checksum_address("0x8b224783FE5b3c52B7DB0cb9B1754f8812b75287")
CHAIN_ID = 11155111
MIN_PRICE = 10000


def rpc(method, params):
    req = urllib.request.Request(RPC, data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
                                 headers={"Content-Type": "application/json"})
    for attempt in range(5):
        try:
            return json.load(urllib.request.urlopen(req, timeout=60))
        except Exception:
            if attempt == 4:
                raise
            time.sleep(2 + attempt * 3)


def calldata(rid, url, sha, intents):
    sel = keccak(text="updateMiner(uint256,string,bytes32,address,uint256,string[])")[:4]
    return sel + encode(["uint256", "string", "bytes32", "address", "uint256", "string[]"],
                        [rid, url, bytes.fromhex(sha), ME, MIN_PRICE, intents])


def send(acct, data):
    nonce = int(rpc("eth_getTransactionCount", [ME, "pending"])["result"], 16)
    base = int(rpc("eth_getBlockByNumber", ["latest", False])["result"]["baseFeePerGas"], 16)
    prio = 2_000_000_000
    est = rpc("eth_estimateGas", [{"from": ME, "to": DIAMOND, "data": "0x" + data.hex()}])
    if "error" in est:
        raise RuntimeError("estimateGas failed: %s" % json.dumps(est["error"])[:400])
    tx = {"to": DIAMOND, "data": "0x" + data.hex(), "value": 0, "nonce": nonce, "chainId": CHAIN_ID, "type": 2,
          "maxFeePerGas": base * 2 + prio, "maxPriorityFeePerGas": prio, "gas": int(int(est["result"], 16) * 1.3)}
    signed = acct.sign_transaction(tx)
    raw = signed.raw_transaction if hasattr(signed, "raw_transaction") else signed.rawTransaction
    out = rpc("eth_sendRawTransaction", ["0x" + raw.hex().removeprefix("0x")])
    if "error" in out:
        raise RuntimeError("send failed: %s" % json.dumps(out["error"])[:400])
    h = out["result"]
    for _ in range(120):
        r = rpc("eth_getTransactionReceipt", [h])["result"]
        if r:
            return h, r
        time.sleep(3)
    raise RuntimeError("no receipt for %s" % h)


def main():
    rid = int(sys.argv[1])
    do_send = "--send" in sys.argv
    m = next((x for x in json.loads((ROOT / "public" / "d" / "manifest.json").read_text()) if x["registration_id"] == rid), None)
    if not m:
        sys.exit(f"registration {rid} is not in the manifest")
    served = urllib.request.urlopen(urllib.request.Request(m["url"], headers={"User-Agent": "sextant-update/1.0"}), timeout=60).read()
    if hashlib.sha256(served).hexdigest() != m["sha256"]:
        sys.exit(f"the served YAML at {m['url']} does not match the manifest hash; deploy first")
    data = calldata(rid, m["url"], m["sha256"], [m["intent"]])
    dry = rpc("eth_call", [{"from": ME, "to": DIAMOND, "data": "0x" + data.hex()}, "latest"])
    if "error" in dry:
        sys.exit(f"dry run reverted: {json.dumps(dry['error'])[:400]}")
    back = decode(["uint256"], bytes.fromhex(dry["result"][2:]))[0] if dry.get("result", "0x") != "0x" else None
    print(json.dumps({"registration_id": rid, "slug": m["slug"], "dry_run": "ok", "returns": back}))
    if not do_send:
        return
    acct = Account.from_key(os.environ.get("TELEGRAPH_PRIVATE_KEY", ""))
    if acct.address != ME:
        sys.exit("TELEGRAPH_PRIVATE_KEY does not belong to the registration wallet")
    h, r = send(acct, data)
    rec = {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "registration_id": rid, "slug": m["slug"], "url": m["url"],
           "sha256": m["sha256"], "tx": h, "status": int(r["status"], 16), "block": int(r["blockNumber"], 16)}
    with (ROOT / "public" / "d" / "updates.jsonl").open("a") as f:
        f.write(json.dumps(rec) + "\n")
    print(json.dumps(rec))


if __name__ == "__main__":
    main()

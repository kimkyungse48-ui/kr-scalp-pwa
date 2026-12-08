# -*- coding: utf-8 -*-
"""국내 종목 사전 재생성 — stocklist.json + lib/stocklist.mjs

허브박스(mini-apps/hubbox/stocklist.py)의 스냅샷을 읽어
  · stocklist.json      (원본, 사람이 보는 용도)
  · lib/stocklist.mjs   (서버리스 번들용 — 런타임 파일 IO 없이 import)
를 다시 만든다.

    python3 scripts/gen-stocklist.py [허브박스경로]
기본 경로: ../mini-apps/hubbox
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HUB = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "..", "mini-apps", "hubbox")
sys.path.insert(0, os.path.abspath(HUB))

import stocklist  # noqa: E402

rows = stocklist.rows()
if not rows:
    raise SystemExit("종목 사전이 비어 있습니다: " + HUB)

data = {"updated": stocklist.UPDATED, "count": len(rows), "stocks": [list(r) for r in rows]}
with open(os.path.join(ROOT, "stocklist.json"), "w", encoding="utf-8") as f:
    json.dump(data, f, ensure_ascii=False, separators=(",", ":"))

with open(os.path.join(ROOT, "lib", "stocklist.mjs"), "w", encoding="utf-8") as f:
    f.write("// 자동 생성 파일 — scripts/gen-stocklist.py 로 다시 만든다.\n")
    f.write("// 원본: stocklist.json (네이버 증권 시세 목록 스냅샷 %s)\n" % stocklist.UPDATED)
    f.write("export const STOCKLIST_UPDATED = %s;\n" % json.dumps(stocklist.UPDATED))
    f.write("export const STOCKS = [\n")
    for code, name, market, typ in rows:
        f.write("  [%s,%s,%s,%s],\n" % (json.dumps(code), json.dumps(name, ensure_ascii=False),
                                         json.dumps(market), json.dumps(typ)))
    f.write("];\n")

print("종목 %d개 · 기준일 %s" % (len(rows), stocklist.UPDATED))

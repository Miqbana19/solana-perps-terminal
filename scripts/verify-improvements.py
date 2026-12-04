"""Read-only UI check for the Dec 4 improvements (stats panel + risk badges).
- Loads http://127.0.0.1:3102/, records console/page errors.
- Opens Prediction Markets tab, checks the traction stats strip and risk
  badges in the market list (no trades — read-only).
- Opens Signals tab, checks a Risk signal renders if one exists.
- Saves screenshots to /tmp/perppredict-shots2/ and prints a JSON summary.
"""
import json, os, re
from playwright.sync_api import sync_playwright

URL = "http://127.0.0.1:3102/"
SHOTDIR = "/tmp/perppredict-shots2"

def main():
    os.makedirs(SHOTDIR, exist_ok=True)
    errors, failed_reqs = [], []
    out = {}
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path="/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome",
            args=["--no-sandbox"],
            proxy={"server": "http://127.0.0.1:18081", "bypass": "127.0.0.1,localhost"},
        )
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("requestfailed", lambda r: failed_reqs.append(f"{r.url} :: {r.failure}"))
        page.goto(URL, wait_until="networkidle", timeout=60000)
        page.wait_for_timeout(8000)
        page.get_by_text("Prediction Markets", exact=True).click()
        page.wait_for_timeout(20000)  # markets load (devnet RPC via proxy)
        page.screenshot(path=f"{SHOTDIR}/01-predict-tab.png", full_page=True)
        body = page.inner_text("body")
        out["stats_panel"] = "PerpPredict on devnet" in body
        out["stats_trades"] = "7" in body and "trades" in body
        out["stats_volume"] = "34.79" in body and "mUSDC volume" in body
        out["stats_wallets"] = "wallets" in body
        out["stats_created"] = "markets created" in body
        out["stats_live_markets"] = "live markets on devnet" in body
        out["stats_verified_label"] = "verified Dec 4, 2026" in body
        out["badge_thin"] = "Thin market" in body
        out["badge_soon"] = "Expires soon" in body
        out["badge_deep"] = "Deep" in body
        out["badge_count"] = body.count("Thin market") + body.count("Expires soon")
        # live market count shown (should be a large number, ~900+)
        m = re.search(r"([\d,]+)\s*\n?\s*live markets on devnet", body)
        out["live_markets_shown"] = m.group(1) if m else None
        # open a market to check the trade-panel badge + thin explainer
        try:
            page.locator("button:has-text('YES')").first.click()
            page.wait_for_timeout(3000)
            body2 = page.inner_text("body")
            out["trade_panel_badge"] = ("Thin market" in body2) or ("Expires soon" in body2) or ("Deep" in body2)
        except Exception as e:
            out["trade_panel_badge"] = f"click failed: {e}"
        # Signals tab (nav button carries a count badge, so no exact match)
        try:
            page.get_by_role("button", name=re.compile(r"^Signals")).click()
            page.wait_for_timeout(4000)
            body3 = page.inner_text("body")
            out["signals_risk_present"] = "Risk" in body3
            out["signals_risk_text"] = [l for l in body3.split("\n") if "never traded" in l][:2]
            page.screenshot(path=f"{SHOTDIR}/02-signals-tab.png", full_page=True)
        except Exception as e:
            out["signals_tab_error"] = str(e)[:200]
        out["console_errors"] = errors
        out["failed_requests"] = failed_reqs
        browser.close()
    print(json.dumps(out, indent=2))

if __name__ == "__main__":
    main()

"""Dec 6 UI verification for PerpPredict (headless Chromium via Playwright).
- Loads http://127.0.0.1:3102/, records console/page errors.
- Checks WalletBar state (no extension expected).
- Clicks 'Use the shared demo wallet', verifies 0.5 SOL + 1,000 mUSDC show up.
- Buys YES on the selected market via the UI, waits for the trade confirmation.
- Saves screenshots to /tmp/perppredict-shots/ and prints a JSON summary.
"""
import json, sys, time
from playwright.sync_api import sync_playwright

URL = "http://127.0.0.1:3102/"
SHOTDIR = "/tmp/perppredict-shots"

def main():
    import os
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
        page.wait_for_timeout(8000)  # let Phoenix data load
        # PredictPanel only mounts on its tab — open it so the burner is created.
        page.get_by_text("Prediction Markets", exact=True).click()
        page.wait_for_timeout(20000)  # burner create + faucet fund
        page.screenshot(path=f"{SHOTDIR}/01-predict-tab.png", full_page=True)

        body = page.inner_text("body")
        out["wallet_bar"] = (
            "No wallet found" if "No wallet found" in body else
            "Connect button present" if "Connect " in body else "unknown"
        )
        out["demo_button_visible"] = "Use the shared demo wallet" in body
        out["markets_loaded"] = "live" in body.lower()

        if out["demo_button_visible"]:
            page.get_by_text("Use the shared demo wallet").click()
            page.wait_for_timeout(6000)
            body = page.inner_text("body")
            out["demo_wallet_shown"] = "27i9cz3iPFakoAgUTeMipe38kEzTz7HeST5LigbYWeZj" in body
            out["demo_balances_text"] = [l for l in body.split("\n") if "mUSDC" in l][:4]
            page.screenshot(path=f"{SHOTDIR}/02-demo-wallet.png", full_page=True)

            # Buy YES on the selected market (default amount 5 mUSDC).
            traded = False
            for attempt in range(2):
                page.get_by_text("Buy YES", exact=True).click()
                try:
                    page.wait_for_selector("text=Bought", timeout=60000)
                    traded = True
                    break
                except Exception:
                    # market may have expired mid-trade; pick another market row and retry
                    rows = page.locator("button:has-text('YES')").all()
                    if len(rows) > 2:
                        rows[2].click()
                        page.wait_for_timeout(3000)
            body = page.inner_text("body")
            out["ui_buy_yes_ok"] = traded
            out["trade_msg"] = [l for l in body.split("\n") if l.startswith("Bought") or l.startswith("Sold")][:2]
            out["trade_err"] = [l for l in body.split("\n") if "failed" in l.lower() or "error" in l.lower()][:3]
            page.screenshot(path=f"{SHOTDIR}/03-after-buy.png", full_page=True)
        out["console_errors"] = errors[:10]
        out["failed_requests"] = failed_reqs[:10]
        browser.close()
    print(json.dumps(out, indent=2))

if __name__ == "__main__":
    main()

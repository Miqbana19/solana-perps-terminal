"""Read-only UI check for the CoinGecko Long Tail Screener module.
- Loads http://127.0.0.1:3102/, records console/page errors and failed requests.
- Opens the Screener tab, checks the pools table + risk badges + basis strip.
- Clicks a pool row, checks the token detail (risk breakdown, security
  flags, sparkline, trades) and that the decision log records an entry.
- Smoke-checks the other tabs still render (Perps, Prediction Markets,
  Portfolio, Signals).
- Saves screenshots to /tmp/perppredict-screener-shots/ and prints a JSON summary.
No trades, no wallet actions — read-only.
"""
import json, os, re
from playwright.sync_api import sync_playwright

URL = "http://127.0.0.1:3102/"
SHOTDIR = "/tmp/perppredict-screener-shots"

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
        page.goto(URL, wait_until="domcontentloaded", timeout=60000)
        page.wait_for_timeout(6000)

        # --- Screener tab ---
        page.get_by_text("Screener", exact=True).click()
        page.wait_for_timeout(15000)  # pools + basis load via CoinGecko/Phoenix
        page.screenshot(path=f"{SHOTDIR}/01-screener-tab.png", full_page=True)
        body = page.inner_text("body")
        out["heading"] = "Long Tail Screener" in body
        out["attribution"] = "Data by CoinGecko" in body
        out["basis_strip"] = "SOL basis" in body and "CoinGecko spot" in body
        out["basis_value"] = bool(re.search(r"Basis\s*[+-]?\d+\s*bps", body))
        out["decision_log"] = "Decision log" in body
        out["risk_low"] = "Low ·" in body
        out["risk_medium"] = "Medium ·" in body
        out["risk_high"] = "High ·" in body
        out["pools_table"] = "Newest Solana pools" in body
        out["pool_rows"] = body.count("/ SOL") + body.count("/ USDC")

        # --- open a pool row (token detail) ---
        # The newest-pools list rotates every minute and a brand-new token
        # may have incomplete CoinGecko data, so retry up to 3 different rows.
        detail_ok = False
        for attempt in range(3):
            try:
                page.locator("table tbody tr").nth(attempt).click()
                page.wait_for_timeout(12000)  # token detail loads
                body_tmp = page.inner_text("body")
                if "why this score" in body_tmp.lower():
                    detail_ok = True
                    break
            except Exception as e:
                out[f"detail_attempt_{attempt}_error"] = str(e)
        page.screenshot(path=f"{SHOTDIR}/02-token-detail.png", full_page=True)
        body2 = page.inner_text("body")
        out["detail_opened"] = detail_ok
        out["detail_risk_breakdown"] = "why this score" in body2.lower()
        out["detail_security"] = "security flags" in body2.lower()
        out["detail_mint"] = "mint authority" in body2.lower()
        out["detail_holders"] = "top holders" in body2.lower()
        out["detail_trades"] = "recent trades" in body2.lower()
        out["detail_sparkline"] = "price (30 days)" in body2.lower()
        out["detail_logged"] = "Decision log" in body2
        # decision log should now have an entry (verdict chip + timestamp)
        out["log_has_entry"] = bool(re.search(r"(Low|Medium|High) · \d+", body2))

        # --- search box ---
        try:
            page.get_by_placeholder("Search a token name/symbol").fill("SOL")
            page.get_by_role("button", name="Screen", exact=True).click()
            page.wait_for_timeout(12000)
            body3 = page.inner_text("body")
            out["search_results"] = "Search results" in body3
            page.screenshot(path=f"{SHOTDIR}/03-search.png", full_page=True)
        except Exception as e:
            out["search_error"] = str(e)

        # --- smoke: other tabs still render ---
        try:
            page.get_by_text("Perps", exact=True).click()
            page.wait_for_timeout(6000)
            out["perps_tab"] = "Phoenix" in page.inner_text("body") or "SOL" in page.inner_text("body")
            page.get_by_text("Prediction Markets", exact=True).click()
            page.wait_for_timeout(8000)
            out["predict_tab"] = "PerpPredict on devnet" in page.inner_text("body")
            page.get_by_role("button", name=re.compile(r"^Signals")).click()
            page.wait_for_timeout(4000)
            out["signals_tab"] = "Signals" in page.inner_text("body")
            page.get_by_text("Portfolio", exact=True).click()
            page.wait_for_timeout(4000)
            out["portfolio_tab"] = "Portfolio" in page.inner_text("body")
        except Exception as e:
            out["smoke_error"] = str(e)

        browser.close()
    out["console_errors"] = errors
    out["failed_requests"] = failed_reqs
    print(json.dumps(out, indent=2))

if __name__ == "__main__":
    main()

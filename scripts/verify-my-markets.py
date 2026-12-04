"""Verify the 'my markets' pinning: create a market in the UI and confirm it
appears at the top of the list with the YOURS badge (it has a 7-day duration,
so without pinning it would be cut by the 100 soonest-expiring cap)."""
import json
from playwright.sync_api import sync_playwright

URL = "http://127.0.0.1:3102/"
NAME = "PerpPredict QA: Will ZEC top $1,000 by Dec 20?"

with sync_playwright() as p:
    b = p.chromium.launch(
        executable_path="/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome",
        args=["--no-sandbox"],
        proxy={"server": "http://127.0.0.1:18081", "bypass": "127.0.0.1,localhost"},
    )
    pg = b.new_page(viewport={"width": 1440, "height": 900})
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    pg.goto(URL, wait_until="domcontentloaded", timeout=60000)
    pg.wait_for_timeout(8000)
    pg.get_by_text("Prediction Markets", exact=True).click()
    pg.wait_for_timeout(15000)
    pg.get_by_text("Use the shared demo wallet").click()
    pg.wait_for_timeout(6000)
    pg.get_by_placeholder("Will SOL top $100 by New Year?").fill(NAME)
    pg.get_by_text("Create", exact=True).click()
    pg.wait_for_selector("text=Market created", timeout=90000)
    pg.wait_for_timeout(8000)  # refreshMarkets re-runs and pins it
    body = pg.inner_text("body")
    rows = pg.locator("button:has-text('YOURS')").all()
    first_row = pg.locator("div.divide-y > button").first.inner_text() if pg.locator("div.divide-y > button").count() else ""
    print(json.dumps({
        "market_created_msg": "Market created" in body,
        "yours_badges": len(rows),
        "first_row_has_name": NAME in first_row,
        "first_row": first_row[:160],
        "console_errors": errs[:5],
    }, indent=2))
    pg.screenshot(path="/tmp/perppredict-shots/04-my-markets.png", full_page=True)
    b.close()

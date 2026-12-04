"""Record the PerpPredict demo video (max 3 min, 1280x720, no audio).
Walkthrough: Perps live data -> paper trade LONG SOL -> Predict tab ->
one-tap demo wallet -> real devnet Buy YES -> create a market (pinned YOURS)
-> Portfolio -> Signals. Output: /tmp/perppredict-video/*.webm
(Playwright video), then convert to mp4 with system ffmpeg.
"""
import os, time
from playwright.sync_api import sync_playwright

URL = "http://127.0.0.1:3102/"
OUTDIR = "/tmp/perppredict-video"
os.makedirs(OUTDIR, exist_ok=True)

def wait(page, secs, label=""):
    print(f"[{time.strftime('%M:%S')}] {label} ({secs}s)")
    page.wait_for_timeout(int(secs * 1000))

def main():
    browser = None
    ctx = None
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                executable_path="/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome",
                args=["--no-sandbox"],
                proxy={"server": "http://127.0.0.1:18081", "bypass": "127.0.0.1,localhost"},
            )
            ctx = browser.new_context(
                viewport={"width": 1280, "height": 720},
                record_video_dir=OUTDIR,
                record_video_size={"width": 1280, "height": 720},
            )
            page = ctx.new_page()
            run_walkthrough(page)
    finally:
        # Always close the context so Playwright finalizes the video file,
        # even if a step fails midway. Then wait before closing the browser
        # so the video writer finishes flushing the file.
        if ctx is not None:
            try:
                ctx.close()
            except Exception:
                pass
        time.sleep(5)
        if browser is not None:
            try:
                browser.close()
            except Exception:
                pass
        print("video saved to", OUTDIR)


def run_walkthrough(page):
        page.goto(URL, wait_until="domcontentloaded", timeout=60000)

        # 1. Perps: live markets table + SOL detail (order book).
        wait(page, 8, "Perps tab: live Phoenix markets load")
        page.mouse.wheel(0, 300)
        wait(page, 4, "scroll markets")
        page.mouse.wheel(0, -300)
        wait(page, 3, "back to top")

        # 2. Paper trade LONG SOL $100 @ 5x.
        page.get_by_text("Open LONG SOL", exact=True).click()
        wait(page, 6, "paper trade LONG SOL $100 @ 5x confirmed")

        # 3. Predict tab: burner funds, then one-tap demo wallet.
        page.get_by_text("Prediction Markets", exact=True).click()
        wait(page, 15, "Predict tab: markets + burner faucet")
        if page.get_by_text("Use the shared demo wallet").count() > 0:
            page.get_by_text("Use the shared demo wallet").click()
            wait(page, 6, "demo wallet imported (0.5 SOL + 1,000 mUSDC)")

        # 4. Real devnet Buy YES on the selected market (5 mUSDC).
        page.get_by_text("Buy YES", exact=True).click()
        try:
            page.wait_for_selector("text=Bought", timeout=60000)
            print("buy confirmed")
        except Exception:
            print("buy timed out on first market, retrying on another row")
            rows = page.locator("button:has-text('YES')").all()
            if len(rows) > 2:
                rows[2].click()
                page.wait_for_timeout(3000)
                page.get_by_text("Buy YES", exact=True).click()
                page.wait_for_selector("text=Bought", timeout=60000)
        wait(page, 5, "devnet Buy YES confirmed on-chain")

        # 5. Create a market — it pins to the top with a YOURS badge.
        page.get_by_placeholder("Will SOL top $100 by New Year?").fill(
            "Will BTC close above $52,000 on Dec 10?"
        )
        page.get_by_text("Create", exact=True).click()
        try:
            page.wait_for_selector("text=Market created", timeout=90000)
            print("market created")
        except Exception:
            print("create timed out (see screenshot)")
        wait(page, 6, "created market pinned at top (YOURS)")

        # 6. Portfolio: paper position + prediction position.
        page.get_by_role("button", name="Portfolio").click()
        wait(page, 7, "Portfolio: paper + prediction positions")

        # 7. Signals (the tab carries a count badge, so match by role+name).
        page.get_by_role("button", name="Signals").click()
        wait(page, 8, "Signals: funding, momentum, crowded, odds")
        # Hold on Signals: Playwright's video writer drops the last ~12s of
        # frames on close, so linger here to make sure Signals lands in the file.
        wait(page, 15, "hold on Signals so the recording keeps it")

        page.screenshot(path=f"{OUTDIR}/final.png")

if __name__ == "__main__":
    main()

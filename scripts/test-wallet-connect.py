"""Test WalletBar connect/disconnect with an injected Wallet Standard wallet.

Phantom/Solflare extension install is BLOCKED in this env (egress proxy
refuses CONNECT to clients2.google.com:443, chrome-stats unreachable), so we
inject a minimal Wallet Standard wallet backed by a throwaway keypair and
drive the app's real connect/disconnect code path. This validates the app's
Wallet Standard integration; Phantom's own popup UI is Phantom's code and is
not under test here.
"""
import json
import sys
from playwright.sync_api import sync_playwright

APP = "http://127.0.0.1:3102/"

# Generate /tmp/test-wallet.json first (throwaway keypair, no funds):
#   node -e "const {Keypair}=require(\"./node_modules/@solana/web3.js\");const kp=Keypair.generate();require(\"fs\").writeFileSync(\"/tmp/test-wallet.json\",JSON.stringify({address:kp.publicKey.toBase58(),bytes:Array.from(kp.publicKey.toBytes())}))"
with open("/tmp/test-wallet.json") as f:
    tw = json.load(f)
ADDRESS = tw["address"]
BYTES = tw["bytes"]

INIT_JS_HEAD = """
(() => {
  const ADDRESS = """ + json.dumps(ADDRESS) + """;
  const PK_BYTES = """ + json.dumps(BYTES) + """;
  const publicKey = new Uint8Array(PK_BYTES);
"""

INIT_JS_BODY = """
  const accounts = [{
    address: ADDRESS,
    publicKey,
    chains: ["solana:devnet"],
    features: ["standard:connect", "standard:disconnect", "standard:events",
               "solana:signTransaction", "solana:signMessage"],
  }];
  const wallet = {
    version: "1.0.0",
    name: "Test Wallet",
    icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><circle cx='50' cy='50' r='40' fill='#9900ff'/></svg>",
    chains: ["solana:devnet"],
    features: {
      "standard:connect": {
        version: "1.0.0",
        connect: async () => ({ accounts }),
      },
      "standard:disconnect": {
        version: "1.0.0",
        disconnect: async () => {},
      },
      "standard:events": {
        version: "1.0.0",
        on: (event, listener) => () => {},
      },
      "solana:signTransaction": {
        version: "1.0.0",
        supportedTransactionVersions: ["legacy", 0],
        signTransaction: async () => { throw new Error("test wallet: signTransaction not implemented"); },
      },
      "solana:signMessage": {
        version: "1.0.0",
        signMessage: async () => { throw new Error("signMessage not implemented in test wallet"); },
      },
    },
    accounts,
  };
  window.__registerTestWallet = () => {
    // Per the Wallet Standard spec, the register event's detail is a CALLBACK
    // that receives the app API ({ register }) — not the wallet object itself.
    window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", {
      detail: (api) => api.register(wallet),
    }));
  };
  window.addEventListener("wallet-standard:app-ready", () => window.__registerTestWallet());
  window.__registerTestWallet();
  document.addEventListener("DOMContentLoaded", () => window.__registerTestWallet());
  window.addEventListener("load", () => window.__registerTestWallet());
  setTimeout(() => window.__registerTestWallet(), 500);
})();
"""

INIT_JS = INIT_JS_HEAD + INIT_JS_BODY


def main():
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        ctx = browser.new_context()
        ctx.add_init_script(INIT_JS)
        page = ctx.new_page()
        page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
        page.goto(APP, wait_until="networkidle", timeout=30000)
        # Re-register after load (Wallet Standard discovery subscribes post-load).
        page.evaluate("() => window.__registerTestWallet && window.__registerTestWallet()")
        page.wait_for_timeout(1500)
        # 1. Wallet discovered -> "Connect Test Wallet" button appears.
        btn = page.get_by_role("button", name="Connect Test Wallet")
        try:
            btn.wait_for(state="visible", timeout=10000)
            print("DISCOVERED: 'Connect Test Wallet' button visible")
        except Exception:
            print("FAIL: 'Connect Test Wallet' button did NOT appear")
            print("page text:", page.locator("body").inner_text()[:600])
            browser.close()
            sys.exit(1)
        # 2. Click connect.
        btn.click()
        badge_text = f"{ADDRESS[:4]}…{ADDRESS[-4:]}"
        try:
            page.get_by_text(badge_text).wait_for(state="visible", timeout=10000)
            print(f"CONNECTED: address badge visible ({badge_text})")
        except Exception:
            print("FAIL: address badge did NOT appear after connect")
            print("page text:", page.locator("body").inner_text()[:600])
            browser.close()
            sys.exit(1)
        page.screenshot(path="/tmp/wallet-connected.png")
        # 3. Disconnect.
        page.get_by_role("button", name="Disconnect").click()
        try:
            page.get_by_role("button", name="Connect Test Wallet").wait_for(state="visible", timeout=10000)
            print("DISCONNECTED: back to 'Connect Test Wallet'")
        except Exception:
            print("FAIL: did NOT return to connect state after disconnect")
            browser.close()
            sys.exit(1)
        page.screenshot(path="/tmp/wallet-disconnected.png")
        browser.close()
    print("console/page errors:", errors if errors else "none")
    print("WALLET CONNECT TEST: PASS")


if __name__ == "__main__":
    main()

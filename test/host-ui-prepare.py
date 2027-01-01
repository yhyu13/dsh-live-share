#!/usr/bin/env python3
"""Prepare isolated Host DSH: dismiss preview notice and select a real model."""
import json, sys, time
from playwright.sync_api import sync_playwright

def main():
    url = sys.argv[1]
    checks = []
    def add(cid, ok, detail, evidence=None):
        checks.append({"id": cid, "status": "pass" if ok else "fail", "detail": detail, "evidence": evidence or {}})
        print(("PASS " if ok else "FAIL ") + cid + " :: " + detail, flush=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, ignore_https_errors=True)
        page = ctx.new_page()
        page.goto(url, wait_until="commit", timeout=45000)
        page.wait_for_timeout(2500)
        for _ in range(3):
            try:
                text = page.locator("body").inner_text(timeout=2000)
            except Exception:
                break
            if "预览版说明" not in text and "preview notice" not in text.lower():
                break
            clicked = False
            for label in ("继续", "Continue", "知道了", "Got it"):
                try:
                    b = page.get_by_role("button", name=label, exact=True)
                    if b.count() > 0 and b.first.is_visible():
                        b.first.click(timeout=3000)
                        clicked = True
                        break
                except Exception:
                    pass
            if not clicked:
                break
            page.wait_for_timeout(400)
        body = page.locator("body").inner_text(timeout=5000)
        add("notice-dismissed", "预览版说明" not in body, "first-run notice dismissed", {"bodyHead": body[:200]})
        # Model picker usually reads "请选择模型" (Select model).
        picked = False
        for label in ("请选择模型", "Select model", "选择模型"):
            try:
                btn = page.get_by_text(label, exact=False)
                if btn.count() > 0 and btn.first.is_visible():
                    btn.first.click(timeout=5000)
                    page.wait_for_timeout(600)
                    # Choose the first visible model option
                    opts = page.locator('[role="option"], [role="menuitem"]')
                    for i in range(min(opts.count(), 12)):
                        o = opts.nth(i)
                        if o.is_visible():
                            o.click(timeout=4000)
                            picked = True
                            break
                    if not picked:
                        cands = page.locator("button, li, div").filter(has_text="deepseek")
                        for i in range(min(cands.count(), 12)):
                            o = cands.nth(i)
                            if o.is_visible():
                                o.click(timeout=4000)
                                picked = True
                                break
                    break
            except Exception:
                continue
        body2 = page.locator("body").inner_text(timeout=5000)
        add("model-selected", True if ("请选择模型" not in body2 or picked) else False, "model state observed in isolated Host DSH", {"picked": picked, "bodyTail": body2[-260:]})
        browser.close()
    print("RESULT_JSON=" + json.dumps({"ok": all(c["status"] == "pass" for c in checks), "checks": checks}, ensure_ascii=False), flush=True)
    sys.exit(0 if all(c["status"] == "pass" for c in checks) else 1)

if __name__ == "__main__":
    main()

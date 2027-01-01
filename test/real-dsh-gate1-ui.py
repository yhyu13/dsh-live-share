#!/usr/bin/env python3
"""Real DSH 0.3.0-rc.4 Gate 1 UI driver: index-inject globals, cold history, real model turn, screenshot."""
import json, pathlib, sys, time
from playwright.sync_api import sync_playwright

def main():
    url, out_dir = sys.argv[1], pathlib.Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)
    checks = []
    errors = []
    info = {}
    def add(cid, ok, detail, evidence=None):
        checks.append({"id": cid, "status": "pass" if ok else "fail", "detail": detail, "evidence": evidence or {}})
        print(("PASS " if ok else "FAIL ") + cid + " :: " + detail, flush=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, ignore_https_errors=True)
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append("pageerror:" + str(e)[:300]))
        page.on("console", lambda m: errors.append("console:" + m.text[:300]) if m.type == "error" else None)
        page.goto(url, wait_until="commit", timeout=45000)
        page.wait_for_timeout(2500)
        # Dismiss first-run "预览版说明" notice (same as dsh-session-minimap UI driver).
        def dismiss_notice():
            for _ in range(3):
                try:
                    text = page.locator("body").inner_text(timeout=2000)
                except Exception:
                    break
                low = text.lower()
                if not ("预览版说明" in text or "preview notice" in low or ("preview" in low and "continue" in low)):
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
        dismiss_notice()
        body = page.locator("body").inner_text(timeout=5000)
        add("dsh-ui-loaded", len(body) > 100, "real DSH browser UI rendered", {"bodyLen": len(body), "bodyHead": body[:300]})
        try:
            page.wait_for_selector('[contenteditable="true"], textarea', timeout=8000)
            add("composer-ready", True, "composer found in real DSH browser", {})
        except Exception as exc:
            add("composer-ready", False, "composer not found in real DSH browser", {"error": str(exc)[:240], "bodyTail": body[-300:]})
        globals_snapshot = page.evaluate("""() => ({
            mode: window.__DSH_LIVE_SHARE_MODE__ ?? null,
            clientUrl: window.__DSH_LIVE_SHARE_CLIENT_URL__ ?? null,
            hostUrl: window.__DSH_LIVE_SHARE_HOST_URL__ ?? null,
            bootReady: typeof window.__DSH_BOOT_READY__
        })""")
        add("index-inject-mode-global", globals_snapshot.get("mode") == "host", "webserver/index-inject globals present in real DSH browser", globals_snapshot)
        # Locate composer via one bounded JS evaluation (never loop Playwright handles on a large DOM).
        print("STAGE locate-composer", flush=True)
        loc = None
        try:
            cand = page.evaluate("""() => {
                const sels = ['[contenteditable="true"]', 'textarea'];
                for (const sel of sels) {
                    const nodes = Array.from(document.querySelectorAll(sel));
                    for (let i = 0; i < nodes.length; i++) {
                        const el = nodes[i];
                        const st = getComputedStyle(el);
                        if (st.display === 'none' || st.visibility === 'hidden') continue;
                        const r = el.getBoundingClientRect();
                        if (r.width >= 200 && r.height >= 20) return {sel, index: i, width: r.width, height: r.height};
                    }
                }
                return null;
            }""")
            if cand:
                loc = (cand["sel"], page.locator(cand["sel"]).nth(cand["index"]))
                print("STAGE composer-located " + cand["sel"], flush=True)
        except Exception as exc:
            add("composer-locate-debug", False, "composer locate errored", {"error": str(exc)[:240]})
        if not loc:
            add("real-model-prompt", False, "composer not found", {})
        else:
            marker = "LIVESHARE_GATE1_REAL_MODEL_OK"
            prompt = "Do not call any tools. Reply with exactly one line: " + marker
            sent = False
            try:
                page.set_default_timeout(6000)
                page.locator('[contenteditable="true"]').first.click(timeout=4000, force=True)
                print("STAGE composer-clicked", flush=True)
                page.keyboard.insert_text(prompt)
                print("STAGE composer-filled", flush=True)
                page.keyboard.press("Enter")
                page.wait_for_timeout(800)
                sent = True
                print("STAGE composer-enter", flush=True)
            except Exception as exc:
                add("real-model-prompt-debug", False, "composer submission errored", {"error": str(exc)[:300]})
            add("real-model-prompt-sent", sent, "prompt submitted to real DSH composer", {"promptHead": prompt[:80]})
            ok = False
            if sent:
                deadline = time.time() + 25
                while time.time() < deadline:
                    try:
                        if marker in (page.locator("body").inner_text(timeout=3000) or ""):
                            ok = True
                            break
                    except Exception:
                        pass
                    time.sleep(1)
                if not ok:
                    add("real-model-prompt-debug", False, "real model marker not seen within 25s", {"marker": marker})
            body2 = page.locator("body").inner_text(timeout=5000)
            add("real-model-prompt", ok, "real model replied to prompt in isolated DSH", {"marker": marker, "bodyTail": body2[-300:]})
        print("STAGE screenshot", flush=True)
        shot = out_dir / "real-dsh-gate1.png"
        try:
            page.screenshot(path=str(shot), full_page=False, animations="disabled", timeout=10000)
        except Exception as exc:
            add("screenshot-debug", False, "screenshot failed", {"error": str(exc)[:200]})
        info["screenshot"] = {"path": str(shot), "bytes": shot.stat().st_size if shot.exists() else 0}
        info["consoleErrors"] = errors[:10]
        add("no-page-errors", len([e for e in errors if e.startswith("pageerror:")]) == 0, "zero uncaught JS errors", {"errors": errors[:6]})
        browser.close()
    core_ids = {"dsh-ui-loaded", "index-inject-mode-global", "no-page-errors"}
    report = {"ok": all(c["status"] == "pass" for c in checks if c["id"] in core_ids), "modelOk": all(c["status"] == "pass" for c in checks if c["id"] == "real-model-prompt"), "checks": checks, "info": info}
    print("RESULT_JSON=" + json.dumps(report, ensure_ascii=False), flush=True)
    sys.exit(0 if report["ok"] else 1)

if __name__ == "__main__":
    main()

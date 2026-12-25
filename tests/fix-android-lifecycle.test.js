import { describe, expect, it } from 'vitest'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const java = readFileSync(new URL('../android-shell/MainActivity.java', import.meta.url), 'utf8')
const xml = readFileSync(new URL('../android-shell/config.xml', import.meta.url), 'utf8')
const body = (decl) => {
  const start = java.indexOf(decl)
  expect(start, decl).toBeGreaterThanOrEqual(0)
  const open = java.indexOf('{', start)
  let depth = 1, end = open + 1
  while (depth && end < java.length) {
    if (java[end] === '{') ++depth
    if (java[end++] === '}') --depth
  }
  return java.slice(start, end)
}

describe('Android OTA lifecycle and first-party navigation', () => {
  it('uses the generated Pages path for navigation, preserves intents and sync access', () => {
    expect(xml.match(/<allow-navigation\b[^>]*>/g)).toEqual(['<allow-navigation href="__PAGES_URL__*" />'])
    expect(xml).toContain('<allow-intent href="https://*/*" />')
    expect(xml).toContain('<access origin="https://*.supabase.co" />')
  })
  it('cancels native callbacks when paused/destroyed and never deletes an active package on foreground timeout', () => {
    for (const fn of ['public void onPause()', 'public void onDestroy()']) {
      expect(body(fn)).toContain('stopOtaWatchdog();')
    }
    expect(body('private void stopOtaWatchdog()')).toContain('removeCallbacks')
    const onTimeout = body('private void scheduleOtaFallback()')
    expect(onTimeout).toContain('watchdog.accepts')
    expect(onTimeout).not.toContain('deleteTree(')
    expect(onTimeout).toContain('foregroundOwner != this')
  })
  it('rearms after every subsequent top-level navigation, cancelling old callback generations', () => {
    const start = body('public Object onMessage(').split('"onPageStarted".equals(id)')[1].split('"setupSplashScreen".equals(id)')[0]
    expect(start).toContain('pageReady = false;')
    expect(start.indexOf('scheduleOtaFallback();')).toBeGreaterThan(start.indexOf('pageReady = false;'))
    expect(body('private void scheduleOtaFallback()')).toContain('watchdog.arm()')
  })
  it('uses release order rather than build timestamp for newer or older releases everywhere', () => {
    for (const fn of ['private void prepareLocal()', 'private JSONObject pendingManifest()', 'private void checkOta(boolean manual)']) {
      expect(body(fn)).toContain('OtaVersionPolicy.newer(')
    }
    expect(body('private void checkOta(boolean manual)').match(/OtaVersionPolicy.newer\(/g)).toHaveLength(2)
  })
  it('does not unblock manual retry until the payload has been verified and staged', () => {
    const fn = body('private void checkOta(boolean manual)')
    expect(fn).toContain('blocked && !manual')
    const hash = fn.indexOf('want.equals(sha256(body))')
    const stage = fn.indexOf('replaceDirectory(staging, pendingDir())')
    const unblock = fn.indexOf('setTimeoutCount(version, 0)')
    expect(hash).toBeGreaterThan(0)
    expect(stage).toBeGreaterThan(hash)
    expect(unblock).toBeGreaterThan(stage)
  })
  it.skipIf(spawnSync('java', ['-version']).status !== 0)('executes production Java token, failure and URL policies without Android services', () => {
    const policy = body('static final class WatchdogPolicy')
    const dir = mkdtempSync(join(tmpdir(), 'easypro-android-policy-'))
    try {
      const code = `class PolicyHarness {
      ${policy}
      ${body('static final class OtaVersionPolicy')}
      ${body('private static boolean inAppScope(')}
      static void check(boolean ok) { if (!ok) throw new AssertionError(); }
      public static void main(String[] args) {
        WatchdogPolicy w = new WatchdogPolicy(); int t = w.arm(); check(!w.accepts(t));
        w.resume(); t = w.arm(); check(w.accepts(t)); w.stop(); check(!w.accepts(t));
        w.resume(); int next = w.arm(); check(!w.accepts(t) && w.accepts(next)); w.arm(); check(!w.accepts(next));
        check(!WatchdogPolicy.blocked(1, false)); check(WatchdogPolicy.blocked(2, false));
        check(WatchdogPolicy.blocked(-1, true)); check(!WatchdogPolicy.blocked(0, true));
        check(OtaVersionPolicy.newer("1.0.46",1,"1.0.45",2));
        check(!OtaVersionPolicy.newer("1.0.45",2,"1.0.46",1));
        check(OtaVersionPolicy.newer("1.0.10",1,"1.0.9",2));
        check(OtaVersionPolicy.newer("1.0.46",2,"1.0.46",1));
        check(!OtaVersionPolicy.newer("1.0.46",1,"1.0.46",1));
        check(OtaVersionPolicy.newer("",2,"1.0.46",1));
        check(OtaVersionPolicy.newer("1.0.46",2,"",1));
        String root = "https://example.github.io/easy-pro/";
        for (String p : new String[]{"", "assets/main.js", "icons/app.png", "?a=1", "#about"})
          check(inAppScope(root,root+p));
        check(inAppScope(root,"https://example.github.io:443/easy-pro/"));
        for (String u : new String[]{"https://example.github.io/another/", "https://example.github.io/easy-pro-other/",
            "https://else.github.io/easy-pro/", "https://example.github.io:444/easy-pro/", "http://example.github.io/easy-pro/"})
          check(!inAppScope(root,u));
      }}`
      const file = join(dir, 'PolicyHarness.java'); writeFileSync(file, code)
      const r = spawnSync('java', [file], {encoding:'utf8', timeout: 15000})
      expect(r.status, r.stderr || r.error?.message).toBe(0)
    } finally { rmSync(dir,{recursive:true, force:true}) }
  }, 20000)
})

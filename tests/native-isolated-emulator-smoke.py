"""Optional isolated native Android UI smoke. Never install on a physical phone."""
import os, re, subprocess, sys, time, xml.etree.ElementTree as ET
from pathlib import Path

PKG = "io.github.h1509426121pixel.easypro.preflight"
NICK = "PreflightUser"

def run(*args, check=True, timeout=30):
    return subprocess.run(args, check=check, text=True, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, timeout=timeout).stdout

def adb(*args, **kwargs):
    return run("adb", "-s", serial, *args, **kwargs)

def hierarchy():
    path = "/sdcard/easypro-preflight-ui.xml"
    adb("shell", "uiautomator", "dump", path, timeout=15)
    return ET.fromstring(adb("shell", "cat", path))

def wait_node(label=None, cls=None, seconds=35):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        try:
            for n in hierarchy().iter("node"):
                if cls and n.get("class") != cls: continue
                if label is None or label in (n.get("text"), n.get("content-desc")):
                    box = tuple(map(int,re.findall(r"\d+",n.get("bounds",""))))
                    if len(box)==4 and box[2]>box[0] and box[3]>box[1]:
                        return n, box
        except (subprocess.SubprocessError, ET.ParseError): pass
        time.sleep(1)
    raise RuntimeError(f"Required native UI element not found: {label or cls}")

def tap(label=None, cls=None):
    _, (x1,y1,x2,y2)=wait_node(label,cls)
    adb("shell","input","tap",str((x1+x2)//2),str((y1+y2)//2))

if __name__ == "__main__":
    if len(sys.argv) != 2: raise SystemExit("usage: native-isolated-emulator-smoke.py APK")
    apk=Path(sys.argv[1]).resolve()
    serial=os.environ.get("ANDROID_SERIAL","")
    if not re.fullmatch(r"emulator-\d+",serial):
        raise SystemExit("Refusing non-emulator or unspecified device serial")
    if adb("shell","getprop","ro.kernel.qemu").strip()!="1":
        raise SystemExit("Refusing device without emulator property")
    buildtools=sorted(Path(os.environ["ANDROID_HOME"]).glob("build-tools/*"),
                      key=lambda p:tuple(map(int,re.findall(r"\d+",p.name))))
    aapt=str(buildtools[-1]/"aapt")
    badging=run(aapt,"dump","badging",str(apk))
    if f"package: name='{PKG}'" not in badging or "application-debuggable" not in badging:
        raise SystemExit("Refusing non-isolated or non-debug APK")
    if "android.permission.INTERNET" in run(aapt,"dump","permissions",str(apk)):
        raise SystemExit("Refusing APK with internet permission")
    if "package:" in adb("shell","pm","path",PKG,check=False):
        raise SystemExit("Refusing pre-existing isolated app; use a fresh emulator")
    adb("install",str(apk),timeout=120)
    adb("shell","wm","size","1080x1920")
    adb("shell","wm","density","420")
    adb("shell","input","keyevent","82")
    adb("shell","am","start","-W","-n",PKG+"/.MainActivity",timeout=60)
    wait_node("怎么称呼你？")
    tap(cls="android.widget.EditText")
    adb("shell","input","text",NICK)
    # Dismiss keyboard only while it is visible; avoid a back action exiting the app.
    im=adb("shell","dumpsys","input_method")
    if re.search(r"mInputShown=true|mIsInputViewShown=true",im):
        adb("shell","input","keyevent","4")
    tap("继续")
    wait_node("建立你的训练计划？")
    tap("暂时跳过")
    wait_node("设置")
    tap("设置")
    wait_node(NICK)
    adb("shell","am","force-stop",PKG)
    adb("shell","am","start","-W","-n",PKG+"/.MainActivity",timeout=60)
    wait_node("设置")
    tap("设置")
    wait_node(NICK)
    print("PASS isolated Android emulator: bundled offline first-launch nickname/optional plan UI, persisted profile after process restart")

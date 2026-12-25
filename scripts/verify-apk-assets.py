"""Verify the actual APK ZIP contains the exact browser OTA payload, without SDK/signing keys."""
import hashlib
import json
import re
import stat
import sys
import zipfile
from pathlib import Path

PREFIX = "assets/www/"
MANIFEST = "manifest-ota.json"
# This shell has no third-party Cordova plugins. Cordova's own bridge files are
# generated during prepare and are intentionally not part of dist/ or its OTA manifest.
CORDOVA_FILES = frozenset({"cordova.js", "cordova_plugins.js"})


def unique_object(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError(f"duplicate manifest key: {key}")
        obj[key] = value
    return obj


def safe_relative(path):
    return (
        isinstance(path, str)
        and re.fullmatch(r"[A-Za-z0-9._/-]+", path)
        and all(part not in ("", ".", "..") for part in path.split("/"))
    )


def load_manifest(raw):
    manifest = json.loads(raw, object_pairs_hook=unique_object)
    if not isinstance(manifest, dict) or type(manifest.get("schema")) is not int or manifest["schema"] != 1:
        raise ValueError("malformed OTA schema")
    if type(manifest.get("builtAt")) is not int or manifest["builtAt"] <= 0:
        raise ValueError("malformed OTA build date")
    if not isinstance(manifest.get("appVersion"), str) or not re.fullmatch(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)", manifest["appVersion"]):
        raise ValueError("malformed OTA appVersion")
    files = manifest.get("files")
    if not isinstance(files, dict) or not files or "index.html" not in files:
        raise ValueError("malformed OTA files: missing index.html")
    for relative, digest in files.items():
        if not safe_relative(relative) or relative in CORDOVA_FILES or relative == MANIFEST:
            raise ValueError(f"unsafe/reserved OTA path: {relative}")
        if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest):
            raise ValueError(f"malformed OTA SHA256: {relative}")
    combined = "\n".join(f"{p}:{files[p]}" for p in sorted(files))
    if manifest.get("version") != hashlib.sha256(combined.encode("utf-8")).hexdigest()[:16]:
        raise ValueError("malformed OTA aggregate fingerprint")
    return files


def verify_apk(apk, expected_path):
    expected_raw = Path(expected_path).read_bytes()
    files = load_manifest(expected_raw)
    allowed = set(files) | CORDOVA_FILES | {MANIFEST}
    with zipfile.ZipFile(apk) as package:
        embedded = {}
        all_paths = set()
        for info in package.infolist():
            name = info.filename
            canonical = name[:-1] if info.is_dir() else name
            if ("\\" in canonical or any(part in ("", ".", "..") for part in canonical.split("/"))
                    or any(ord(ch) < 32 or ord(ch) == 127 for ch in canonical) or name != info.orig_filename):
                raise ValueError(f"unsafe APK path: {name}")
            if name in all_paths:
                raise ValueError(f"duplicate APK path: {name}")
            all_paths.add(name)
            if not name.startswith(PREFIX) or name == PREFIX:
                continue
            relative = name[len(PREFIX):]
            if not safe_relative(relative.rstrip("/") if info.is_dir() else relative):
                raise ValueError(f"unsafe embedded APK path: {name}")
            if info.is_dir():
                continue
            if stat.S_ISLNK(info.external_attr >> 16):
                raise ValueError(f"unsafe embedded symlink: {name}")
            if relative not in allowed:
                raise ValueError(f"unexpected extra embedded file: {relative}")
            embedded[relative] = info
        if MANIFEST not in embedded:
            raise ValueError(f"missing embedded {MANIFEST}")
        if package.read(embedded[MANIFEST]) != expected_raw:
            raise ValueError("embedded OTA manifest differs from build manifest")
        for relative, digest in files.items():
            info = embedded.get(relative)
            if info is None or info.file_size <= 0:
                raise ValueError(f"missing or empty embedded OTA asset: {relative}")
            actual = hashlib.sha256()
            with package.open(info) as stream:
                for block in iter(lambda: stream.read(65536), b""):
                    actual.update(block)
            if actual.hexdigest() != digest:
                raise ValueError(f"embedded OTA SHA256 mismatch: {relative}")
    return len(files)


if __name__ == "__main__":
    try:
        if len(sys.argv) != 3:
            raise ValueError("usage: verify-apk-assets.py APK DIST_MANIFEST")
        count = verify_apk(sys.argv[1], sys.argv[2])
        print(f"Verified embedded manifest and all {count} OTA assets (SHA256)")
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile, UnicodeError) as exc:
        print(f"APK verification failed: {exc}", file=sys.stderr)
        sys.exit(1)

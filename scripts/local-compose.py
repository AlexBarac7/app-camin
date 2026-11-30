"""Start the local WSL Compose stack with credentials from the Windows vault."""

import argparse
import base64
import json
import os
from pathlib import Path
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]
TARGET = "app-camin/local-compose"
POWERSHELL = "/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe"
REQUIRED = (
    "POSTGRES_PASSWORD", "VAPID_SUBJECT", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY",
    "SMTP_HOST", "SMTP_PORT", "SMTP_SECURITY", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM",
)
PHOTO_KEYS = ("PHOTO_S3_ACCESS_KEY", "PHOTO_S3_SECRET_KEY")
OPTIONAL = (
    "APP_ORIGIN", "__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS",
    "PHOTO_S3_ENDPOINT", "PHOTO_S3_BUCKET", "PHOTO_S3_REGION", *PHOTO_KEYS,
)


def validate(settings):
    if not isinstance(settings, dict):
        raise ValueError("The saved Compose settings must be imported again.")
    missing = [name for name in REQUIRED if not isinstance(settings.get(name), str) or not settings[name]]
    if missing:
        raise ValueError("Missing Compose settings: " + ", ".join(missing))
    settings = {name: settings[name] for name in REQUIRED + OPTIONAL if isinstance(settings.get(name), str) and settings[name]}
    if any(name in settings for name in PHOTO_KEYS) and not all(name in settings for name in PHOTO_KEYS):
        raise ValueError("Photo storage requires both PHOTO_S3_ACCESS_KEY and PHOTO_S3_SECRET_KEY.")
    return settings


def container_settings(name):
    result = subprocess.run(
        ["docker", "container", "inspect", "--format", "{{json .Config.Env}}", name],
        cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
    )
    if result.returncode:
        raise ValueError(f"Cannot read the current configuration from {name}.")
    return dict(item.split("=", 1) for item in json.loads(result.stdout))


def credential(action, data=b""):
    bridge = (ROOT / "scripts" / "windows-credential.ps1").read_text(encoding="utf-8")
    command = f"$action = '{action}'\n$target = '{TARGET}'\n{bridge}"
    result = subprocess.run(
        [POWERSHELL, "-NoProfile", "-NonInteractive", "-EncodedCommand",
         base64.b64encode(command.encode("utf-16-le")).decode("ascii")],
        input=base64.b64encode(data), capture_output=True, timeout=30,
    )
    if result.returncode == 4:
        raise ValueError(f"Windows credential {TARGET} is missing. Run 'save' with a configured local stack.")
    if result.returncode:
        raise ValueError("Could not access Windows Credential Manager from WSL.")
    return base64.b64decode(result.stdout.strip(), validate=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    save = commands.add_parser("save", help="Store the active local container configuration in Windows Credential Manager")
    save.add_argument("--recover-photos", action="store_true", help="Import photo credentials from the existing photo-store container")
    commands.add_parser("status", help="Check that a complete configuration exists without displaying its values")
    start = commands.add_parser("up", help="Start Docker Compose with the saved configuration")
    start.add_argument("--build", action="store_true", help="Build the images before starting")
    start.add_argument("--force-recreate", action="store_true", help="Recreate the containers for the selected services")
    start.add_argument("services", nargs="*", help="Compose services to start, or all default services")
    args = parser.parse_args()

    if args.action == "save":
        backend = container_settings("app-camin-backend-1")
        frontend = container_settings("app-camin-frontend-1")
        settings = {
            **backend,
            "POSTGRES_PASSWORD": backend.get("PGPASSWORD"),
            "__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS": frontend.get("__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS"),
        }
        if args.recover_photos:
            photos = container_settings("app-camin-photo-store-1")
            access_key = photos.get("AWS_ACCESS_KEY_ID")
            secret_key = photos.get("AWS_SECRET_ACCESS_KEY")
            if not access_key or not secret_key:
                raise ValueError("The photo-store container does not have both photo storage credentials.")
            settings.update(PHOTO_S3_ACCESS_KEY=access_key, PHOTO_S3_SECRET_KEY=secret_key)
            if photos.get("S3_BUCKET"):
                settings["PHOTO_S3_BUCKET"] = photos["S3_BUCKET"]
        data = json.dumps(validate(settings), separators=(",", ":")).encode()
        credential("save", data)
        if credential("read") != data:
            raise ValueError("Windows did not return the saved configuration.")
        print(f"Saved and verified Windows credential {TARGET}.")
        return 0

    settings = validate(json.loads(credential("read")))
    photos_enabled = all(name in settings for name in PHOTO_KEYS)
    if args.action == "status":
        print(f"Windows credential {TARGET} is available with PostgreSQL, Gmail SMTP and Web Push settings.")
        print("Photo storage credentials are " + ("saved." if photos_enabled else "missing."))
        return 0

    command = ["docker", "compose"]
    if photos_enabled:
        command.extend(("--profile", "photos"))
    command.extend(("up", "-d", "--wait"))
    if args.build:
        command.append("--build")
    if args.force_recreate:
        command.append("--force-recreate")
    return subprocess.run(command + args.services, cwd=ROOT, env=os.environ | settings).returncode


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, subprocess.TimeoutExpired) as error:
        if isinstance(error, (json.JSONDecodeError, subprocess.TimeoutExpired)):
            print("Could not read the local Docker or Windows credential configuration.", file=sys.stderr)
        else:
            print(str(error), file=sys.stderr)
        sys.exit(1)

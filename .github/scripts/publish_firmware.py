#!/usr/bin/env python3
"""Publishes built firmware to a channel. Run by the release-firmware workflow.

Pushes two branches, creating them if needed:
  firmware-<channel>  a single commit with firmware/<board>/firmware.bin, replaced on every release
  firmware-channels   channels.ini, which Mural's UI reads to find out what's available

The binaries go first, so channels.ini never points at something that isn't there.
"""
import argparse
import configparser
import hashlib
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

CHANNELS_BRANCH = "firmware-channels"
CHANNELS_FILE = "channels.ini"
HEADER = """\
; Firmware channels Mural can update from. Written by the release-firmware workflow.
; Released firmware reads this file, so it can't move. A new section is a new channel.

"""
CHANNEL = re.compile(r"[a-z0-9][a-z0-9_-]{0,31}")
VERSION = re.compile(r"\d+\.\d+\.\d+(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?")
# The size of app0 and app1 in partitions.csv
SLOT_SIZE = 0x1F0000


def git(repo, *args):
    result = subprocess.run(["git", *args], cwd=repo, check=True, stdout=subprocess.PIPE, text=True)
    return result.stdout.strip()


def find_builds(firmware_dir):
    builds = {}
    for path in sorted(firmware_dir.glob("*/firmware.bin")):
        size = path.stat().st_size
        if not 0 < size <= SLOT_SIZE:
            raise SystemExit(f"{path} is {size} bytes, the app slot holds {SLOT_SIZE}")
        builds[path.parent.name] = path
    if not builds:
        raise SystemExit(f"No <board>/firmware.bin in {firmware_dir}")
    return builds


def new_repo(directory, remote):
    directory.mkdir()
    git(directory, "init", "--quiet")
    git(directory, "remote", "add", "origin", remote)
    git(directory, "config", "user.name", "github-actions[bot]")
    git(directory, "config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com")


def push_binaries(directory, remote, branch, builds, message):
    new_repo(directory, remote)
    git(directory, "checkout", "--quiet", "--orphan", branch)
    for board, path in builds.items():
        target = directory / "firmware" / board / "firmware.bin"
        target.parent.mkdir(parents=True)
        shutil.copyfile(path, target)
    git(directory, "add", "--all")
    git(directory, "commit", "--quiet", "-m", message)
    git(directory, "push", "--quiet", "--force", "origin", branch)
    return git(directory, "rev-parse", "HEAD")


def push_channel(directory, remote, channel, values, message):
    new_repo(directory, remote)
    if git(directory, "ls-remote", "--heads", "origin", f"refs/heads/{CHANNELS_BRANCH}"):
        git(directory, "fetch", "--quiet", "--depth=1", "origin", CHANNELS_BRANCH)
        git(directory, "checkout", "--quiet", "-B", CHANNELS_BRANCH, "FETCH_HEAD")
    else:
        git(directory, "checkout", "--quiet", "--orphan", CHANNELS_BRANCH)

    path = directory / CHANNELS_FILE
    ini = configparser.ConfigParser(interpolation=None)
    ini.optionxform = str
    ini.read(path, encoding="utf-8")
    if not ini.has_section(channel):
        ini.add_section(channel)
        ini.set(channel, "name", channel.replace("-", " ").replace("_", " ").capitalize())
    # Boards this release wasn't built for mustn't keep the hash of the previous one
    for key in list(ini[channel]):
        if key.endswith((".size", ".sha256")):
            ini.remove_option(channel, key)
    for key, value in values.items():
        ini.set(channel, key, str(value))
    with open(path, "w", encoding="utf-8") as f:
        f.write(HEADER)
        ini.write(f)

    git(directory, "add", "--all")
    git(directory, "commit", "--quiet", "-m", message)
    # Not forced: it fails rather than drop a release published meanwhile
    git(directory, "push", "--quiet", "origin", CHANNELS_BRANCH)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--channel", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--source", required=True, help="commit the firmware was built from")
    parser.add_argument("--remote", required=True)
    parser.add_argument("--firmware", required=True, type=Path, help="directory of <board>/firmware.bin")
    args = parser.parse_args()

    if not CHANNEL.fullmatch(args.channel) or f"firmware-{args.channel}" == CHANNELS_BRANCH:
        raise SystemExit(f"Invalid channel: {args.channel}")
    if not VERSION.fullmatch(args.version):
        raise SystemExit(f"Invalid version: {args.version}. Use e.g. 2.3.0 or 2.4.0-exp.1")
    builds = find_builds(args.firmware)

    branch = f"firmware-{args.channel}"
    message = f"{args.channel} {args.version}\n\nBuilt from {args.source}"
    with tempfile.TemporaryDirectory() as temp:
        commit = push_binaries(Path(temp) / "binaries", args.remote, branch, builds, message)
        values = {"branch": branch, "commit": commit, "version": args.version, "source": args.source}
        for board, path in builds.items():
            values[f"{board}.size"] = path.stat().st_size
            values[f"{board}.sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
        push_channel(Path(temp) / "channels", args.remote, args.channel, values, message)
    print(f"Published {args.version} to {args.channel}: {', '.join(builds)}")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Verify and restore a protected PostgreSQL archive into a temporary container."""

import argparse
from datetime import datetime, timezone
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time


def run(command, stage, **kwargs):
    result = subprocess.run(command, stderr=subprocess.DEVNULL, timeout=600, **kwargs)
    if result.returncode:
        raise RuntimeError(f"{stage} failed (exit {result.returncode})")
    return result.stdout


def inventory(container):
    psql = ["docker", "exec", "-i", container, "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres"]
    command = r"""
    SELECT json_build_object(
      'schemas', (SELECT coalesce(json_agg(nspname ORDER BY nspname), '[]') FROM pg_namespace
                  WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema'),
      'constraints', (SELECT coalesce(json_agg(json_build_array(n.nspname,c.relname,k.conname,
                         pg_get_constraintdef(k.oid),k.convalidated) ORDER BY n.nspname,c.relname,k.conname), '[]')
                       FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
                       JOIN pg_namespace n ON n.oid=c.relnamespace
                       WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'),
      'indexes', (SELECT coalesce(json_agg(json_build_array(n.nspname,c.relname,
                      pg_get_indexdef(c.oid),i.indisvalid,i.indisready) ORDER BY n.nspname,c.relname), '[]')
                  FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace
                  WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'));
    SELECT format('SELECT json_build_array(%L,%L,count(*)) FROM ONLY %I.%I;',
                  n.nspname,c.relname,n.nspname,c.relname)
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind IN ('r','p') AND n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'
    ORDER BY n.nspname,c.relname
    \gexec
"""
    output = run(psql, "catalogue and exact count inventory", input=command.encode(), stdout=subprocess.PIPE)
    metadata, *tables = map(json.loads, output.splitlines())
    metadata["tables"] = tables
    if not tables:
        raise RuntimeError("archive restored without application tables")
    return metadata


def restore(args, evidence):
    # Read the exact bytes being verified and decrypted, with no pathname reopen.
    with args.archive.open("rb") as archive:
        digest = hashlib.file_digest(archive, "sha256").hexdigest()
        if not secrets.compare_digest(digest, args.sha256.lower()):
            raise RuntimeError("encrypted archive SHA-256 mismatch")
        evidence["sha256"] = digest
        archive.seek(0)
        image = run(["docker", "image", "inspect", "--format", "{{.Id}}", args.image],
                    "inspect locally trusted PostgreSQL image", stdout=subprocess.PIPE).decode().strip()
        evidence["image"] = image
        name = f"cca-recovery-{secrets.token_hex(8)}"
        env = os.environ.copy()
        env["BACKUP_PASSPHRASE"] = env.get("BACKUP_PASSPHRASE") or getpass.getpass("Protected backup passphrase: ")
        if not env["BACKUP_PASSPHRASE"]:
            raise RuntimeError("backup passphrase is required")
        try:
            run(["docker", "run", "-d", "--pull=never", "--network=none", "--name", name,
                 "--log-driver=none", "--tmpfs", "/var/lib/postgresql/data:rw,nosuid,nodev",
                 "--tmpfs", "/restore:rw,noexec,nosuid,nodev", "-e", "POSTGRES_HOST_AUTH_METHOD=trust",
                 image, "-c", "listen_addresses="], "start disposable PostgreSQL", stdout=subprocess.DEVNULL)
            local = ["docker", "exec", name]
            for _ in range(60):
                # PID 1 is postgres only after image initialization exits.
                ready = subprocess.run(local + ["sh", "-ec",
                    'test "$(cat /proc/1/comm)" = postgres && pg_isready -U postgres'],
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5)
                if ready.returncode == 0:
                    break
                time.sleep(1)
            else:
                raise RuntimeError("disposable PostgreSQL readiness timed out")
            version = run(local + ["psql", "-XqAt", "-U", "postgres", "-c", "SHOW server_version_num"],
                          "check PostgreSQL version", stdout=subprocess.PIPE)
            if not 170000 <= int(version) < 180000:
                raise RuntimeError("PostgreSQL 17 is required")
            with subprocess.Popen(
                ["openssl", "enc", "-d", "-aes-256-cbc", "-pbkdf2", "-iter", "200000",
                 "-pass", "env:BACKUP_PASSPHRASE"],
                stdin=archive, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env,
            ) as decrypt:
                try:
                    run(["docker", "exec", "-i", name, "sh", "-ec", "umask 077; cat > /restore/archive"],
                        "stage archive in container memory", stdin=decrypt.stdout)
                finally:
                    decrypt.stdout.close()
                if decrypt.wait(timeout=30) != 0:
                    raise RuntimeError("protected archive decryption failed")
            # The public schema comes from the dump. Dropping the image default also
            # avoids skipping any archive TOC entries.
            run(local + ["psql", "-Xq", "-v", "ON_ERROR_STOP=1", "-U", "postgres",
                         "-c", "DROP SCHEMA public"], "prepare disposable target")
            run(local + ["pg_restore", "--exit-on-error", "--single-transaction", "--no-owner",
                         "--no-privileges", "--no-tablespaces", "-U", "postgres", "-d", "postgres",
                         "/restore/archive"], "transactional PostgreSQL restore")
            evidence["inventory"] = inventory(name)
            run(local + ["pg_amcheck", "--install-missing", "--heapallindexed", "-U", "postgres", "postgres"],
                "PostgreSQL table and index integrity checks", stdout=subprocess.DEVNULL)
            evidence["integrity"] = "passed"
            if args.baseline:
                expected = json.loads(args.baseline.read_text(encoding="utf-8"))
                if expected != evidence["inventory"]:
                    evidence["reconciliation"] = "mismatch"
                    raise RuntimeError("inventory differs from trusted source baseline")
                evidence["reconciliation"] = "matched"
            else:
                evidence["reconciliation"] = "baseline unavailable"
        finally:
            run(["docker", "rm", "-f", "-v", name], "remove disposable PostgreSQL",
                stdout=subprocess.DEVNULL)
            evidence["cleanup"] = "passed"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    verification = parser.add_mutually_exclusive_group(required=True)
    verification.add_argument("--sha256", help="digest from the independent archive manifest")
    verification.add_argument("--manifest", type=Path, help="independent JSON manifest with a sha256 field")
    parser.add_argument("--report", required=True, type=Path, help="new file in a protected directory")
    parser.add_argument("--baseline", type=Path, help="trusted source inventory for the same snapshot")
    parser.add_argument("--image", default="postgres:17", help="preloaded trusted PostgreSQL 17 image")
    args = parser.parse_args()
    if args.manifest:
        try:
            args.sha256 = json.loads(args.manifest.read_text(encoding="utf-8-sig"))["sha256"]
        except (OSError, ValueError, KeyError, TypeError):
            parser.error("manifest must be a readable JSON object with a sha256 field")
    if not isinstance(args.sha256, str) or not re.fullmatch(r"[a-fA-F0-9]{64}", args.sha256):
        parser.error("expected SHA-256 must contain 64 hexadecimal digits")
    evidence = {"archive": args.archive.name, "started_at": datetime.now(timezone.utc).isoformat(),
                "status": "failed", "scope": "logical database only"}
    descriptor = os.open(args.report, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as report:
        try:
            restore(args, evidence)
            evidence["status"] = "restored"
        except RuntimeError as error:
            evidence["failure"] = str(error)
        except (OSError, ValueError, subprocess.TimeoutExpired, KeyboardInterrupt) as error:
            evidence["failure"] = type(error).__name__
        finally:
            evidence["finished_at"] = datetime.now(timezone.utc).isoformat()
            json.dump(evidence, report, indent=2)
            report.write("\n")
    return int(evidence["status"] != "restored")


if __name__ == "__main__":
    sys.exit(main())

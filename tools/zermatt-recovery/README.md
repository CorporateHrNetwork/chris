# Protected Zermatt logical recovery

Run this utility on an authorized recovery machine with Python 3.11 or later,
OpenSSL and a locally trusted PostgreSQL 17 Linux image loaded in Docker.
Use a local Docker daemon on an appropriately protected recovery host. A
Windows workstation needs a usable Linux Docker backend or a separate
authorized Linux recovery host. Use a protected, encrypted host and directory
for the input archives and reports. Docker tmpfs can be swapped by its host.

```text
python tools/zermatt-recovery/restore.py ARCHIVE.dump.enc \
  --manifest ARCHIVE.dump.enc.manifest.json \
  --report NEW-RESTRICTED-REPORT.json
```

The operator can enter the escrowed passphrase at the terminal prompt. A
protected runner may inject it into the process as `BACKUP_PASSPHRASE`
through its approved secret manager. Keep it out of shell arguments,
configuration files, and scheduling definitions. The protected GitHub
`zermatt-db-transfer` environment already holds the key used by the GitHub
backup and restore jobs. Never try to export that secret to the workstation.

The utility verifies the independently sourced SHA-256 against the exact
archive being decrypted. It restores transactionally with a fresh
network-disabled PostgreSQL 17 container, no mounted host paths, no
published database port, and temporary storage for the database and
plaintext dump. It records schema names, physical table aggregates,
constraint and index definitions and validity flags, and the result of
`pg_amcheck`. It then removes the temporary container. Keep the report
restricted. Never attach reports from customer backups to a public PR.

Use `--baseline` with the trusted source inventory for that exact snapshot,
using the same inventory shape. The utility fails on inventory differences.
Without a baseline the evidence records that reconciliation is unavailable.

The protected November 30 and December 1 artifacts contain the `public`
schema. The reports apply to the logical dump's contents. Managed platform
schemas, source owners and grants, object bytes, externally stored documents,
and application and tenant behavior need independent acceptance.

The proposed daily workflow change dispatches a separate, disposable restore
against the exact successful backup run. It verifies both required jobs
executed and succeeded. It becomes active through the repository's ordinary
release process. The local utility can also be called by an authorized
scheduler with a trusted manifest and a unique report path per invocation.

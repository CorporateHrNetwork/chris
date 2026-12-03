# CRNetwork Central Agency — Local Fictional Dashboard

An **interactive local-only demonstration** using free Node.js built-ins and
the isolated CCA synthetic service workflow. It is not a production app.

## Run

From the repository root on a machine with Node.js 22+:

```bash
node tools/cca-local-demo/server.js
```

Then open **http://127.0.0.1:4179** in the same computer's web browser.
Stop the server with Ctrl+C.

It binds to **127.0.0.1** (not public interfaces), uses a local JSON snapshot store (not a database), API
credentials, paid services, Supabase connection, CHRiS routes or live tenants.
The standalone CLI server saves fictional ticket changes outside the repository:
`%LOCALAPPDATA%\\CRNetwork\\CCA-Fictional-Demo\\state.json`.
A previous valid snapshot is kept as `state.backup.json`. Refreshing or
restarting preserves cases and audit history. Never store real client data.

The in-memory test fixture `createServer()` intentionally remains ephemeral.
On checksum corruption, the CLI server refuses startup rather than erasing data.
The backup can be manually verified and explicitly restored via the recovery
CLI; this can roll back recent fictional changes.


## Demonstrate

1. Select a fictional company and submit a complaint.
2. Select the ticket, click Triage, then Assign (simulated specialist).
3. Write a recommendation and click Recommend.
4. Click **Simulate independent approval** (this uses a hardcoded synthetic
   separate approver; NOT a real administrator identity).
5. Write the resolution, click Send resolution, then Simulate client confirmation.
6. Review case timeline and dashboard KPIs.

The interface visibly identifies that **all data, identities and actions are
fictional**. Recommendations are text only; there is no AI model call.

## Security limitations — critical

- Demo persona/approver switching is not authentication. There is no MFA.
- Server is loopback-only and validates the Host/Origin for local usage;
  it is **not suitable for public internet hosting** or for real customer data.
- This is a JSON snapshot demonstration, not a transactional database or
  enterprise-grade recovery system. No encryption at rest or real authentication.
- No real-world action approvals, enterprise logging, or CHRiS integration.
- Never expose it via reverse proxy, tunnel or public hosting.
- Never copy real client records or CHRiS environment secrets into the demo.
- This directory is not referenced by the CHRiS frontend or Express app.
- Do not merge PR #237 until all security and production regression review
  gates are complete.

## Automated checks

```bash
node --test backend/tests/cca*.test.js
```

This includes loopback HTTP behavior and synthetic workflow verification.

### Managed PostgreSQL recovery port

The managed fictional cluster lives under
`%LOCALAPPDATA%\CRNETWORK-CCA-ManagedPostgres-Staging\cluster`.
Its startup, reader, backup, audit and verification scripts use the same
`status.json` port. The default is 55451 and the reserved recovery alternative
is 55454. The disposable restore keeps its separate port.

For an authorized port switch, stage the complete repository revision beside
the existing checkout. Confirm the original managed backup is stopped, the
intended cluster has stopped, and 55454 is free using an exclusive loopback
bind. Preserve a copy of the managed `status.json` before updating its port.
Run `Repair-CCA-ManagedScheduledTasks.ps1 -IncludeStartup` from the staged
revision as the existing DPAPI owner in elevated Windows PowerShell. Enter
the account password at the local prompt. The repair preserves existing task
triggers and principals. Backup and audit receive execution limits of 25 and
5 minutes. Start and verify the managed cluster before running backup and audit,
then run a separate isolated restore from the fresh offsite archive. Verify the
unrelated CCA staging jobs retain their existing settings and results.

### Commercial infrastructure sandbox

Run `node tools/cca-local-demo/server.js` from the repository and open
`/commercial` on its reported loopback URL. CHRiS is the first-party fixture.
Register the fictional Cedar tenant to exercise the customer workflow.
Request a priced subscription, use the independent-approval simulation,
then inspect the customer dashboard, invoice, service health and audit trail.
Managed PostgreSQL and the other catalogue entries can be suspended,
reactivated and decommissioned in the simulation. A backup subscription also
supports an encrypted fictional recovery exercise.

Browser roles on this localhost demo are selected by the server for each
exercise. Commercial state is in memory and clears on restart. No provider,
payments, production connections or public routes are enabled by this demo.

For persistent fictional development data, set `CCA_COMMERCIAL_DATA_DIR`
to an absolute private directory and inject `CCA_COMMERCIAL_STORE_KEY`
as a 64-digit hexadecimal key from a protected local environment. Keep the
same key for restarts. The commercial SQLite state is authenticated and
encrypted, including the fictional recovery fixture key. A wrong key or
damaged state fails startup. Windows operators must choose a directory
with ACLs restricted to their account. This remains the separate loopback
demo, with server-selected fictional roles and simulated provider actions.

The fictional store API supports `backupTo({ directory, keyHex })` for a
committed-state snapshot encrypted into a new directory. Use a distinct backup
key from the authorized local key store. An existing destination is rejected.
Reopen the backup with its own key for recovery verification. Treat a failed
backup directory as incomplete until it has been independently reopened and
verified.

`rotateKey(nextKeyHex)` rewrites the current state atomically. Stop other
commercial-store users before rotating, retain both keys until the new-key
reopen succeeds, and update the launch environment before restarting. Keep
backup keys in custody for as long as their backups are retained. These methods
are local operator APIs and have no HTTP endpoint.

The fictional provider contract accepts a synchronous `provision` operation
with a stable request ID. The sandbox retries explicit transient failures up
to three attempts, audits failures, and rejects billing for failed requests.
Adapters for real providers require a separate durable worker and approval.

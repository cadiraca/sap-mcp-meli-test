# Phase 4: Deployment - Context

**Gathered:** 2026-04-11
**Status:** Ready for planning

<domain>
## Phase Boundary

Production MTA deployment to SAP BTP Cloud Foundry with all service bindings, health check, and Joule Studio destination verification. This phase does NOT add new features — it takes the existing Phases 1-3 code and deploys it to a running BTP environment.

</domain>

<decisions>
## Implementation Decisions

### Target environment
- Deploy to **TS4 (UAT) first** — validate the full auth + OData pipeline against real SAP data before production
- Execution destination name: **`s4destrt`** (this is the destination in the target subaccount/org/space) — update `mta.yaml` from the current `s4ds4rt` to `s4destrt`
- Discovery destination name: **`MELI_mcp_AI`** — already correct in `mta.yaml`, no change needed
- MTA deployment **creates service instances** (xsuaa, destination, connectivity, application-logs) if they don't exist — the `mta.yaml` resources section handles provisioning

### Claude's Discretion
- Whether to add a CF manifest or rely solely on `mta.yaml`
- Build and deploy commands (the existing `npm run build:btp` + `npm run deploy:btp` scripts)
- Any necessary updates to `xs-security.json` for the target space
- Smoke test approach after deployment (which tools to call, expected responses)
- Whether `enableDnsRebindingProtection` should be switched to `true` for production

</decisions>

<specifics>
## Specific Ideas

- The `mta.yaml` already exists from Phase 1 scaffold — it needs the destination name fix (`s4ds4rt` → `s4destrt`) and verification that all service bindings are correct
- `xs-security.json` already has OAuth redirect URIs for `*.cfapps.*.hana.ondemand.com` and `claude.ai`
- Health check endpoint `GET /health` is already implemented and configured in `mta.yaml`
- Reference `mcp-odata-cf-plan.md` sections 6 (Prerequisites BTP) and 8 (Execution Plan) for deployment checklist items
- The Joule destination needs `sap-joule-studio-mcp-server = true` as an additional property — this is configured in BTP cockpit, not in the MTA

</specifics>

<deferred>
## Deferred Ideas

- DS4 production deployment — after TS4 validation succeeds
- CI/CD pipeline (GitHub Actions, Jenkins) — v2 requirement
- Blue-green deployment strategy — future consideration
- DNS rebinding protection toggle per environment — security hardening phase

</deferred>

---

*Phase: 04-deployment*
*Context gathered: 2026-04-11*

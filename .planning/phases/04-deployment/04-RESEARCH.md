# Phase 4: Deployment - Research

**Researched:** 2026-04-13
**Domain:** SAP BTP Cloud Foundry MTA deployment, XSUAA service binding, Joule Studio destination configuration
**Confidence:** HIGH

---

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Target environment**
- Deploy to **TS4 (UAT) first** — validate the full auth + OData pipeline against real SAP data before production
- Execution destination name: **`s4destrt`** — update `mta.yaml` from current `s4ds4rt` to `s4destrt`
- Discovery destination name: **`MELI_mcp_AI`** — already correct in `mta.yaml`, no change needed
- MTA deployment **creates service instances** (xsuaa, destination, connectivity, application-logs) if they don't exist — the `mta.yaml` resources section handles provisioning

### Claude's Discretion
- Whether to add a CF manifest or rely solely on `mta.yaml`
- Build and deploy commands (the existing `npm run build:btp` + `npm run deploy:btp` scripts)
- Any necessary updates to `xs-security.json` for the target space
- Smoke test approach after deployment (which tools to call, expected responses)
- Whether `enableDnsRebindingProtection` should be switched to `true` for production

### Deferred Ideas (OUT OF SCOPE)
- DS4 production deployment — after TS4 validation succeeds
- CI/CD pipeline (GitHub Actions, Jenkins) — v2 requirement
- Blue-green deployment strategy — future consideration
- DNS rebinding protection toggle per environment — security hardening phase
</user_constraints>

---

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|-----------------|
| DEPL-01 | Project builds as MTA archive (`mta.yaml`) with xsuaa, destination, connectivity, and application-logs service bindings | `mbt build` command verified, MTA resources section in `mta.yaml` covers all 4 services; `npm run build:btp` calls `mbt build` |
| DEPL-02 | `xs-security.json` defines scopes (`BankStatementMonitor.Read`), role templates, and OAuth2 redirect URIs | `xs-security.json` already has the correct structure; xsappname uses `${space}` suffix in `mta.yaml` which is the right uniqueness pattern |
| DEPL-03 | Project deploys to SAP BTP Cloud Foundry via `cf deploy` | `cf` CLI v8.14.1 + `multiapps` plugin v3.10.0 both confirmed installed; `npm run deploy:btp` calls `cf deploy ./mta_archives/*.mtar` |
</phase_requirements>

---

## Summary

This phase takes the completed Phases 1-3 codebase and deploys it to SAP BTP Cloud Foundry (TS4/UAT subaccount). No new application features are added. The work is: (1) fix the one known misconfiguration in `mta.yaml` (destination name `s4ds4rt` → `s4destrt`), (2) build the MTA archive with `mbt build`, (3) deploy with `cf deploy`, and (4) verify the deployment via health check and Joule Studio destination registration.

All required CLI tools are confirmed present: `mbt` version 1.2.34, `cf` CLI version 8.14.1, `cf multiapps` plugin version 3.10.0. The `mta.yaml` and `xs-security.json` are already structurally correct for BTP deployment. The MTA services section provisions all 4 required bindings (xsuaa, destination, connectivity, application-logs). The health check endpoint `/health` is implemented and configured in `mta.yaml`.

The only deployment-adjacent work is the BTP Cockpit step: creating the Joule Studio destination manually. That destination is NOT managed by the MTA and must be configured in BTP Cockpit with `sap-joule-studio-mcp-server=true` as an additional property, using the deployed app's root URL (no `/mcp` suffix), and OAuth2ClientCredentials or OAuth2SAMLBearerAssertion authentication pointing to the XSUAA instance.

**Primary recommendation:** Fix `s4ds4rt` → `s4destrt` in `mta.yaml`, run `npm run build:btp && npm run deploy:btp`, verify `/health`, then create the Joule destination in BTP Cockpit manually.

---

## Standard Stack

### Core

| Tool | Version | Purpose | Why Standard |
|------|---------|---------|--------------|
| `mbt` (Cloud MTA Build Tool) | 1.2.34 (confirmed installed) | Builds `.mtar` archive from `mta.yaml` descriptor | SAP's official MTA build tool; required for `cf deploy` of multi-target apps |
| `cf` CLI | 8.14.1 (confirmed installed) | Deploys `.mtar` to Cloud Foundry space | Standard Cloud Foundry CLI |
| `cf multiapps` plugin | 3.10.0 (confirmed installed) | Enables `cf deploy` MTA support | Required CF CLI plugin for MTA deployment; without it `cf deploy` doesn't understand `.mtar` |
| Node.js buildpack | `nodejs_buildpack` (SAP BTP CF) | Runtime for the Express/MCP server | SAP BTP CF standard Node.js buildpack; configured in `mta.yaml` |

### Supporting

| Tool | Version | Purpose | When to Use |
|------|---------|---------|-------------|
| `.mtaext` extension file | n/a | Override `mta.yaml` properties per-environment without modifying the descriptor | Use when targeting multiple environments (TS4 vs DS4) with different destination names or config |
| `cf apps` / `cf logs` | CLI | Post-deploy validation, log inspection | Always use immediately after `cf deploy` to verify running state |
| BTP Cockpit Destination Service UI | n/a | Configure Joule Studio destination | Required for Joule registration — not configurable in MTA |

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `mbt build` + `cf deploy` | `cf push` + manifest.yml | `cf push` works for simple apps but loses MTA service binding management; MTA is required for multi-service provisioning |
| Manual BTP Cockpit steps | MTA-managed destination | Joule destination cannot be provisioned via MTA (no MTA resource type for BTP Destination); BTP Cockpit is the only option |

**Installation (already installed):**
```bash
# mbt: already at 1.2.34
# cf CLI: already at 8.14.1
# multiapps plugin: already at 3.10.0
npm install  # Re-run inside project root before mbt build (mta.yaml before-all hook does this)
```

---

## Architecture Patterns

### Recommended Deployment Flow

```
1. Fix mta.yaml (s4ds4rt → s4destrt)
2. cf login --sso (authenticate to TS4 subaccount org/space)
3. npm run build:btp     # → mbt build → produces mta_archives/meli-mcp-sap-banckstatement-v2_1.0.0.mtar
4. npm run deploy:btp    # → cf deploy ./mta_archives/*.mtar
5. cf app meli-mcp-sap-banckstatement-v2   # Verify running state
6. curl https://<app-url>/health           # Verify 200 + JSON body
7. BTP Cockpit: create Joule destination (manual)
8. Joule Studio: add MCP server, test tool invocation
```

### Pattern 1: MTA Service Provisioning

**What:** `mta.yaml` `resources` section declares all BTP services. On first deploy, `cf deploy` creates service instances. On subsequent deploys it updates them. The `org.cloudfoundry.managed-service` type maps directly to `cf create-service`.

**When to use:** Always — do NOT pre-create services manually. Let MTA manage them.

**Current mta.yaml resources (already correct):**
```yaml
resources:
  - name: meli-mcp-bsm-v2-dest
    type: org.cloudfoundry.managed-service
    parameters:
      service: destination
      service-plan: lite

  - name: meli-mcp-bsm-v2-conn
    type: org.cloudfoundry.managed-service
    parameters:
      service: connectivity
      service-plan: lite

  - name: meli-mcp-bsm-v2-xsuaa
    type: org.cloudfoundry.managed-service
    parameters:
      service: xsuaa
      service-plan: application
      path: ./xs-security.json
      config:
        xsappname: meli-mcp-bsm-v2-${space}   # space suffix ensures uniqueness
        tenant-mode: dedicated

  - name: meli-mcp-bsm-v2-logs
    type: org.cloudfoundry.managed-service
    parameters:
      service: application-logs
      service-plan: lite
```

### Pattern 2: XSUAA xsappname Uniqueness

**What:** The xsappname `meli-mcp-bsm-v2-${space}` uses the `${space}` MTA variable which expands to the CF space name at deploy time. This prevents the "Application with xsappname already exists" error when deploying to multiple spaces in the same subaccount.

**Why it matters:** XSUAA requires xsappname to be unique within a subaccount. Without the `${space}` suffix, redeployment to a different space in the same subaccount fails with a conflict.

**Note:** The `mta.yaml` sets `xsappname: meli-mcp-bsm-v2-${space}` in the XSUAA resource config block — this overrides the `xs-security.json`'s hardcoded `"xsappname": "meli-mcp-bsm-v2"`. The xs-security.json value is used only for local reference; the MTA config block value takes effect during deployment.

### Pattern 3: Joule Studio Destination (Manual — BTP Cockpit)

**What:** A BTP Destination registered in the subaccount's Destination Service that Joule Studio discovers via the `sap-joule-studio-mcp-server=true` additional property.

**Required fields:**
```
Name:           meli-mcp-bankstatement-joule          (your choice)
Type:           HTTP
URL:            https://meli-mcp-sap-banckstatement-v2.cfapps.<region>.hana.ondemand.com
                ← NO /mcp suffix — Joule appends it automatically
Authentication: OAuth2ClientCredentials
  Client ID:     <XSUAA clientid from service key>
  Client Secret: <XSUAA clientsecret from service key>
  Token URL:     <XSUAA token_url>/oauth/token

Additional Properties:
  sap-joule-studio-mcp-server = true       ← required for Joule discovery
```

**Note on authentication type:** The MCP server validates Bearer JWTs from XSUAA. Joule Studio must be configured to obtain a token from the same XSUAA instance and send it as Bearer. `OAuth2ClientCredentials` authentication in the destination tells BTP Destination Service to fetch a client_credentials grant token before forwarding the request. This is the pattern used in published SAP community examples (2025-2026).

### Anti-Patterns to Avoid

- **Pre-creating services manually before `cf deploy`**: MTA handles service provisioning. Manually created services with the same name but different plan/config will conflict.
- **Including `/mcp` in the Joule destination URL**: Joule auto-appends `/mcp`. Destination URL must be the app root only.
- **Hardcoding `xsappname` without space suffix**: Causes conflict if same app is ever deployed to multiple spaces in same subaccount.
- **Running `npm run build` instead of `npm run build:btp`**: `npm run build` runs `tsc` only. `npm run build:btp` runs `mbt build` which packages the full `.mtar` archive including `node_modules` install.
- **Forgetting `cf login` before deploy**: `cf deploy` will fail silently or with a confusing error if not targeting the correct org/space.

---

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Service instance provisioning | Manual `cf create-service` commands | MTA `resources` section in `mta.yaml` | MTA handles create-or-update idempotently; manual creation requires tracking state |
| MTA archive packaging | Custom build scripts | `mbt build` | MBT handles module dependencies, ignore patterns, build hooks |
| Health check configuration | Custom CF manifest | `mta.yaml` `health-check-type: http` + `health-check-http-endpoint: /health` | Already configured in `mta.yaml`; don't duplicate in a separate `manifest.yml` |
| Joule destination auth token | Custom token fetching code | BTP Destination Service OAuth2ClientCredentials type | Destination Service handles token lifecycle automatically |

**Key insight:** The MTA model is declarative. Resist the urge to script individual `cf` commands — `cf deploy` with the `.mtar` is idempotent and handles all services, bindings, and app deployment atomically.

---

## Common Pitfalls

### Pitfall 1: Wrong Destination Name in mta.yaml

**What goes wrong:** OData execution calls fail with 500/destination-not-found because `mta.yaml` still has `SAP_EXECUTION_DESTINATION_NAME: s4ds4rt` (DS4 dev) instead of `s4destrt` (TS4 UAT).

**Why it happens:** The scaffold was created with DS4 defaults. The CONTEXT.md decision mandates `s4destrt` for TS4.

**How to avoid:** Change `s4ds4rt` → `s4destrt` in `mta.yaml` under the module `properties` section before building.

**Warning signs:** After deploy, tool calls return SAP OData errors with "destination not found" or "unable to reach backend" messages.

### Pitfall 2: "Application with xsappname already exists"

**What goes wrong:** `cf deploy` fails during XSUAA service update with "Application with xsappname meli-mcp-bsm-v2-<space> already exists".

**Why it happens:** Usually occurs if the XSUAA service was previously created with a different xsappname and you are now trying to rename it, or if two deployments target the same space with the same xsappname.

**How to avoid:** The `${space}` suffix in `mta.yaml` prevents this across spaces. If the service already exists from a prior deploy, `cf deploy` updates it (not creates) — this is the normal path for re-deployments.

**Warning signs:** Error appears in `cf deploy` output during service provisioning phase.

### Pitfall 3: Health Check Failing — App Crashes on Startup

**What goes wrong:** CF marks the app as crashed during health check, preventing it from reaching running state.

**Why it happens:** The most likely cause is XSUAA credentials not available via `VCAP_SERVICES` binding. The `src/index.ts` calls `getXsuaaCredentials()` at startup with a `process.exit(1)` guard. If the XSUAA service binding is not resolved before startup, the process exits immediately.

**How to avoid:** Ensure `mta.yaml` `requires` includes `meli-mcp-bsm-v2-xsuaa`. This is already configured. After `cf deploy`, check `cf logs meli-mcp-sap-banckstatement-v2 --recent` for `[FATAL] XSUAA credentials not found` messages.

**Warning signs:** App reaches requested state but health check never returns 200; `cf app` shows "crashed" or "starting" stuck.

### Pitfall 4: Joule Destination URL Includes /mcp

**What goes wrong:** Joule Studio fails to discover tools, or returns 404/405 on tool invocation.

**Why it happens:** Joule Studio appends `/mcp` to the destination URL automatically. If the URL already includes `/mcp`, requests go to `/mcp/mcp` which doesn't exist.

**How to avoid:** Set destination URL to `https://meli-mcp-sap-banckstatement-v2.cfapps.<region>.hana.ondemand.com` — no path suffix.

**Warning signs:** Joule Studio shows the server as connected but tool list is empty, or invocations return HTTP 404.

### Pitfall 5: Node.js Version Warning

**What goes wrong:** Build or runtime warnings about Node.js 20 EOL (April 30, 2026). This is non-blocking for the deployment but worth noting.

**Why it happens:** `package.json` specifies `"node": ">=18.0.0"` and the BTP CF nodejs_buildpack may pick Node 20 which reaches EOL on 2026-04-30.

**How to avoid:** For TS4/UAT validation this is acceptable. Future deployments should add `"node": "22.x"` to `package.json` engines.

**Warning signs:** Build output shows "Node.js 20 is reaching end of life" warning.

### Pitfall 6: CF Not Logged In / Wrong Space Targeted

**What goes wrong:** `cf deploy` fails with authentication errors or deploys to wrong environment.

**Why it happens:** `cf` CLI targets persist across sessions but can become stale.

**How to avoid:** Before deploying, run `cf target` to confirm correct org and space. Run `cf login --sso` if needed to re-authenticate.

**Warning signs:** `cf deploy` returns "not authenticated" or deploys to unexpected space.

---

## Code Examples

### Fix in mta.yaml (single line change)

```yaml
# In mta.yaml, under modules[0].properties:
# Change:
SAP_EXECUTION_DESTINATION_NAME: s4ds4rt
# To:
SAP_EXECUTION_DESTINATION_NAME: s4destrt
```

### Full Build and Deploy Sequence

```bash
# 1. Verify CF target
cf target
# Expected output: org: <TS4-org>, space: <TS4-space>

# 2. Build MTA archive
npm run build:btp
# Equivalent to: mbt build
# Output: mta_archives/meli-mcp-sap-banckstatement-v2_1.0.0.mtar

# 3. Deploy to Cloud Foundry
npm run deploy:btp
# Equivalent to: cf deploy ./mta_archives/*.mtar
# Takes 2-5 minutes; provisions services + deploys app

# 4. Verify deployment
cf app meli-mcp-sap-banckstatement-v2
# Look for: #0   running   <timestamp>   ...

# 5. Test health endpoint
APP_URL=$(cf app meli-mcp-sap-banckstatement-v2 | grep routes | awk '{print $2}')
curl https://$APP_URL/health
# Expected: {"status":"healthy","timestamp":"...","version":"1.0.0"}
```

### Smoke Test After Deployment (using claude mcp add)

```bash
# Register the MCP server (requires a Bearer token from XSUAA)
# Get token via the OAuth flow: https://<app-url>/oauth/authorize
# Then register:
claude mcp add --transport http https://<app-url>/mcp --header "Authorization: Bearer <token>"

# Test tool invocation (inside Claude chat):
# "What is the balance comparison for company code MLA, house bank CITI, account 88022?"
```

### Joule Studio Destination Configuration (BTP Cockpit)

```
Navigate to: BTP Cockpit > Subaccount > Connectivity > Destinations > New Destination

Name:           meli-mcp-bankstatement-joule
Type:           HTTP
URL:            https://meli-mcp-sap-banckstatement-v2.cfapps.<region>.hana.ondemand.com
Proxy Type:     Internet
Authentication: OAuth2ClientCredentials

Client Key:     <clientid from XSUAA service key>
Client Secret:  <clientsecret from XSUAA service key>
Token Service URL: <url from XSUAA service key>/oauth/token

Additional Properties:
  sap-joule-studio-mcp-server = true
```

---

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `cf push` with `manifest.yml` for services | MTA (`mta.yaml`) + `cf deploy` | Standard since SAP BTP CF GA | MTA handles service create/update atomically; `cf push` requires manual service pre-creation |
| SSE transport for MCP | Streamable HTTP with `enableJsonResponse: true` | MCP spec 2025-06-18 direction + Joule constraint | Joule only supports Streamable HTTP; already implemented in Phase 1 |
| BTP Destination with `/mcp` suffix in URL | App root URL without suffix | Joule Studio behavior (auto-appends `/mcp`) | Destination URL must NOT include `/mcp` — Joule appends it |

**Deprecated/outdated:**
- `cf push` with `manifest.yml` for multi-service BTP apps: Still works for simple apps but does not manage service bindings declaratively.
- Node.js 20: EOL 2026-04-30. The `nodejs_buildpack` will eventually stop supporting it. Migrate to Node 22 post-TS4 validation.

---

## Open Questions

1. **TS4 CF org/space name for `cf target`**
   - What we know: The target is TS4/UAT subaccount. The `mta.yaml` `xsappname` uses `${space}` variable.
   - What's unclear: Exact org and space name — not documented in the codebase. Need to verify with `cf orgs` / `cf spaces` after login.
   - Recommendation: Confirm before running `cf deploy`. The person deploying must know the correct org/space for TS4.

2. **XSUAA service key availability for Joule destination credentials**
   - What we know: BTP Destination for Joule needs clientid/clientsecret from the XSUAA service instance.
   - What's unclear: Whether a service key already exists for `meli-mcp-bsm-v2-xsuaa`, or if it needs to be created post-deploy.
   - Recommendation: After `cf deploy`, run `cf create-service-key meli-mcp-bsm-v2-xsuaa meli-mcp-bsm-v2-xsuaa-key` and then `cf service-key meli-mcp-bsm-v2-xsuaa meli-mcp-bsm-v2-xsuaa-key` to retrieve credentials for the Joule destination.

3. **TS4 app URL (cfapps region)**
   - What we know: BTP CF apps get URLs of the form `<app-name>.cfapps.<region>.hana.ondemand.com`.
   - What's unclear: The specific region for the TS4 subaccount.
   - Recommendation: Retrieve post-deploy via `cf app meli-mcp-sap-banckstatement-v2 | grep routes`.

4. **`enableDnsRebindingProtection` for production**
   - What we know: Currently `false` in `src/index.ts`. CONTEXT.md marks this as Claude's discretion.
   - What's unclear: Whether BTP CF's routing infrastructure triggers DNS rebinding protection checks.
   - Recommendation: Leave `false` for TS4 validation. BTP CF's own reverse proxy (GoRouter) handles host validation at the platform level. Switch to `true` only after confirming no impact on Joule or Cloud SDK connectivity.

---

## Sources

### Primary (HIGH confidence)

- Project codebase (`mta.yaml`, `xs-security.json`, `package.json`, `src/index.ts`) — confirmed structure, service bindings, health check, scripts
- Local environment verification (`mbt --version` 1.2.34, `cf --version` 8.14.1, `cf plugins` multiapps 3.10.0) — confirmed all required tools installed
- CONTEXT.md decisions — locked choices (s4destrt, MELI_mcp_AI, TS4-first)
- [Cloud MTA Build Tool — Usage](https://sap.github.io/cloud-mta-build-tool/usage/) — `mbt build` command, flags, options
- [SAP BTP CF Node.js docs](https://help.sap.com/docs/btp/sap-business-technology-platform/developing-node-js-in-cloud-foundry-environment) — buildpack configuration, health check parameters

### Secondary (MEDIUM confidence)

- [SAP Community: Add MCP Servers to Your Joule Agent](https://help.sap.com/docs/Joule_Studio/45f9d2b8914b4f0ba731570ff9a85313/3d9dfad0bc39468292d508f0808a12fe.html) — sap-joule-studio-mcp-server property, destination URL format (no /mcp suffix) — page loaded but content behind JavaScript; verified via multiple community sources
- [SAP Community: Building and securing MCP servers in Python on BTP](https://community.sap.com/t5/technology-blog-posts-by-sap/building-and-securing-mcp-servers-in-python-on-btp/ba-p/14354754) — OAuth2ClientCredentials authentication pattern for Joule destination
- [SAP BTP Application Security Descriptor syntax](https://help.sap.com/docs/btp/sap-business-technology-platform/application-security-descriptor-configuration-syntax) — xsappname uniqueness, tenant-mode dedicated
- SAP KBA 2805361 — "Application with xsappname already exists" error root cause and resolution

### Tertiary (LOW confidence)

- WebSearch result: `sap.processautomation.enabled: true` may also be needed as a destination additional property for some Joule Studio configurations. Not verified in official docs. Recommendation: add it alongside `sap-joule-studio-mcp-server=true` as a precaution.

---

## Metadata

**Confidence breakdown:**
- Standard stack (tools/versions): HIGH — verified by running installed CLI tools
- Architecture (MTA structure): HIGH — read directly from project's `mta.yaml`, `xs-security.json`
- Joule destination config: MEDIUM — confirmed `sap-joule-studio-mcp-server=true` and no-/mcp-suffix rule from multiple community sources; official SAP docs page inaccessible (403/JS-only)
- Pitfalls: MEDIUM-HIGH — most derived from direct codebase analysis and known SAP BTP patterns

**Research date:** 2026-04-13
**Valid until:** 2026-07-13 (90 days — BTP deployment procedures are stable)

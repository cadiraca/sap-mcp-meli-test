# MCP Server on SAP BTP Cloud Foundry for OData Services

## Plan de Implementación — UI_BANKSTATEMENT_MONITOR

> **Autor:** Cesar Felce / MercadoLibre /   
> **Fecha:** Marzo 2026  
> **Estado:** Plan Aprobado → Listo para Scaffolding

---

## 1. Veredicto: ¿Es posible?

**Sí, completamente viable y ya probado en producción por la comunidad SAP.**

La pieza clave es la combinación de:
- **BTP Destination Service** → resuelve credenciales y gestiona tokens automáticamente
- **Principal Propagation** → el JWT del usuario se intercambia hasta llegar al SAP Gateway como X.509, donde se mapea al SY-UNAME real
- **MCP Protocol (2025-06-18)** → Streamable HTTP con SSE para comunicación AI Agent ↔ Server

---

## 2. Decisión de Approach

### Dos opciones evaluadas:

| Criterio | `btp-sap-odata-to-mcp-server` | `odata-mcp-proxy` |
|---|---|---|
| Tipo | Proyecto TypeScript completo | npm package zero-code |
| Discovery | Automática (escanea `/sap/opu/odata/sap/`) | Manual (JSON config) |
| Tools generados | 3 tools genéricos (hierarchical) o N tools (flat) | N tools por entity set definido |
| Dual Destination | ✅ `SAP_DISCOVERY_DESTINATION_NAME` + `SAP_EXECUTION_DESTINATION_NAME` | ✅ Via destination por API en JSON |
| Principal Propagation | ✅ Nativo | ✅ Via BTP Destination Service |
| Customización | Fork + modificar TypeScript | Solo JSON config |
| Escalabilidad | Agregar servicios con patterns glob | Agregar APIs en JSON |
| Madurez | 112 stars, 4 contributors, blog SAP oficial | Nuevo (marzo 2026), 5 servers ya construidos |
| OData Scope | Solo OData V2 SAP | OData V2 + REST APIs genéricos |

### ✅ Decisión: `btp-sap-odata-to-mcp-server`

**Razón:** Para un primer PoC con UI_BANKSTATEMENT_MONITOR el auto-discovery es una ventaja enorme — no necesitamos mapear manualmente cada entity set. Además, el modo `hierarchical` (3 tools) es ideal para que el AI agent descubra progresivamente qué hay disponible. Si más adelante necesitamos agregar más servicios OData (y lo van a pedir), solo cambiamos el `ODATA_SERVICE_PATTERNS`.

> **Nota:** Ambos packages (`btp-sap-odata-to-mcp-server` y `odata-mcp-proxy`) usan el **BTP Destination Service** para resolver credenciales, lo que significa que Principal Propagation funciona en ambos de forma transparente — el Destination Service hace el JWT exchange automáticamente.

> **Nota 2:** `odata-mcp-proxy` queda como alternativa si necesitamos un MCP server con control fino para un servicio REST no-OData o para bloquear operaciones de escritura a nivel de config.

---

## 3. Arquitectura

```
┌──────────────────────┐
│   MCP Client         │
│   (Claude / Copilot) │
└──────────┬───────────┘
           │ Streamable HTTP (SSE)
           ▼
┌──────────────────────────────────────────────────┐
│   MCP Server (Node.js/TS) — Cloud Foundry App    │
│                                                  │
│   Tools:                                         │
│   ├─ discover-sap-data     (Level 1: discovery)  │
│   ├─ get-entity-metadata   (Level 2: schema)     │
│   └─ execute-sap-operation (Level 3: CRUD)       │
│                                                  │
│   Bound Services:                                │
│   ├─ xsuaa        (JWT validation + exchange)    │
│   ├─ destination   (resolve dest + tokens)       │
│   └─ connectivity  (Cloud Connector tunnel)      │
└──────────┬─────────────────────┬─────────────────┘
           │                     │
   ┌───────▼────────┐   ┌────────▼───────────────┐
   │ s4ts4rt        │   │ MCP_Server_for_AI GENCAMCP   │
   │ Principal      │   │ BasicAuthentication    │
   │ Propagation    │   │ (metadata discovery)   │
   └───────┬────────┘   └────────┬───────────────┘
           │                     │
           └──────────┬──────────┘
                      ▼
   ┌────────────────────────────────────────────┐
   │   Cloud Connector                          │
   │   virtual:host → real-s4-gateway:port      │
   │   Principal Propagation: ENABLED           │
   └──────────────────┬─────────────────────────┘
                      ▼
   ┌────────────────────────────────────────────┐
   │   SAP S/4HANA Gateway                      │
   │   /sap/opu/odata/sap/                      │
   │       UI_BANKSTATEMENT_MONITOR_SRV         │
   │                                            │
   │   User resolved via CERTRULE → SY-UNAME    │
   │   Auth: S_SERVICE + FI-BL auth objects     │
   └────────────────────────────────────────────┘
```

---

## 4. ¿Por qué Principal Propagation es Obligatorio?

En el contexto de **bank statements** (datos financieros sensibles):

**Sin PP (solo technical user):**
- Todos los usuarios ven todos los bank statements de todos los company codes
- SAP audit log registra "TECH_USER" — no sirve para compliance
- Viola SOX/IFRS segregation of duties

**Con PP:**
- El JWT del usuario BTP se intercambia → SAML → X.509 → SY-UNAME
- Autorizaciones PFCG aplican: User A solo ve CC 1000, User B solo ve CC 2000
- Audit trail: correcto en SAP (SM21, SLG1, STAD)
- Compliance financiera intacta

---

## 5. Flujo de Autenticación End-to-End

```
[1] Usuario → IDP (SAP IAS / Okta IDP) → JWT emitido
                 │
[2] MCP Client → Authorization: Bearer <JWT> → MCP Server (CF)
                 │
[3] XSUAA valida JWT → extrae user identity
                 │
[4] DISCOVERY (al arranque):
    MCP Server → Destination Service (MCP_Server_for_AI GENCAMCP)  → BasicAuth
              → Cloud Connector → SAP GW → $metadata scan
                 │
[5] EXECUTION (per-user request):
    MCP Server → Destination Service (s4ts4rt)
              → JWT exchange → SAML Bearer Assertion
              → Cloud Connector STS → X.509 certificate (CN=user)
              → SAP GW → CERTRULE → SY-UNAME mapped
              → OData call con autorización del usuario real
              → Response filtrada por PFCG
```

---

## 6. Prerequisitos BTP

### 6.1 Entitlements Necesarios

| Servicio | Plan | Propósito |
|---|---|---|
| Authorization & Trust Management (XSUAA) | application | JWT validation, token exchange, role mgmt |
| Destination Service | lite | Resolver destinations + OAuth token lifecycle |
| Connectivity Service | lite | Túnel a on-premise via Cloud Connector |
| Cloud Foundry Runtime | MEMORY (256MB mín) | Runtime de la app Node.js |
| Application Logging (opcional) | lite | Logs centralizados |

### 6.2 Cloud Connector

| Configuración | Detalle |
|---|---|
| Subaccount conectado | El subaccount donde se deploya la app CF |
| Virtual Host (DS4 - Dev) | `vhmcads4ci.rise.melisap.com:44300` (S/4HANA Rise — MercadoLibre Dev) |
| Virtual Host (TS4 - UAT) | `vhmcats4ci.rise.melisap.com:44301` (S/4HANA Rise — MercadoLibre UAT) |
| Virtual Host (PS4 - Prod) | `vhmcaps4ci.rise.melisap.com:44301` (S/4HANA Rise — MercadoLibre Prod) |
| Principal Propagation | **HABILITADO** — System Certificate generado |
| Subject Pattern | Configurar CN mapping (ej: `CN=${email}` o `CN=${user}`) |
| Access Control | Ruta permitida: `/sap/opu/odata/sap/` con subtipo Path And All Sub-Paths |

> **Endpoint OData validado (DS4/Dev):** `https://vhmcads4ci.rise.melisap.com:44300/sap/opu/odata4/sap/ui_bankstatement_monitor/srvd/sap/ui_bankstatement_monitor/0001/$metadata?sap-client=400&sap-language=EN`
>
> **Endpoint OData validado (TS4/UAT):** `https://vhmcats4ci.rise.melisap.com:44301/sap/opu/odata4/sap/ui_bankstatement_monitor/srvd/sap/ui_bankstatement_monitor/0001/$metadata?sap-statistics=true`
>
> **Endpoint OData validado (PS4/Prod):** `https://vhmcaps4ci.rise.melisap.com:44301/sap/opu/odata4/sap/ui_bankstatement_monitor/srvd/sap/ui_bankstatement_monitor/0001/$metadata?sap-client=400&sap-language=EN`

### 6.3 Destinations

**MELI_mcp_AI — Technical User (Discovery)**

This destination exists in the BTP subaccount (shared across environments).

**Execution Destination — Principal Propagation**

The execution destination name **changes depending on the subaccount**:

| Subaccount | Ambiente | Destination Name | Virtual Host | sap-client |
|---|---|---|---|---|
| DS4 | Desarrollo (Dev) | `s4ds4rt` | `vhmcads4ci.rise.melisap.com:44300` | 400 |
| TS4 | UAT / Test | `s4ts4rt` | `vhmcats4ci.rise.melisap.com:44301` | TBD |
| PS4 | Producción | TBD | `vhmcaps4ci.rise.melisap.com:44301` | 400 |

Each destination is configured with `Authentication=PrincipalPropagation` (or `OAuth2SAMLBearerAssertion` for S/4HANA Rise) pointing to the corresponding virtual host for that environment.

> Para S/4HANA Rise/Cloud (como TS4 MercadoLibre): usar `OAuth2SAMLBearerAssertion` en vez de `PrincipalPropagation`

### 6.4 SAP Backend

> ✅ **Todos los pasos de backend ya están completados en DS4, TS4 y PS4.**

| Paso | Transacción | Estado |
|---|---|---|
| ✅ Servicio OData activo | `/IWFND/MAINT_SERVICE` | Activo en DS4, TS4 y PS4 — validado vía `$metadata` (DS4: port 44300, client 400) |
| ✅ Trust Cloud Connector CA | `STRUST` | CA cert del CC importado en SSL Server PSE |
| ✅ Mapeo de usuarios | `CERTRULE` | CN del X.509 mapeado a SAP user ID |
| ✅ Role template creado | `PFCG` | Rol con S_SERVICE + auth FI-BL asignado |
| ✅ Servicio verificado | `$metadata` | OData V4 responde correctamente (confirmado TS4: `vhmcats4ci.rise.melisap.com:44301`) |

---

## 7. Estructura del Proyecto

```
meli-mcp-bankstatement/
├── src/                          # (clonado de btp-sap-odata-to-mcp-server)
│   ├── server.ts                 # Entry point HTTP + MCP
│   ├── discovery/                # OData service discovery engine
│   ├── tools/                    # MCP tool definitions (3-level)
│   ├── session/                  # Per-user session management
│   └── auth/                     # BTP destination + XSUAA integration
├── .env                          # Config local (no commitear)
├── .env.example                  # Template de configuración
├── default-env.json              # Simular VCAP_SERVICES local
├── mta.yaml                      # Multi-Target Application descriptor
├── xs-security.json              # XSUAA security config (scopes/roles)
├── package.json                  # Dependencies + scripts
├── tsconfig.json                 # TypeScript config
└── README.md                     # Doc del proyecto
```

---

## 8. Plan de Ejecución por Fases

### Fase 0: Scaffolding del Proyecto (Día 0) ← SIGUIENTE PASO

- [ ] Clonar `btp-sap-odata-to-mcp-server`
- [ ] Configurar `.env` con dual destinations para MercadoLibre (TS4: `s4ts4rt`, DS4: `s4ds4rt`)
- [ ] Ajustar `mta.yaml` con nombres de app y servicios propios
- [ ] Ajustar `xs-security.json` con scopes/roles MercadoLibre
- [ ] Verificar build local con `npm run build`
- [ ] Crear `default-env.json` para testing local

### Fase 1: Infraestructura BTP + SAP (Días 1-3)

**SAP Backend — ✅ COMPLETADO (DS4, TS4, PS4)**
- [x] Servicio OData activo en todos los sistemas
- [x] Cloud Connector configurado con PP habilitado
- [x] Trust configurado (STRUST + CERTRULE)
- [x] Role template creado y asignado
- [x] `$metadata` validado en TS4 → `vhmcats4ci.rise.melisap.com:44301`

**BTP — Pendiente**
- [ ] Verificar entitlements en el subaccount BTP
- [ ] Crear instancias de XSUAA, Destination, Connectivity (si no existen)
- [ ] Crear destination `MCP_Server_for_AI` (BasicAuth) → Test Connection ✓
- [ ] Crear destination `s4ts4rt` / `s4ds4rt` según subaccount (OAuth2SAMLBearerAssertion) → Test Connection ✓

### Fase 2: Deploy y Validación (Días 4-6)

- [ ] `npm run build:btp` — build MTA archive
- [ ] `cf deploy` — deploy a Cloud Foundry
- [ ] Verificar `/health` endpoint
- [ ] Verificar `/mcp` endpoint — servicios descubiertos
- [ ] Conectar MCP Client (Claude Desktop) al server
- [ ] Test: `discover-sap-data({ query: "bank" })` — discovery funciona
- [ ] Test: `get-entity-metadata(...)` — metadata se carga
- [ ] Test: `execute-sap-operation(...)` con PP — datos filtrados por usuario

### Fase 3: Testing Funcional y de Seguridad (Días 7-8)

**Casos de uso funcionales a validar (basados en doc "Ejemplos Bancos" — Nadia Salgado):**

- [ ] **Caso 1 — Comparar saldo extracto vs saldo contable (GL)**
  - Entidad: `C_BankStatementMonitorTP`
  - Pregunta: *"¿Cuál es la diferencia entre el saldo bancario y contable de la cuenta CITI 88022 de MLA al cierre de ayer?"*
  - Campos clave: `ClosingBalanceAmtInTransCrcy`, `GLAcctBalanceAmt`, `RelativeDifferenceAmount`
  - Filtro: `KeyDate ge 2026-02-25 and KeyDate le 2026-02-25`
  - Resultado esperado: saldo bancario 2.691.484.451,54 ARS / GL -150.437.773.819,75 ARS

- [ ] **Caso 2 — Saldo por cuenta bancaria vs contable por sociedad y banco**
  - Pregunta: *"Mostrame el saldo bancario vs contable de MPO / JPMOR / cuenta 83756"*
  - Filtro: `CompanyCode eq 'MPO' and HouseBank eq 'JPMOR'`
  - Resultado esperado: bancario 1.078.826,07 USD / contable 355.399,46 USD / diferencia -723.426,61 USD

- [ ] **Caso 3 — Cuentas sin extracto en las últimas 24/48/72 hs**
  - Pregunta: *"¿Qué cuentas bancarias no recibieron extracto en las últimas 48 horas?"*
  - Campo clave: `HsBkAcctSqncStsMessageText` = "No bank statement was available during the expected date range."
  - Criticidad: `BkStmntMntrRsltOvrlCriticality` = 1 (Error)

- [ ] **Caso 4 — Bancos con más de N días sin extracto**
  - Pregunta: *"¿Qué bancos llevan más de 3 días sin cargar extracto?"*
  - Campo clave: `HsBkAcctProcgStsMessageText`, `BankStatementDate`
  - Ordenar por `BankStatementDate asc` para detectar los más atrasados

- [ ] **Caso 5 — Cuentas sin extracto en últimos 3 días con fecha y criticidad**
  - Pregunta: *"Mostrá las cuentas sin extracto en los últimos 3 días con su última fecha recibida y criticidad"*
  - Campos: `HouseBankAccount`, `BankStatementDate`, `BkStmntMntrRsltOvrlCriticality`, `BkStmntMntrRsltOvrlCritltyText`

**Testing de Seguridad:**

- [ ] Test con User A (CompanyCode MLA) → solo ve extractos de MLA
- [ ] Test con User B (CompanyCode MPO) → solo ve extractos de MPO
- [ ] Test con usuario sin rol → 403 Forbidden
- [ ] Verificar SAP audit trail (SM21/STAD) → usuario correcto registrado
- [ ] Test de token expiration → TokenManager refresca proactivamente (5 min antes de expirar)
- [ ] Test de refresh token expirado → mensaje claro de re-login requerido
- [ ] Test de Cloud Connector failover (si aplica HA)

### Fase 4: Hardening y Go-Live (Días 9-12)

- [ ] Restringir `ODATA_SERVICE_PATTERNS` solo a lo necesario
- [ ] Configurar CORS restrictivo (solo dominio del MCP client)
- [ ] Activar rate limiting
- [ ] Configurar Application Logging Service
- [ ] Configurar alertas CF (memory, restarts, errors)
- [ ] Documentar: guía de uso para equipo funcional
- [ ] Documentar: roles PFCG necesarios para usuarios finales
- [ ] Crear role collection en BTP para acceso al MCP server
- [ ] Demo al equipo / stakeholders

---

## 9. Ejemplos de Interacción en Producción

> Entidad OData V4: `C_BankStatementMonitorTP`
> Servicio: `ui_bankstatement_monitor/srvd/sap/ui_bankstatement_monitor/0001`

---

### Caso 1 — Diferencia saldo extracto vs contable

```
Usuario: "¿Cuál es la diferencia entre el saldo bancario y contable
          de la cuenta CITI 88022 de MLA al cierre de ayer?"

→ [Level 1] discover-sap-data({ query: "bank statement monitor" })
  Retorna: ui_bankstatement_monitor → C_BankStatementMonitorTP...

→ [Level 2] get-entity-metadata({ entityName: "C_BankStatementMonitorTP" })
  Retorna: CompanyCode, HouseBank, HouseBankAccount, BankStatementDate,
           ClosingBalanceAmtInTransCrcy, GLAcctBalanceAmt,
           RelativeDifferenceAmount, BkStmntMntrRsltOvrlCriticality...

→ [Level 3] execute-sap-operation({
    entityName: "C_BankStatementMonitorTP",
    operation: "read",
    select: "BankStatementDate,CompanyCode,HouseBank,HouseBankAccount,
             Currency,ClosingBalanceAmtInTransCrcy,GLAcctBalanceAmt,
             RelativeDifferenceAmount,BkStmntMntrRsltOvrlCriticality",
    filterString: "KeyDate ge 2026-02-25 and KeyDate le 2026-02-25
                   and CompanyCode eq 'MLA' and HouseBank eq 'CITI'
                   and HouseBankAccount eq '88022'"
  })
  ↓ Destination: s4ts4rt (TS4) / s4ds4rt (DS4) → OAuth2SAMLBearerAssertion → usuario real
  Retorna:
    CompanyCode: MLA | HouseBank: CITI | Cuenta: 88022 | Moneda: ARS
    Saldo bancario (extracto):  2.691.484.451,54
    Saldo contable (GL):      -150.437.773.819,75
    Diferencia:               -153.129.258.271,29
    Criticidad: Error (1)
```

---

### Caso 2 — Saldo por sociedad y banco

```
Usuario: "Mostrame el saldo bancario vs contable de MPO / JPMOR / cuenta 83756"

→ [Level 3] execute-sap-operation({
    entityName: "C_BankStatementMonitorTP",
    operation: "read",
    filterString: "KeyDate ge 2026-02-24 and KeyDate le 2026-02-24
                   and CompanyCode eq 'MPO' and HouseBank eq 'JPMOR'
                   and HouseBankAccount eq '83756'"
  })
  Retorna:
    CompanyCode: MPO (Mercadopago Colombia) | Banco: JPMOR | Cuenta: 83756 | Moneda: USD
    Saldo bancario:   1.078.826,07
    Saldo contable:     355.399,46
    Diferencia:        -723.426,61
    Estado proceso: Error — "No bank statement was available during the expected date range."
    Estado diferencia: Error — "The account balance difference is greater than permitted."
    Estado secuencia: Success — "The bank statement series is complete."
```

---

### Caso 3 — Cuentas sin extracto en las últimas 48 hs

```
Usuario: "¿Qué cuentas bancarias no recibieron extracto en las últimas 48 horas?"

→ [Level 3] execute-sap-operation({
    entityName: "C_BankStatementMonitorTP",
    operation: "read",
    select: "CompanyCode,HouseBank,HouseBankAccount,BankStatementDate,
             BkStmntMntrRsltOvrlCritltyText,HsBkAcctProcgStsMessageText",
    filterString: "KeyDate ge 2026-02-22 and KeyDate le 2026-02-24
                   and BkStmntMntrRsltOvrlCriticality eq 1",
    orderBy: "BankStatementDate asc"
  })
  Retorna: listado de cuentas con criticidad Error,
           mostrando HsBkAcctProcgStsMessageText = "No bank statement was available..."
```

---

### Caso 4 — Bancos con más de N días sin extracto

```
Usuario: "¿Qué bancos llevan más de 3 días sin cargar extracto?"

→ [Level 3] execute-sap-operation({
    entityName: "C_BankStatementMonitorTP",
    operation: "read",
    select: "CompanyCode,HouseBank,HouseBankAccount,BankStatementDate,
             BkStmntMntrRsltOvrlCritltyText",
    filterString: "BankStatementDate le 2026-02-21",
    orderBy: "BankStatementDate asc"
  })
  Retorna: cuentas cuyo último extracto tiene más de 3 días de antigüedad
```

---

### Caso 5 — Cuentas sin extracto últimos 3 días con fecha y criticidad

```
Usuario: "Mostrá las cuentas sin extracto en los últimos 3 días
          con su última fecha recibida y criticidad"

→ [Level 3] execute-sap-operation({
    entityName: "C_BankStatementMonitorTP",
    operation: "read",
    select: "CompanyCode,HouseBank,HouseBankAccount,BankStatementDate,
             BkStmntMntrRsltOvrlCriticality,BkStmntMntrRsltOvrlCritltyText,
             HsBkAcctProcgStsMessageText",
    filterString: "KeyDate ge 2026-02-22 and KeyDate le 2026-02-24
                   and HsBkAcctProcgStsMessageNumber eq '012'",
    orderBy: "BankStatementDate asc"
  })
  Retorna: cuentas con mensaje "012" = no statement available,
           con última fecha de extracto y nivel de criticidad
```

---

## 10. Token Lifecycle Management

### Problema

XSUAA access tokens tienen vida corta (~1 hora). En sesiones largas (Claude Desktop, Joule), el token expira durante el uso y el tool call falla con 401 — el usuario no recibe una señal clara de qué pasó.

### Solución Implementada: TokenManager (`src/services/token-manager.ts`)

```
[OAuth callback / /oauth/token]
    │
    ├─ access_token + refresh_token + expires_in
    │
    ▼
TokenManager.storeTokens(userId, ...)
    │
    ├─ Guarda tokens en memoria (Map por userId)
    ├─ Calcula expiresAt = now + expires_in
    └─ Programa setTimeout para (expires_in - 5min)
                │
                ▼ (timer dispara antes de expirar)
        TokenManager.doRefresh(userId)
                │
                ├─ Llama AuthService.refreshAccessToken(refreshToken)
                ├─ Actualiza token en memoria
                └─ Re-programa nuevo timer
```

### Comportamiento por cliente

| Cliente | Token expira | Comportamiento con TokenManager |
|---|---|---|
| Claude Desktop (stdio) | Token SAP (SDK) | SDK gestiona por su cuenta; TokenManager no aplica |
| HTTP / Joule | Bearer JWT del usuario | TokenManager refresca 5 min antes → tool calls siguen funcionando |
| Sin refresh token | – | Log de warning + token eliminado → próximo request recibe 401 con instrucciones |

### Archivos involucrados

| Archivo | Cambio |
|---|---|
| `src/services/token-manager.ts` | Clase nueva — store + timer + refresh |
| `src/services/auth-service.ts` | Instancia `TokenManager`; middleware usa token refrescado si existe |
| `src/index.ts` | `/oauth/token` endpoint registra tokens en `TokenManager` tras exchange exitoso |

---

## 11. Riesgos y Mitigaciones (actualizado)

| # | Riesgo | Prob. | Impacto | Mitigación |
|---|---|---|---|---|
| 1 | PP trust no configurada correctamente | Media | Alto (500 errors) | Test exhaustivo Fase 1: STRUST + CERTRULE + CC System Cert |
| 2 | Token expiration en sesiones largas | Baja | Medio (401) | ✅ TokenManager implementado — refresca proactivamente 5 min antes de expirar |
| 3 | Cloud Connector caído | Baja | Alto (sin conectividad) | CC en HA mode + monitoreo Cloud ALM |
| 4 | Servicio OData no activado | Baja | Alto (discovery vacío) | Verificar pre-deploy en /IWFND/MAINT_SERVICE |
| 5 | Usuarios sin roles PFCG | Media | Medio (403) | Role template Z_MCP_BANKSTMT + asignación previa |
| 6 | Memory CF insuficiente | Baja | Medio (crash) | 256MB suficiente para 1 servicio; monitorear |
| 7 | Entity names no coinciden con lo esperado | Media | Bajo | Usar Level 1 discovery para mapear nombres reales |

---

## 11. Escalabilidad Futura

Una vez validado con UI_BANKSTATEMENT_MONITOR, expandir a otros servicios solo requiere:

```env
# De esto:
ODATA_SERVICE_PATTERNS=*BANKSTATEMENT*

# A esto:
ODATA_SERVICE_PATTERNS=*BANKSTATEMENT*,*BUSINESS_PARTNER*,*PURCHASE_ORDER*,*JOURNAL_ENTRY*
```

También se puede configurar **múltiples MCP servers** por dominio funcional:
- `mcp-finance.cfapps.xx.hana.ondemand.com` → Bank Statements, Journal Entries, AP/AR
- `mcp-logistics.cfapps.xx.hana.ondemand.com` → PO, Delivery, Inventory
- `mcp-hr.cfapps.xx.hana.ondemand.com` → Employee, TimeSheet, Leave

---

## 12. Referencias

| Recurso | URL |
|---|---|
| Repo principal | https://github.com/lemaiwo/btp-sap-odata-to-mcp-server |
| odata-mcp-proxy (npm) | https://www.npmjs.com/package/odata-mcp-proxy |
| Blog SAP Community (deploy BTP) | https://community.sap.com/t5/technology-blog-posts-by-members/sap-odata-to-mcp-server-running-on-btp/ba-p/14220561 |
| Blog odata-mcp-proxy intro | https://community.sap.com/t5/technology-blog-posts-by-members/odata-mcp-proxy-introduction/ba-p/14348684 |
| Blog Build Your Own MCP Server | https://community.sap.com/t5/technology-blog-posts-by-members/build-your-own-sap-mcp-server-in-minutes-with-odata-mcp-proxy/ba-p/14348685 |
| SAP BTP Principal Propagation | https://help.sap.com/docs/connectivity/sap-btp-connectivity-cf/principal-propagation |
| MCP Protocol Spec | https://modelcontextprotocol.io |

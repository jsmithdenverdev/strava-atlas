# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Strava Atlas - a project related to Strava (fitness tracking platform). The codebase is currently in its initial state.

# Technical Specification: Strava Atlas

**Version:** 1.0.0
**Status:** Approved for Implementation
**Author:** Technical Product Manager (AI)

## 1\. Executive Summary

**Strava Atlas** is a personal data sovereignty engine designed to ingest, validate, and persist raw Strava activity data into a private data lake. Unlike standard Strava integration, this system prioritizes high-fidelity data ownership (persisting raw streams) and high-performance querying for specific visualizations (last 25 activities).

**Core Philosophy:**

- **Set and Forget:** Event-driven architecture with zero manual intervention.
- **Data Sovereignty:** Raw data is stored in S3; Metadata in DynamoDB.
- **Fail Fast:** Strict runtime validation (Zod) ensures only valid data is persisted.

---

## 2\. High-Level Architecture

The system utilizes a **Serverless Event-Driven Architecture** on AWS.

### 2.1 Architecture Diagram

The flow moves from the synchronous Webhook handshake to an asynchronous orchestration layer.

```mermaid
graph TD
    Strava[Strava Webhook] -->|POST| APIGW[API Gateway]
    APIGW -->|Trigger| IngressLambda[Lambda: webhook-ingress]

    subgraph "Step Function Orchestrator"
        IngressLambda -->|Start Execution| SFN[State Machine]
        SFN -->|1. Get Secrets| Secrets[Secrets Manager]
        SFN -->|2. Refresh Auth| TokenLambda[Lambda: token-refresher]
        SFN -->|3. Fetch & Validate| FetchLambda[Lambda: activity-fetcher]

        FetchLambda -->|Zod Parse Error| FailState[Fail]
        FetchLambda -->|Valid Data| PersistLambda[Lambda: data-persister]
    end

    subgraph "Persistence Layer"
        PersistLambda -->|1. Raw JSON| S3[S3 Bucket]
        PersistLambda -->|2. Metadata| DDB[DynamoDB Table]
    end
```

---

## 3\. Data Architecture

### 3.1 Persistence Strategy: "Claim Check" Pattern

To bypass DynamoDB's 400KB item limit and minimize read costs, we separate raw data from indexable metadata.

#### **A. Raw Data Storage (Amazon S3)**

- **Bucket Name:** `strava-atlas-raw-{accountId}`
- **Key Structure:** `activities/{activity_id}.json`
- **Content:** Full JSON payload containing Activity Summary + High Resolution Streams (Lat/Long, Watts, Temp).

#### **B. Metadata Index (Amazon DynamoDB)**

- **Table Name:** `strava-atlas-activities`
- **Billing:** On-Demand (PAY_PER_REQUEST)
- **Schema (Single Table Design):**

| Attribute Name     | Type   | Usage         | Value Example                     |
| :----------------- | :----- | :------------ | :-------------------------------- |
| **PK**             | String | Partition Key | `ACTIVITY` (Constant)             |
| **SK**             | String | Sort Key      | `2023-11-26T14:30:00Z` (ISO Date) |
| `id`               | Number | Strava ID     | `123456789`                       |
| `name`             | String | Display Name  | `Morning Run`                     |
| `summary_polyline` | String | Map Preview   | `}y_fH...`                        |
| `s3_key`           | String | Pointer       | `activities/123456789.json`       |

- **Access Pattern:** "Get last 25 activities"
  - **Query:** `PK = "ACTIVITY"`
  - **Sort:** `ScanIndexForward = false` (Descending order)
  - **Limit:** `25`

---

## 4\. Project Standards & Tooling

### 4.1 Tech Stack

- **Language:** TypeScript (NodeJS 20.x)
- **IaC:** AWS SAM (Serverless Application Model)
- **Build:** `esbuild`
- **Validation:** `zod`
- **Testing:** `vitest`
- **Linting:** `eslint`

### 4.2 File Structure (Monorepo-style)

We adhere to Go-like package semantics, organizing by domain/feature rather than file type.

```text
strava-atlas/
├── .github/workflows/deploy.yml   # CI/CD
├── src/
│   ├── aws/                       # AWS Clients (S3, DDB, SFN)
│   │   ├── dynamodb.ts
│   │   └── s3.ts
│   ├── handlers/                  # Lambda Entrypoints
│   │   ├── webhook-ingress.ts
│   │   ├── token-refresher.ts
│   │   ├── activity-fetcher.ts
│   │   └── data-persister.ts
│   ├── strava/                    # Domain Logic
│   │   ├── client.ts              # API calls
│   │   ├── schemas.ts             # Zod Definitions
│   │   └── types.ts               # Inferred Types
│   ├── geo/                       # Spatial Utils (if needed)
│   └── logger/                    # Structured Logging
├── template.yaml                  # SAM Definition
├── tsconfig.json                  # Root Config
├── package.json                   # Root Dependencies
└── samconfig.toml
```

### 4.3 Coding Patterns

#### **Dependency Injection (Closures)**

- **Rule:** No Classes. Use Higher-Order Functions.
- **Rule:** Name closures by their return value (Noun), not action (Verb).

**Example:**

```typescript
// src/handlers/data-persister.ts
type Dependencies = {
  s3Client: S3Client;
  logger: Logger;
};

// 1. Logic Definition
export const dataPersister =
  ({ s3Client, logger }: Dependencies) =>
  async (event: ValidatedActivity) => {
    // Implementation...
  };

// 2. Handler Composition (at end of file)
export const handler = dataPersister({
  s3Client: new S3Client({}),
  logger: createLogger(),
});
```

---

## 5\. Component Specifications

### 5.1 Webhook Ingress (`src/handlers/webhook-ingress.ts`)

- **Trigger:** API Gateway (HTTP API) `ANY /webhook`.
- **Responsibility:**
  1.  **GET:** Handle Strava Verification Handshake.
      - Check `hub.verify_token` vs Env Var.
      - Return `{ "hub.challenge": "..." }`.
  2.  **POST:** Handle Event Notification.
      - Check `object_type === 'activity'`.
      - **Action:** Trigger Step Function execution.
      - **Critical:** Return `200 OK` immediately (Strava 2s timeout).

### 5.2 Activity Fetcher (`src/handlers/activity-fetcher.ts`)

- **Input:** `{ activityId, accessToken }`
- **Logic:**
  1.  Fetch Activity Summary.
  2.  Fetch Activity Streams (Lat/Long, Watts, HR, Grade).
  3.  Merge into `CandidateObject`.
  4.  **Validate:** `EnrichedActivitySchema.parse(CandidateObject)`.
- **Zod Schema (`src/strava/schemas.ts`):**
  ```typescript
  export const EnrichedActivitySchema = z.object({
    id: z.number(),
    start_date: z.string().datetime(),
    streams: z.object({
      latlng: z.object({ data: z.array(z.tuple([z.number(), z.number()])) }),
    }),
    // ... strict validation for fields we care about
  });
  ```

### 5.3 Data Persister (`src/handlers/data-persister.ts`)

- **Input:** `EnrichedActivity` (Guaranteed valid by Zod).
- **Logic:**
  1.  **S3 Write:** `PutObject` -\> `activities/{id}.json`.
  2.  **DDB Write:** `PutItem` -\> Metadata with `s3_key`.
- **Error Handling:** If S3 fails, do not write to DDB.

---

## 6\. Infrastructure as Code (AWS SAM)

### 6.1 `template.yaml` Key Configurations

**Global Build Settings:**

```yaml
Globals:
  Function:
    Runtime: nodejs20.x
    Metadata:
      BuildMethod: esbuild
      BuildProperties:
        Minify: true
        Target: "es2022"
        Sourcemap: true
        EntryPoints:
          - src/handlers
```

**Step Function Definition (ASL):**
Should be defined inline or in a separate `.asl.json` file included in the template.

- **Retry Policy:** On `StravaRateLimitException` (HTTP 429), retry with exponential backoff.
- **Catch Policy:** On `ZodValidationError`, send to Fail state (do not retry).

---

## 7\. CI/CD Pipeline

**GitHub Actions (`.github/workflows/deploy.yml`):**

1.  **Trigger:** Push to `main`.
2.  **Build:** `npm ci`.
3.  **Lint:** `npm run lint` (Fail on errors).
4.  **Test:** `npm run test` (Vitest - Unit tests for handlers/schemas).
5.  **Deploy:**
    ```bash
    sam build
    sam deploy --stack-name strava-atlas-prod --resolve-s3 --capabilities CAPABILITY_IAM
    ```

---

## 8\. Implementation Checklist

### Phase 1: Skeleton & Ingress

- [ ] Initialize Project (npm, git, tsconfig).
- [ ] Create SAM Template with API Gateway + Ingress Lambda.
- [ ] Implement `webhook-ingress` (GET logic).
- [ ] Deploy & Verify manually via cURL (Strava Subscription).

### Phase 2: Domain Logic

- [ ] Install `zod`. Define schemas in `src/strava/schemas.ts`.
- [ ] Implement `strava/client.ts` (Axios or Fetch wrapper).
- [ ] Implement `activity-fetcher` with Zod validation.
- [ ] Write Unit Tests for Schema Validation (Valid vs Invalid inputs).

### Phase 3: Orchestration & Persistence

- [ ] Add DynamoDB & S3 to SAM Template.
- [ ] Implement `data-persister`.
- [ ] Define Step Function workflow in SAM.
- [ ] Implement `token-refresher` (Secrets Manager integration).

### Phase 4: Integration

- [ ] Deploy full stack.
- [ ] Generate a real activity on Strava (or mock the webhook POST).
- [ ] Verify S3 file existence.
- [ ] Verify DynamoDB item existence.
- [ ] Query DynamoDB to verify sort order.

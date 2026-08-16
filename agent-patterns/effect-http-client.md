# HTTP Client Guidelines and Code Patterns

This guide outlines the essential patterns, rules, and best practices for writing **client-side HTTP fetching code** in this project, based on the `HttpClient` module in `@repos/effect`.

All AI agents and developers writing HTTP client code in this project MUST adhere to these patterns.

> [!NOTE]
> This guide focuses **strictly on HTTP client execution and data fetching** (request building, headers, query params, body encoding, response decoding with Schema, error handling, and retries). Server-side routing and API definitions are completely omitted.

---

## 1. Import Rules and Package Dependencies

- **Always import from standard packages**:
  ```ts
  // Client HTTP modules
  import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/unstable/http"

  // Core Effect & Schema utilities
  import { Context, Effect, flow, Layer, Schedule, Schema } from "effect"
  ```
- **NEVER use native `fetch()` or third-party libraries (`axios`, `got`)**:
  All HTTP requests inside Effect programs MUST use `HttpClient`. This ensures typed error handling, automatic distributed tracing, cancellation/scoping support, and testability.
- **DO NOT import from `@repos/`**:
  Files under `@repos/` are vendored read-only reference material. Application code must import directly from standard `"effect"` package dependencies.

---

## 2. Client Creation and Base Configuration

### Service Layer Setup

Access `HttpClient` via dependency injection (`HttpClient.HttpClient`) and provide a platform implementation layer (e.g. `FetchHttpClient.layer` or `NodeHttpClient.layer`):

```ts
import { Effect, Layer, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/unstable/http"

const UserSchema = Schema.Struct({
  id: Schema.Int,
  name: Schema.String
})

export const fetchUser = (id: number) =>
  Effect.gen(function*() {
    const client = yield* HttpClient.HttpClient

    return yield* client.get(`https://api.example.com/users/${id}`).pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(UserSchema))
    )
  }).pipe(
    // Provide the FetchHttpClient layer to supply the HttpClient service
    Effect.provide(FetchHttpClient.layer)
  )
```

### Configuring Client Pipelines

Use client combinators to configure base URLs, authentication headers, retry policies, and status filters once across your API client:

```ts
import { Context, Effect, flow, Layer, Schedule } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/unstable/http"

export class ApiClient extends Context.Service<ApiClient, HttpClient.HttpClient>()("app/ApiClient") {
  static readonly layer = Layer.effect(
    ApiClient,
    Effect.gen(function*() {
      const baseClient = yield* HttpClient.HttpClient

      // Configure base pipeline
      return baseClient.pipe(
        // Prepend base URL to all request paths
        HttpClient.mapRequest(HttpClientRequest.prependUrl("https://api.example.com/v1")),

        // Attach default headers / authentication token
        HttpClient.mapRequest(HttpClientRequest.bearerToken("dev-secret-token")),

        // Enforce 2xx status codes (fails with ResponseError for non-2xx statuses)
        HttpClient.filterStatusOk,

        // Retry transient network failures (5xx, network drops) with exponential backoff
        HttpClient.retryTransient({
          schedule: Schedule.exponential(100),
          times: 3
        }),

        // Automatically follow 3xx redirects
        HttpClient.followRedirects()
      )
    })
  ).pipe(
    Layer.provide(FetchHttpClient.layer)
  )
}
```

---

## 3. Request Construction (`HttpClientRequest`)

### HTTP Verbs and Helper Functions

```ts
import { HttpClient, HttpClientRequest } from "effect/unstable/http"

// HTTP verb constructors
HttpClient.get("/users")
HttpClient.post("/users")
HttpClient.patch("/users/1")
HttpClient.put("/users/1")
HttpClient.del("/users/1")
HttpClient.head("/users")
```

### Passing Headers and Query Parameters

```ts
import { HttpClientRequest } from "effect/unstable/http"

// Headers
const reqWithHeaders = HttpClientRequest.get("/users").pipe(
  HttpClientRequest.setHeader("X-Custom-Header", "my-value"),
  HttpClientRequest.bearerToken("token-123"),
  HttpClientRequest.acceptJson
)

// Query Parameters
const reqWithQueryParams = HttpClientRequest.get("/users").pipe(
  HttpClientRequest.setUrlParam("page", "1"),
  HttpClientRequest.setUrlParams({ limit: "20", sort: "desc" })
)
```

### Passing Request Bodies

Use `HttpClientRequest.schemaBodyJson` to validate and encode request payloads using Schema before sending:

```ts
import { Effect, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/unstable/http"

const CreateUserPayload = Schema.Struct({
  name: Schema.String,
  email: Schema.String
})

export const createUser = (payload: typeof CreateUserPayload.Type) =>
  Effect.gen(function*() {
    const client = yield* HttpClient.HttpClient

    // Build request with Schema-validated JSON body
    const request = yield* HttpClientRequest.post("/users").pipe(
      HttpClientRequest.schemaBodyJson(CreateUserPayload)(payload)
    )

    // Execute request
    return yield* client.execute(request)
  })
```

Other body types:
```ts
import { HttpBody, HttpClientRequest } from "effect/unstable/http"

// Unvalidated JSON body
HttpClientRequest.post("/data").pipe(HttpClientRequest.bodyJson({ key: "value" }))

// Form Data / Multipart
const formData = new FormData()
formData.append("file", new Blob(["content"]), "test.txt")
HttpClientRequest.post("/upload").pipe(HttpClientRequest.bodyFormData(formData))

// URL Encoded Form Params
HttpClientRequest.post("/login").pipe(
  HttpClientRequest.bodyUrlParams({ username: "alice", password: "secret" })
)
```

---

## 4. Response Handling and Schema Decoding

### Decoding JSON Responses with Schema

Always decode untrusted JSON response bodies into type-safe domain models using `HttpClientResponse.schemaBodyJson`:

```ts
import { Effect, Schema } from "effect"
import { HttpClient, HttpClientResponse } from "effect/unstable/http"

const Todo = Schema.Struct({
  id: Schema.Int,
  title: Schema.String,
  completed: Schema.Boolean
})

export const getTodo = (id: number) =>
  Effect.gen(function*() {
    const client = yield* HttpClient.HttpClient

    const todo: typeof Todo.Type = yield* client.get(`/todos/${id}`).pipe(
      // Fails with ResponseError if status != 200, or ParseError if body doesn't match Schema
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Todo))
    )

    return todo
  })
```

### Non-Schema Response Helpers

```ts
import { Effect, Stream } from "effect"
import { HttpClient, HttpClientResponse } from "effect/unstable/http"

// Raw JSON
const rawJson = yield* client.get("/data").pipe(Effect.flatMap((res) => res.json))

// Plain Text
const text = yield* client.get("/text").pipe(Effect.flatMap((res) => res.text))

// Streaming Response Body
const textStream = yield* client.get("/stream").pipe(
  Effect.map((res) => res.stream),
  Stream.unwrap,
  Stream.decodeText(),
  Stream.mkString
)
```

---

## 5. Error Handling and Resilience Patterns

### Catching `HttpClientError` Types

`HttpClient` operations produce typed `HttpClientError` values:
- `RequestError`: Failed during request construction, URL resolution, or body serialization.
- `ResponseError`: Non-2xx status code returned (when using `filterStatusOk`), or network transport failure.

```ts
import { Effect, Schema } from "effect"
import { HttpClient, HttpClientResponse } from "effect/unstable/http"

export class UserFetchError extends Schema.TaggedError<UserFetchError>()("UserFetchError", {
  message: Schema.String
}) {}

export const safeFetchUser = (id: number) =>
  Effect.gen(function*() {
    const client = yield* HttpClient.HttpClient

    return yield* client.get(`/users/${id}`).pipe(
      HttpClientResponse.filterStatusOk,
      Effect.flatMap(HttpClientResponse.schemaBodyJson(UserSchema))
    )
  }).pipe(
    // Catch client errors and map to domain error
    Effect.catchTags({
      RequestError: (err) =>
        Effect.fail(new UserFetchError({ message: `Request failed: ${err.message}` })),
      ResponseError: (err) =>
        Effect.fail(new UserFetchError({ message: `HTTP ${err.response.status}: ${err.message}` })),
      ParseError: (err) =>
        Effect.fail(new UserFetchError({ message: `Invalid response schema: ${err.message}` }))
    })
  )
```

### Retrying Transient Failures

Use `HttpClient.retryTransient` to automatically retry network drops or 5xx server errors:

```ts
import { Schedule } from "effect"
import { HttpClient } from "effect/unstable/http"

// Client that retries transient 5xx / network errors up to 3 times with exponential delay
const resilientClient = baseClient.pipe(
  HttpClient.retryTransient({
    schedule: Schedule.exponential(100),
    times: 3
  })
)
```

---

## 6. What to Avoid (Anti-Patterns)

> [!CAUTION]
> Avoid the following anti-patterns when writing client-side HTTP fetching code in this project.

| Anti-Pattern (DO NOT USE) | Correct Pattern (USE THIS) | Rationale |
| --- | --- | --- |
| Using native `fetch()` or `axios` directly | `yield* HttpClient.HttpClient` | `fetch` bypasses Effect's tracing, dependency management, typed error channel, and test layers. |
| Importing from `@repos/` | Import from `"effect/unstable/http"` or `"effect"` | `@repos/` is read-only reference material. |
| Ignoring HTTP status codes (accepting 4xx/5xx as success) | `HttpClient.filterStatusOk` or `HttpClientResponse.filterStatusOk` | Ensures non-2xx responses trigger the error channel instead of silently passing invalid data. |
| Parsing response JSON with `res.json` without Schema validation | `Effect.flatMap(HttpClientResponse.schemaBodyJson(Schema))` | Untrusted external API responses must be validated against a Schema at the boundary. |
| Constructing URLs with string interpolation without `prependUrl` / `setUrlParam` | `HttpClientRequest.prependUrl` & `HttpClientRequest.setUrlParams` | Guarantees correct URL encoding, escaping, and base path joining. |
| Forgetting to provide a platform client layer | `Effect.provide(FetchHttpClient.layer)` | `HttpClient` is a service tag that requires a concrete platform layer at run time. |

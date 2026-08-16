# Server-Side Effect HTTP API Guidelines and Code Patterns

This guide outlines the essential patterns, rules, and best practices for writing **server-side HTTP API code** in this project, based on the Effect HTTP & Platform modules in `@repos/effect`.

All AI agents and developers working on server-side APIs in this project MUST adhere to these patterns.

> [!NOTE]
> This guide focuses **strictly on server-side HTTP APIs** (routing, endpoint definitions, request validation, response generation, error handling, and server layers). Client-side HTTP fetching or client generation code is completely omitted.

---

## 1. Import Rules and Package Dependencies

- **Always import from standard packages**:
  ```ts
  // High-level schema-first HTTP API modules
  import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema, HttpApiScalar } from "effect/unstable/httpapi"

  // Lower-level router and request/response modules
  import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/unstable/http"

  // Server runtime platform layer (Node, Bun, etc.)
  import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"

  // Core Effect utilities
  import { Effect, Layer, Schema } from "effect"
  ```
- **DO NOT import from `@repos/`**:
  Files under `@repos/` are vendored read-only reference material. Application code must import directly from standard `"effect"` and `@effect/platform` dependencies.

---

## 2. Core Architectural Philosophy

Effect HTTP applications are split into distinct concerns:

1. **API Specifications (`HttpApi`)**: Schema-first contract declaring endpoints, paths, request payloads, response shapes, and error status codes. Must remain decoupled from server business logic.
2. **Handlers (`HttpApiBuilder.group`)**: Effectful functions implementing the business logic for each defined endpoint.
3. **Server Layer (`HttpRouter.serve`)**: Runtime server composition providing database layers, middleware, OpenAPI documentation, and platform HTTP server listeners.

---

## 3. High-Level Schema-First Server API (`HttpApi`)

### Defining Endpoints and Groups

Use `HttpApiGroup` to group related routes, and `HttpApiEndpoint` to define individual routes:

```ts
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema } from "effect/unstable/httpapi"

// Define custom domain schema
export const User = Schema.Struct({
  id: Schema.Int,
  name: Schema.String,
  email: Schema.String
})

export class UserNotFound extends Schema.TaggedError<UserNotFound>()("UserNotFound", {
  userId: Schema.Int
}) {}

// Define group
export const UsersApiGroup = HttpApiGroup.make("users")
  .add(
    // GET /users (with optional query parameter)
    HttpApiEndpoint.get("list", "/", {
      query: {
        search: Schema.optional(Schema.String)
      },
      success: Schema.Array(User)
    }),

    // GET /users/:id (with path parameter & custom status code error)
    HttpApiEndpoint.get("getById", "/:id", {
      params: {
        id: Schema.FiniteFromString
      },
      success: User,
      error: UserNotFound.pipe(HttpApiSchema.status(404))
    }),

    // POST /users (with JSON request body)
    HttpApiEndpoint.post("create", "/", {
      payload: Schema.Struct({
        name: Schema.String,
        email: Schema.String
      }),
      success: User,
      error: HttpApiError.BadRequest
    })
  )
  .prefix("/users")
```

### Assembling the Root `HttpApi`

Combine groups into a top-level `HttpApi` specification:

```ts
import { HttpApi, OpenApi } from "effect/unstable/httpapi"
import { UsersApiGroup } from "./UsersApiGroup.ts"

export class AppApi extends HttpApi.make("AppApi")
  .add(UsersApiGroup)
  .annotateMerge(
    OpenApi.annotations({
      title: "User Management API",
      version: "1.0.0"
    })
  )
{}
```

### Implementing Group Handlers

Implement endpoint handlers using `HttpApiBuilder.group`:

```ts
import { Effect, Layer } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { AppApi } from "./AppApi.ts"
import { UserNotFound } from "./UsersApiGroup.ts"

// Define handlers layer
export const UsersApiHandlers = HttpApiBuilder.group(
  AppApi,
  "users",
  Effect.fn(function*(handlers) {
    return handlers.handleAll({
      list: ({ query }) =>
        Effect.succeed([
          { id: 1, name: "Alice", email: "alice@example.com" }
        ]),

      getById: ({ params }) =>
        params.id === 404
          ? Effect.fail(new UserNotFound({ userId: params.id }))
          : Effect.succeed({ id: params.id, name: "Alice", email: "alice@example.com" }),

      create: ({ payload }) =>
        Effect.succeed({ id: 100, name: payload.name, email: payload.email })
    })
  })
)
```

### Launching the HTTP Server

Wire all layers into a complete server using `HttpApiBuilder.layer` and `HttpRouter.serve`:

```ts
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"
import { Layer } from "effect"
import { HttpRouter } from "effect/unstable/http"
import { HttpApiBuilder, HttpApiScalar } from "effect/unstable/httpapi"
import { createServer } from "node:http"
import { AppApi } from "./AppApi.ts"
import { UsersApiHandlers } from "./UsersApiHandlers.ts"

// Combine API routes and Scalar documentation
const ApiRoutes = HttpApiBuilder.layer(AppApi).pipe(
  Layer.provide(UsersApiHandlers),
  Layer.provide(HttpApiScalar.layer(AppApi, { path: "/docs" }))
)

// Server Layer
const ServerLayer = HttpRouter.serve(ApiRoutes).pipe(
  Layer.provide(NodeHttpServer.layer(createServer, { port: 3000 }))
)

// Run process entrypoint
Layer.launch(ServerLayer).pipe(NodeRuntime.runMain)
```

---

## 4. Lower-Level Router & Request/Response Patterns (`HttpRouter`)

When building lightweight routes or custom endpoints without `HttpApi`, use `HttpRouter` directly.

### Defining Routes with `HttpRouter`

```ts
import { Effect, Layer, Schema } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/unstable/http"

const IdParams = Schema.Struct({
  id: Schema.FiniteFromString
})

const UserSchema = Schema.Struct({
  id: Schema.Number,
  name: Schema.String
})

// Create router and add routes
export const Router = HttpRouter.empty.pipe(
  HttpRouter.get(
    "/users/:id",
    Effect.gen(function*() {
      // Decode path parameters using Schema
      const { id } = yield* HttpRouter.schemaParams(IdParams)
      return yield* HttpServerResponse.json({ id, name: "Alice" })
    })
  ),

  HttpRouter.post(
    "/users",
    Effect.gen(function*() {
      // Decode JSON body using Schema
      const body = yield* HttpServerRequest.schemaBodyJson(UserSchema)
      return yield* HttpServerResponse.json(body, { status: 201 })
    })
  )
)
```

### Response Construction (`HttpServerResponse`)

Always construct HTTP responses using `HttpServerResponse` combinators:

```ts
import { HttpServerResponse } from "effect/unstable/http"

// Standard JSON response
HttpServerResponse.json({ success: true }, { status: 200 })

// Plain text / HTML responses
HttpServerResponse.text("Hello World")
HttpServerResponse.html("<h1>Title</h1>")

// Empty / No Content (204)
HttpServerResponse.empty({ status: 204 })

// Custom Headers & Cookies
HttpServerResponse.json({ ok: true }).pipe(
  HttpServerResponse.setHeader("X-Custom-Header", "value"),
  HttpServerResponse.setCookie("session_id", "abc12345", { httpOnly: true, secure: true })
)

// File response
HttpServerResponse.file("/path/to/file.pdf")
```

### Request Decoding Helpers

Never parse raw request streams manually. Use `HttpServerRequest` schema helpers:

```ts
import { Schema } from "effect"
import { HttpServerRequest } from "effect/unstable/http"

// 1. JSON Request Body
const body = yield* HttpServerRequest.schemaBodyJson(
  Schema.Struct({ name: Schema.String })
)

// 2. Form Data / Multipart Request Body
const form = yield* HttpServerRequest.schemaBodyForm(
  Schema.Struct({ username: Schema.String })
)

// 3. Headers
const headers = yield* HttpServerRequest.schemaHeaders(
  Schema.Struct({ authorization: Schema.String })
)
```

---

## 5. Server-Side Error Handling Patterns

### Custom Tagged Errors with HTTP Status Mapping

Define domain errors using `Schema.TaggedError` and attach HTTP status annotations using `HttpApiSchema.status`:

```ts
import { Schema } from "effect"
import { HttpApiSchema } from "effect/unstable/httpapi"

export class UserNotFoundError extends Schema.TaggedError<UserNotFoundError>()("UserNotFoundError", {
  userId: Schema.Int
}) {}

export class UnauthorizedError extends Schema.TaggedError<UnauthorizedError>()("UnauthorizedError", {
  reason: Schema.String
}) {}

// Map error to HTTP status code in endpoint definition
HttpApiEndpoint.get("getById", "/:id", {
  params: { id: Schema.FiniteFromString },
  success: User,
  error: [
    UserNotFoundError.pipe(HttpApiSchema.status(404)),
    UnauthorizedError.pipe(HttpApiSchema.status(401))
  ]
})
```

### Using Built-in `HttpApiError`

For standard HTTP errors, use pre-built `HttpApiError` schemas:

```ts
import { HttpApiError } from "effect/unstable/httpapi"

// Available pre-built errors:
HttpApiError.BadRequest           // 400 Bad Request
HttpApiError.Unauthorized         // 401 Unauthorized
HttpApiError.Forbidden            // 403 Forbidden
HttpApiError.NotFound             // 404 Not Found
HttpApiError.RequestTimeout       // 408 Request Timeout
HttpApiError.Conflict             // 409 Conflict
HttpApiError.InternalServerError  // 500 Internal Server Error
```

### Handling Errors in Router Handlers

When using lower-level `HttpRouter`, catch errors and map them to appropriate `HttpServerResponse` objects:

```ts
import { Effect } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/unstable/http"

const handler = Effect.gen(function*() {
  const user = yield* fetchUser(123)
  return yield* HttpServerResponse.json(user)
}).pipe(
  Effect.catchTag("UserNotFoundError", (err) =>
    HttpServerResponse.json({ error: `User ${err.userId} not found` }, { status: 404 })
  ),
  Effect.catchAll((err) =>
    HttpServerResponse.json({ error: "Internal Server Error" }, { status: 500 })
  )
)
```

---

## 6. What to Avoid (Anti-Patterns)

> [!CAUTION]
> Avoid the following anti-patterns when writing server-side HTTP API code in this project.

| Anti-Pattern (DO NOT USE) | Correct Pattern (USE THIS) | Rationale |
| --- | --- | --- |
| Importing from `@repos/` | Import from `"effect/unstable/httpapi"`, `"effect/unstable/http"`, or `@effect/platform-node` | `@repos/` is read-only reference material. |
| Including client-side fetching or client generator code in server files | Keep server-side API handlers and platform layers in dedicated server modules | Client code must be isolated from server implementation bundles. |
| Returning raw JSON objects directly from router handlers without `HttpServerResponse.json` | `yield* HttpServerResponse.json(data)` | Raw JavaScript objects are not valid `HttpServerResponse` values. |
| Manual JSON parsing of request body (`JSON.parse`) | `yield* HttpServerRequest.schemaBodyJson(Schema)` | Automatic type validation, error reporting, and stream handling. |
| Manual string parsing of path/query parameters | `HttpRouter.schemaParams(Schema)` or `HttpApiEndpoint` parameters | Ensures parameters are validated and converted safely. |
| Hardcoding status codes inside `HttpApiBuilder.group` handlers | Attach `HttpApiSchema.status(code)` to `error` schema in `HttpApiEndpoint` | Keeps HTTP contract explicit in the API specification. |
| Swallowing defective errors silently | Allow unexpected errors to defect or convert via `Effect.orDie` / `Effect.catchAll` to HTTP 500 | Prevents silent failures and ensures telemetry/logging catches unhandled bugs. |

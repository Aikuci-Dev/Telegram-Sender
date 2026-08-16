# Model Context Protocol (MCP) Client Guidelines and Code Patterns

This guide outlines the essential patterns, rules, and best practices for building **MCP Clients** in this project, based on the `effect/unstable/ai` and `effect/unstable/http` modules in `@repos/effect`.

All AI agents and developers building MCP client connections in this project MUST adhere to these patterns.

---

## 1. Import Rules and Package Dependencies

- **Always import from standard packages**:
  ```ts
  // Effect MCP & AI modules
  import { McpProtocol, McpSchema } from "effect/unstable/ai"

  // Effect HTTP client modules
  import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/unstable/http"

  // Core Effect utilities & Scope
  import { Effect, Layer, Ref, Scope, Schema } from "effect"
  ```
- **DO NOT import from `@repos/`**:
  Files under `@repos/` are vendored read-only reference material. Application code must import directly from standard `"effect"` package dependencies.

---

## 2. Client Session Initialization and Transport Management

### HTTP Transport Session Management

When connecting to an MCP server over HTTP, maintain protocol headers (`Mcp-Protocol-Version` and `Mcp-Session-Id`) across request calls using `HttpClient.mapRequest`:

```ts
import { Effect, Ref, Scope } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/unstable/http"
import { McpProtocol } from "effect/unstable/ai"

export const makeMcpHttpClient = (serverUrl: string) =>
  Effect.gen(function*() {
    const baseClient = yield* HttpClient.HttpClient
    const sessionIdRef = yield* Ref.make<string | null>(null)
    const protocolVersion = McpProtocol.v2025_06_18.version

    // Configured client that automatically manages MCP headers
    const mcpClient = baseClient.pipe(
      HttpClient.mapRequest(
        Effect.fn(function*(req) {
          let updated = req.pipe(
            HttpClientRequest.setHeader("Mcp-Protocol-Version", protocolVersion),
            HttpClientRequest.acceptJson
          )
          const currentSessionId = yield* Ref.get(sessionIdRef)
          if (currentSessionId !== null) {
            updated = updated.pipe(HttpClientRequest.setHeader("Mcp-Session-Id", currentSessionId))
          }
          return updated
        })
      )
    )

    // Helper to capture and update session ID header from server responses
    const updateSessionFromResponse = (response: HttpClientResponse.HttpClientResponse) =>
      Effect.gen(function*() {
        const newSessionId = response.headers["mcp-session-id"]
        if (newSessionId) {
          yield* Ref.set(sessionIdRef, newSessionId)
        }
      })

    return {
      mcpClient,
      serverUrl,
      updateSessionFromResponse
    } as const
  })
```

### Protocol Handshake (`initialize`)

Before sending tool or resource RPCs, perform the mandatory MCP `initialize` handshake:

```ts
import { Effect, Schema } from "effect"
import { HttpClientResponse } from "effect/unstable/http"

export const initializeMcpSession = (session: Effect.Success<ReturnType<typeof makeMcpHttpClient>>) =>
  Effect.gen(function*() {
    const payload = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: {
          name: "MyProjectMCPClient",
          version: "1.0.0"
        }
      }
    }

    const response = yield* HttpClientRequest.post(session.serverUrl).pipe(
      HttpClientRequest.jsonBody(payload),
      Effect.flatMap(session.mcpClient.execute),
      HttpClientResponse.filterStatusOk
    )

    // Capture Mcp-Session-Id header from initialization response
    yield* session.updateSessionFromResponse(response)

    const responseBody = yield* response.json
    return responseBody
  })
```

---

## 3. Tool Discovery and Remote Tool Invocation

### Discovering Remote Tools (`tools/list`)

Request available tools from the server using the `tools/list` RPC method:

```ts
import { Effect } from "effect"
import { HttpClientRequest, HttpClientResponse } from "effect/unstable/http"

export const listRemoteTools = (session: Effect.Success<ReturnType<typeof makeMcpHttpClient>>) =>
  Effect.gen(function*() {
    const payload = {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {}
    }

    const response = yield* HttpClientRequest.post(session.serverUrl).pipe(
      HttpClientRequest.jsonBody(payload),
      Effect.flatMap(session.mcpClient.execute),
      HttpClientResponse.filterStatusOk
    )

    return yield* response.json
  })
```

### Invoking Remote Tools (`tools/call`) with Schema Validation

Invoke remote tools and decode the resulting content blocks using Effect `Schema`:

```ts
import { Effect, Schema } from "effect"
import { HttpClientRequest, HttpClientResponse } from "effect/unstable/http"

// Define schema for expected tool output content
export const GreetToolOutput = Schema.Struct({
  result: Schema.String
})

export const invokeRemoteTool = (
  session: Effect.Success<ReturnType<typeof makeMcpHttpClient>>,
  toolName: string,
  args: Record<string, unknown>
) =>
  Effect.gen(function*() {
    const payload = {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: toolName,
        arguments: args
      }
    }

    const response = yield* HttpClientRequest.post(session.serverUrl).pipe(
      HttpClientRequest.jsonBody(payload),
      Effect.flatMap(session.mcpClient.execute),
      HttpClientResponse.filterStatusOk
    )

    const rawJson = yield* response.json

    // Safely decode untrusted response using Schema
    const validatedResult = yield* Schema.decodeUnknownEffect(
      Schema.Struct({
        result: Schema.Struct({
          content: Schema.Array(
            Schema.Struct({
              type: Schema.Literal("text"),
              text: Schema.String
            })
          )
        })
      })
    )(rawJson)

    return validatedResult.result.content
  })
```

---

## 4. Resource Discovery and Content Reading

### Discovering and Reading Resources (`resources/read`)

```ts
import { Effect } from "effect"
import { HttpClientRequest, HttpClientResponse } from "effect/unstable/http"

export const readRemoteResource = (
  session: Effect.Success<ReturnType<typeof makeMcpHttpClient>>,
  uri: string
) =>
  Effect.gen(function*() {
    const payload = {
      jsonrpc: "2.0",
      id: 4,
      method: "resources/read",
      params: { uri }
    }

    const response = yield* HttpClientRequest.post(session.serverUrl).pipe(
      HttpClientRequest.jsonBody(payload),
      Effect.flatMap(session.mcpClient.execute),
      HttpClientResponse.filterStatusOk
    )

    return yield* response.json
  })
```

---

## 5. Session Scoping and Lifecycle Cleanup

Use Effect `Scope` and finalizers (`Effect.addFinalizer`) to ensure client sessions and background transports are cleanly terminated upon fiber interruption or application exit:

```ts
import { Effect, Scope } from "effect"
import { FetchHttpClient } from "effect/unstable/http"

export const runScopedMcpClient = (serverUrl: string) =>
  Effect.gen(function*() {
    // Acquire MCP client session inside Scope
    const session = yield* makeMcpHttpClient(serverUrl)

    // Register cleanup finalizer
    yield* Effect.addFinalizer(() =>
      Effect.logInfo("Closing MCP client connection session...")
    )

    // Perform handshake
    yield* initializeMcpSession(session)

    // Discover tools
    const tools = yield* listRemoteTools(session)
    yield* Effect.logInfo(`Discovered ${tools.result.tools.length} remote tools.`)

    return session
  }).pipe(
    Effect.scoped,
    Effect.provide(FetchHttpClient.layer)
  )
```

---

## 6. What to Avoid (Anti-Patterns)

> [!CAUTION]
> Avoid the following anti-patterns when building MCP clients in this project.

| Anti-Pattern (DO NOT USE) | Correct Pattern (USE THIS) | Rationale |
| --- | --- | --- |
| Using native `fetch()` without session header tracking | Use `HttpClient` with `Mcp-Session-Id` header ref management | Missing `Mcp-Session-Id` header on subsequent HTTP requests breaks session continuity on the MCP server. |
| Importing from `@repos/` | Import from `"effect/unstable/ai"`, `"effect/unstable/http"`, or `"effect"` | `@repos/` is read-only reference material. |
| Skipping Schema validation on tool results | `Schema.decodeUnknownEffect(Schema)(toolOutput)` | Tool output content blocks must be parsed and validated before being passed to LLMs or domain handlers. |
| Omitting the `initialize` handshake call | Call `initialize` RPC before invoking `tools/call` or `resources/read` | MCP protocol requires capability and protocol version negotiation prior to executing requests. |
| Leaving client sessions unscoped without finalizers | Use `Effect.scoped` & `Effect.addFinalizer` | Prevents connection leaks, unhandled background fiber leaks, and orphaned stdio subprocesses. |

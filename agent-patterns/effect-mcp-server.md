# Model Context Protocol (MCP) Server Guidelines and Code Patterns

This guide outlines the essential patterns, rules, and best practices for building **MCP Servers** in this project, based on the `effect/unstable/ai` modules in `@repos/effect`.

All AI agents and developers building MCP servers in this project MUST adhere to these patterns.

---

## 1. Import Rules and Package Dependencies

- **Always import from standard packages**:
  ```ts
  // Effect MCP & AI modules
  import { McpProtocol, McpSchema, McpServer, Tool, Toolkit } from "effect/unstable/ai"

  // Node runtime & platform services
  import { NodeRuntime, NodeStdio } from "@effect/platform-node"

  // Core Effect utilities, Schema, and Logging
  import { Effect, Layer, Logger, Schema } from "effect"
  ```
- **DO NOT import from `@repos/`**:
  Files under `@repos/` are vendored read-only reference material. Application code must import directly from standard `"effect"` and `@effect/platform` package dependencies.

---

## 2. Server Architecture Overview

An Effect MCP server consists of three core components:

1. **Resources (`McpServer.resource`)**: Readable files or dynamic templates accessible to MCP clients.
2. **Prompts (`McpServer.prompt`)**: Reusable LLM instruction templates with parameter completion logic.
3. **Toolkits (`Toolkit`, `McpServer.toolkit`)**: Declarative tool definitions bound to execution layers.

These layers are combined with `Layer.mergeAll` and provided with a transport layer (`McpServer.layerStdio` or `McpServer.layerHttp`).

---

## 3. Tools and Toolkits (`Tool`, `Toolkit`)

### Defining Tools

Define tool contracts specifying parameter schemas and expected success schemas using `Tool.make`:

```ts
import { Schema } from "effect"
import { Tool } from "effect/unstable/ai"

export const GreetTool = Tool.make("GreetTool", {
  description: "Generate a personalized greeting message",
  parameters: Schema.Struct({
    name: Schema.String,
    style: Schema.Union([Schema.Literal("formal"), Schema.Literal("casual")])
  }),
  success: Schema.String
})

export const CalculatorTool = Tool.make("CalculatorTool", {
  description: "Perform basic arithmetic calculations",
  parameters: Schema.Struct({
    operation: Schema.Union([
      Schema.Literal("add"),
      Schema.Literal("subtract"),
      Schema.Literal("multiply"),
      Schema.Literal("divide")
    ]),
    a: Schema.Number,
    b: Schema.Number
  }),
  success: Schema.Number
})
```

### Grouping and Implementing Toolkits

Group tools into a `Toolkit`, declare the server toolkit layer via `McpServer.toolkit`, and bind implementations using `MyToolkit.toLayer`:

```ts
import { Effect, Layer } from "effect"
import { McpServer, Toolkit } from "effect/unstable/ai"
import { CalculatorTool, GreetTool } from "./tools.ts"

// 1. Group tools into a Toolkit
export const MyToolkit = Toolkit.make(GreetTool, CalculatorTool)

// 2. Build Toolkit Layer with concrete implementations
export const ToolkitLayer = McpServer.toolkit(MyToolkit).pipe(
  Layer.provideMerge(
    MyToolkit.toLayer({
      GreetTool: ({ name, style }) => {
        const message = style === "formal"
          ? `Good day, ${name}. Welcome!`
          : `Hey ${name}! What's up?`
        return Effect.succeed(message)
      },

      CalculatorTool: ({ operation, a, b }) => {
        switch (operation) {
          case "add": return Effect.succeed(a + b)
          case "subtract": return Effect.succeed(a - b)
          case "multiply": return Effect.succeed(a * b)
          case "divide": return b === 0
            ? Effect.fail(new Error("Cannot divide by zero"))
            : Effect.succeed(a / b)
        }
      }
    })
  )
)
```

---

## 4. Resources and Resource Templates

### Static Resources

Define static resources using `McpServer.resource`:

```ts
import { Effect } from "effect"
import { McpServer } from "effect/unstable/ai"

export const ReadmeResource = McpServer.resource({
  uri: "file:///README.md",
  name: "README",
  description: "Project documentation file",
  mimeType: "text/markdown",
  content: Effect.succeed("# MCP Server Demo\n\nThis is a demo MCP server built with Effect.")
})
```

### Parameterized Resource Templates

Define dynamic, template-based resources using `McpSchema.param` and template literals:

```ts
import { Effect, Schema } from "effect"
import { McpSchema, McpServer } from "effect/unstable/ai"

// Define URI parameter schema
const idParam = McpSchema.param("id", Schema.NumberFromString)

// Parameterized resource template
export const UserResource = McpServer.resource`file://users/${idParam}.json`({
  name: "User Data",
  description: "Retrieve user information by numeric ID",
  completion: {
    // Provide auto-completion suggestions for the id parameter
    id: (_query: string) => Effect.succeed([1, 2, 3, 4, 5])
  },
  content: Effect.fn(function*(_uri, id) {
    // Handler receives decoded id parameter
    return JSON.stringify({
      id,
      name: `User ${id}`,
      email: `user${id}@example.com`
    }, null, 2)
  }),
  mimeType: "application/json"
})
```

---

## 5. Prompts and User Elicitation

### Defining Prompts

Define reusable LLM prompt templates with parameters and auto-completion using `McpServer.prompt`:

```ts
import { Effect, Schema } from "effect"
import { McpServer } from "effect/unstable/ai"

export const AnalysisPrompt = McpServer.prompt({
  name: "Analyze Data",
  description: "Analyze dataset and generate structured insights",
  parameters: {
    dataType: Schema.String,
    focus: Schema.Union([Schema.Literal("summary"), Schema.Literal("details")])
  },
  completion: {
    dataType: () => Effect.succeed(["sales", "users", "metrics"]),
    focus: () => Effect.succeed(["summary" as const, "details" as const])
  },
  content: ({ dataType, focus }) =>
    Effect.succeed(`Please analyze the ${dataType} dataset with a focus on ${focus}. Use available tools to gather information.`)
})
```

### Interactive User Elicitation

Request direct user feedback or input during server execution with `McpServer.elicit`:

```ts
import { Effect, Schema } from "effect"
import { McpServer } from "effect/unstable/ai"

export const askConfirmation = McpServer.elicit({
  message: "Do you want to proceed with executing this tool? ('yes' | 'no'):",
  schema: Schema.Struct({
    answer: Schema.Union([Schema.Literal("yes"), Schema.Literal("no")])
  })
}).pipe(
  // Provide fallback if user declines or elicitation fails
  Effect.catchTag("ElicitationDeclined", () => Effect.succeed({ answer: "no" as const }))
)
```

---

## 6. Transports and Runtime Launch

### Stdio Transport (Standard I/O)

> [!CRITICAL]
> When using `McpServer.layerStdio`, all log output MUST be redirected to `stderr` (`Logger.LogToStderr`). Any output to `stdout` corrupts JSON-RPC protocol framing and breaks client communication.

```ts
import { NodeRuntime, NodeStdio } from "@effect/platform-node"
import { Layer, Logger } from "effect"
import { McpProtocol, McpServer } from "effect/unstable/ai"
import { ReadmeResource, UserResource } from "./resources.ts"
import { AnalysisPrompt } from "./prompts.ts"
import { ToolkitLayer } from "./tools.ts"

// 1. Combine all resources, prompts, and toolkit layers
const ServerLayer = Layer.mergeAll(
  ReadmeResource,
  UserResource,
  AnalysisPrompt,
  ToolkitLayer
).pipe(
  // 2. Attach Stdio Transport layer
  Layer.provide(
    McpServer.layerStdio({
      name: "Demo MCP Server",
      version: "1.0.0",
      protocols: [McpProtocol.v2025_06_18]
    })
  ),
  // 3. Provide Node Stdio platform layer
  Layer.provide(NodeStdio.layer),
  // 4. Redirect all logger outputs to STDERR to avoid stdout protocol corruption
  Layer.provide(Layer.succeed(Logger.LogToStderr)(true))
)

// 5. Launch MCP Server
Layer.launch(ServerLayer).pipe(NodeRuntime.runMain)
```

### HTTP Transport

For web or containerized environments, swap `McpServer.layerStdio` with `McpServer.layerHttp`:

```ts
import { Layer } from "effect"
import { McpProtocol, McpServer } from "effect/unstable/ai"

const HttpMcpServerLayer = ServerComponents.pipe(
  Layer.provide(
    McpServer.layerHttp({
      name: "HTTP MCP Server",
      version: "1.0.0",
      protocols: [McpProtocol.v2025_06_18]
    })
  )
)
```

---

## 7. What to Avoid (Anti-Patterns)

> [!CAUTION]
> Avoid the following anti-patterns when building MCP servers in this project.

| Anti-Pattern (DO NOT USE) | Correct Pattern (USE THIS) | Rationale |
| --- | --- | --- |
| Writing to `stdout` (`console.log`) during stdio transport | Redirect logs to stderr via `Layer.succeed(Logger.LogToStderr)(true)` | `stdout` is reserved strictly for MCP JSON-RPC protocol messages. Non-protocol stdout breaks transport framing. |
| Importing from `@repos/` | Import from `"effect/unstable/ai"`, `"@effect/platform-node"`, or `"effect"` | `@repos/` is read-only reference material. |
| Writing unvalidated tool parameters without `Tool.make` & `Schema.Struct` | `Tool.make("Name", { parameters: Schema.Struct(...) })` | Ensures inputs are validated before tool handler execution. |
| Hardcoding resource URI parameters without `McpSchema.param` | `McpSchema.param("id", Schema.NumberFromString)` | Ensures path parameters are typed, validated, and completion-enabled. |
| Returning unvalidated raw objects from tool handlers | Match the `success` schema declared in `Tool.make` | Tool outputs are serialized and validated against the tool's declared schema contract. |
| Swallowing unexpected tool errors silently | Use Effect error channels (`Effect.fail`, `Effect.catchTag`) | Preserves structured error reporting to the calling LLM or client application. |

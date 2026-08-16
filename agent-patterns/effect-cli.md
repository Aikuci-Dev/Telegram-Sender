# Command-Line Interface (CLI) Guidelines and Code Patterns

This guide outlines the essential patterns, rules, and best practices for writing **CLI applications** in this project, based on the `effect/unstable/cli` modules in `@repos/effect`.

All AI agents and developers writing command-line applications in this project MUST adhere to these patterns.

---

## 1. Import Rules and Package Dependencies

- **Always import from standard packages**:
  ```ts
  // Effect CLI modules
  import { Argument, Command, Flag, Prompt } from "effect/unstable/cli"

  // Node runtime & platform services
  import { NodeRuntime, NodeServices } from "@effect/platform-node"

  // Core Effect utilities & console
  import { Console, Effect, FileSystem, Option, Path, Schema } from "effect"
  ```
- **NEVER use raw `process.argv` or third-party CLI libraries (`commander`, `yargs`, `meow`)**:
  All CLI applications MUST be written using `effect/unstable/cli`. This guarantees type safety, automatic help doc generation, bash/zsh completions, and seamless Effect environment integration.
- **DO NOT import from `@repos/`**:
  Files under `@repos/` are vendored read-only reference material. Application code must import directly from standard `"effect"` and `@effect/platform` package dependencies.

---

## 2. Defining Commands and Application Structure

### Single Commands

Define a command using `Command.make("name", { flagsAndArgs }, handlerEffectFn)`:

```ts
import { Console, Effect } from "effect"
import { Argument, Command, Flag } from "effect/unstable/cli"

export const hello = Command.make(
  "hello",
  {
    name: Argument.string("name").pipe(
      Argument.withDescription("Name to greet")
    ),
    uppercase: Flag.boolean("uppercase").pipe(
      Flag.withAlias("u"),
      Flag.withDescription("Print name in uppercase")
    )
  },
  Effect.fn(function*({ name, uppercase }) {
    const greeting = uppercase ? name.toUpperCase() : name
    yield* Console.log(`Hello, ${greeting}!`)
  })
).pipe(
  Command.withDescription("Greets a user")
)
```

### Root Commands, Shared Flags, and Subcommands

For complex apps, define a root command with shared flags, attach subcommands via `Command.withSubcommands`, and access shared parent flags inside subcommands:

```ts
import { Console, Effect, Option } from "effect"
import { Argument, Command, Flag } from "effect/unstable/cli"

// Shared flags definition
const workspaceFlag = Flag.string("workspace").pipe(
  Flag.withAlias("w"),
  Flag.withDescription("Target workspace"),
  Flag.withDefault("personal")
)

const verboseFlag = Flag.boolean("verbose").pipe(
  Flag.withAlias("v"),
  Flag.withDescription("Enable verbose output")
)

// Root command with shared flags
export const app = Command.make("app").pipe(
  Command.withSharedFlags({
    workspace: workspaceFlag,
    verbose: verboseFlag
  }),
  Command.withDescription("CLI Application")
)

// Subcommand 1: Create
const createCmd = Command.make(
  "create",
  {
    item: Argument.string("item").pipe(Argument.withDescription("Item name"))
  },
  Effect.fn(function*({ item }) {
    // Access parent root command flags by yielding parent command
    const root = yield* app

    if (root.verbose) {
      yield* Console.log(`[DEBUG] workspace=${root.workspace} action=create`)
    }
    yield* Console.log(`Created item '${item}' in workspace '${root.workspace}'`)
  })
).pipe(
  Command.withDescription("Create an item")
)

// Compose root command with subcommands
export const mainCli = app.pipe(
  Command.withSubcommands([createCmd])
)
```

### Executing the CLI

Wire the composed CLI command to the platform services and run main:

```ts
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect } from "effect"
import { Command } from "effect/unstable/cli"
import { mainCli } from "./cli.ts"

// Launch CLI application
mainCli.pipe(
  Command.run({
    version: "1.0.0"
  }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain
)
```

---

## 3. Arguments, Flags, and Schema Integration

### Flags (`Flag`)

Flags represent named command-line options (`--flag`, `-f`).

```ts
import { Effect, Path, Schema } from "effect"
import { Flag } from "effect/unstable/cli"

// Boolean Flag
Flag.boolean("verbose").pipe(Flag.withAlias("v"))

// String Flag with default
Flag.string("config").pipe(
  Flag.withAlias("c"),
  Flag.withDescription("Path to config file"),
  Flag.withDefault("config.json")
)

// Choice Flag
Flag.choice("env", ["dev", "staging", "prod"]).pipe(
  Flag.withDefault("dev")
)

// File & Directory Flags (validates file system existence)
Flag.file("input-file", { mustExist: true })
Flag.directory("output-dir", { mustExist: true })

// Optional Flag
Flag.string("tag").pipe(Flag.optional) // returns Option<string>

// Effect transformation on Flag
Flag.file("output-path").pipe(
  Flag.mapEffect(Effect.fn(function*(outputPath) {
    const path = yield* Path.Path
    return path.resolve(outputPath)
  }))
)
```

### Arguments (`Argument`)

Arguments represent positional command-line parameters.

```ts
import { Argument } from "effect/unstable/cli"

// Required String Argument
Argument.string("filename")

// File Argument
Argument.file("source-path", { mustExist: true })

// Variadic Arguments (requires at least 1 file)
Argument.file("files", { mustExist: true }).pipe(
  Argument.withDescription("Files to process"),
  Argument.variadic({ min: 1 })
)

// Optional Argument
Argument.string("output").pipe(Argument.optional)
```

### Schema Validation (`withSchema`)

Arguments and Flags parse raw strings. Attach `Schema` using `.withSchema(...)` to enforce domain validation at parse-time before execution handlers run:

```ts
import { Schema } from "effect"
import { Argument, Command, Flag } from "effect/unstable/cli"

// Define custom validated schemas
const Email = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: "Invalid email format" })
  )
)

const PositivePort = Schema.Int.pipe(
  Schema.check(Schema.isBetween({ minimum: 1, maximum: 65535 }))
)

export const serverCmd = Command.make(
  "server",
  {
    // Schema-validated argument (must be non-empty)
    name: Argument.string("name").pipe(
      Argument.withSchema(Schema.NonEmptyString)
    ),
    // Schema-validated flag (must be valid email)
    adminEmail: Flag.string("admin-email").pipe(
      Flag.withSchema(Email)
    ),
    // Schema-validated integer flag (must be valid port)
    port: Flag.integer("port").pipe(
      Flag.withSchema(PositivePort),
      Flag.withDefault(8080)
    )
  },
  Effect.fn(function*({ adminEmail, name, port }) {
    // All parameters are fully typed and validated at this point
  })
)
```

---

## 4. Interactive User Prompts (`Prompt`)

Use `Prompt` for interactive CLI workflows when inputs are not passed as flags:

```ts
import { Console, Effect } from "effect"
import { Command, Prompt } from "effect/unstable/cli"

export const initCmd = Command.make(
  "init",
  {},
  Effect.fn(function*() {
    // Interactive Text Prompt
    const projectName = yield* Prompt.text({
      message: "What is your project name?"
    })

    // Interactive Confirm (Yes/No) Prompt
    const installDeps = yield* Prompt.confirm({
      message: "Do you want to install dependencies now?"
    })

    // Single Choice Prompt
    const template = yield* Prompt.select({
      message: "Select a project template:",
      choices: [
        { title: "TypeScript App", value: "ts-app" },
        { title: "Effect Microservice", value: "effect-service" }
      ]
    })

    // Multi-Select Prompt
    const features = yield* Prompt.multiSelect({
      message: "Select features to enable:",
      choices: [
        { title: "Database (SQL)", value: "sql" },
        { title: "HTTP API", value: "http" },
        { title: "OpenAPI Documentation", value: "openapi" }
      ]
    })

    yield* Console.log(`Initializing '${projectName}' (${template}) with features: ${features.join(", ")}`)
  })
)
```

---

## 5. Error Handling and User Reporting

### Pre-Handler Validation Errors

Parsing errors (invalid flag types, missing required arguments, failing `withSchema` checks) are automatically intercepted by `Command.run` and rendered to stderr with formatted CLI help output.

### Domain Handler Errors

For custom domain errors inside command handlers, map errors cleanly or use `Console.error`:

```ts
import { Console, Effect, Schema } from "effect"
import { Command } from "effect/unstable/cli"

export class DeploymentError extends Schema.TaggedError<DeploymentError>()("DeploymentError", {
  reason: Schema.String
}) {}

export const deploy = Command.make(
  "deploy",
  {},
  Effect.fn(function*() {
    // Fail effectfully with TaggedError
    return yield* new DeploymentError({ reason: "Cluster unreachable" })
  })
).pipe(
  Command.withHandler(
    Effect.catchTag("DeploymentError", (err) =>
      Effect.gen(function*() {
        yield* Console.error(`❌ Deployment failed: ${err.reason}`)
        return yield* Effect.fail(err)
      })
    )
  )
)
```

---

## 6. What to Avoid (Anti-Patterns)

> [!CAUTION]
> Avoid the following anti-patterns when writing CLI applications in this project.

| Anti-Pattern (DO NOT USE) | Correct Pattern (USE THIS) | Rationale |
| --- | --- | --- |
| Reading `process.argv` manually | `Command.make` with `Argument` & `Flag` | Manual parsing loses automatic validation, error formatting, and completion docs. |
| Using third-party CLI libraries (`commander`, `yargs`, `meow`) | `effect/unstable/cli` | Third-party libraries bypass Effect's dependency injection, error channel, and concurrency runtime. |
| Importing from `@repos/` | Import from `"effect/unstable/cli"`, `"@effect/platform-node"`, or `"effect"` | `@repos/` is read-only reference material. |
| Manual string validation inside handler body | `.withSchema(Schema)` on `Argument` / `Flag` | Enforces parse-time validation before the handler function executes. |
| Using native `console.log` directly | `yield* Console.log(...)` or `yield* Effect.log(...)` | `Console.log` integrates cleanly with Effect platform service context and mocking. |
| Hardcoding exit codes with `process.exit(1)` | Return an Effect failure or use `Effect.fail` | Direct process exits disrupt cleanup finalizers and fiber termination. |

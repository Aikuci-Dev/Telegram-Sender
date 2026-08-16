# Effect Schema Guidelines and Code Patterns

This guide outlines the essential patterns, rules, and best practices for writing `Schema` code in this project, based on the **Effect Schema v4** implementation in `@repos/effect`.

All AI agents and developers working on this project MUST adhere to these patterns.

---

## 1. Import Rules and Package Dependencies

- **Always import from `"effect"` or `"effect/schema"`**:
  ```ts
  import { Effect, Schema, SchemaGetter, SchemaTransformation } from "effect"
  ```
- **DO NOT import from `@repos/`**:
  Files under `@repos/` are vendored read-only reference material. Application code must import directly from standard `"effect"` package dependencies.

---

## 2. Common Constructors and Combinators

### Primitives

Built-in schemas for JavaScript primitive types:

```ts
import { Schema } from "effect"

Schema.String     // string
Schema.Number     // number
Schema.Finite     // finite number (excludes Infinity, -Infinity, NaN)
Schema.BigInt     // bigint
Schema.Boolean    // boolean
Schema.Symbol     // symbol
Schema.Undefined  // undefined
Schema.Null       // null
Schema.Void       // void
```

### Literals

- **Single literal**: `Schema.Literal("a")`, `Schema.Literal(12)`, `Schema.Literal(true)`
- **Multiple literals** (MUST pass an array):
  ```ts
  const Color = Schema.Literals(["red", "green", "blue"])
  ```
- **Unique symbol literal**:
  ```ts
  const MySymbol = Schema.UniqueSymbol(Symbol("MySymbol"))
  ```

### Structs and Field Modifiers

A `Struct` describes an object with known keys. Properties are required and readonly by default.

```ts
import { Schema } from "effect"

const UserSchema = Schema.Struct({
  id: Schema.Int,
  name: Schema.String,
  // Key can be absent from the object: { b?: string }
  bio: Schema.optionalKey(Schema.String),
  // Key can be absent OR explicit undefined: { avatar?: string | undefined }
  avatar: Schema.optional(Schema.String),
  // Key is optional and can be null: { website?: string | null }
  website: Schema.optionalKey(Schema.NullOr(Schema.String)),
  // Mutable (writable) field
  counter: Schema.mutableKey(Schema.Number)
})

export type UserType = typeof UserSchema.Type
export type UserEncoded = typeof UserSchema.Encoded
```

### Decoding Defaults

Assign default values when fields are absent or `undefined` during decoding:

| API | Encoded condition | Default value parameter |
| --- | --- | --- |
| `Schema.withDecodingDefault` | key absent or `undefined` | Specified as `Encoded` (input) type |
| `Schema.withDecodingDefaultType` | key absent or `undefined` | Specified as `Type` (decoded) type |
| `Schema.withDecodingDefaultKey` | key absent only | Specified as `Encoded` (input) type |
| `Schema.withDecodingDefaultTypeKey` | key absent only | Specified as `Type` (decoded) type |

```ts
import { Effect, Schema } from "effect"

const ProductSchema = Schema.Struct({
  // Default specified as Encoded string (will be decoded to number 1)
  quantity: Schema.FiniteFromString.pipe(
    Schema.withDecodingDefault(Effect.succeed("1"))
  ),
  // Default specified as Type number directly
  discount: Schema.FiniteFromString.pipe(
    Schema.withDecodingDefaultType(Effect.succeed(0))
  )
})
```

### Tuples, Arrays, Records, Unions

```ts
import { Schema } from "effect"

// Tuple (MUST pass an array)
const Point = Schema.Tuple([Schema.Number, Schema.Number])

// Array & NonEmptyArray
const Tags = Schema.Array(Schema.String)
const NonEmptyTags = Schema.NonEmptyArray(Schema.String)

// Record (key schema, value schema)
const Settings = Schema.Record(Schema.String, Schema.Boolean)

// Union (MUST pass an array)
const Status = Schema.Union([
  Schema.Literal("pending"),
  Schema.Literal("approved"),
  Schema.Literal("rejected")
])
```

### Template Literals

Construct structured string schemas or parse string segments:

```ts
import { Schema } from "effect"

// Matches `${string}@${string}` with constraints
const Email = Schema.TemplateLiteral([
  Schema.String.check(Schema.isMinLength(1)),
  "@",
  Schema.String.check(Schema.isMaxLength(64))
])

// Parses string segments into a tuple: readonly [string, ":", number]
const KeyValue = Schema.TemplateLiteralParser([
  Schema.String.check(Schema.isMinLength(2)),
  ":",
  Schema.Int
])
```

### Checks and Refinements

Constrain schema values using `.check(...)`:

```ts
import { Schema } from "effect"

// String checks
Schema.String.check(Schema.isMinLength(3))
Schema.String.check(Schema.isMaxLength(50))
Schema.String.check(Schema.isPattern(/^[a-z]+$/))
Schema.String.check(Schema.isUUID())
Schema.String.check(Schema.isEmail())

// Number checks
Schema.Number.check(Schema.isInt())
Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
Schema.Number.check(Schema.isGreaterThan(0))

// Custom filter check
const EqualFields = Schema.Struct({
  a: Schema.String,
  b: Schema.String
}).check(
  Schema.makeFilter(({ a, b }) => a === b, { title: "a === b" })
)
```

### Domain Classes, Errors, and Opaque Types

- **`Schema.Class`**: Creates a runtime validator and TypeScript class with prototype methods.
- **`Schema.TaggedClass`**: Convenience over `Class` that adds a discriminating `_tag` field.
- **`Schema.TaggedError`**: Defines custom domain errors that work seamlessly with `Effect.catchTag`.
- **`Schema.Opaque`**: Light-weight nominal type wrapper over a `Struct` without instance/prototype overhead.

```ts
import { Effect, Schema } from "effect"

// Tagged Class for domain models
export class User extends Schema.TaggedClass<User>()("User", {
  id: Schema.Int,
  name: Schema.NonEmptyString,
  email: Schema.String
}) {
  get displayName() {
    return `${this.name} (#${this.id})`
  }
}

// Tagged Error for domain error handling
export class UserNotFoundError extends Schema.TaggedError<UserNotFoundError>()("UserNotFoundError", {
  userId: Schema.Int
}) {}

// Opaque Struct for distinct typing
export class AccountId extends Schema.Opaque<AccountId>()(
  Schema.Struct({ id: Schema.String })
) {}
```

---

## 3. Decoding and Encoding Examples

### Decoding untrusted input

Use `Schema.decodeUnknown*` when processing unknown boundary data (HTTP requests, CLI args, database rows).

```ts
import { Effect, Schema } from "effect"

const Person = Schema.Struct({
  name: Schema.String,
  age: Schema.Int
})

// 1. Effectful Decoding (Recommended inside Effect pipelines)
// Returns Effect<Person, SchemaError, never>
const decodePersonEffect = Schema.decodeUnknownEffect(Person)

const program = Effect.gen(function*() {
  const person = yield* decodePersonEffect({ name: "Alice", age: 30 })
  yield* Effect.logInfo(`Loaded person: ${person.name}`)
})

// 2. Synchronous Decoding (Throws SchemaError on failure)
const personSync = Schema.decodeUnknownSync(Person)({ name: "Bob", age: 25 })

// 3. Exit / Result / Option Decoding
const exitResult = Schema.decodeUnknownExit(Person)(data)   // Exit<Person, SchemaError>
const optionResult = Schema.decodeUnknownOption(Person)(data) // Option<Person>
```

### Encoding typed values

Use `Schema.encode*` to convert typed domain models back into external representations (JSON, wire payloads).

```ts
import { Schema } from "effect"

const DateSchema = Schema.DateFromString // Date -> ISO String

const date = new Date("2026-01-01T00:00:00.000Z")

// Encodes Date instance to string "2026-01-01T00:00:00.000Z"
const encodedString = Schema.encodeSync(DateSchema)(date)
```

### Serialization Codecs

```ts
import { Schema } from "effect"

// 1. JSON String parsing & validation
const UserFromJson = Schema.fromJsonString(
  Schema.Struct({ id: Schema.Int, name: Schema.String })
)
const user = Schema.decodeUnknownSync(UserFromJson)(`{"id": 1, "name": "Alice"}`)

// 2. Base64 & URI Component decoders
const FromBase64Json = Schema.StringFromBase64.pipe(
  Schema.decodeTo(Schema.fromJsonString(Schema.Struct({ key: Schema.String })))
)

// 3. FormData decoding
const FormSchema = Schema.fromFormData(
  Schema.Struct({ username: Schema.String, age: Schema.FiniteFromString })
)
```

---

## 4. Transformation Patterns

Transformations convert values between types during decoding/encoding.

### Built-in Transformations

```ts
import { Schema, SchemaTransformation } from "effect"

// String trimming & case transformation
Schema.String.decode(SchemaTransformation.trim())
Schema.String.decode(SchemaTransformation.toLowerCase())

// Coercions
Schema.FiniteFromString // Encoded: string, Type: number
Schema.DateFromString   // Encoded: string, Type: Date
```

### Explicit `decodeTo` and Custom Transformations

Use `Schema.decodeTo` to connect a source schema to a target schema via a transformation:

```ts
import { Effect, Schema, SchemaIssue, SchemaTransformation } from "effect"

// Transform String input into URL instance (with failure handling)
export const URLFromString = Schema.String.pipe(
  Schema.decodeTo(
    Schema.instanceOf(URL),
    SchemaTransformation.transformOrFail({
      decode: (str, options) =>
        Effect.try({
          try: () => new URL(str),
          catch: () => new SchemaIssue.InvalidValue({ message: "Invalid URL string" }, str, options)
        }),
      encode: (url) => Effect.succeed(url.href)
    })
  )
)
```

### Handling Optional Field Fallbacks with `SchemaGetter`

Custom default or fallback logic for optional properties using `SchemaGetter.transformOptional`:

```ts
import { Option, Predicate, Schema, SchemaGetter } from "effect"

// Treat null or missing fields as default "1"
const FallbackStruct = Schema.Struct({
  quantity: Schema.optional(Schema.NullOr(Schema.String)).pipe(
    Schema.decodeTo(Schema.FiniteFromString, {
      decode: SchemaGetter.transformOptional((opt) =>
        opt.pipe(
          Option.filter(Predicate.isNotNullish),
          Option.orElseSome(() => "1")
        )
      ),
      encode: SchemaGetter.passthrough()
    })
  )
})
```

---

## 5. Error Handling Patterns

### Defining and Catching Tagged Errors

Use `Schema.TaggedError` for domain errors so they can be matched cleanly with `Effect.catchTag` or `Effect.catchTags`.

```ts
import { Effect, Schema } from "effect"

export class UserNotFoundError extends Schema.TaggedError<UserNotFoundError>()("UserNotFoundError", {
  userId: Schema.Int
}) {}

export class UnauthorizedError extends Schema.TaggedError<UnauthorizedError>()("UnauthorizedError", {
  reason: Schema.String
}) {}

const findUser = (id: number): Effect.Effect<User, UserNotFoundError | UnauthorizedError> =>
  Effect.fail(new UserNotFoundError({ userId: id }))

const handledProgram = findUser(42).pipe(
  Effect.catchTags({
    UserNotFoundError: (err) => Effect.succeed(`User ${err.userId} not found`),
    UnauthorizedError: (err) => Effect.succeed(`Denied: ${err.reason}`)
  })
)
```

### Mapping `SchemaError` to Domain Errors

When decoding boundary data inside an Effect workflow, map validation errors into domain errors:

```ts
import { Effect, Schema } from "effect"

export class InvalidPayloadError extends Schema.TaggedError<InvalidPayloadError>()("InvalidPayloadError", {
  message: Schema.String
}) {}

export const parseInput = Effect.fn("parseInput")((raw: unknown) =>
  Schema.decodeUnknownEffect(User)(raw).pipe(
    Effect.mapError((err) => new InvalidPayloadError({ message: err.message }))
  )
)
```

---

## 6. Real Examples Adapted from `@repos/effect`

### Example 1: Discriminated Union with `TaggedClass`

```ts
import { Schema } from "effect"

export class Circle extends Schema.TaggedClass<Circle>()("Circle", {
  radius: Schema.Number.check(Schema.isGreaterThan(0))
}) {}

export class Square extends Schema.TaggedClass<Square>()("Square", {
  side: Schema.Number.check(Schema.isGreaterThan(0))
}) {}

export const Shape = Schema.Union([Circle, Square])

// Decodes { _tag: "Circle", radius: 5 } into Circle instance
const circle = Schema.decodeUnknownSync(Shape)({ _tag: "Circle", radius: 5 })
```

### Example 2: Composing JSON Parsing with Schema Validation

```ts
import { Schema } from "effect"

const ConfigSchema = Schema.fromJsonString(
  Schema.Struct({
    port: Schema.FiniteFromString.pipe(Schema.withDecodingDefault(Effect.succeed("8080"))),
    host: Schema.String.check(Schema.isMinLength(1))
  })
)

const config = Schema.decodeUnknownSync(ConfigSchema)(`{"host": "localhost"}`)
// => { port: 8080, host: "localhost" }
```

---

## 7. What to Avoid (Anti-patterns & Migration Warnings)

> [!CAUTION]
> The following list contains common mistakes and deprecated patterns from Effect Schema v3 that MUST BE AVOIDED in this codebase.

| Anti-Pattern (DO NOT USE) | Correct Pattern (USE THIS) | Rationale |
| --- | --- | --- |
| `Schema.Literal("a", "b")` | `Schema.Literals(["a", "b"])` | Multi-literal signature requires an array in Schema v4. |
| `Schema.Union(A, B)` | `Schema.Union([A, B])` | Union combinator requires an array in Schema v4. |
| `Schema.Tuple(A, B)` | `Schema.Tuple([A, B])` | Tuple combinator requires an array in Schema v4. |
| `Schema.Date` (for string ISO dates) | `Schema.DateFromString` | In v4, `Schema.Date` validates JS `Date` objects. Use `DateFromString` to decode ISO strings. |
| `Schema.filter(predicate)` | `Schema.check(...)` or `.refine(...)` | `.filter` is removed in favor of `.check` / `.refine`. |
| `Schema.decodeUnknownEither` | `Schema.decodeUnknownExit` or `Schema.decodeUnknownResult` | `Either` decoding helpers were renamed to `Exit` or `Result`. |
| `DateFromSelf`, `OptionFromSelf`, etc. | `Schema.Date`, `Schema.Option`, etc. | `*FromSelf` suffixes have been dropped in v4. |
| `Schema.Record({ key, value })` | `Schema.Record(key, value)` | Record positional argument structure changed. |
| `Schema.compose(SchemaB)` | `Schema.decodeTo(SchemaB)` | `compose` was renamed to `decodeTo`. |
| `encodedSchema(s)` / `typeSchema(s)` | `Schema.toEncoded(s)` / `Schema.toType(s)` | Renamed in v4. |
| Manual `if` parsing / type guards | `Schema.decodeUnknownEffect` | Do not write manual parsing routines; leverage `Schema` validation. |
| `import ... from "@repos/effect"` | `import ... from "effect"` | `@repos/` is read-only reference code. Never import from `@repos/` in application code. |

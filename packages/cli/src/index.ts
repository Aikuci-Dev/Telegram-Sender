import { CoreService } from "@telegram-sender/core";
import { Argument, Command } from "effect/unstable/cli";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Console, Effect, Layer } from "effect";

const name = Argument.string("name").pipe(Argument.withDefault("World"));

const greet = Command.make("tg-sender", { name }, ({ name }) =>
  Effect.gen(function* () {
    const core = yield* CoreService;
    yield* Console.log(`Hello, ${name}! (powered by @telegram-sender/cli)`);
    yield* core.logWelcome;
  }),
);

const program = Command.runWith(greet, { version: "1.0.0" })(process.argv.slice(2));

const mainLayer = Layer.merge(CoreService.layer, NodeServices.layer);

// oxlint-disable-next-line effecttsgo/strict-effect-provide
const runnable = program.pipe(Effect.provide(mainLayer));

NodeRuntime.runMain(runnable);

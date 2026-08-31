import { CoreService } from "@telegram-sender/core";
import { Effect } from "effect";

const program = Effect.gen(function* () {
  const core = yield* CoreService;
  yield* core.logWelcome;
});

// oxlint-disable-next-line effecttsgo/strict-effect-provide
const runnable = program.pipe(Effect.provide(CoreService.Default));

Effect.runFork(runnable);

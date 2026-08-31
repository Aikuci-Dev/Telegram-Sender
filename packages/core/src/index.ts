import { Console, Context, Effect, Layer } from "effect";

export class CoreService extends Context.Service<
  CoreService,
  { readonly logWelcome: Effect.Effect<void> }
>()("CoreService") {
  static readonly layer = Layer.effect(
    this,
    Effect.succeed(
      CoreService.of({ logWelcome: Console.log("Hello from Telegram-Sender Core Package!") }),
    ),
  );
}

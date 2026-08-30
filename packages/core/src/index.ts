import { Console, Effect } from "effect";

export class CoreService extends Effect.Service<CoreService>()("CoreService", {
  succeed: {
    logWelcome: Console.log("Hello from Telegram-Sender Core Package!"),
  },
}) {}

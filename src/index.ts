import { Effect, Console } from "effect";

export const program = Console.log("Hello from Telegram-Sender with Effect TS!");

Effect.runFork(program);

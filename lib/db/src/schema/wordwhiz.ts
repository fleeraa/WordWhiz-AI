import { createInsertSchema } from "drizzle-zod";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";

export const playersTable = pgTable(
  "players",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    username: varchar("username", { length: 15 }).notNull().unique(),
    pinHash: text("pin_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
);

export const gamesTable = pgTable(
  "games",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => playersTable.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    difficulty: text("difficulty").notNull(),
    secretWord: text("secret_word").notNull(),
    hints: jsonb("hints").$type<string[]>().notNull(),
    source: text("source").notNull(),
    status: text("status").notNull().default("active"),
    attemptsUsed: integer("attempts_used").notNull().default(0),
    wrongGuesses: integer("wrong_guesses").notNull().default(0),
    cluesUsed: integer("clues_used").notNull().default(0),
    score: integer("score").notNull().default(0),
    won: boolean("won"),
    isPersonalBest: boolean("is_personal_best").notNull().default(false),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (table) => [
    index("games_player_started_idx").on(table.playerId, table.startedAt),
    index("games_score_ended_idx").on(table.score, table.endedAt),
  ],
);

export const guessesTable = pgTable(
  "guesses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => gamesTable.id, { onDelete: "cascade" }),
    guessText: text("guess_text").notNull(),
    isCorrect: boolean("is_correct").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("guesses_game_guess_unique_idx").on(
      table.gameId,
      table.guessText,
    ),
  ],
);

export const aiLogsTable = pgTable(
  "ai_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    type: text("type").notNull(),
    prompt: text("prompt").notNull(),
    rawResponse: text("raw_response").notNull(),
    validationPassed: boolean("validation_passed").notNull(),
    validationNote: text("validation_note").notNull(),
    source: text("source").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("ai_logs_created_idx").on(table.createdAt)],
);

export const insertPlayerSchema = createInsertSchema(playersTable).omit({
  id: true,
  createdAt: true,
});
export const insertGameSchema = createInsertSchema(gamesTable).omit({
  id: true,
  startedAt: true,
  endedAt: true,
});
export const insertGuessSchema = createInsertSchema(guessesTable).omit({
  id: true,
  createdAt: true,
});
export const insertAiLogSchema = createInsertSchema(aiLogsTable).omit({
  id: true,
  createdAt: true,
});

export type InsertPlayer = z.infer<typeof insertPlayerSchema>;
export type Player = typeof playersTable.$inferSelect;
export type InsertGame = z.infer<typeof insertGameSchema>;
export type Game = typeof gamesTable.$inferSelect;
export type InsertGuess = z.infer<typeof insertGuessSchema>;
export type Guess = typeof guessesTable.$inferSelect;
export type InsertAiLog = z.infer<typeof insertAiLogSchema>;
export type AiLog = typeof aiLogsTable.$inferSelect;

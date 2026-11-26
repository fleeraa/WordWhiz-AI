import { Router, type IRouter, type Request } from "express";
import {
  and,
  asc,
  desc,
  eq,
  isNotNull,
  lt,
  ne,
  sql,
} from "drizzle-orm";
import {
  CreatePlayerSessionBody,
  CreatePlayerSessionResponse,
  GetAiLogsResponse,
  GetLeaderboardQueryParams,
  GetLeaderboardResponse,
  GetPlayerSessionResponse,
  GetPlayerStatsResponse,
  RequestExtraClueBody,
  RequestExtraClueResponse,
  StartGameBody,
  StartGameResponse,
  SubmitGuessBody,
  SubmitGuessResponse,
  GiveUpGameBody,
  GiveUpGameResponse,
} from "@workspace/api-zod";
import {
  aiLogsTable,
  db,
  gamesTable,
  guessesTable,
  playersTable,
} from "@workspace/db";
import {
  basePoints,
  generateExtraClue,
  generateFeedback,
  generateWord,
  maxAttempts,
  type Category,
  type Difficulty,
} from "../lib/wordwhiz-ai";
import {
  clearPlayerSession,
  findPlayerById,
  hashPin,
  hasRecentLoginFailures,
  requirePlayer,
  setPlayerSession,
  verifyPin,
} from "../lib/wordwhiz-auth";

const router: IRouter = Router();

type ScoreBreakdownData = {
  basePoints: number;
  wrongGuessPenalty: number;
  extraCluePenalty: number;
  timeBonus: number;
  finalScore: number;
};

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function timeBonus(startedAt: Date, endedAt: Date): number {
  const seconds = Math.max(0, (endedAt.getTime() - startedAt.getTime()) / 1000);
  return Math.floor(Math.max(0, 50 - seconds / 6));
}

function buildBreakdown(
  difficulty: Difficulty,
  wrongGuesses: number,
  cluesUsed: number,
  bonus: number,
  won: boolean,
): ScoreBreakdownData {
  const base = basePoints(difficulty);
  const wrongPenalty = 20 * wrongGuesses;
  const cluePenalty = 30 * cluesUsed;
  const score = won
    ? Math.max(10, base - wrongPenalty - cluePenalty + bonus)
    : 0;
  return {
    basePoints: base,
    wrongGuessPenalty: wrongPenalty,
    extraCluePenalty: cluePenalty,
    timeBonus: bonus,
    finalScore: score,
  };
}

function liveScore(
  game: typeof gamesTable.$inferSelect,
  now = new Date(),
): number {
  return Math.max(
    0,
    basePoints(game.difficulty as Difficulty) -
      20 * game.wrongGuesses -
      30 * game.cluesUsed +
      timeBonus(game.startedAt, now),
  );
}

function errorMessage(error: unknown): string {
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return "Something went wrong. Please try again.";
}

function playerIdFrom(req: Request): string {
  return req.playerId ?? "";
}

router.get("/players/session", requirePlayer, async (req, res): Promise<void> => {
  const player = await findPlayerById(playerIdFrom(req));
  if (!player) {
    res.status(401).json({ error: "Please sign in to continue." });
    return;
  }
  res.json(
    GetPlayerSessionResponse.parse({
      id: player.id,
      username: player.username,
      createdAt: player.createdAt.toISOString(),
    }),
  );
});

router.post("/players/session", async (req, res): Promise<void> => {
  const parsed = CreatePlayerSessionBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a username and a four-digit PIN." });
    return;
  }

  const username = parsed.data.username.trim().toLowerCase();
  const pin = parsed.data.pin;
  const loginKey = `${req.ip ?? "unknown"}:${username}`;
  const failures = hasRecentLoginFailures(loginKey);
  if (failures.blocked) {
    res
      .status(429)
      .json({ error: "Too many incorrect PIN attempts. Try again in 15 minutes." });
    return;
  }

  let [player] = await db
    .select()
    .from(playersTable)
    .where(eq(playersTable.username, username))
    .limit(1);

  if (!player) {
    try {
      [player] = await db
        .insert(playersTable)
        .values({ username, pinHash: hashPin(pin) })
        .returning();
    } catch {
      [player] = await db
        .select()
        .from(playersTable)
        .where(eq(playersTable.username, username))
        .limit(1);
    }
  }

  if (!player || !verifyPin(pin, player.pinHash)) {
    failures.recordFailure();
    res.status(401).json({ error: "That username and PIN combination did not match." });
    return;
  }

  failures.clear();
  setPlayerSession(res, player.id);
  res.json(
    CreatePlayerSessionResponse.parse({
      id: player.id,
      username: player.username,
      createdAt: player.createdAt.toISOString(),
    }),
  );
});

router.delete("/players/session", (req, res): void => {
  clearPlayerSession(res);
  res.status(204).end();
});

router.post("/game/start", requirePlayer, async (req, res): Promise<void> => {
  const parsed = StartGameBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Choose a difficulty and category to begin." });
    return;
  }

  const recentGames = await db
    .select({ secretWord: gamesTable.secretWord })
    .from(gamesTable)
    .where(eq(gamesTable.playerId, playerIdFrom(req)))
    .orderBy(desc(gamesTable.startedAt))
    .limit(20);
  const recentWords = recentGames.map((game) => game.secretWord);
  const { word, hints, source } = await generateWord(
    parsed.data.category as Category,
    parsed.data.difficulty as Difficulty,
    recentWords,
  );
  const [game] = await db
    .insert(gamesTable)
    .values({
      playerId: playerIdFrom(req),
      category: parsed.data.category,
      difficulty: parsed.data.difficulty,
      secretWord: word,
      hints,
      source,
    })
    .returning();

  res.status(201).json(
    StartGameResponse.parse({
      id: game.id,
      category: game.category,
      difficulty: game.difficulty,
      wordLength: word.length,
      firstHint: hints[0],
      attemptsRemaining: maxAttempts(parsed.data.difficulty as Difficulty),
      startedAt: game.startedAt.toISOString(),
    }),
  );
});

router.post(
  "/game/guess",
  requirePlayer,
  async (req, res): Promise<void> => {
    const body = SubmitGuessBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "Enter a valid guess." });
      return;
    }

    const normalizedGuess = body.data.guess.trim().toLowerCase();
    if (!/^[a-z]+$/.test(normalizedGuess)) {
      res.status(400).json({ error: "Use letters only—no spaces or numbers." });
      return;
    }

    const outcome = await db.transaction(async (tx) => {
      const [game] = await tx
        .select()
        .from(gamesTable)
        .where(
          and(
            eq(gamesTable.id, body.data.gameId),
            eq(gamesTable.playerId, playerIdFrom(req)),
          ),
        )
        .for("update")
        .limit(1);
      if (!game) return { kind: "not-found" as const };
      if (game.status !== "active") return { kind: "ended" as const };

      if (normalizedGuess.length !== game.secretWord.length) {
        return { kind: "length" as const, expected: game.secretWord.length };
      }

      const [duplicate] = await tx
        .select({ id: guessesTable.id })
        .from(guessesTable)
        .where(
          and(
            eq(guessesTable.gameId, game.id),
            eq(guessesTable.guessText, normalizedGuess),
          ),
        )
        .limit(1);
      if (duplicate) return { kind: "duplicate" as const };

      const correct = normalizedGuess === game.secretWord.toLowerCase();
      const attemptsUsed = game.attemptsUsed + 1;
      const wrongGuesses = game.wrongGuesses + (correct ? 0 : 1);
      const attemptsRemaining = Math.max(
        0,
        maxAttempts(game.difficulty as Difficulty) - attemptsUsed,
      );
      const gameOver = correct || attemptsRemaining === 0;
      const now = new Date();

      await tx.insert(guessesTable).values({
        gameId: game.id,
        guessText: normalizedGuess,
        isCorrect: correct,
      });

      let breakdown: ScoreBreakdownData | null = null;
      let score = game.score;
      if (gameOver) {
        breakdown = buildBreakdown(
          game.difficulty as Difficulty,
          wrongGuesses,
          game.cluesUsed,
          timeBonus(game.startedAt, now),
          correct,
        );
        score = breakdown.finalScore;
        await tx
          .update(gamesTable)
          .set({
            attemptsUsed,
            wrongGuesses,
            score,
            won: correct,
            status: correct ? "won" : "lost",
            endedAt: now,
          })
          .where(eq(gamesTable.id, game.id));
      } else {
        await tx
          .update(gamesTable)
          .set({ attemptsUsed, wrongGuesses })
          .where(eq(gamesTable.id, game.id));
      }

      const correctPositions = correct
        ? Array.from({ length: game.secretWord.length }, (_unused, index) => index)
        : Array.from({ length: game.secretWord.length }, (_unused, index) =>
            normalizedGuess[index] === game.secretWord[index] ? index : -1,
          ).filter((index) => index >= 0);
      const revealedHint =
        !correct && wrongGuesses <= 2 ? (game.hints[wrongGuesses] ?? null) : null;

      return {
        kind: "ok" as const,
        gameId: game.id,
        gameOver,
        correct,
        attemptsRemaining,
        attemptsUsed,
        wrongGuesses,
        correctPositions,
        revealedHint,
        score,
        liveScore: gameOver
          ? score
          : Math.max(
              0,
              basePoints(game.difficulty as Difficulty) -
                20 * wrongGuesses -
                30 * game.cluesUsed +
                timeBonus(game.startedAt, now),
            ),
        breakdown,
        secretWord: game.secretWord,
        difficulty: game.difficulty as Difficulty,
        cluesUsed: game.cluesUsed,
        startedAt: game.startedAt,
      };
    });

    if (outcome.kind === "not-found") {
      res.status(404).json({ error: "That game could not be found." });
      return;
    }
    if (outcome.kind === "ended") {
      res.status(400).json({ error: "This game has already ended." });
      return;
    }
    if (outcome.kind === "length") {
      res
        .status(400)
        .json({ error: `Your guess needs exactly ${outcome.expected} letters.` });
      return;
    }
    if (outcome.kind === "duplicate") {
      res.status(400).json({ error: "You already tried that word." });
      return;
    }

    let personalBest = false;
    let feedback: string | null = null;
    if (outcome.gameOver) {
      if (outcome.correct) {
        const [best] = await db
          .select({ score: gamesTable.score })
          .from(gamesTable)
          .where(
            and(
              eq(gamesTable.playerId, playerIdFrom(req)),
              eq(gamesTable.won, true),
              ne(gamesTable.id, outcome.gameId),
            ),
          )
          .orderBy(desc(gamesTable.score))
          .limit(1);
        personalBest = !best || outcome.score > best.score;
        if (personalBest) {
          await db
            .update(gamesTable)
            .set({ isPersonalBest: true })
            .where(eq(gamesTable.id, outcome.gameId));
        }
      }
      const generatedFeedback = await generateFeedback({
        won: outcome.correct,
        difficulty: outcome.difficulty,
        attemptsUsed: outcome.attemptsUsed,
        cluesUsed: outcome.cluesUsed,
      });
      feedback = generatedFeedback.feedback;
    }

    res.json(
      SubmitGuessResponse.parse({
        correct: outcome.correct,
        gameOver: outcome.gameOver,
        won: outcome.gameOver ? outcome.correct : null,
        message: outcome.correct
          ? "You found the secret word!"
          : outcome.gameOver
            ? "That was your last attempt."
            : "Not quite. Use the new clue and try again.",
        attemptsRemaining: outcome.attemptsRemaining,
        attemptsUsed: outcome.attemptsUsed,
        wrongGuesses: outcome.wrongGuesses,
        correctPositions: outcome.correctPositions,
        revealedHint: outcome.revealedHint,
        liveScore: outcome.liveScore,
        finalWord: outcome.gameOver ? outcome.secretWord : null,
        breakdown: outcome.breakdown,
        personalBest,
        feedback,
      }),
    );
  },
);

router.post(
  "/game/clue",
  requirePlayer,
  async (req, res): Promise<void> => {
    const body = RequestExtraClueBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "That game could not be found." });
      return;
    }

    const [game] = await db
      .select()
      .from(gamesTable)
      .where(
        and(
          eq(gamesTable.id, body.data.gameId),
          eq(gamesTable.playerId, playerIdFrom(req)),
        ),
      )
      .limit(1);
    if (!game) {
      res.status(404).json({ error: "That game could not be found." });
      return;
    }
    if (game.status !== "active") {
      res.status(400).json({ error: "This game has already ended." });
      return;
    }
    if (game.cluesUsed >= 2) {
      res.status(400).json({ error: "You have used both extra clues." });
      return;
    }

    const [reservedGame] = await db
      .update(gamesTable)
      .set({ cluesUsed: sql`${gamesTable.cluesUsed} + 1` })
      .where(
        and(
          eq(gamesTable.id, game.id),
          eq(gamesTable.playerId, playerIdFrom(req)),
          eq(gamesTable.status, "active"),
          lt(gamesTable.cluesUsed, 2),
        ),
      )
      .returning();
    if (!reservedGame) {
      res.status(400).json({ error: "You have used both extra clues." });
      return;
    }
    const cluesUsed = reservedGame.cluesUsed;
    const { clue } = await generateExtraClue({
      category: reservedGame.category as Category,
      difficulty: reservedGame.difficulty as Difficulty,
      secretWord: reservedGame.secretWord,
      clueNumber: cluesUsed,
    });

    res.json(
      RequestExtraClueResponse.parse({
        clue,
        cluesUsed,
        liveScore: liveScore(reservedGame),
      }),
    );
  },
);

router.post(
  "/game/giveup",
  requirePlayer,
  async (req, res): Promise<void> => {
    const body = GiveUpGameBody.safeParse(req.body);
    if (!body.success) {
      res.status(404).json({ error: "That game could not be found." });
      return;
    }
    const [game] = await db
      .select()
      .from(gamesTable)
      .where(
        and(
          eq(gamesTable.id, body.data.gameId),
          eq(gamesTable.playerId, playerIdFrom(req)),
        ),
      )
      .limit(1);
    if (!game) {
      res.status(404).json({ error: "That game could not be found." });
      return;
    }
    if (game.status !== "active") {
      res.status(400).json({ error: "This game has already ended." });
      return;
    }

    const endedAt = new Date();
    const breakdown = buildBreakdown(
      game.difficulty as Difficulty,
      game.wrongGuesses,
      game.cluesUsed,
      timeBonus(game.startedAt, endedAt),
      false,
    );
    await db
      .update(gamesTable)
      .set({ status: "lost", score: 0, won: false, endedAt })
      .where(eq(gamesTable.id, game.id));
    const generatedFeedback = await generateFeedback({
      won: false,
      difficulty: game.difficulty as Difficulty,
      attemptsUsed: game.attemptsUsed,
      cluesUsed: game.cluesUsed,
    });

    res.json(
      GiveUpGameResponse.parse({
        correct: false,
        gameOver: true,
        won: false,
        message: "Round over. The secret word is revealed below.",
        attemptsRemaining: Math.max(
          0,
          maxAttempts(game.difficulty as Difficulty) - game.attemptsUsed,
        ),
        attemptsUsed: game.attemptsUsed,
        wrongGuesses: game.wrongGuesses,
        correctPositions: [],
        revealedHint: null,
        liveScore: 0,
        finalWord: game.secretWord,
        breakdown,
        personalBest: false,
        feedback: generatedFeedback.feedback,
      }),
    );
  },
);

router.get("/leaderboard", async (req, res): Promise<void> => {
  const parsed = GetLeaderboardQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Choose a valid difficulty or category filter." });
    return;
  }
  const filters = [isNotNull(gamesTable.endedAt), eq(gamesTable.won, true)];
  if (parsed.data.difficulty) {
    filters.push(eq(gamesTable.difficulty, parsed.data.difficulty));
  }
  if (parsed.data.category) {
    filters.push(eq(gamesTable.category, parsed.data.category));
  }

  const rows = await db
    .select({
      username: playersTable.username,
      score: gamesTable.score,
      difficulty: gamesTable.difficulty,
      category: gamesTable.category,
      attemptsUsed: gamesTable.attemptsUsed,
      date: gamesTable.endedAt,
    })
    .from(gamesTable)
    .innerJoin(playersTable, eq(gamesTable.playerId, playersTable.id))
    .where(and(...filters))
    .orderBy(desc(gamesTable.score), asc(gamesTable.endedAt))
    .limit(10);

  res.json(
    GetLeaderboardResponse.parse(
      rows.map((row, index) => ({
        rank: index + 1,
        username: row.username,
        score: row.score,
        difficulty: row.difficulty,
        category: row.category,
        attemptsUsed: row.attemptsUsed,
        date: iso(row.date),
      })),
    ),
  );
});

router.get("/stats", requirePlayer, async (req, res): Promise<void> => {
  const playerId = playerIdFrom(req);
  const games = await db
    .select()
    .from(gamesTable)
    .where(and(eq(gamesTable.playerId, playerId), isNotNull(gamesTable.endedAt)))
    .orderBy(desc(gamesTable.endedAt));
  const wins = games.filter((game) => game.won);
  const bestByDifficulty: Array<{ difficulty: Difficulty; bestScore: number }> =
    (["easy", "medium", "hard"] as const).map((difficulty) => ({
      difficulty,
      bestScore: Math.max(
        0,
        ...wins
          .filter((game) => game.difficulty === difficulty)
          .map((game) => game.score),
      ),
    }));
  const recentGames = games.slice(0, 10).map((game) => ({
    id: game.id,
    category: game.category,
    difficulty: game.difficulty,
    score: game.score,
    won: Boolean(game.won),
    attemptsUsed: game.attemptsUsed,
    date: iso(game.endedAt),
  }));
  const stats = {
    gamesPlayed: games.length,
    wins: wins.length,
    winRate: games.length ? (wins.length / games.length) * 100 : 0,
    bestScore: Math.max(0, ...wins.map((game) => game.score)),
    averageScore: games.length
      ? games.reduce((total, game) => total + game.score, 0) / games.length
      : 0,
    bestByDifficulty,
    recentGames,
  };

  res.json(GetPlayerStatsResponse.parse(stats));
});

router.get("/ai-logs", requirePlayer, async (_req, res): Promise<void> => {
  const logs = await db
    .select()
    .from(aiLogsTable)
    .orderBy(desc(aiLogsTable.createdAt))
    .limit(20);
  const activeGames = await db
    .select({ secretWord: gamesTable.secretWord })
    .from(gamesTable)
    .where(eq(gamesTable.status, "active"));
  const activeWords = activeGames.map((game) => game.secretWord);
  const redactActiveAnswers = (text: string) =>
    activeWords.reduce(
      (safeText, word) =>
        safeText.replace(
          new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"),
          "[hidden until the round ends]",
        ),
      text,
    );
  res.json(
    GetAiLogsResponse.parse(
      logs.map((log) => ({
        id: log.id,
        time: log.createdAt.toISOString(),
        type: log.type,
        prompt: redactActiveAnswers(log.prompt),
        rawResponse: redactActiveAnswers(log.rawResponse),
        validationPassed: log.validationPassed,
        validationNote: log.validationNote,
        source: log.source,
      })),
    ),
  );
});

export default router;

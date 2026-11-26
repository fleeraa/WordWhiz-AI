import { GoogleGenAI, Type } from "@google/genai";
import wordBank from "./words_bank.json";
import { db, aiLogsTable } from "@workspace/db";

export type Difficulty = "easy" | "medium" | "hard";
export type Category =
  | "animals"
  | "food"
  | "countries"
  | "technology"
  | "sports"
  | "science"
  | "random";
export type AiCallType = "word" | "clue" | "feedback";
export type AiSource = "gemini" | "fallback";

type WordBankEntry = {
  words: string[];
  hints: [string, string, string];
};

const bank = wordBank as Record<
  Category,
  Record<Difficulty, WordBankEntry>
>;

export const GEMINI_MODEL = "gemini-3.8-flash";
export const GEMINI_SYSTEM_INSTRUCTION =
  "You are the word master for a family-friendly guessing game. You create one secret English word and three hints. Follow every rule exactly and reply only with valid JSON.";

export const WORD_PROMPT_TEMPLATE =
  "Category: {category}. Difficulty: {difficulty}. Word length must be between {min} and {max} letters. Use a single common noun with letters A to Z only, no names, brands, or offensive words. Do not use any of these recently used words: {recentWords}. Write three hints that go from vague to specific. No hint may contain the word, part of the word, or its spelling. Reply as JSON: {\"word\": \"...\", \"hints\": [\"...\", \"...\", \"...\"]}. Example for Animals, Easy: {\"word\": \"zebra\", \"hints\": [\"I live on the grasslands of Africa.\", \"I travel in herds and eat grass.\", \"My coat is black and white stripes.\"]}";

const offensiveWords = new Set([
  "fuck",
  "shit",
  "bitch",
  "asshole",
  "bastard",
  "damn",
  "hell",
]);

let client: GoogleGenAI | undefined;

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Gemini is not configured.");
  client ??= new GoogleGenAI({ apiKey });
  return client;
}

export function wordLengthRange(difficulty: Difficulty): [number, number] {
  if (difficulty === "easy") return [4, 6];
  if (difficulty === "medium") return [6, 8];
  return [8, 12];
}

export function maxAttempts(difficulty: Difficulty): number {
  if (difficulty === "easy") return 6;
  return difficulty === "medium" ? 5 : 4;
}

export function basePoints(difficulty: Difficulty): number {
  if (difficulty === "easy") return 100;
  return difficulty === "medium" ? 200 : 300;
}

function makeWordPrompt(
  category: Category,
  difficulty: Difficulty,
  recentWords: string[],
): string {
  const [min, max] = wordLengthRange(difficulty);
  return WORD_PROMPT_TEMPLATE
    .replace("{category}", category)
    .replace("{difficulty}", difficulty)
    .replace("{min}", String(min))
    .replace("{max}", String(max))
    .replace("{recentWords}", recentWords.length ? recentWords.join(", ") : "none");
}

function parseJson(text: string): unknown {
  const withoutFence = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  return JSON.parse(withoutFence) as unknown;
}

function validateWordResponse(
  value: unknown,
  difficulty: Difficulty,
  recentWords: string[],
): { valid: true; word: string; hints: [string, string, string] } | { valid: false; note: string } {
  if (!value || typeof value !== "object") {
    return { valid: false, note: "Response was not a JSON object." };
  }
  const record = value as { word?: unknown; hints?: unknown };
  if (typeof record.word !== "string" || !Array.isArray(record.hints)) {
    return { valid: false, note: "Response must include a word and hints array." };
  }
  if (record.hints.length !== 3 || record.hints.some((hint) => typeof hint !== "string" || !hint.trim())) {
    return { valid: false, note: "Response must contain exactly three non-empty hints." };
  }

  const word = record.word.trim().toLowerCase();
  const [min, max] = wordLengthRange(difficulty);
  if (!/^[a-z]+$/.test(word) || word.length < min || word.length > max) {
    return { valid: false, note: "Word must use letters only and match the difficulty length." };
  }
  if (offensiveWords.has(word)) {
    return { valid: false, note: "Word is on the family-friendly blocklist." };
  }
  if (recentWords.some((recent) => recent.toLowerCase() === word)) {
    return { valid: false, note: "Word appeared in the player's last twenty games." };
  }

  const hints = record.hints.map((hint) => (hint as string).trim()) as [
    string,
    string,
    string,
  ];
  if (hints.some((hint) => hint.toLowerCase().includes(word))) {
    return { valid: false, note: "A hint contains the secret word." };
  }
  return { valid: true, word, hints };
}

async function logAiCall(input: {
  type: AiCallType;
  prompt: string;
  rawResponse: string;
  validationPassed: boolean;
  validationNote: string;
  source: AiSource;
}): Promise<void> {
  await db.insert(aiLogsTable).values(input);
}

export async function generateWord(
  category: Category,
  difficulty: Difficulty,
  recentWords: string[],
): Promise<{ word: string; hints: string[]; source: AiSource }> {
  const prompt = makeWordPrompt(category, difficulty, recentWords);
  const [min, max] = wordLengthRange(difficulty);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let rawResponse = "";
    let parsed: unknown;
    let failure = "Gemini did not return a usable response.";
    try {
      const response = await getClient().models.generateContent({
        model: GEMINI_MODEL,
        contents: prompt,
        config: {
          systemInstruction: GEMINI_SYSTEM_INSTRUCTION,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              word: { type: Type.STRING },
              hints: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                minItems: 3,
                maxItems: 3,
              },
            },
            required: ["word", "hints"],
          },
          temperature: 0.9,
        },
      });
      rawResponse = response.text ?? "";
      parsed = parseJson(rawResponse);
    } catch {
      failure = "Gemini request failed or returned invalid JSON.";
    }

    const validation =
      rawResponse && parsed !== undefined
        ? validateWordResponse(parsed, difficulty, recentWords)
        : { valid: false as const, note: failure };
    await logAiCall({
      type: "word",
      prompt,
      rawResponse: rawResponse || "Gemini request failed.",
      validationPassed: validation.valid,
      validationNote: validation.valid
        ? `Validated: three hints, ${min}-${max} letters, safe word, and not recently used.`
        : validation.note,
      source: "gemini",
    });

    if (validation.valid) {
      return {
        word: validation.word,
        hints: validation.hints,
        source: "gemini",
      };
    }
  }

  const group = bank[category][difficulty];
  const recent = new Set(recentWords.map((word) => word.toLowerCase()));
  const available = group.words.filter((word) => !recent.has(word));
  const candidates = available.length ? available : group.words;
  const word = candidates[Math.floor(Math.random() * candidates.length)];
  const hints = [...group.hints];
  await logAiCall({
    type: "word",
    prompt,
    rawResponse: JSON.stringify({ word, hints }),
    validationPassed: true,
    validationNote: `Gemini failed twice. Used a curated ${category}/${difficulty} fallback word.`,
    source: "fallback",
  });
  return { word, hints, source: "fallback" };
}

function safeFallbackClue(category: Category, clueNumber: number): string {
  const clues: Record<Category, [string, string]> = {
    animals: [
      "Think about the habitat where this kind of creature lives.",
      "Consider a distinctive way this creature moves or behaves.",
    ],
    food: [
      "Think about how this food is usually served.",
      "Consider whether people enjoy it as a meal, ingredient, or snack.",
    ],
    countries: [
      "Think about the region of the world where this nation is located.",
      "Consider a cultural or geographic feature travelers might associate with it.",
    ],
    technology: [
      "Think about what task this kind of tool helps people do.",
      "Consider where someone might use this technology in daily life.",
    ],
    sports: [
      "Think about the skills or equipment this activity may involve.",
      "Consider whether it is usually played alone, in teams, or in competition.",
    ],
    science: [
      "Think about which area of science studies this idea.",
      "Consider how researchers might observe or use this concept.",
    ],
    random: [
      "Think about where someone might encounter this in daily life.",
      "Consider whether it is a place, object, event, or natural feature.",
    ],
  };
  return clues[category][Math.min(clueNumber - 1, 1)];
}

export async function generateExtraClue(input: {
  category: Category;
  difficulty: Difficulty;
  secretWord: string;
  clueNumber: number;
}): Promise<{ clue: string; source: AiSource }> {
  const prompt = `Give one short, family-friendly extra clue for a word guessing game. Category: ${input.category}. Difficulty: ${input.difficulty}. The secret answer is available to you only to help write a clue: ${input.secretWord}. Do not include the answer, any part of its spelling, or a giveaway spelling hint. Return only the clue text.`;
  let rawResponse = "";
  let validationNote = "Gemini request failed.";
  let clue = "";
  try {
    const response = await getClient().models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
      config: {
        systemInstruction:
          "You write one concise, family-friendly clue without revealing the secret answer.",
        temperature: 0.7,
      },
    });
    rawResponse = response.text?.trim() ?? "";
    if (
      rawResponse &&
      !rawResponse.toLowerCase().includes(input.secretWord.toLowerCase())
    ) {
      clue = rawResponse;
      validationNote = "Clue is non-empty and does not contain the secret word.";
    } else {
      validationNote = "Clue was empty or contained the secret word.";
    }
  } catch {
    validationNote = "Gemini request failed.";
  }

  if (clue) {
    await logAiCall({
      type: "clue",
      prompt,
      rawResponse,
      validationPassed: true,
      validationNote,
      source: "gemini",
    });
    return { clue, source: "gemini" };
  }

  const fallback = safeFallbackClue(input.category, input.clueNumber);
  await logAiCall({
    type: "clue",
    prompt,
    rawResponse: rawResponse || "Gemini request failed.",
    validationPassed: false,
    validationNote,
    source: "gemini",
  });
  await logAiCall({
    type: "clue",
    prompt,
    rawResponse: fallback,
    validationPassed: true,
    validationNote: "Used a safe category-specific fallback clue.",
    source: "fallback",
  });
  return { clue: fallback, source: "fallback" };
}

function defaultFeedback(won: boolean, difficulty: Difficulty): string {
  if (won) {
    return `Great work solving that ${difficulty} puzzle! Next time, compare each guess carefully to spot useful letter patterns.`;
  }
  return `Good effort taking on that ${difficulty} puzzle! Next time, use each new hint to narrow down the possibilities.`;
}

function hasTwoSentences(value: string): boolean {
  const sentenceEndings = value.match(/[.!?](?:\s|$)/g) ?? [];
  return sentenceEndings.length === 2;
}

export async function generateFeedback(input: {
  won: boolean;
  difficulty: Difficulty;
  attemptsUsed: number;
  cluesUsed: number;
}): Promise<{ feedback: string; source: AiSource }> {
  const prompt = `Write exactly two encouraging sentences for a single-player word guessing game. The player ${input.won ? "won" : "did not guess the word"}. Difficulty: ${input.difficulty}. Attempts used: ${input.attemptsUsed}. Extra clues used: ${input.cluesUsed}. Include one practical tip for next time. Do not reveal any secret word.`;
  let rawResponse = "";
  let feedback = "";
  let note = "Gemini request failed.";
  try {
    const response = await getClient().models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
      config: {
        systemInstruction:
          "You are a supportive, family-friendly game coach. Be encouraging and concise.",
        temperature: 0.7,
      },
    });
    rawResponse = response.text?.trim() ?? "";
    if (hasTwoSentences(rawResponse)) {
      feedback = rawResponse;
      note = "Feedback contains exactly two sentences.";
    } else {
      note = "Feedback did not contain exactly two sentences.";
    }
  } catch {
    note = "Gemini request failed.";
  }

  if (feedback) {
    await logAiCall({
      type: "feedback",
      prompt,
      rawResponse,
      validationPassed: true,
      validationNote: note,
      source: "gemini",
    });
    return { feedback, source: "gemini" };
  }

  const fallback = defaultFeedback(input.won, input.difficulty);
  await logAiCall({
    type: "feedback",
    prompt,
    rawResponse: rawResponse || "Gemini request failed.",
    validationPassed: false,
    validationNote: note,
    source: "gemini",
  });
  await logAiCall({
    type: "feedback",
    prompt,
    rawResponse: fallback,
    validationPassed: true,
    validationNote: "Used the default two-sentence feedback message.",
    source: "fallback",
  });
  return { feedback: fallback, source: "fallback" };
}

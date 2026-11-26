# Replit Agent Build Prompt: AI Secret Word Game

Paste everything below the line into the Replit Agent ("Create App") box.

---

Build a full-stack web app called "WordWhiz AI: Guess the Secret Word". It is a single-player word-guessing game where Google Gemini generates the secret word and hints. Use a Node.js (Express) backend, a React frontend, and Replit's built-in PostgreSQL database. Use the official Google Gen AI SDK (@google/genai) with a current fast Gemini Flash model. Read the API key from a secret named GEMINI_API_KEY. Never expose the key or the secret word to the browser.

## Screens and navigation
Add a top navigation bar on every screen: Home, Play, Global Leaderboard, My Stats, How to Play.

1. Home / Login: the player enters a username (3 to 15 characters, letters, numbers and underscore only) and a 4-digit PIN. If the username is new, create the player. If it exists, check the PIN. Show clear error messages for invalid input. Keep the player logged in for the session.
2. Play setup: the player chooses Difficulty (Easy, Medium, Hard) and Category (Animals, Food, Countries, Technology, Sports, Science, Random), then clicks "Start Game".
3. Game screen shows:
   - category, difficulty, word length shown as blank tiles (for example _ _ _ _ _)
   - Hint 1 on screen at the start
   - attempts left, live score, and a timer
   - a guess input box with a "Guess" button (the Enter key also submits)
   - an "Ask AI for an extra clue" button (it costs points)
   - a "Give Up" button
   - a list of previous guesses
4. Result screen: win or lose message, the revealed word, final score with a score breakdown, AI-generated personal feedback, a "New personal best!" banner when it applies, and "Play Again" and "View Leaderboard" buttons.
5. Global Leaderboard: top 10 scores across all players, with filters by difficulty and category. Columns: rank, username, score, difficulty, category, attempts used, date.
6. My Stats (personal leaderboard): the logged-in player's games played, wins, win rate, best score, average score, best score per difficulty, and a table of the last 10 games.
7. How to Play: rules and scoring explained in plain language.

## Difficulty rules
- Easy: word length 4 to 6, common words, 6 attempts, base points 100
- Medium: word length 6 to 8, 5 attempts, base points 200
- Hard: word length 8 to 12, less common words, 4 attempts, base points 300

## Game logic (run on the server)
- POST /api/game/start: call Gemini to generate the word and hints, store the game in the database with status "active", and return the game id, length, category, difficulty, Hint 1 and attempts. Do NOT return the word.
- POST /api/game/guess: validate the guess first. It must contain letters only, match the word length exactly, and not repeat an earlier guess. Comparison ignores case and extra spaces. Invalid guesses return a friendly message and do NOT use an attempt. A wrong valid guess uses one attempt and reveals the next hint (Hint 2 after the first wrong guess, Hint 3 after the second). Also return the letters that are in the correct position, shown in the tiles. A correct guess or zero attempts left ends the game.
- POST /api/game/clue: ask Gemini for one extra clue that does not reveal the word. Maximum 2 per game, minus 30 points each.
- POST /api/game/giveup: end the game as a loss with a score of 0.

## Scoring formula
score = base points - (20 x wrong guesses) - (30 x extra clues) + time bonus
time bonus = max(0, 50 - seconds taken / 6), rounded down
The minimum score for a win is 10. A loss scores 0. Show the breakdown on the result screen.

## Gemini prompt for the word (store it as a constant so it can be shown in the report)
System instruction: "You are the word master for a family-friendly guessing game. You create one secret English word and three hints. Follow every rule exactly and reply only with valid JSON."
User prompt template: "Category: {category}. Difficulty: {difficulty}. Word length must be between {min} and {max} letters. Use a single common noun with letters A to Z only, no names, brands, or offensive words. Do not use any of these recently used words: {recentWords}. Write three hints that go from vague to specific. No hint may contain the word, part of the word, or its spelling. Reply as JSON: {\"word\": \"...\", \"hints\": [\"...\", \"...\", \"...\"]}. Example for Animals, Easy: {\"word\": \"zebra\", \"hints\": [\"I live on the grasslands of Africa.\", \"I travel in herds and eat grass.\", \"My coat is black and white stripes.\"]}"
Use JSON response mode with a response schema and temperature 0.9.

## Responsible AI validation of the AI output (important)
After every Gemini response, check on the server that:
1. the JSON is valid, with exactly 3 hints
2. the word is letters only and the length is within the difficulty range
3. no hint contains the word (case-insensitive)
4. the word is not on a small blocklist of offensive words
5. the word was not used in the player's last 20 games
If any check fails, retry once. If it fails again, use a trusted fallback: a curated JSON word bank file (words_bank.json) with at least 10 words and 3 hints per category per difficulty. Record which source was used ("gemini" or "fallback") in the game record.

## AI feedback (workflow automation)
When a game ends, the server automatically:
1. saves the result to the database
2. checks whether it is a new personal best and flags it
3. calls Gemini for a 2-sentence, encouraging feedback message based on the result (win or loss, attempts, clues used, difficulty) with one tip for next time
4. updates both leaderboards
If the feedback call fails, show a default message instead.

## AI Log page (for testing and the report)
Add a hidden page at /ailog that lists the last 20 AI calls: time, type (word, clue or feedback), the prompt sent, the raw response, the validation result (pass/fail and the reason) and source (gemini or fallback). This page is used to verify and evaluate AI outputs.

## Database tables
- players: id, username (unique), pin_hash, created_at
- games: id, player_id, category, difficulty, secret_word, hints (json), source, status, attempts_used, wrong_guesses, clues_used, score, won (boolean), is_personal_best, started_at, ended_at
- guesses: id, game_id, guess_text, is_correct, created_at
- ai_logs: id, created_at, type, prompt, raw_response, validation_passed, validation_note, source

## Design and accessibility
- clean, modern, playful design that works on mobile and desktop
- high-contrast colours, large readable fonts, visible keyboard focus, aria-labels on buttons and inputs
- the whole game can be played with the keyboard only
- loading spinner with "AI is thinking of a word..." while Gemini responds
- friendly error messages, never raw errors

## Seed data
Seed 5 demo players with about 15 finished games so the leaderboards are not empty on first run.

When finished, make sure the app runs without errors and everything above works end to end.

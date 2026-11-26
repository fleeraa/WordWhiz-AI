import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { Link, Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { useForm } from 'react-hook-form';
import { Form } from '@/components/ui/form';
import {
  Activity, ArrowRight, Award, BarChart3, BookOpen, Brain, Check, ChevronRight,
  CircleHelp, Clock3, Crown, Lightbulb, LogOut, Medal, RefreshCw, Sparkles, Target, Trophy, WandSparkles, X,
} from 'lucide-react';
import {
  Category, Difficulty, getGetAiLogsQueryKey, getGetLeaderboardQueryKey, getGetPlayerSessionQueryKey,
  getGetPlayerStatsQueryKey, useCreatePlayerSession, useDeletePlayerSession, useGetAiLogs,
  useGetLeaderboard, useGetPlayerSession, useGetPlayerStats, useGiveUpGame, useRequestExtraClue,
  useStartGame, useSubmitGuess,
} from '@workspace/api-client-react';
import type { AiLog, Category as CategoryType, Difficulty as DifficultyType, GameActionResult, GameStart, PlayerSession } from '@workspace/api-client-react';

const queryClient = new QueryClient();
const categories = [
  ['random', 'Surprise me'], ['animals', 'Animals'], ['food', 'Food'], ['countries', 'Countries'],
  ['technology', 'Tech'], ['sports', 'Sports'], ['science', 'Science'],
] as const;
const difficulties = [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']] as const;
const cap = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const initials = (value?: string) => value ? value.slice(0, 2).toUpperCase() : 'WW';
const friendlyError = (error: unknown, fallback = 'That did not go through. Please try again.') => {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    const message = error.message;
    const match = message.match(/\{[\s\S]*\}/);
    if (match) {
      try { return JSON.parse(match[0]).error || fallback; } catch { return fallback; }
    }
    return message.includes('fetch') || message.includes('Network') ? 'We could not reach the game server. Check your connection and try again.' : message;
  }
  return fallback;
};
const formatDate = (date: string) => {
  const parsed = new Date(date);
  return Number.isNaN(parsed.valueOf()) ? date : parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};
const categoryLabel = (category: string) => categories.find(([key]) => key === category)?.[1] ?? cap(category);
function clearStoredRound() {
  for (const key of ['wordwhiz-game', 'wordwhiz-result', 'wordwhiz-guesses', 'wordwhiz-clues', 'wordwhiz-hints', 'wordwhiz-known-letters']) {
    sessionStorage.removeItem(key);
  }
}

function Brand() {
  return <Link href="/" className="brand" data-testid="link-brand"><span className="brand-mark"><Brain size={20} strokeWidth={2.4} /></span><span>wordwhiz<span style={{ color: '#5548c9' }}>.</span></span></Link>;
}

function Shell({ children, session }: { children: ReactNode; session?: PlayerSession }) {
  const [path] = useLocation();
  const logout = useDeletePlayerSession();
  const qc = useQueryClient();
  const nav = [['/', 'Home'], ['/play', 'Play'], ['/leaderboard', 'Global Leaderboard'], ['/stats', 'My Stats'], ['/how-to-play', 'How to Play']];
  return <div className="app-shell">
    <header className="topbar">
      <Brand />
      <nav className="navlinks" aria-label="Main navigation">
        {nav.map(([href, label]) => <Link key={href} href={href} className={`navlink ${path === href ? 'active' : ''}`} data-testid={`link-nav-${label.toLowerCase().replaceAll(' ', '-')}`}>{label}</Link>)}
      </nav>
      {session ? <div className="nav-identity"><span className="avatar">{initials(session.username)}</span><span>{session.username}</span><button type="button" className="btn btn-quiet" style={{ padding: '8px 10px', marginLeft: 4 }} aria-label="Sign out" data-testid="button-sign-out" onClick={() => logout.mutate(undefined, { onSuccess: () => { clearStoredRound(); qc.setQueryData(getGetPlayerSessionQueryKey(), undefined); void qc.invalidateQueries({ queryKey: getGetPlayerSessionQueryKey() }); } })} disabled={logout.isPending}><LogOut size={14}/></button></div> : <Link className="navlink" href="/#signin" data-testid="link-sign-in">Sign in <ArrowRight size={13}/></Link>}
    </header>
    {children}
    <footer className="footer"><span>WordWhiz AI · A fresh little challenge, every time.</span><span>Made for curious minds.</span></footer>
  </div>;
}

function RouteFrame({ children, session }: { children: ReactNode; session?: PlayerSession }) {
  return <Shell session={session}>{children}</Shell>;
}

function Home() {
  const [, setLocation] = useLocation();
  const qc = useQueryClient();
  const sessionQuery = useGetPlayerSession();
  const session = sessionQuery.data;
  const createSession = useCreatePlayerSession();
  const startGame = useStartGame();
  const loginForm = useForm<{ username: string; pin: string }>({
    defaultValues: { username: '', pin: '' },
  });
  const [difficulty, setDifficulty] = useState<DifficultyType>(Difficulty.easy);
  const [category, setCategory] = useState<CategoryType>(Category.random);
  const [error, setError] = useState('');
  const begin = () => {
    setError('');
    startGame.mutate({ data: { difficulty, category } }, {
      onSuccess: (game) => {
        clearStoredRound();
        sessionStorage.setItem('wordwhiz-game', JSON.stringify(game));
        setLocation('/play');
      },
      onError: (e) => setError(friendlyError(e, 'We could not start a round. Please try again.')),
    });
  };
  const login = loginForm.handleSubmit(({ username, pin }) => {
    setError('');
    createSession.mutate({ data: { username: username.trim(), pin } }, {
      onSuccess: (player) => {
        qc.setQueryData(getGetPlayerSessionQueryKey(), player);
        loginForm.reset({ username: username.trim(), pin: '' });
      },
      onError: (e) => setError(friendlyError(e, 'We could not sign you in. Check your name and four-digit PIN.')),
    });
  });
  const sessionError = sessionQuery.isError && !session;
  return <RouteFrame session={session}>
    <main>
      <section className="hero-wrap">
        <div className="hero-layout">
          <div className="pop-in">
            <div className="eyebrow" style={{ display: 'flex', alignItems: 'center', gap: 7 }}><Sparkles size={13} color="#d39322"/> Your next five-minute obsession</div>
            <h1 className="display hero-title">A word is<br/>waiting to be<br/><span>whizzed.</span></h1>
            <p className="hero-copy">One mystery word. A trail of clever clues. Your brain doing that very satisfying click.</p>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 25, color: '#787b87', fontSize: 11, fontWeight: 700 }}><span style={{ color: '#368b73', display: 'flex' }}><Check size={15}/></span>Freshly imagined clues · no trick answers</div>
          </div>
          <div className="letter-art" aria-hidden="true">
            <div className="letter-orbit"/>
            <div className="letter-tile">W</div><div className="letter-tile">H</div><div className="letter-tile">I</div><div className="letter-tile">Z</div>
            <div className="letter-center">?</div>
          </div>
        </div>
      </section>
      <section className="panel setup-card pop-in" style={{ animationDelay: '.08s' }}>
        {session ? <>
          <div className="setup-head"><div><div className="eyebrow">Welcome back, {session.username}</div><h2 style={{ fontFamily: 'var(--app-font-display)', fontSize: 25, margin: '6px 0 0', letterSpacing: '-.8px' }}>Ready for a fresh one?</h2></div><span className="badge"><WandSparkles size={13}/> AI-made each round</span></div>
          <GameOptions category={category} difficulty={difficulty} setCategory={setCategory} setDifficulty={setDifficulty}/>
          {error && <div className="error-note" role="alert" style={{ marginBottom: 14 }} data-testid="status-start-error">{error}</div>}
           {startGame.isPending && <div className="loading-note" role="status" aria-live="polite" data-testid="status-ai-thinking"><span className="thinking-dot" />AI is thinking of a word...</div>}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 15, flexWrap: 'wrap' }}>
            <span className="side-note" style={{ margin: 0 }}>A few guesses. A little deduction. That's the whole recipe.</span>
            <button className="btn btn-primary" type="button" onClick={begin} disabled={startGame.isPending} data-testid="button-start-game">{startGame.isPending ? 'Setting the puzzle…' : <>Start a round <ArrowRight size={16}/></>}</button>
          </div>
        </> : <>
          <div className="setup-head"><div><div className="eyebrow">Keep your streak of curiosity</div><h2 style={{ fontFamily: 'var(--app-font-display)', fontSize: 24, margin: '6px 0 0', letterSpacing: '-.8px' }}>Make it your game.</h2><p className="side-note">A quick sign-in saves your scores and puts you on the board.</p></div><span className="badge"><Trophy size={13}/> Personal scores</span></div>
          <Form {...loginForm}><form onSubmit={login} data-testid="form-sign-in">
            <div className="form-row">
              <label><span className="label">Player name</span><input className="field" {...loginForm.register('username', { required: true, minLength: 3, maxLength: 15, pattern: /^[A-Za-z0-9_]+$/ })} autoComplete="username" placeholder="e.g. wordbird" aria-label="Player name" data-testid="input-username"/></label>
              <label><span className="label">4-digit PIN</span><input className="field" {...loginForm.register('pin', { required: true, pattern: /^[0-9]{4}$/, setValueAs: value => String(value).replace(/\D/g, '').slice(0, 4) })} type="password" inputMode="numeric" autoComplete="current-password" maxLength={4} placeholder="Your private PIN" aria-label="Four-digit PIN" data-testid="input-pin"/></label>
            </div>
            {error && <div className="error-note" role="alert" style={{ marginTop: 13 }} data-testid="status-signin-error">{error}</div>}
            {sessionError && <div className="error-note" role="status" style={{ marginTop: 13 }}>Could not check your saved session. You can still sign in below.</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 17 }}><button className="btn btn-primary" type="submit" disabled={createSession.isPending} data-testid="button-sign-in">{createSession.isPending ? 'Signing in…' : <>Sign in &amp; play <ArrowRight size={15}/></>}</button></div>
          </form></Form>
        </>}
      </section>
      <section style={{ maxWidth: 730, margin: '34px auto 0', padding: '0 8px', display: 'flex', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap', color: '#81828c', fontSize: 11 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}><Lightbulb size={14} color="#c38d2d"/> Hints reveal one thought at a time.</span>
        <Link href="/how-to-play" className="navlink" style={{ padding: 0 }}>See how scoring works <ChevronRight size={13}/></Link>
      </section>
    </main>
  </RouteFrame>;
}

function GameOptions({ category, difficulty, setCategory, setDifficulty }: {
  category: CategoryType; difficulty: DifficultyType; setCategory: (value: CategoryType) => void; setDifficulty: (value: DifficultyType) => void;
}) {
  return <div className="setup-grid">
    <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend className="label">Pick your pace</legend><div className="choice-row">{difficulties.map(([value, label]) => <button type="button" key={value} aria-pressed={difficulty === value} className={`choice ${difficulty === value ? 'selected' : ''}`} onClick={() => setDifficulty(value)} data-testid={`button-difficulty-${value}`}>{label}</button>)}</div></fieldset>
    <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend className="label">Choose a world</legend><div className="choice-row">{categories.map(([value, label]) => <button type="button" key={value} aria-pressed={category === value} className={`choice ${category === value ? 'selected' : ''}`} onClick={() => setCategory(value)} data-testid={`button-category-${value}`}>{label}</button>)}</div></fieldset>
  </div>;
}

function readSession<T>(key: string, fallback: T): T {
  try { const value = sessionStorage.getItem(key); return value ? JSON.parse(value) as T : fallback; } catch { return fallback; }
}

function Play() {
  const [, setPath] = useLocation();
  const qc = useQueryClient();
  const sessionQuery = useGetPlayerSession();
  const [game, setGame] = useState<GameStart | null>(() => readSession<GameStart | null>('wordwhiz-game', null));
  const [result, setResult] = useState<GameActionResult | null>(() => readSession<GameActionResult | null>('wordwhiz-result', null));
  const guessForm = useForm<{ guess: string }>({ defaultValues: { guess: '' } });
  const guessValue = guessForm.watch('guess');
  const [guesses, setGuesses] = useState<string[]>(() => readSession<string[]>('wordwhiz-guesses', []));
  const [clues, setClues] = useState<string[]>(() => readSession<string[]>('wordwhiz-clues', []));
  const [revealedHints, setRevealedHints] = useState<string[]>(() => readSession<string[]>('wordwhiz-hints', []));
  const [knownLetters, setKnownLetters] = useState<Record<number, string>>(() => readSession<Record<number, string>>('wordwhiz-known-letters', {}));
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState('');
  const submit = useSubmitGuess();
  const clue = useRequestExtraClue();
  const giveUp = useGiveUpGame();
  const ended = Boolean(result?.gameOver);
  useEffect(() => {
    if (!game || ended) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [game?.id, ended]);
  const elapsedSeconds = game ? Math.max(0, Math.floor((now - new Date(game.startedAt).getTime()) / 1000)) : 0;
  const timerLabel = `${String(Math.floor(elapsedSeconds / 60)).padStart(2, '0')}:${String(elapsedSeconds % 60).padStart(2, '0')}`;
  const timeBonus = Math.floor(Math.max(0, 50 - elapsedSeconds / 6));
  const baseScore = game?.difficulty === Difficulty.easy ? 100 : game?.difficulty === Difficulty.medium ? 200 : 300;
  const liveScore = Math.max(0, baseScore - guesses.length * 20 - clues.length * 30 + timeBonus);
  const updateResult = (data: GameActionResult) => {
    setResult(data);
    sessionStorage.setItem('wordwhiz-result', JSON.stringify(data));
    if (data.gameOver) {
      void qc.invalidateQueries({ queryKey: getGetPlayerStatsQueryKey() });
      void qc.invalidateQueries({ queryKey: getGetLeaderboardQueryKey() });
      void qc.invalidateQueries({ queryKey: getGetAiLogsQueryKey() });
    }
  };
  const submitGuess = guessForm.handleSubmit(({ guess: submittedGuess }) => {
    if (!game || !submittedGuess.trim()) return;
    const cleanGuess = submittedGuess.trim();
    setError('');
    submit.mutate({ data: { gameId: game.id, guess: cleanGuess } }, {
      onSuccess: data => {
        const next = [...guesses, cleanGuess];
        setGuesses(next);
        sessionStorage.setItem('wordwhiz-guesses', JSON.stringify(next));
        const nextLetters = { ...knownLetters };
        data.correctPositions.forEach(position => { nextLetters[position] = cleanGuess[position]?.toUpperCase() ?? ''; });
        setKnownLetters(nextLetters);
        sessionStorage.setItem('wordwhiz-known-letters', JSON.stringify(nextLetters));
        if (data.revealedHint) {
          const hints = [...revealedHints, data.revealedHint];
          setRevealedHints(hints);
          sessionStorage.setItem('wordwhiz-hints', JSON.stringify(hints));
        }
        guessForm.reset({ guess: '' });
        updateResult(data);
      },
      onError: e => setError(friendlyError(e, 'Your guess could not be checked. Try once more.')),
    });
  });
  const requestClue = () => {
    if (!game) return;
    setError('');
    clue.mutate({ data: { gameId: game.id } }, {
      onSuccess: data => {
        const next = [...clues, data.clue];
        setClues(next);
        sessionStorage.setItem('wordwhiz-clues', JSON.stringify(next));
      },
      onError: e => setError(friendlyError(e, 'No extra clue just yet. Please try again.')),
    });
  };
  const surrender = () => {
    if (!game) return;
    setError('');
    giveUp.mutate({ data: { gameId: game.id } }, {
      onSuccess: updateResult,
      onError: e => setError(friendlyError(e, 'We could not wrap up this round. Try again.')),
    });
  };
  if (!sessionQuery.data) return <RouteFrame><main className="page"><div className="panel empty-state"><div className="empty-mark"><Target/></div><h1 className="display" style={{ fontSize: 32 }}>Your next word starts at home.</h1><p className="side-note">Sign in or start a round from the home screen.</p><Link href="/" className="btn btn-primary" style={{ textDecoration: 'none', marginTop: 12 }} data-testid="link-home-setup">Back to setup <ArrowRight size={15}/></Link></div></main></RouteFrame>;
  if (!game) return <RouteFrame session={sessionQuery.data}><main className="page"><div className="panel empty-state"><div className="empty-mark"><Brain/></div><h1 className="display" style={{ fontSize: 34 }}>No puzzle in progress.</h1><p className="side-note">Pick a difficulty and category to get a fresh word.</p><Link href="/" className="btn btn-primary" style={{ textDecoration: 'none', marginTop: 13 }} data-testid="link-start-from-play">Set up a round <ArrowRight size={15}/></Link></div></main></RouteFrame>;
  if (ended && result) return <RouteFrame session={sessionQuery.data}><main className="page pop-in">
    <div className="page-heading"><div><div className="eyebrow">Round complete · {categoryLabel(game.category)}</div><h1 className="display">{result.won ? 'Nicely whizzed.' : 'That was a thinker.'}</h1></div><span className="badge"><Clock3 size={13}/> {cap(game.difficulty)} round</span></div>
    <section className="panel" style={{ maxWidth: 680, margin: '0 auto', padding: 25 }}>
      <div className={`result-banner ${result.won ? '' : 'loss'}`}><div className="eyebrow">{result.won ? 'You found it' : 'Mystery solved'}</div><div className="display" style={{ fontSize: 42, marginTop: 8, color: '#292d43' }} data-testid="text-final-word">{result.finalWord || '—'}</div><p style={{ margin: '9px 0 0', color: '#737484', fontSize: 13 }}>{result.message}</p></div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '6px 0 17px' }}><span className="eyebrow">Your score</span><span className="display" style={{ fontSize: 36, color: '#4d41b9' }} data-testid="text-final-score">{result.breakdown?.finalScore ?? result.liveScore}</span></div>
      {result.breakdown && <div className="score-grid">
        <span>Word solved</span><strong>+{result.breakdown.basePoints}</strong>
        <span>Guess penalties</span><strong>{result.breakdown.wrongGuessPenalty}</strong>
        <span>Clue use</span><strong>{result.breakdown.extraCluePenalty}</strong>
        <span>Time bonus</span><strong>+{result.breakdown.timeBonus}</strong>
        <strong style={{ fontSize: 13, color: '#292d43' }}>Final score</strong><strong style={{ fontSize: 16, color: '#4d41b9' }}>{result.breakdown.finalScore}</strong>
      </div>}
      {result.personalBest && <div className="badge" style={{ marginTop: 13 }}><Crown size={13}/> New personal best</div>}
      {result.feedback && <p className="side-note" style={{ marginTop: 17 }} data-testid="text-result-feedback">{result.feedback}</p>}
      <div style={{ display: 'flex', gap: 10, marginTop: 22, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-primary" onClick={() => { clearStoredRound(); setPath('/'); }} data-testid="button-play-again">Play Again <RefreshCw size={15}/></button>
        <Link href="/leaderboard" className="btn btn-soft" style={{ textDecoration: 'none' }} data-testid="link-result-leaderboard">View Leaderboard <Trophy size={15}/></Link>
      </div>
    </section>
  </main></RouteFrame>;
  const remaining = result?.attemptsRemaining ?? game.attemptsRemaining;
  return <RouteFrame session={sessionQuery.data}><main className="page pop-in">
    <div className="page-heading"><div><div className="eyebrow">Your mystery word</div><h1 className="display" style={{ fontSize: 43 }}>Think it through.</h1></div><div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}><span className="badge"><Sparkles size={13}/> {categoryLabel(game.category)} · {cap(game.difficulty)}</span><span className="badge timer-badge" aria-label={`Time elapsed ${timerLabel}`} data-testid="text-game-timer"><Clock3 size={13}/> {timerLabel}</span></div></div>
    <div className="play-layout">
      <section className="panel game-card">
        <div className="game-header"><div><div className="eyebrow">Clue 01 · first thought</div><div style={{ fontSize: 14, color: '#777987', marginTop: 6 }}>{game.wordLength} letters, one answer</div></div><div className="badge"><Activity size={13}/> Live round</div></div>
        <div className="hint-card"><span style={{ fontSize: 10, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.9px', color: '#776dc5' }}>Your first clue</span><div style={{ marginTop: 7 }} data-testid="text-first-hint">{game.firstHint}</div></div>
        <div className="word-slots" aria-label={`${game.wordLength} letter mystery word`} data-testid="display-word-slots">
          {Array.from({ length: game.wordLength }, (_, index) => <div key={index} className={`word-slot ${knownLetters[index] ? 'revealed' : ''}`} aria-label={knownLetters[index] ? `Letter ${index + 1}: ${knownLetters[index]}` : `Letter ${index + 1} hidden`} data-testid={`slot-letter-${index}`}>{knownLetters[index] ?? ''}</div>)}
        </div>
        {revealedHints.map((hint, index) => <div className="hint-card revealed-hint" key={`${hint}-${index}`} data-testid={`text-revealed-hint-${index}`}><span className="eyebrow">Hint {index + 2}</span><div style={{ marginTop: 7 }}>{hint}</div></div>)}
        <Form {...guessForm}><form className="guess-row" onSubmit={submitGuess} data-testid="form-guess">
          <input className="field" {...guessForm.register('guess', { maxLength: 32 })} disabled={submit.isPending} placeholder="Type your best guess…" autoComplete="off" aria-label="Enter your word guess" data-testid="input-guess"/>
          <button className="btn btn-primary" type="submit" disabled={submit.isPending || !guessValue.trim()} data-testid="button-submit-guess">{submit.isPending ? 'Checking…' : <>Guess <ArrowRight size={15}/></>}</button>
        </form></Form>
        {error && <div className="error-note" role="alert" style={{ marginTop: 13 }} data-testid="status-game-error">{error}</div>}
        {result?.message && !ended && <div role="status" className={`hint-card ${result.correct ? '' : ''}`} style={{ background: result.correct ? '#edf7f2' : '#fff7e8', borderColor: result.correct ? '#d9eee5' : '#f3e7ca', marginTop: 16, marginBottom: 0 }} data-testid="status-guess-feedback">{result.message}</div>}
        {guesses.length > 0 && <div style={{ marginTop: 19, display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }} aria-label="Previous guesses">{guesses.map((word, index) => <span key={`${word}-${index}`} className="badge" style={{ background: index === guesses.length - 1 && result?.correct ? '#eaf6f0' : '#f4f1eb', color: index === guesses.length - 1 && result?.correct ? '#26745f' : '#6f7180' }} data-testid={`text-guess-${index}`}>{word}</span>)}</div>}
      </section>
      <aside className="game-aside">
        <section className="panel aside-card"><div className="eyebrow">Guesses left</div><div className="stat-number" style={{ marginTop: 13 }} data-testid="text-attempts-remaining">{remaining}</div><div className="attempt-dots" aria-label={`${remaining} guesses remaining`}>{Array.from({ length: Math.min(game.attemptsRemaining, 8) }, (_, i) => <span key={i} className={`attempt-dot ${i < remaining ? 'live' : ''}`}/>)}</div><p className="side-note">Each guess gets you a little closer.</p></section>
        <section className="panel aside-card"><div style={{ display: 'flex', alignItems: 'center', gap: 7 }} className="eyebrow"><Trophy size={13}/> Current score</div><div className="stat-number" style={{ marginTop: 13 }} data-testid="text-live-score">{liveScore}</div><p className="side-note">Keep clues and wrong guesses low for a bigger finish.</p></section>
        <section className="panel aside-card"><div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><div className="eyebrow">Extra clues</div><span className="badge">{clues.length} used</span></div>
          {clues.length ? <div className="clue-list">{clues.map((item, i) => <div className="clue-item" key={`${item}-${i}`} data-testid={`text-extra-clue-${i}`}><strong>0{i + 2}</strong> · {item}</div>)}</div> : <p className="side-note">Ask for a nudge if you need one. It may affect your score.</p>}
          <p className="side-note">Each extra clue costs 30 points. Maximum two per game.</p>
          <button type="button" className="btn btn-soft" style={{ width: '100%', marginTop: 13 }} onClick={requestClue} disabled={clue.isPending || clues.length >= 2 || ended} aria-label="Ask AI for an extra clue, costs 30 points" data-testid="button-request-clue"><Lightbulb size={14}/>{clue.isPending ? 'Finding a clue…' : clues.length >= 2 ? 'No clues remaining' : 'Ask AI for a clue · 30 pts'}</button>
          <button type="button" className="btn btn-quiet" style={{ width: '100%', marginTop: 8 }} onClick={surrender} disabled={giveUp.isPending || ended} data-testid="button-give-up">{giveUp.isPending ? 'Wrapping up…' : 'Give up'}</button>
        </section>
      </aside>
    </div>
  </main></RouteFrame>;
}

function Leaderboard() {
  const [difficulty, setDifficulty] = useState('');
  const [category, setCategory] = useState('');
  const params = useMemo(() => ({
    ...(difficulty ? { difficulty: difficulty as DifficultyType } : {}),
    ...(category ? { category: category as CategoryType } : {}),
  }), [difficulty, category]);
  const query = useGetLeaderboard(params);
  const rows = query.data ?? [];
  return <RouteFrame><main className="page pop-in">
    <div className="page-heading"><div><div className="eyebrow">A little friendly rivalry</div><h1 className="display">Word whizzes.</h1><p className="side-note">The sharpest scores from players around the world.</p></div><div className="filters">
      <label className="eyebrow" htmlFor="leader-difficulty">Filter</label>
      <select id="leader-difficulty" className="select" aria-label="Filter by difficulty" value={difficulty} onChange={e => setDifficulty(e.target.value)} data-testid="select-leaderboard-difficulty"><option value="">All levels</option>{difficulties.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select>
      <select className="select" aria-label="Filter by category" value={category} onChange={e => setCategory(e.target.value)} data-testid="select-leaderboard-category"><option value="">All worlds</option>{categories.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select>
    </div></div>
    <section className="panel table-wrap">
      {query.isLoading ? <div style={{ padding: 26, display: 'grid', gap: 18 }}>{[1,2,3,4,5].map(x=><div key={x} className="skeleton" style={{ width: `${94 - x * 7}%` }}/>)}</div> : query.isError ? <div className="empty-state"><div className="empty-mark"><Activity/></div><h3>Scores are taking a breather.</h3><p className="side-note">We couldn't load the board right now.</p><button type="button" className="btn btn-soft" onClick={() => void query.refetch()} data-testid="button-retry-leaderboard"><RefreshCw size={14}/> Try again</button></div> : rows.length === 0 ? <div className="empty-state"><div className="empty-mark"><Trophy/></div><h3>Open space at the top.</h3><p className="side-note">No scores match these filters yet. Set a new record.</p><Link href="/" className="btn btn-primary" style={{ textDecoration: 'none', marginTop: 10 }} data-testid="link-leaderboard-play">Play a round <ArrowRight size={14}/></Link></div> : <table className="score-table"><thead><tr><th>Rank</th><th>Player</th><th>Score</th><th>Difficulty</th><th>Category</th><th>Attempts used</th><th>Date</th></tr></thead><tbody>{rows.map((row, i) => <tr key={`${row.rank}-${row.username}-${row.date}`} data-testid={`row-leaderboard-${row.rank}`}><td><span className={`rank-pill ${i < 3 ? 'top' : ''}`}>{row.rank === 1 ? <Crown size={13}/> : row.rank}</span></td><td><span className="table-player"><span className="mini-avatar">{initials(row.username)}</span>{row.username}</span></td><td className="score-text">{row.score.toLocaleString()}</td><td>{cap(row.difficulty)}</td><td>{categoryLabel(row.category)}</td><td>{row.attemptsUsed}</td><td>{formatDate(row.date)}</td></tr>)}</tbody></table>}
    </section>
    <div style={{ marginTop: 16, color: '#8a8b94', fontSize: 11, display: 'flex', alignItems: 'center', gap: 7 }}><Medal size={14}/> One clever guess at a time.</div>
  </main></RouteFrame>;
}

function Stats() {
  const session = useGetPlayerSession();
  const statsQuery = useGetPlayerStats({ query: { enabled: !!session.data, queryKey: getGetPlayerStatsQueryKey() } });
  const stats = statsQuery.data;
  return <RouteFrame session={session.data}><main className="page pop-in">
    <div className="page-heading"><div><div className="eyebrow">{session.data ? `Your corner, ${session.data.username}` : 'Player snapshot'}</div><h1 className="display">The numbers.</h1></div><Link href="/" className="btn btn-primary" style={{ textDecoration: 'none' }} data-testid="link-stats-play">Play again <ArrowRight size={15}/></Link></div>
    {!session.data ? <div className="panel empty-state"><div className="empty-mark"><BarChart3/></div><h3>Your story starts with a sign-in.</h3><p className="side-note">Sign in to see your rounds, streaks, and personal bests.</p><Link href="/" className="btn btn-primary" style={{ textDecoration: 'none', marginTop: 10 }} data-testid="link-stats-signin">Go to sign in <ArrowRight size={14}/></Link></div>
      : statsQuery.isLoading ? <div className="stats-grid">{[1,2,3,4].map(i=><div className="panel metric-card" key={i}><div className="skeleton" style={{ width: '44%' }}/><div className="skeleton" style={{ width: '58%', height: 32, marginTop: 20 }}/></div>)}</div> : statsQuery.isError ? <div className="panel empty-state"><div className="empty-mark"><Activity/></div><h3>Your stats are taking a pause.</h3><p className="side-note">We couldn't load your player summary.</p><button type="button" className="btn btn-soft" onClick={() => void statsQuery.refetch()} data-testid="button-retry-stats"><RefreshCw size={14}/> Try again</button></div> : !stats ? <div className="panel empty-state"><div className="empty-mark"><BarChart3/></div><h3>First round, fresh slate.</h3><p className="side-note">Play a game and your story will start right here.</p><Link href="/" className="btn btn-primary" style={{ textDecoration: 'none', marginTop: 10 }} data-testid="link-stats-empty-play">Start your first round <ArrowRight size={14}/></Link></div> : <>
      <section className="stats-grid">
        {[['Games played', stats.gamesPlayed, 'All the rounds you have taken on'], ['Wins', stats.wins, 'Mysteries cracked'], ['Win rate', `${stats.winRate}%`, 'The share you solve'], ['Best score', stats.bestScore.toLocaleString(), 'Your personal high']].map(([label, value, note]) => <article className="panel metric-card" key={label} data-testid={`metric-${String(label).toLowerCase().replaceAll(' ', '-')}`}><div className="eyebrow">{label}</div><div className="stat-number">{value}</div><div className="metric-foot">{note}</div></article>)}
      </section>
      <div className="stats-lower">
        <section className="panel aside-card"><div className="eyebrow">Your best by level</div><div style={{ fontFamily: 'var(--app-font-display)', fontSize: 20, marginTop: 6 }}>A rising wordsmith.</div>
          <div className="difficulty-list">{difficulties.map(([level]) => {
            const best = stats.bestByDifficulty.find(item => item.difficulty === level)?.bestScore ?? 0;
            const max = Math.max(1, ...stats.bestByDifficulty.map(x => x.bestScore));
            return <div className="difficulty-line" key={level}><span>{cap(level)}</span><div className="bar-track"><div className="bar-fill" style={{ width: `${Math.max(best ? 5 : 0, best / max * 100)}%` }}/></div><span style={{ textAlign: 'right', fontFamily: 'var(--app-font-mono)' }}>{best}</span></div>;
          })}</div>
          <div style={{ marginTop: 25, paddingTop: 17, borderTop: '1px solid #eee9df', display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#7c7e89' }}><span>Average score</span><strong style={{ color: '#393d52', fontFamily: 'var(--app-font-mono)' }}>{stats.averageScore.toLocaleString()}</strong></div>
        </section>
        <section className="panel table-wrap"><div style={{ padding: '20px 20px 0' }}><div className="eyebrow">Your recent rounds</div><h2 style={{ fontFamily: 'var(--app-font-display)', fontSize: 21, margin: '6px 0 0' }}>Little victories, lately.</h2></div>
          {stats.recentGames.length === 0 ? <div className="empty-state"><p className="side-note">Your played games will appear here.</p></div> : <table className="score-table" style={{ minWidth: 420 }}><thead><tr><th>Round</th><th>Result</th><th>Score</th><th>Date</th></tr></thead><tbody>{stats.recentGames.map(game => <tr key={game.id} data-testid={`row-recent-game-${game.id}`}><td><div style={{ color: '#33374b', fontWeight: 800 }}>{categoryLabel(game.category)}</div><div style={{ fontSize: 10, color: '#888a95', marginTop: 4 }}>{cap(game.difficulty)} · {game.attemptsUsed} guesses</div></td><td><span className="badge" style={{ background: game.won ? '#eaf6f0' : '#f4f1eb', color: game.won ? '#27735f' : '#777986' }}>{game.won ? 'Solved' : 'Unsolved'}</span></td><td className="score-text">{game.score}</td><td>{formatDate(game.date)}</td></tr>)}</tbody></table>}
        </section>
      </div>
    </>}
  </main></RouteFrame>;
}

function HowToPlay() {
  const steps = [
    ['Pick a world', 'Choose a topic and a difficulty. WordWhiz creates a new mystery word for that round.'],
    ['Read the clue', 'Start with one thoughtful hint and the number of letters. The answer stays hidden while you play.'],
    ['Make a guess', 'Type a word and submit it. Use the feedback and each remaining attempt to narrow it down.'],
    ['Ask for a nudge', 'You can ask AI for up to two extra clues. Each one costs 30 points.'],
  ];
  return <RouteFrame><main className="page pop-in">
    <div className="page-heading"><div><div className="eyebrow">A minute to learn, a lifetime of wordplay</div><h1 className="display">How to whizz.</h1><p className="side-note">A friendly game of deduction, with a little help from AI.</p></div><span className="badge"><CircleHelp size={13}/> Rules, made simple</span></div>
    <div className="how-grid">
      <div className="step-list">{steps.map(([title, copy], index) => <article className="panel step-card" key={title} data-testid={`step-how-to-${index + 1}`}><div className="step-index">0{index + 1}</div><div><h3>{title}</h3><p>{copy}</p></div></article>)}</div>
      <aside style={{ display: 'grid', alignContent: 'start', gap: 14 }}>
        <section className="panel aside-card" style={{ padding: 24 }}><div className="empty-mark" style={{ margin: '0 0 17px' }}><Award size={23}/></div><div className="eyebrow">The score, simply</div><h2 style={{ fontFamily: 'var(--app-font-display)', fontSize: 24, lineHeight: 1.2, margin: '8px 0 12px' }}>Solve it clean. Score it big.</h2><p className="side-note" style={{ fontSize: 12 }}>Easy words have 4–6 letters, 6 attempts, and 100 base points. Medium has 6–8 letters, 5 attempts, and 200 base points. Hard has 8–12 letters, 4 attempts, and 300 base points.</p><p className="side-note" style={{ fontSize: 12 }}>Score = base points − 20 per wrong guess − 30 per extra clue + time bonus. The time bonus is max(0, 50 − seconds ÷ 6), rounded down. A win scores at least 10 points; a loss scores 0.</p><div style={{ marginTop: 18, display: 'grid', gap: 12 }}>{[['Solve the word', 'Earn the core points'], ['Fewer misses', 'Keep more of your score'], ['Fewer clues', 'Save points by trusting your hunch'], ['Quick thinking', 'A time bonus may reward pace']].map(([title, body]) => <div key={title} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, paddingBottom: 10, borderBottom: '1px solid #eee9df', fontSize: 11 }}><strong style={{ color: '#41455a' }}>{title}</strong><span style={{ color: '#80828d', textAlign: 'right' }}>{body}</span></div>)}</div></section>
        <section className="panel aside-card" style={{ background: '#5548c9', color: 'white', border: 0 }}><div style={{ display: 'flex', gap: 12, alignItems: 'center' }}><Sparkles size={20}/><div><strong style={{ fontFamily: 'var(--app-font-display)' }}>Play fair, play curious.</strong><p style={{ fontSize: 11, lineHeight: 1.6, color: '#e4e1ff', margin: '5px 0 0' }}>Every round brings a fresh word. No two clue trails have to feel alike.</p></div></div></section>
      </aside>
    </div>
  </main></RouteFrame>;
}

function AiLogPage() {
  const session = useGetPlayerSession();
  const logsQuery = useGetAiLogs({ query: { enabled: !!session.data, queryKey: getGetAiLogsQueryKey() } });
  const [selected, setSelected] = useState<AiLog | null>(null);
  if (!session.data) return <RouteFrame><main className="page"><div className="panel empty-state"><div className="empty-mark"><X/></div><h1 className="display" style={{ fontSize: 32 }}>This view is private.</h1><p className="side-note">Sign in to view evaluation records.</p><Link href="/" className="btn btn-primary" style={{ textDecoration: 'none', marginTop: 12 }} data-testid="link-ailog-signin">Go to sign in <ArrowRight size={14}/></Link></div></main></RouteFrame>;
  return <RouteFrame session={session.data}><main className="page pop-in">
     <div className="page-heading"><div><div className="eyebrow">Internal evaluation view</div><h1 className="display">AI activity log.</h1><p className="side-note">Prompt and response records for quality review. Active-round answers stay hidden until the round ends.</p></div><span className="badge"><Activity size={13}/> Signed-in only</span></div>
    <section className="panel">
      {logsQuery.isLoading ? <div style={{ padding: 23, display: 'grid', gap: 15 }}>{[1,2,3].map(i=><div key={i} className="skeleton" style={{ height: 48 }}/>)}</div> : logsQuery.isError ? <div className="empty-state"><div className="empty-mark"><Activity/></div><h3>Log records are unavailable.</h3><p className="side-note">Try loading the evaluation log again.</p><button type="button" className="btn btn-soft" onClick={() => void logsQuery.refetch()} data-testid="button-retry-ailog"><RefreshCw size={14}/> Try again</button></div> : !logsQuery.data?.length ? <div className="empty-state"><div className="empty-mark"><BookOpen/></div><h3>No evaluations recorded yet.</h3><p className="side-note">AI evaluation details will appear here when available.</p></div> : logsQuery.data.map(log => <article className="log-item" key={log.id} data-testid={`row-ailog-${log.id}`}>
        <div className="log-meta"><span className="badge" style={{ padding: '5px 8px' }}>{log.type}</span><span>{new Date(log.time).toLocaleString()}</span><span className="badge" style={{ background: log.validationPassed ? '#eaf6f0' : '#fff0ee', color: log.validationPassed ? '#26745f' : '#a23d36' }}>{log.validationPassed ? 'Validated' : 'Review needed'}</span><span>{log.source}</span>
          <button type="button" className="btn btn-quiet" style={{ marginLeft: 'auto', padding: '7px 10px' }} onClick={() => setSelected(selected?.id === log.id ? null : log)} aria-expanded={selected?.id === log.id} data-testid={`button-view-ailog-${log.id}`}>{selected?.id === log.id ? 'Hide details' : 'Inspect'}</button>
        </div>
        {selected?.id === log.id && <div className="pop-in"><p style={{ color: '#6e7180', fontSize: 11 }}>{log.validationNote}</p><pre><strong>Prompt</strong>{'\n'}{log.prompt}{'\n\n'}<strong>Raw response</strong>{'\n'}{log.rawResponse}</pre></div>}
      </article>)}
    </section>
  </main></RouteFrame>;
}

function Router() {
  const [location] = useLocation();
  const sessionQuery = useGetPlayerSession();
  return <ErrorBoundary resetKey={location}>
    <Switch>
      <Route path="/" component={Home}/>
      <Route path="/play" component={Play}/>
      <Route path="/leaderboard" component={Leaderboard}/>
      <Route path="/stats" component={Stats}/>
      <Route path="/how-to-play" component={HowToPlay}/>
      <Route path="/ailog">{() => <AiLogPage key={sessionQuery.data?.id ?? 'signed-out'}/>}</Route>
      <Route component={NotFound}/>
    </Switch>
  </ErrorBoundary>;
}

function App() {
  return <QueryClientProvider client={queryClient}><TooltipProvider><WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}><Router/></WouterRouter><Toaster/></TooltipProvider></QueryClientProvider>;
}

export default App;

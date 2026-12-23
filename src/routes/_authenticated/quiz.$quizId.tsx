import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Monitor, RotateCcw, Square } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Brand } from "@/components/site/Brand";
import { SITE } from "@/config/site";
import {
  getQuizAdmin,
  listParticipants,
  listQuestionsAdmin,
  quizAction,
  renameQuiz,
} from "@/lib/quizzes.functions";
import { HostControls } from "@/components/HostControls";
import { QuizAnalytics } from "@/components/QuizAnalytics";
import { QuizPresentation } from "@/components/QuizPresentation";
import { Leaderboard } from "@/components/quiz-builder/Leaderboard";
import { QuestionsStep } from "@/components/quiz-builder/QuestionsStep";
import { SettingsStep } from "@/components/quiz-builder/SettingsStep";
import { ShareStep } from "@/components/quiz-builder/ShareStep";
import { StepNav } from "@/components/quiz-builder/StepNav";
import { useQuizTimer } from "@/hooks/useQuizTimer";

import { toOptions } from "@/lib/quiz";
import {
  isQuestionReady,
  QUIZ_STEPS,
  resolveStep,
  type QuestionRow,
  type QuizStep,
} from "@/lib/quiz-steps";

export const Route = createFileRoute("/_authenticated/quiz/$quizId")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: `Quiz control room — ${SITE.name}` },
      { name: "description", content: "Write questions, share the link and run the live session." },
      { property: "og:title", content: `Quiz control room — ${SITE.name}` },
      { property: "og:description", content: "Write questions and run the live session." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { step?: QuizStep } => {
    const step = QUIZ_STEPS.find((value) => value === search["step"]);
    return step ? { step } : {};
  },
  component: QuizControl,
});

function QuizControl() {
  const { quizId } = Route.useParams();
  const { step: requested } = Route.useSearch();
  const navigate = Route.useNavigate();
  const queryClient = useQueryClient();
  const [presenting, setPresenting] = useState(false);
  const [dirtyIds, setDirtyIds] = useState<ReadonlySet<string>>(new Set());

  const quiz = useQuery({
    queryKey: ["quiz", quizId],
    queryFn: () => getQuizAdmin({ data: { quizId } }),
    refetchInterval: 1500,
  });

  const refreshQuiz = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["quiz", quizId] });
  }, [queryClient, quizId]);
  const remaining = useQuizTimer(quiz.data, refreshQuiz);

  const questions = useQuery({
    queryKey: ["questions", quizId],
    queryFn: async (): Promise<QuestionRow[]> =>
      (await listQuestionsAdmin({ data: { quizId } })).map((row) => ({
        ...row,
        options: toOptions(row.options),
      })),
  });

  const participants = useQuery({
    queryKey: ["participants", quizId],
    queryFn: () => listParticipants({ data: { quizId } }),
    refetchInterval: 2500, // polling replaces the old realtime subscription
  });

  const goTo = useCallback(
    (step: QuizStep) => {
      void navigate({ search: { step } });
      window.scrollTo({ top: 0 });
    },
    [navigate],
  );

  const setStatus = useMutation({
    mutationFn: async (action: "lobby" | "start" | "end") => {
      await quizAction({ data: { quizId, action } });
    },
    onSuccess: async (_data, action) => {
      await queryClient.invalidateQueries({ queryKey: ["quiz", quizId] });
      goTo(action === "lobby" ? "share" : action === "start" ? "play" : "results");
      if (action === "start") setPresenting(true);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Update failed"),
  });

  const onDirtyChange = useCallback((id: string, dirty: boolean) => {
    setDirtyIds((current) => {
      if (current.has(id) === dirty) return current;
      const next = new Set(current);
      if (dirty) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const status = quiz.data?.status ?? "draft";
  const rows = questions.data ?? [];
  const players = participants.data ?? [];
  const ready = rows.length > 0 && rows.every(isQuestionReady) && dirtyIds.size === 0;
  const step = resolveStep(requested, status);
  const current = quiz.data ? rows[quiz.data.skip_signal] : undefined;
  const refreshHost = () => {
    void queryClient.invalidateQueries({ queryKey: ["quiz", quizId] });
  };

  const canOpen = (target: QuizStep) => {
    if (status === "live") return target === "play";
    if (target === "play") return false;
    if (target === "results") return status === "ended";
    return target === "questions" || ready;
  };

  return (
    <div className="min-h-screen confetti-bg">
      {quiz.data && (
        <QuizPresentation
          open={presenting}
          onOpenChange={setPresenting}
          quiz={quiz.data}
          questions={rows}
          players={players}
          remaining={remaining}
          busy={setStatus.isPending}
          onStart={() => setStatus.mutate("start")}
          onEnd={() => setStatus.mutate("end")}
          onChanged={refreshHost}
        />
      )}
      <header className="mx-auto flex max-w-3xl items-center justify-between gap-2 px-4 py-4 sm:px-6 sm:py-6">
        <Button asChild variant="outline" className="chunky rounded-full border-2 font-bold">
          <Link to="/dashboard">
            <ArrowLeft className="size-4" /> Dashboard
          </Link>
        </Button>
        <Brand className="text-xl" />
      </header>

      <main className="mx-auto max-w-3xl space-y-6 px-4 pb-24 sm:px-6">
        {!quiz.data || !questions.data ? (
          <p role="status" className="surface-card p-8 text-center text-muted-foreground">
            {quiz.isError || questions.isError
              ? "We couldn't load this quiz. Refresh to try again."
              : "Loading quiz…"}
          </p>
        ) : (
          <>
            <StepNav steps={QUIZ_STEPS} current={step} enabled={canOpen} onSelect={goTo} />

            {step === "questions" && (
              <>
                <TitleEditor quizId={quizId} title={quiz.data.title} />
                <QuestionsStep
                  quizId={quizId}
                  questions={rows}
                  dirtyIds={dirtyIds}
                  onDirtyChange={onDirtyChange}
                  onNext={() => goTo("settings")}
                />
              </>
            )}

            {step === "settings" && (
              <SettingsStep
                quizId={quizId}
                questions={rows}
                revealAnswers={quiz.data.reveal_answers}
                onBack={() => goTo("questions")}
                onNext={() => goTo("share")}
              />
            )}

            {step === "share" && (
              <ShareStep
                title={quiz.data.title}
                joinCode={quiz.data.join_code}
                status={status}
                players={players}
                canStart={ready}
                busy={setStatus.isPending}
                onBack={() => goTo("settings")}
                onOpenLobby={() => setStatus.mutate("lobby")}
                onStart={() => setStatus.mutate("start")}
                onDisplay={() => setPresenting(true)}
              />
            )}

            {step === "play" && (
              <>
                <section className="surface-card p-4 text-center sm:p-6">
                  <p className="text-sm font-bold text-secondary">
                    Question {quiz.data.skip_signal + 1} of {rows.length}
                  </p>
                  <h1 className="mt-2 break-words text-2xl font-bold">
                    {current?.prompt ?? "Loading question…"}
                  </h1>
                  <p className="mt-3 font-display text-4xl font-bold text-primary">
                    {quiz.data.paused ? "Paused" : `${remaining ?? current?.time_limit ?? 0}s`}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {players.length} {players.length === 1 ? "player" : "players"}
                  </p>
                </section>
                <HostControls quizId={quizId} quiz={quiz.data} onChanged={refreshHost} />
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    onClick={() => setPresenting(true)}
                    className="chunky rounded-xl font-bold"
                  >
                    <Monitor className="size-4" /> Big screen
                  </Button>
                  <Button
                    variant="outline"
                    disabled={setStatus.isPending}
                    onClick={() => setStatus.mutate("end")}
                    className="chunky rounded-xl border-2 font-bold"
                  >
                    <Square className="size-4" /> End quiz
                  </Button>
                </div>
                <Leaderboard quizId={quizId} players={players} />
              </>
            )}

            {step === "results" && (
              <>
                <Leaderboard quizId={quizId} players={players} />
                <QuizAnalytics quizId={quizId} title={quiz.data.title} participants={players} />
                <Button
                  variant="outline"
                  onClick={() => goTo("share")}
                  disabled={!ready}
                  className="chunky rounded-xl border-2 font-bold"
                >
                  <RotateCcw className="size-4" /> Run again
                </Button>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function TitleEditor({ quizId, title }: { quizId: string; title: string }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(title);

  useEffect(() => setValue(title), [title]);

  return (
    <div className="space-y-2">
      <Label htmlFor="quiz-title">Quiz title</Label>
      <Input
        id="quiz-title"
        value={value}
        maxLength={120}
        onChange={(event) => setValue(event.target.value)}
        onBlur={async () => {
          if (value.trim() === title) return;
          try {
            await renameQuiz({ data: { quizId, title: value.trim() } });
            queryClient.invalidateQueries({ queryKey: ["quiz", quizId] });
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "Could not rename");
          }
        }}
        className="h-12 rounded-xl border-2 text-xl font-bold"
      />
    </div>
  );
}

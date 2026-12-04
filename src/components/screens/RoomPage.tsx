"use client";

import { useEffect, useMemo, useOptimistic, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, CookieIcon, Hourglass, Pin, ShieldCheck, X } from "lucide-react";
import {
  By,
  Chip,
  Empty,
  EmptyBody,
  EmptyFine,
  EmptyTitle,
  Feed,
  Field,
  FieldError,
  FieldInput,
  FieldLine,
  FieldSend,
  FieldCount,
  FieldYou,
  Icon,
  PanelPane,
  QRow,
  RoomHead,
  RoomViews,
  Screen,
  Tab,
  TabLink,
  Tabs,
  TabsNavigation,
  Vote,
} from "@/components/kit";
import { answerSurvey, answerWordCloud, askQuestion, setDisplayName, setVote, prepareEmbedParticipation, prepareParticipation } from "@/lib/participant-call";
import { AutoRefresh } from "./AutoRefresh";
import { FeedPages } from "./FeedPages";
import { questionFeedHref, type FeedOptions, type PublicFeedView } from "@/lib/feed";
import { banTimeLeft } from "@/lib/ban";
import { rankQuestions } from "@/lib/question-order";
import { attempt } from "@/lib/action-call";
import { MAX_DISPLAY_NAME, MAX_QUESTION } from "@/lib/limits";
import type { Question, PublicRoom } from "@/lib/rooms";
import { formatRoomStarts } from "@/lib/room-schedule";
import type { PublicSurvey } from "@/lib/surveys";
import { AudienceSurvey } from "./AudienceSurvey";
import { surveyAnswer, wordCloudAnswer } from "@/lib/validation";
import { QuestionAnswer } from "./QuestionAnswer";
import { nameModerationBlockedMessage } from "@/lib/moderation-copy";

/** Screen 2 · the participant's room page. Phone-first; the desktop rendering
 *  is a widened phone.
 *
 *  Everything here is anonymous: bootstrap sets only a signed cookie, and a
 *  later ask, vote, name or survey answer must return it before admission. The
 *  participant row is the only identity the database knows. Questions, votes
 *  and choices appear immediately, then settle to the server's result. */
export function RoomPage({
  code,
  room,
  questions,
  view,
  answeredCount,
  surveys,
  visitorName,
  banned,
  banExpiresAt,
  nameBlockedUntil,
  waitingOnModeration,
  options, nextCursor, embed = false, basePath, demo = false,
}: {
  code: string;
  embed?: boolean;
  /** This is the configured demo room. Its open, non-embedded view gets the
   *  demo footer; the server decides its identity from `DEMO_ROOM_CODE`. */
  demo?: boolean;
  basePath?: string;
  room: PublicRoom;
  questions: Question[];
  view: PublicFeedView;
  answeredCount: number;
  surveys: PublicSurvey[];
  options: FeedOptions;
  nextCursor: string | null;
  visitorName: string | null;
  /** A moderator of the owning workspace has excluded this visitor from its
   *  rooms. There is nothing here for them to read or do. */
  banned: boolean;
  banExpiresAt: string | null;
  /** Naming alone is blocked until this instant; asking and voting remain. */
  nameBlockedUntil?: string | null;
  /** How many of their own questions a moderator has not reached yet. */
  waitingOnModeration: number;
  /** The room's own link, as a square to show the person beside you. */
}) {
  // A closed room is still a room: everything is here to read, and nothing is
  // here to do (revised `2026-08-27`).
  const open = room.status === "open";
  const base = basePath ?? `/r/${code}`;
  const router = useRouter();
  const [asking, startAsking] = useTransition();
  const [voting, startVoting] = useTransition();
  const [namingPending, startNaming] = useTransition();
  const [answering, startAnswering] = useTransition();
  const [optimisticSurveys, setOptimisticSurvey] = useOptimistic(surveys, updateSurveys);
  const answeringSurveys = useRef(new Set<string>());
  const [answeringIds, setAnsweringIds] = useState<ReadonlySet<string>>(() => new Set());
  const [surveyErrors, setSurveyErrors] = useState<Record<string, string>>({});
  const [optimisticQuestions, updateOptimistic] = useOptimistic(
    questions,
    updateQuestions,
  );
  const tab = options.sort;
  const answeredView = view === "answered";
  const request = useRef<{ text: string; id: string } | null>(null);
  const ready = useRef<Promise<boolean> | null>(null);
  function prepare() {
    return ready.current ??= (embed ? prepareEmbedParticipation() : prepareParticipation(code))
      .then(ok => { if (!ok) setCookiesOn(false); return ok; })
      .catch(() => { ready.current = null; setError("Could not connect. Reload to try again."); return false; });
  }
  function setTab(sort: "top" | "recent") {
    router.replace(questionFeedHref(base, { sort, cursor: null }, view), { scroll: false });
  }
  const [naming, setNaming] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [activeNameBlock, setActiveNameBlock] = useState(nameBlockedUntil ?? null);
  const [nameNotice, setNameNotice] = useState<string | null>(null);

  useEffect(() => {
    setActiveNameBlock(nameBlockedUntil ?? null);
    if (!nameBlockedUntil) setNameNotice(null);
  }, [nameBlockedUntil]);

  /* An anonymous participant *is* their cookie: without one
     every action would mint a new participant, so one person would be able to
     vote as many times as they reloaded and could never be banned. So an open
     room asks for cookies before it offers anything to do.

     Starts `true` and is corrected after mount, because the server cannot know:
     the check is `navigator.cookieEnabled`, and a first paint that hid the room
     from everyone until JavaScript answered would be worse than a first paint
     that shows it. The real enforcement is the token itself — this is the
     explanation, not the gate. (`2026-09-03`, building `007`.) */
  const [cookiesOn, setCookiesOn] = useState(true);
  useEffect(() => {
    setCookiesOn(navigator.cookieEnabled);
    if (open && navigator.cookieEnabled) void prepare();
  }, [open]);

  const ranked = useMemo(() => rankQuestions(optimisticQuestions, tab), [optimisticQuestions, tab]);

  function vote(q: Question) {
    // While a vote saves, a press is ignored rather than the button disabled:
    // disabling the focused button drops keyboard focus to the page, and a
    // second Space to take the vote back did nothing (L35, BACKLOG 35).
    if (voting || q.id.startsWith("optimistic:")) return;

    startVoting(async () => {
      updateOptimistic({ type: "toggle-vote", id: q.id });
      if (!await prepare()) return;
      const result = await attempt(() => setVote(code, q.id, !q.voted, embed));
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setError(null);
      router.refresh();

    });
  }

  /** Resolves true once the question is saved, false when it was not — the ask
   *  box then puts the text back unless the person has started another. */
  function ask(text: string): Promise<boolean> {
    if (!request.current || request.current.text !== text) request.current = { text, id: crypto.randomUUID() };
    const requestId = request.current.id;
    const optimisticId = `optimistic:${crypto.randomUUID()}`;

    return new Promise<boolean>(resolve => startAsking(async () => {
      if (!answeredView) updateOptimistic({
        type: "add-question",
        question: {
          id: optimisticId,
          text,
          votes: 1,
          // This is only a provisional state on the asker's phone. SQL reads
          // the current setting under its room lock; the refresh below adopts
          // that result if the host changed moderation while this ask was sent.
          status: room.moderated ? "pending" : "approved",
          pinned: false,
          byName: visitorName,
          mine: true,
          voted: true,
          createdAt: new Date().toISOString(),
          participantId: null,
          answer: null,
          answeredAt: null,
          moderationSource: room.moderated ? "person" : undefined,
        },
      });

      if (!await prepare()) {
        resolve(false);
        return;
      }
      const result = await attempt(() => askQuestion(code, text, requestId, embed));
      if ("error" in result) {
        setError(result.error);
        resolve(false);
        return;
      }
      request.current = null;
      setError(null);
      resolve(true);
      // A saved question can be outside the first ranked page. Recent makes
      // the confirmed row visible even in a busy, unmoderated room.
      if (answeredView || options.cursor || tab !== "recent") {
        router.replace(questionFeedHref(base, { sort: "recent", cursor: null }, "audience"), { scroll: false });
      }
      else router.refresh();
    }));
  }

  function saveName() {
    const next = nameDraft.trim();
    startNaming(async () => {
      if (!await prepare()) return;
      const result = await attempt(() => setDisplayName(code, next, embed));
      if ("error" in result) {
        if ("nameBlockedUntil" in result && result.nameBlockedUntil) {
          setActiveNameBlock(result.nameBlockedUntil);
          setNameNotice(result.error);
          setNaming(false);
          setError(null);
          router.refresh();
          return;
        }
        setError(result.error);
        return;
      }
      setError(null);
      router.refresh();
      setNaming(false);

    });
  }

  function setSurveyPending(id: string, pending: boolean) {
    if (pending) answeringSurveys.current.add(id);
    else answeringSurveys.current.delete(id);
    setAnsweringIds(new Set(answeringSurveys.current));
  }

  function setSurveyError(id: string, message: string | null) {
    setSurveyErrors(current => {
      const next = { ...current };
      if (message) next[id] = message;
      else delete next[id];
      return next;
    });
  }

  function answer(survey: PublicSurvey, optionIds: string[]) {
    if (survey.kind === "word_cloud" || answeringSurveys.current.has(survey.id)) return;
    const parsed = surveyAnswer.safeParse({ surveyId: survey.id, optionIds });
    if (!parsed.success) {
      setSurveyError(survey.id, "Choose an answer before continuing.");
      return;
    }
    const current = survey;
    setSurveyError(current.id, null);
    setSurveyPending(current.id, true);
    startAnswering(async () => {
      // Only this card's choice is optimistic. Each survey keeps its own receipt.
      setOptimisticSurvey({ id: current.id, survey: { ...current, mine: optionIds } });
      try {
        if (!await prepare()) return;
        const result = await attempt(() => answerSurvey(code, current.id, optionIds, embed));
        if ("error" in result) setSurveyError(current.id, result.error);
        // The write hands back the survey it changed, as this visitor may now
        // see it, so the counts arrive on the round trip the tap was already
        // waiting for. Without it the optimistic receipt above put the card in
        // its answered state holding no totals — a live revealed survey withholds
        // them until you answer — so it drew bare text options and grew bars two
        // or three seconds later. One transition instead of two.
        else if (result.survey) setOptimisticSurvey({ id: current.id, survey: result.survey });
        // Reconcile refusals too: another tab may have answered, or the host may
        // have closed it. The transition includes the refresh before polling resumes.
        router.refresh();
      } finally {
        setSurveyPending(current.id, false);
      }
    });
  }

  function answerText(survey: PublicSurvey, text: string) {
    if (survey.kind !== "word_cloud" || answeringSurveys.current.has(survey.id)) return;
    const parsed = wordCloudAnswer.safeParse({ surveyId: survey.id, text });
    if (!parsed.success) { setSurveyError(survey.id, "Use 1–40 characters for your response."); return; }
    const current = survey;
    setSurveyError(current.id, null);
    setSurveyPending(current.id, true);
    startAnswering(async () => {
      // Only this card's receipt is optimistic. Public aggregates come from SQL.
      setOptimisticSurvey({ id: current.id, survey: { ...current, answered: true } });
      try {
        if (!await prepare()) return;
        const result = await attempt(() => answerWordCloud(code, current.id, parsed.data.text, embed));
        if ("error" in result) setSurveyError(current.id, result.error);
        // Same one-round-trip merge as `answer`: the cloud comes back carrying
        // this visitor's own word, so it lands in the picture rather than after it.
        else if (result.survey) setOptimisticSurvey({ id: current.id, survey: result.survey });
        router.refresh();
      } finally {
        setSurveyPending(current.id, false);
      }
    });
  }

  let rank = 0;

  if (room.status === "prepared") {
    const starts = formatRoomStarts(room.startsAt, room.startsTz);
    return (
      <Screen participant compact={embed} meeting={embed} logoKey={room.logoKey}>
        <AutoRefresh />
        <RoomHead name={room.name} live={false} stats={[]} logoKey={room.logoKey} />
        <Empty center middle>
          <EmptyTitle small>This room hasn&apos;t opened yet</EmptyTitle>
          {starts && <EmptyBody small>{starts}</EmptyBody>}
        </Empty>
      </Screen>
    );
  }

  // A ban and a browser with cookies switched off end the same way — there is
  // nothing on this page for them — but for opposite reasons, so they say
  // different things.
  if (banned) {
    return (
      <Screen participant compact={embed} meeting={embed} logoKey={room.logoKey}>
      <AutoRefresh paused={asking || voting || namingPending || answering} />
        <RoomHead name={room.name} live={false} stats={[]} logoKey={room.logoKey} />
        <Empty center middle>
          <EmptyTitle small>You can&rsquo;t take part in this room right now.</EmptyTitle>
          <EmptyBody small>
            A moderator paused your participation across this organization&rsquo;s rooms. You can take
            part here again {banExpiresAt ? banTimeLeft(banExpiresAt) : "after the 24-hour ban ends"}.
          </EmptyBody>
          <EmptyFine>Your existing questions stay hidden. If this looks wrong, speak to whoever is running the session.</EmptyFine>
        </Empty>
      </Screen>
    );
  }

  if (open && !cookiesOn) {
    return (
      <Screen participant compact={embed} meeting={embed} logoKey={room.logoKey}>
      <AutoRefresh paused={asking || voting || namingPending || answering} />
        <RoomHead name={room.name} live stats={[]} logoKey={room.logoKey} />
        <Empty center middle>
          <Icon glyph={CookieIcon} size={22} />
          <EmptyTitle small>Turn cookies on to join this room.</EmptyTitle>
          <EmptyBody small>
            An open room has to be able to tell you apart from everyone else in it — that is what
            keeps your question yours and counts your vote and survey answer once. We do it with one cookie that
            holds a random number and nothing else: no account, no name, no tracking.
          </EmptyBody>
          <EmptyFine>
            Allow cookies for this site and reload. Reading a closed room needs none.
          </EmptyFine>
        </Empty>
      </Screen>
    );
  }

  return (
    <Screen participant compact={embed} meeting={embed} logoKey={room.logoKey} demo={demo && open && !embed}>
      <AutoRefresh paused={asking || voting || namingPending || answering} />
      {/* The demo demonstrates an ordinary room, so nothing special precedes
          its name. Its footer alone carries the pitch and reset disclosure.
          Closed demos do not reset: they need only the ordinary, unconditional
          offer. Prepared, banned and cookie-required branches likewise render
          the ordinary footer; embeds keep the ordinary meeting surface. */}
      <RoomHead
        logoKey={room.logoKey}
        name={room.name}
        live={open}
        stats={[
          { label: "Active (5m)", value: room.here },
          { label: "Questions", value: room.questionCount },
          open
            ? { label: "Open", value: room.openFor ?? "—" }
            : { label: "Closed", value: room.closedOn ?? "—" },
        ]}
      >
      </RoomHead>

      {optimisticSurveys.map(survey => <AudienceSurvey key={survey.id} survey={survey} pending={answeringIds.has(survey.id)}
        roomOpen={open} answer={(optionIds) => answer(survey, optionIds)} answerText={(text) => answerText(survey, text)}
        error={surveyErrors[survey.id] ?? null} />)}
      {Object.entries(surveyErrors).filter(([id]) => !optimisticSurveys.some(survey => survey.id === id)).map(([id, message]) => <PanelPane key={id}>
        <span role="alert"><FieldError>{message}</FieldError></span>
      </PanelPane>)}

      <RoomViews>
        <TabsNavigation label="Question view">
          <TabLink selected={!answeredView}
            href={questionFeedHref(base, { ...options, cursor: answeredView ? null : options.cursor }, "audience")}>
            {/* A closed room is not live (owner, `2026-11-07`, call 2). */}
            {open ? "Live" : "Questions"}
          </TabLink>
          <TabLink selected={answeredView}
            href={questionFeedHref(base, { ...options, cursor: answeredView ? options.cursor : null }, "answered")}>
            Answered ({answeredCount})
          </TabLink>
        </TabsNavigation>
      </RoomViews>

      {ranked.length > 0 && (
        <Tabs>
          <Tab selected={tab === "top"} onClick={() => setTab("top")}>
            Top
          </Tab>
          <Tab selected={tab === "recent"} onClick={() => setTab("recent")}>
            Recent
          </Tab>
        </Tabs>
      )}

      <Feed>
        {ranked.length === 0 ? (
          <Empty center>
                {/* The same title in both states, because this screen cannot tell the
                difference it used to claim. A moderated room whose questions were
                never approved shows nothing to anyone but their own askers, so
                "No questions were asked." was false for exactly the rooms most
                likely to be empty — and stage D made it contradict itself, since
                the host can now turn moderation off on a closed room and publish
                the very questions this line said did not exist. The queue is
                what this page can see, so the queue is what it talks about
                (round 12, `2026-09-17`, inside round 11's own fix).

                The body no longer says the queue "stays as it ended" either
                (round 13, same day, inside round 12's own fix). `RoomModeration`
                is mounted on a closed console too and `set_room_moderation`
                does not look at room status, so a host can close a moderated
                room and afterwards publish every question that was waiting —
                the list a stranger had just been told was finished. Closing
                stops asking and voting, which is all this sentence now claims,
                because it is the part that is true of every closed room.

                And the body no longer says "the first" either. Round 12 took
                the history out of the title and left it standing one line
                below, dressed as an invitation: this feed withholds other
                people's pending questions, so a room holding three of them
                renders this very block and told the reader theirs would be
                first. An imperative makes a claim about the room just as a
                sentence does, and this one is false wherever the title's was.
                (`2026-09-17`, reading the code after the sweep.) */}
            <EmptyTitle small>{answeredView ? "No answered questions yet." : "The queue is empty."}</EmptyTitle>
            <EmptyBody small>
              {answeredView
                ? "Questions the host has marked answered appear here."
                : open
                ? "Ask a question. The room votes, the list re-ranks, and the top one is what the host takes next."
                : "This room is closed. Asking and voting are off."}
            </EmptyBody>
          </Empty>
        ) : (
          ranked.map((q) => {
            const waiting = q.status === "pending";
            const answered = q.status === "answered";
            const rejected = q.status === "hidden" && q.moderationSource === "ai" && q.mine;
            if (!waiting && !answered && !rejected) rank += 1;

            return (
              <QRow
                key={q.id}
                variant={
                  q.pinned ? "pinned" : answered ? "answered" : waiting || rejected ? "pending" : undefined
                }
                gutter={rejected ? <Icon glyph={X} size={13} /> : waiting ? <Icon glyph={Hourglass} size={13} /> : answered ? <Icon glyph={Check} size={13} /> : pad(rank)}
                text={q.text}
                answer={q.answer ? <QuestionAnswer body={q.answer} answered={answered} /> : undefined}
                meta={
                  <>
                    {/* Pinned is a state, so its chip is neutral; and nothing is
                        "up next" in a room that has closed (`2026-11-07`). */}
                    {q.pinned && (
                      <Chip>
                        <Icon glyph={Pin} size={10} /> {open ? "Up next" : "Pinned"}
                      </Chip>
                    )}
                    {answered && <Chip tone="answered">Answered</Chip>}
                    {waiting && (
                      <>
                        <Chip>Waiting for the host</Chip>
                        <By>only you can see it</By>
                      </>
                    )}
                    {rejected && (
                      <>
                        <Chip>Not accepted in this room.</Chip>
                        <By>only you can see it</By>
                      </>
                    )}
                    {q.byName && <By>{q.byName}</By>}
                    {q.mine && <By>you asked this</By>}
                  </>
                }
                vote={
                  <Vote
                    count={q.votes}
                    on={q.voted}
                    disabled={!open || answered || rejected || q.id.startsWith("optimistic:")}
                    aria-disabled={voting || undefined}
                    onClick={() => vote(q)}
                  />
                }
              />
            );
          })
        )}
      </Feed>
      <FeedPages base={base} cursor={options.cursor} nextCursor={nextCursor} sort={tab} view={view} />

      {!open ? (
        <Field
          input={
            <FieldInput
              value=""
              readOnly
              disabled
              placeholder="This room is closed"
              aria-label="Ask a question"
              onChange={() => undefined}
            />
          }
          send={
            <FieldSend disabled>Ask</FieldSend>
          }
          meta={
            <>
              <span>The host stopped taking questions · {answeredView ? "answered questions stay" : "the live queue stays"} here to read</span>
              <FieldCount>—</FieldCount>
            </>
          }
        />
      ) : (
        /* The ask box owns its draft, so a keystroke re-renders the box and not
           the room. The draft used to live here, and every letter re-rendered
           the question list, the survey cards and every vote button under it
           (`2026-09-25`). It stays mounted while the name field is open, so a
           half-typed question survives a detour to set a name. */
        <AskBox
          asking={asking}
          onAsk={ask}
          swap={naming && !activeNameBlock ? (
            <Field
              input={
                <FieldLine
                  value={nameDraft}
                  autoFocus
                  maxLength={MAX_DISPLAY_NAME}
                  placeholder="Your display name"
                  aria-label="Your display name"
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") saveName();
                    if (e.key === "Escape") {
                      setError(null);
                      setNaming(false);
                    }
                  }}
                />
              }
              send={
                <FieldSend onClick={saveName} disabled={namingPending}>
                  Save
                </FieldSend>
              }
              meta={
                <>
                  {error ? (
                    <FieldError>{error}</FieldError>
                  ) : (
                    <span>Shown on your questions · leave empty to stay a guest</span>
                  )}
                  <FieldCount full={nameDraft.length >= MAX_DISPLAY_NAME}>
                    {nameDraft.length}/{MAX_DISPLAY_NAME}
                  </FieldCount>
                </>
              }
            />
          ) : null}
          status={error ? (
            <FieldError>{error}</FieldError>
          ) : activeNameBlock ? (
            <span>
              Naming · <FieldYou disabled>Unavailable</FieldYou> ·{" "}
              {nameNotice ?? nameModerationBlockedMessage(activeNameBlock)}
            </span>
          ) : (
            <span>
              {(room.moderated || waitingOnModeration > 0) && (
                <>
                  <Icon glyph={ShieldCheck} size={11} />{" "}
                  {waitingOnModeration > 0
                    ? `${waitingOnModeration} waiting for review · `
                    : "Reviewed before it appears · "}
                </>
              )}
              Asking as{" "}
              <FieldYou
                onClick={() => {
                  setNameDraft(visitorName ?? "");
                  setNaming(true);
                }}
              >
                {visitorName ?? "Guest · add a name"}
              </FieldYou>
            </span>
          )}
        />
      )}
    </Screen>
  );
}

/** The ask field and its own draft. `swap` replaces the field (with the name
 *  field) without unmounting it, which is what keeps the draft. */
function AskBox({ asking, onAsk, swap, status }: {
  asking: boolean;
  onAsk: (text: string) => Promise<boolean>;
  swap: ReactNode;
  status: ReactNode;
}) {
  const [draft, setDraft] = useState("");
  if (swap !== null) return swap;

  function submit() {
    const text = draft.trim();
    if (!text || asking) return;
    setDraft("");
    // Put the text back if it did not go through, unless a new one is started.
    void onAsk(text).then(sent => { if (!sent) setDraft(current => current || text); });
  }

  return (
    <Field
      input={
        <FieldInput
          value={draft}
          maxLength={MAX_QUESTION}
          placeholder="Ask a question"
          aria-label="Ask a question"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
      }
      send={
        <FieldSend onClick={submit} disabled={asking}>
          Ask
        </FieldSend>
      }
      meta={
        <>
          {status}
          <FieldCount full={draft.length >= MAX_QUESTION}>
            {draft.length}/{MAX_QUESTION}
          </FieldCount>
        </>
      }
    />
  );
}

const pad = (n: number) => (n < 10 ? `0${n}` : String(n));

type OptimisticUpdate =
  | { type: "add-question"; question: Question }
  | { type: "toggle-vote"; id: string };

function updateQuestions(state: Question[], update: OptimisticUpdate): Question[] {
  if (update.type === "add-question") return [...state, update.question];

  return state.map((question) => {
    if (question.id !== update.id) return question;
    const voted = !question.voted;
    return {
      ...question,
      voted,
      votes: Math.max(0, question.votes + (voted ? 1 : -1)),
    };
  });
}

function updateSurveys(state: PublicSurvey[], update: { id: string; survey: PublicSurvey }): PublicSurvey[] {
  return state.map(survey => survey.id === update.id ? update.survey : survey);
}

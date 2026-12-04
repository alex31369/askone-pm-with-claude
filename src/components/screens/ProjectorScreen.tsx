import { Check } from "lucide-react";
import { RoomBrand, RoomLogo } from "@/components/kit/RoomBrand";
import {
  Icon,
  Label,
  Marquee,
  Meter,
  Projector,
  ProjectorBase,
  ProjectorEmpty,
  ProjectorEnded,
  ProjectorFoot,
  ProjectorList,
  ProjectorMain,
  ProjectorQuestion,
  ProjectorSide,
  ProjectorTitle,
  ProjectorUrl,
  Qr,
  Screen,
  Survey,
} from "@/components/kit";
import type { JoinCode } from "@/lib/qr";
import type { Question, PublicRoom } from "@/lib/rooms";
import { AutoRefresh } from "./AutoRefresh";
import { publicSurveyDisplay, type PublicSurvey } from "@/lib/surveys";

/** Screen 3 · the projector. The room as the back row reads it: the top
 *  questions, the join code, and nothing to touch.
 *
 *  Ranking is the room's, not ours — pinned first, answered out of the running,
 *  then votes. It re-reads itself every few seconds so the wall keeps up with
 *  the phones. */
const SHOWN = 8;

/** Host comments stay beneath their question. An open question's two-line wall
 * preview always costs two slots; an answered question shows the full text and
 * keeps the length-based cost. With no comment every item still costs one,
 * preserving the shipped order and occupancy exactly. */
export function projectorQuestions(questions: Question[], slots: number): Question[] {
  const ordered = [...questions].sort((a, b) => {
    const aDone = a.status === "answered";
    const bDone = b.status === "answered";
    if (aDone !== bDone) return aDone ? 1 : -1;
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.votes - a.votes;
  });
  const shown: Question[] = [];
  let occupied = 0;
  for (const question of ordered) {
    // Both comment costs are capped at the budget, so the first question
    // always fits: the Meet/Zoom stage has one slot while a survey is up, and
    // an uncapped two made commenting on the question on screen empty the
    // stage and put "The queue is empty" in front of the call (round 1a).
    const cost = question.answer
      ? question.status === "answered"
        ? Math.min(slots, Math.max(2, Math.ceil((question.text.length + question.answer.length) / 150)))
        : Math.min(slots, 2)
      : 1;
    if (occupied + cost > slots) break;
    shown.push(question);
    occupied += cost;
  }
  return shown;
}

export function ProjectorScreen({
  room,
  questions,
  surveys,
  code,
  compact = false,
}: {
  room: PublicRoom;
  questions: Question[];
  surveys: PublicSurvey[];
  code: JoinCode;
  compact?: boolean;
}) {
  // A call's 16:9 stage is read at arm's length. Keep the same ranked prefix
  // and every survey; spend fewer Q&A slots instead of clipping question text.
  const ranked = projectorQuestions(questions, compact ? (surveys.length > 0 ? 1 : 3) : surveys.length > 0 ? 5 : SHOWN);

  let rank = 0;
  const ended = room.status === "closed";

  return (
    <Screen projector compact={compact}>
      <AutoRefresh />
      <Projector ended={ended}>
        <ProjectorMain>
          {/* Letterhead, above the name, in every state (owner decision,
              `2026-09-20`). It used to ride the two `RoomBrand` slots below,
              which render only on an empty or a closed wall — so a paying
              customer's logo was absent from the wall for the whole of a talk
              that had questions on it, which is the only time the wall is
              looked at. Those slots keep our own acquisition line, and now
              render nothing once a room is branded. */}
          <RoomLogo wall logoKey={room.logoKey} />
          <ProjectorTitle>{room.name}</ProjectorTitle>
          {/* Closed says so first, in the main column (owner, `2026-11-07`).
              "The questions stay readable" only where some are on the wall;
              with none, the line the closed wall already said, because this
              feed is filtered and cannot say whether any were asked
              (`tests/support/claims.ts`). */}
          {ended && <ProjectorEnded>{ranked.length > 0
            ? "The questions stay readable at the address under the code."
            : "The queue is empty."}</ProjectorEnded>}
          {surveys.map(survey => <Survey key={survey.id} id={survey.id} question={survey.question} status={survey.status}
            {...publicSurveyDisplay(survey)} large>
            {/* A live choice/rating on the wall never carries totals, whatever the host
                revealed: this surface has no visitor, so it can never be one who
                has answered (design stage D). Without a line
                saying so, a revealed live survey is a question with bare choices
                and no explanation, and the host reads the projector as broken.
                Word clouds show approved aggregates live only while results are
                public; a private cloud keeps this question and contribution prompt. */}
            {survey.status === "live" && <span>{compact ? `${survey.kind === "word_cloud" ? "Add your response" : "Answer"} in the AskOne side panel or on your phone.${survey.kind !== "word_cloud" && survey.disclosure.state !== "private" ? " The results go up when the survey closes." : ""}` : survey.kind === "word_cloud" ? "Add your response on your phone."
              : survey.disclosure.state !== "private"
              ? "Answer on your phone. The results go up when the survey closes."
              : "Answer on your phone"}</span>}
          </Survey>)}
          {room.status !== "prepared" && (ranked.length === 0 ? (
            /* A `ProjectorNote`, not a list of one: a sentence saying there is
               nothing in the queue must not arrive numbered `01` with `0`
               votes. The words differ because a closed room admits nobody, so
               inviting a scan puts an instruction nobody can follow on a wall
               behind a speaker.

               Both states lead with the sentence the audience page leads with,
               and for the same reason: this wall is fed by `projectorView`,
               which passes no participant to `public_room_snapshot`, so a
               moderated room's waiting questions are withheld from it exactly
               as they are from a stranger's phone. The open state used to read
               "No questions yet — scan the code and ask the first one",
               which is two claims the wall cannot make: that nothing has been
               asked, and that the next one would be the first. Both are false
               in any moderated room holding a queue a moderator has not reached
               — the most ordinary state a moderated room is ever in. A
               surface may promise primacy only if its feed is unfiltered; the
               moderator's console can, and this one cannot. (Round 12's
               finding, one surface over — the testing policy.) */
            ended
              ? null
              /* L2 (owner, `2026-10-01`): the empty open wall says, at the
                 size the back row reads, that this is where questions land —
                 so a host sees the wall will change and the room knows where
                 to look. "Will appear" claims nothing about what was asked,
                 which this filtered feed cannot know. */
              : <ProjectorEmpty title={WALL_EMPTY_TITLE} cue={compact ? undefined : "Scan the code →"}>
                {compact
                  ? "Ask in the AskOne side panel, or scan the code with your phone. Vote for the ones you want answered, and the top questions rise."
                  : "Scan the code to ask from your phone. No account, no app. Vote for the ones you want answered, and the top questions rise."}
              </ProjectorEmpty>
          ) : (
            <ProjectorList>
              {ranked.map((q) => {
                const answered = q.status === "answered";
                if (!answered) rank += 1;
                return (
                  <ProjectorQuestion
                    key={q.id}
                    rank={answered ? <Icon glyph={Check} size={26} /> : pad(rank)}
                    text={q.text}
                    by={q.byName ?? undefined}
                    votes={q.votes}
                    answer={q.answer}
                    answered={answered}
                  />
                );
              })}
            </ProjectorList>
          ))}
          {/* The offer and, in a moderated room, why a question is not on the
              wall the moment it is asked. Footer, not under the name (L2). */}
          {(!room.logoKey || (room.moderated && room.status === "open")) && <ProjectorBase
            note={room.moderated && room.status === "open" ? "Questions are reviewed before they appear" : undefined}>
            <RoomBrand wall logoKey={room.logoKey} />
          </ProjectorBase>}
        </ProjectorMain>

        <ProjectorSide>
          {/* A closed wall keeps this block, because closing stops participation
              and not the link: the questions are still there to read.
              Its caption reads "Read the Q&A", the words the closed console
              uses for the same link, and since call 2 (owner, `2026-11-07`)
              its code is unlit and its QR gone: a lit code beside a full QR is
              a join offer, and a closed room admits nobody. The address under
              it still leads to the Q&A. `prepared` keeps "Join code": it admits
              nobody *yet*, scanning it gives "This room hasn't opened yet" and
              its start time, and a code you save now to use later is exactly a
              join code. */}
          <Marquee code={room.code} big={!compact} ended={ended} label={<Label>{ended ? "Read the Q&A" : "Join code"}</Label>} />
          {!ended && <Qr code={code} large={!compact} />}
          {!compact && <><Meter label="Active (5m)" value={room.here} />
          <Meter label="Questions" value={room.questionCount} /></>}
          <ProjectorFoot>
            {room.status === "prepared"
              ? "This room hasn't opened yet"
              : <ProjectorUrl>{code.url.replace(/^https?:\/\//, "")}</ProjectorUrl>}
          </ProjectorFoot>
        </ProjectorSide>
      </Projector>
    </Screen>
  );
}

/** The open wall's empty state, shared with the tests that read it. */
export const WALL_EMPTY_TITLE = "Questions will appear here.";

const pad = (n: number) => (n < 10 ? `0${n}` : String(n));

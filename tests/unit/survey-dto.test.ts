import { describe, expect, it } from "vitest";
import { toPublicSurvey } from "@/lib/surveys";

// Real allowlists, deliberately malicious SQL JSON; no database or browser.
const id = "00000000-0000-4000-8000-000000000001";
const optionId = "00000000-0000-4000-8000-000000000002";
const otherId = "00000000-0000-4000-8000-000000000003";
const source = {
  id, kind: "choice", question: "<script>alert(1)</script>", mode: "single", status: "live", resultsPublic: false,
  options: [{ id: optionId, label: "<img src=x onerror=alert(1)>", position: 1, count: 8675309, participant_ids: ["SECRET-PARTICIPANT"] },
    { id: otherId, label: "Other", position: 2, count: 0 }],
  respondents: 9876543, mine: [optionId], room_id: "SECRET-ROOM", request_id: "SECRET-REQUEST",
  token_hash: "SECRET-TOKEN", answers: [{ participant_id: "SECRET-PARTICIPANT" }], correctOptionId: otherId,
};
const options = source.options.map(({ id, label, position }) => ({ id, label, position }));
const aggregates = source.options.map(({ id, label, position, count }) => ({ id, label, position, count }));

describe("the public survey allowlist", () => {
  it.each([false, true])("strips private and pre-answer live totals and the live answer key (disclosure %s)", resultsPublic => {
    const mapped = toPublicSurvey({ ...source, resultsPublic, mine: [] });
    expect(mapped).toEqual({ id, kind: "choice", question: source.question, mode: "single", status: "live",
      options, mine: [], disclosure: { state: resultsPublic ? "withheld" : "private" } });
    const wire = JSON.stringify(mapped);
    for (const forbidden of ["count", "respondents", "SECRET", "8675309", "9876543", "correctOptionId", "answerKey"]) expect(wire).not.toContain(forbidden);
  });
  it("private answers retain only this visitor's selections", () => {
    expect(toPublicSurvey(source)).toMatchObject({ mine: [optionId], disclosure: { state: "private" } });
  });
  it("nests only allowlisted public aggregates after this visitor answers, never the live key", () => {
    expect(toPublicSurvey({ ...source, resultsPublic: true })).toEqual({
      id, kind: "choice", question: source.question, mode: "single", status: "live", options, mine: [optionId],
      disclosure: { state: "visible", aggregate: { respondents: 9876543, options: aggregates } },
    });
  });
  it.each([false, true])("a closed quiz appears with its key only if results are public: %s", resultsPublic => {
    const mapped = toPublicSurvey({ ...source, status: "closed", resultsPublic, mine: [] });
    if (resultsPublic) expect(mapped).toMatchObject({ kind: "choice", status: "closed", answerKey: { correctOptionId: otherId }, disclosure: { state: "visible" } });
    else expect(mapped).toBeNull();
  });
  it("ordinary closed private surveys disappear, while closed revealed surveys need no visitor", () => {
    expect(toPublicSurvey({ ...source, status: "closed", correctOptionId: null })).toBeNull();
    expect(toPublicSurvey({ ...source, status: "closed", correctOptionId: null, resultsPublic: true, mine: [] })).toMatchObject({
      status: "closed", answerKey: null, disclosure: { state: "visible", aggregate: { respondents: 9876543 } },
    });
  });
  it.each([{ status: "live", mine: [optionId] }, { status: "closed", mine: [] }])("visible $status requires all valid totals", eligibility => {
    const revealed = { ...source, resultsPublic: true, ...eligibility };
    for (const respondents of [undefined, null, -1, 1.5, "2"]) expect(toPublicSurvey({ ...revealed, respondents })).toBeNull();
    for (const count of [undefined, null, -1, 1.5, "2"])
      expect(toPublicSurvey({ ...revealed, options: [{ ...source.options[0], count }, source.options[1]] })).toBeNull();
  });
  it.each([false, true])("refuses foreign, repeated or multiple single-mode choices (results %s)", resultsPublic => {
    for (const mine of [[id], [optionId, optionId], [optionId, otherId]])
      expect(toPublicSurvey({ ...source, resultsPublic, mine })).toBeNull();
    expect(toPublicSurvey({ ...source, mode: "multiple", resultsPublic, mine: [optionId, otherId] })).toMatchObject({ mine: [optionId, otherId] });
  });
  it.each([
    { mine: undefined }, { mine: null }, { mine: ["bad"] }, { mine: [null] },
    { kind: undefined }, { kind: "quiz" }, { kind: "word_cloud", mode: null, options: [] },
    { status: "draft" }, { status: "unknown" }, { resultsPublic: "true" }, { resultsPublic: null },
    { options: [] }, { options: [{ ...source.options[0], id: "bad" }, source.options[1]] },
    { options: [{ ...source.options[0], label: null }, source.options[1]] },
    { options: [{ ...source.options[0], position: 0 }, source.options[1]] },
    { options: [source.options[0], source.options[0]] },
  ])("cannot recover a malformed shape %j", malformed => {
    expect(toPublicSurvey({ ...source, resultsPublic: true, mine: [], ...malformed })).toBeNull();
  });
  it("rejects malformed or foreign closed answer keys and correctness on multiple choice", () => {
    for (const correctOptionId of ["bad", id]) expect(toPublicSurvey({ ...source, status: "closed", correctOptionId })).toBeNull();
    expect(toPublicSurvey({ ...source, status: "closed", mode: "multiple", resultsPublic: true })).toBeNull();
  });
  it.each([null, undefined, [], "survey", {}])("fails closed on malformed %j", value => expect(toPublicSurvey(value)).toBeNull());
});

describe("rating disclosure", () => {
  const ratingOptions = Array.from({ length: 5 }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`,
    label: "Presentation " + index, position: 5 - index, score: index + 1, count: index === 4 ? 1 : 0,
  }));
  const rating = { ...source, kind: "rating", correctOptionId: "SECRET-KEY", mine: [], options: ratingOptions,
    ratingMinLabel: "<script>low</script>", ratingMaxLabel: "High", average: 5, respondents: 1 };
  it("preserves stored scores and end labels but strips all private aggregates/key material", () => {
    const mapped = toPublicSurvey(rating);
    expect(mapped).toMatchObject({ kind: "rating", ratingMinLabel: "<script>low</script>", options: expect.arrayContaining([expect.objectContaining({ score: 1, position: 5 })]), disclosure: { state: "private" } });
    expect(JSON.stringify(mapped)).not.toMatch(/average|count|respondents|SECRET/);
  });
  it("withholds revealed live results from a nonrespondent and shows them on closure", () => {
    expect(toPublicSurvey({ ...rating, resultsPublic: true })).toMatchObject({ disclosure: { state: "withheld" } });
    expect(toPublicSurvey({ ...rating, resultsPublic: true, status: "closed" })).toMatchObject({
      disclosure: { state: "visible", aggregate: { average: 5, respondents: 1 } },
    });
    expect(toPublicSurvey({ ...rating, status: "closed" })).toBeNull();
  });
  it("refuses an average beyond its own scale, missing measurements, repeated scores and invalid ranges", () => {
    const visible = { ...rating, resultsPublic: true, status: "closed" };
    for (const average of [6, 10, null, undefined, -1]) expect(toPublicSurvey({ ...visible, average })).toBeNull();
    for (const score of [undefined, null, 0, 2, 6]) expect(toPublicSurvey({ ...visible, options: [{ ...ratingOptions[0], score }, ...ratingOptions.slice(1)] })).toBeNull();
    expect(toPublicSurvey({ ...visible, options: ratingOptions.slice(1) })).toBeNull();
    expect(toPublicSurvey({ ...visible, respondents: 0, average: null, options: ratingOptions.map(option => ({ ...option, count: 0 })) })).toMatchObject({
      disclosure: { aggregate: { average: null, respondents: 0 } },
    });
  });
});

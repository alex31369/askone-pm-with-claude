"use client";

import { createContext, useContext } from "react";
import { closeSurvey, createSurvey, deleteSurvey, hideSurveyText, launchSurvey, setSurveyResultsPublic, updateSurvey } from "@/app/actions";

/** The survey writes a panel calls. Members get the console's own Server
 *  Actions by default; the anonymous Zoom host panel provides its own, which
 *  authorize with the Zoom host credential instead of a Clerk session and
 *  then call the same SQL (L2). One editor and one panel, two credentials,
 *  never mixed. */
export type SurveyActions = {
  createSurvey: typeof createSurvey;
  updateSurvey: typeof updateSurvey;
  setSurveyResultsPublic: typeof setSurveyResultsPublic;
  hideSurveyText: typeof hideSurveyText;
  launchSurvey: typeof launchSurvey;
  closeSurvey: typeof closeSurvey;
  deleteSurvey: typeof deleteSurvey;
};

// Wrapped rather than referenced, so nothing reads the actions until one is
// called: a module that only renders a survey never needs the writes.
const memberActions: SurveyActions = {
  createSurvey: (...args) => createSurvey(...args),
  updateSurvey: (...args) => updateSurvey(...args),
  setSurveyResultsPublic: (...args) => setSurveyResultsPublic(...args),
  hideSurveyText: (...args) => hideSurveyText(...args),
  launchSurvey: (...args) => launchSurvey(...args),
  closeSurvey: (...args) => closeSurvey(...args),
  deleteSurvey: (...args) => deleteSurvey(...args),
};
const Context = createContext<SurveyActions>(memberActions);
export const SurveyActionsProvider = Context.Provider;
export function useSurveyActions(): SurveyActions { return useContext(Context); }

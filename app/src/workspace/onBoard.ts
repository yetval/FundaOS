import { createContext, useContext } from "react";

/** The kinds of card on the board in view, so two of them don't show the same number. */
export const OnBoard = createContext<ReadonlySet<string>>(new Set());
export const useOnBoard = () => useContext(OnBoard);

/** The kind of card something is on, so its placeholder can have the shape of what will be there. */
export const CardKind = createContext("");
export const useCardKind = () => useContext(CardKind);

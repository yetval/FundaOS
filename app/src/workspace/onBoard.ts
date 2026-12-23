import { createContext, useContext } from "react";

/** The kinds of card on the board in view, so two of them don't show the same number. */
export const OnBoard = createContext<ReadonlySet<string>>(new Set());
export const useOnBoard = () => useContext(OnBoard);

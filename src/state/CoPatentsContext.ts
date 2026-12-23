import { createContext } from "react";
import type { CoPatentIndex } from "../lib/patents";

export const CoPatentsContext = createContext<CoPatentIndex>(new Map());
